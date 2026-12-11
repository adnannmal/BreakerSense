const express = require('express');
const crypto = require('node:crypto');
const { pool } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { apiError } = require('../middleware/errors');
const { rateLimit } = require('../middleware/rateLimit');
const { withTransaction } = require('../services/tx');
const { generateDeviceKey, hashDeviceKey } = require('../security/deviceKeys');
const { MEASUREMENT_SCOPES } = require('../services/controlStatus');

class SetupError extends Error { constructor(status, code, message) { super(message); Object.assign(this, { status, code }); } }
function label(value, field, max = 60) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) throw new SetupError(400, 'VALIDATION_ERROR', `${field} must be 1–${max} characters.`);
  return value.trim();
}
function circuit(value, number) {
  const name = label(value?.name, `Circuit ${number} name`, 32);
  const scope = value?.measurement_scope || 'appliance_outlet';
  if (!MEASUREMENT_SCOPES.has(scope)) throw new SetupError(400, 'VALIDATION_ERROR', 'Choose what this circuit measures.');
  return { name, scope, mode: scope === 'transformer_assembly_ac_input' ? 'disabled' : 'enabled' };
}
function createEquipmentRouter() {
  const router = express.Router(); router.use(requireAuth);
  router.use(rateLimit({ name: 'setup', windowMs: 900000, max: 20, key: req => req.userId }));
  router.post('/setup', async (req, res) => {
    try {
      const body = req.body || {};
      const deviceName = label(body.device_name, 'Device name');
      if (!Array.isArray(body.circuits) || body.circuits.length < 1 || body.circuits.length > 2) throw new SetupError(400, 'VALIDATION_ERROR', 'Add one or two circuits for this device.');
      const circuits = body.circuits.map((c, i) => circuit(c, i + 1));
      const existingPanel = body.panel_id !== undefined && body.panel_id !== null && body.panel_id !== '';
      if (existingPanel && !/^[1-9]\d*$/.test(String(body.panel_id))) throw new SetupError(400, 'VALIDATION_ERROR', 'Choose a valid panel.');
      const panelName = existingPanel ? null : label(body.panel_name, 'Panel name', 100);
      const deviceId = `bs-${crypto.randomBytes(8).toString('hex')}`;
      const apiKey = generateDeviceKey();
      const result = await withTransaction(pool, async db => {
        let panel;
        if (existingPanel) {
          panel = (await db.query('SELECT panel_id, name FROM panels WHERE panel_id=$1 AND user_id=$2 FOR UPDATE', [body.panel_id, req.userId])).rows[0];
          if (!panel) throw new SetupError(404, 'PANEL_NOT_FOUND', 'Panel not found.');
        } else {
          panel = (await db.query('INSERT INTO panels (user_id,name) VALUES ($1,$2) RETURNING panel_id,name', [req.userId, panelName])).rows[0];
        }
        await db.query(`INSERT INTO devices (device_id,user_id,nickname,status,api_key_hash,key_rotated_at,panel_id)
          VALUES ($1,$2,$3,'OFF',$4,NOW(),$5)`, [deviceId, req.userId, deviceName, hashDeviceKey(apiKey), panel.panel_id]);
        const created = [];
        for (const [i, c] of circuits.entries()) {
          const breakerId = i === 0 ? deviceId : `${deviceId}-ch2`;
          await db.query(`INSERT INTO breakers (breaker_id,controller_id,channel_number,user_id,panel_id,name,measurement_scope,ml_inference)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [breakerId, deviceId, i + 1, req.userId, panel.panel_id, c.name, c.scope, c.mode]);
          created.push({ breaker_id: breakerId, name: c.name, channel_number: i + 1 });
        }
        return { panel_id: String(panel.panel_id), panel_name: panel.name, device_id: deviceId, device_name: deviceName, circuits: created };
      });
      res.set('Cache-Control', 'no-store');
      return res.status(201).json({ ...result, api_key: apiKey });
    } catch (e) {
      if (e instanceof SetupError) return apiError(res, e.status, e.code, e.message);
      if (e.code === '23505') return apiError(res, 409, 'SETUP_CONFLICT', 'A panel with that name already exists. Choose it from the panel list.');
      console.error('Device setup error:', e.message); return apiError(res, 500, 'INTERNAL_ERROR', 'Could not add the device. No partial setup was saved.');
    }
  });
  router.post('/:device_id/circuits', async (req, res) => {
    try {
      const c = circuit(req.body, 2);
      const result = await withTransaction(pool, async db => {
        const device = (await db.query('SELECT device_id,panel_id FROM devices WHERE device_id=$1 AND user_id=$2 FOR UPDATE', [req.params.device_id, req.userId])).rows[0];
        if (!device) throw new SetupError(404, 'DEVICE_NOT_FOUND', 'Device not found.');
        if (!device.panel_id || !(await db.query('SELECT 1 FROM panels WHERE panel_id=$1 AND user_id=$2', [device.panel_id, req.userId])).rows.length) throw new SetupError(409, 'PANEL_REQUIRED', 'Assign this device to a panel first.');
        const used = (await db.query('SELECT channel_number FROM breakers WHERE controller_id=$1', [device.device_id])).rows.map(r => r.channel_number);
        if (!used.includes(1)) throw new SetupError(409, 'FIRST_CIRCUIT_REQUIRED', 'Set up the device with its first circuit before adding another.');
        if (used.includes(2)) throw new SetupError(409, 'DEVICE_FULL', 'This device already has its two circuits. Add another device to expand.');
        const breakerId = `${device.device_id}-ch2`;
        await db.query(`INSERT INTO breakers (breaker_id,controller_id,channel_number,user_id,panel_id,name,measurement_scope,ml_inference)
          VALUES ($1,$2,2,$3,$4,$5,$6,$7)`, [breakerId, device.device_id, req.userId, device.panel_id, c.name, c.scope, c.mode]);
        return { breaker_id: breakerId, name: c.name, channel_number: 2, panel_id: String(device.panel_id) };
      });
      return res.status(201).json(result);
    } catch (e) {
      if (e instanceof SetupError) return apiError(res, e.status, e.code, e.message);
      if (e.code === '23505') return apiError(res, 409, 'DEVICE_FULL', 'This device already has its two circuits.');
      return apiError(res, 500, 'INTERNAL_ERROR', 'Could not add the circuit.');
    }
  });
  return router;
}
module.exports = { createEquipmentRouter };
