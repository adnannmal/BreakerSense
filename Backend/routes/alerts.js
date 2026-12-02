const express = require("express");
const { pool } = require("../db");
const { requireAuth } = require("../middleware/auth");

const router = express.Router();
const DEFAULT_PREFERENCES = { in_app_enabled: true };
const NOTIFICATION_CAPABILITIES = {
  in_app: true,
  appliance_updates: false,
  anomaly_alerts: false,
  email: false,
};
const SEVERITIES = new Set(["Low", "Medium", "High"]);

router.use(requireAuth);

function parseAlertId(value) {
  if (!/^[1-9]\d*$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

function parseDate(value, field) {
  if (value === undefined) return { value: null };
  if (typeof value !== "string" || !value.trim()) {
    return { error: `${field} must be an ISO 8601 timestamp` };
  }
  const date = new Date(value);
  if (field === "to" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(date.getTime())) {
    date.setUTCHours(23, 59, 59, 999);
  }
  return Number.isNaN(date.getTime())
    ? { error: `${field} must be an ISO 8601 timestamp` }
    : { value: date };
}

function parsePagination(query) {
  const hasPagination = query.limit !== undefined || query.offset !== undefined;
  if (!hasPagination) return { limit: null, offset: null };
  const limit = query.limit === undefined ? 100 : Number(query.limit);
  const offset = query.offset === undefined ? 0 : Number(query.offset);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    return { error: "limit must be an integer between 1 and 200" };
  }
  if (!Number.isInteger(offset) || offset < 0) {
    return { error: "offset must be a non-negative integer" };
  }
  return { limit, offset };
}

router.get("/unread-count", async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT COUNT(*)::int AS unread_count
       FROM alerts a
       JOIN devices d ON d.device_id = a.device_id
       LEFT JOIN alert_user_states s ON s.alert_id = a.id AND s.user_id = $1
       WHERE d.user_id = $1
         AND COALESCE(s.read_occurrence_count, 0) < a.occurrence_count`,
      [req.userId]
    );
    res.json(result.rows[0]);
  } catch (err) {
    console.error("Fetch alert unread count error:", err.message);
    res.status(500).json({ error: "Could not load unread alert count" });
  }
});

router.get("/preferences", async (req, res) => {
  try {
    const result = await pool.query(
      "SELECT in_app_enabled FROM notification_preferences WHERE user_id = $1",
      [req.userId]
    );
    res.json({
      ...(result.rows[0] || DEFAULT_PREFERENCES),
      capabilities: NOTIFICATION_CAPABILITIES,
    });
  } catch (err) {
    console.error("Fetch notification preferences error:", err.message);
    res.status(500).json({ error: "Could not load notification preferences" });
  }
});

router.put("/preferences", async (req, res) => {
  const body = req.body || {};
  const { in_app_enabled: enabled } = body;
  if (typeof enabled !== "boolean") {
    return res.status(400).json({ error: "in_app_enabled must be a boolean" });
  }
  if (Object.keys(body).some((key) => key !== "in_app_enabled")) {
    return res.status(400).json({ error: "Only the in-app notification preference is supported" });
  }
  try {
    const result = await pool.query(
      `INSERT INTO notification_preferences (user_id, in_app_enabled)
       VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE
       SET in_app_enabled = EXCLUDED.in_app_enabled, updated_at = NOW()
       RETURNING in_app_enabled, updated_at`,
      [req.userId, enabled]
    );
    res.json({
      ...result.rows[0],
      capabilities: NOTIFICATION_CAPABILITIES,
    });
  } catch (err) {
    console.error("Update notification preferences error:", err.message);
    res.status(500).json({ error: "Could not save notification preferences" });
  }
});

router.put("/read-all", async (req, res) => {
  try {
    const result = await pool.query(
      `INSERT INTO alert_user_states
         (user_id, alert_id, read_occurrence_count, read_at)
       SELECT $1, a.id, a.occurrence_count, NOW()
       FROM alerts a
       JOIN devices d ON d.device_id = a.device_id
       WHERE d.user_id = $1
       ON CONFLICT (user_id, alert_id) DO UPDATE
       SET read_occurrence_count = EXCLUDED.read_occurrence_count, read_at = NOW()
       RETURNING alert_id`,
      [req.userId]
    );
    res.json({ updated: result.rowCount });
  } catch (err) {
    console.error("Mark all alerts read error:", err.message);
    res.status(500).json({ error: "Could not mark alerts as read" });
  }
});

router.put("/:id/read", async (req, res) => {
  const alertId = parseAlertId(req.params.id);
  if (!alertId) return res.status(400).json({ error: "Invalid alert id" });
  try {
    const result = await pool.query(
      `INSERT INTO alert_user_states (user_id, alert_id, read_occurrence_count, read_at)
       SELECT $2, a.id, a.occurrence_count, NOW()
       FROM alerts a
       JOIN devices d ON d.device_id = a.device_id
       WHERE a.id = $1 AND d.user_id = $2
       ON CONFLICT (user_id, alert_id) DO UPDATE
       SET read_occurrence_count = EXCLUDED.read_occurrence_count, read_at = NOW()
       RETURNING alert_id, read_occurrence_count, read_at`,
      [alertId, req.userId]
    );
    if (!result.rows.length) return res.status(404).json({ error: "Alert not found" });
    res.json(result.rows[0]);
  } catch (err) {
    console.error("Mark alert read error:", err.message);
    res.status(500).json({ error: "Could not mark alert as read" });
  }
});

router.put("/:id/acknowledge", async (req, res) => {
  const alertId = parseAlertId(req.params.id);
  if (!alertId) return res.status(400).json({ error: "Invalid alert id" });
  try {
    const result = await pool.query(
      `INSERT INTO alert_user_states (user_id, alert_id, acknowledged_occurrence_count, acknowledged_at)
       SELECT $2, a.id, a.occurrence_count, NOW()
       FROM alerts a
       JOIN devices d ON d.device_id = a.device_id
       WHERE a.id = $1 AND d.user_id = $2
       ON CONFLICT (user_id, alert_id) DO UPDATE
       SET acknowledged_occurrence_count = EXCLUDED.acknowledged_occurrence_count,
           acknowledged_at = NOW()
       RETURNING alert_id, acknowledged_occurrence_count, acknowledged_at`,
      [alertId, req.userId]
    );
    if (!result.rows.length) return res.status(404).json({ error: "Alert not found" });
    res.json(result.rows[0]);
  } catch (err) {
    console.error("Acknowledge alert error:", err.message);
    res.status(500).json({ error: "Could not acknowledge alert" });
  }
});

router.get("/", async (req, res) => {
  const status = req.query.status === undefined ? "active" : req.query.status;
  if (!["active", "resolved", "all"].includes(status)) {
    return res.status(400).json({ error: "status must be active, resolved, or all" });
  }
  if (
    req.query.severity !== undefined &&
    !SEVERITIES.has(req.query.severity)
  ) {
    return res.status(400).json({ error: "severity must be Low, Medium, or High" });
  }
  const pagination = parsePagination(req.query);
  if (pagination.error) return res.status(400).json({ error: pagination.error });
  const from = parseDate(req.query.from, "from");
  const to = parseDate(req.query.to, "to");
  if (from.error) return res.status(400).json({ error: from.error });
  if (to.error) return res.status(400).json({ error: to.error });
  if (from.value && to.value && from.value > to.value) {
    return res.status(400).json({ error: "from must be before to" });
  }

  try {
    const params = [req.userId];
    const filters = ["d.user_id = $1"];
    if (req.query.device_id) {
      params.push(req.query.device_id);
      filters.push(`a.device_id = $${params.length}`);
    }
    if (req.query.breaker_id) {
      params.push(req.query.breaker_id);
      filters.push(`a.breaker_id = $${params.length}`);
    }
    if (status !== "all") {
      params.push(status === "resolved");
      filters.push(`a.resolved = $${params.length}`);
    }
    if (req.query.severity !== undefined) {
      params.push(req.query.severity);
      filters.push(`a.severity = $${params.length}`);
    }
    if (from.value) {
      params.push(from.value);
      filters.push(`COALESCE(a.last_occurrence_at, a.created_at) >= $${params.length}`);
    }
    if (to.value) {
      params.push(to.value);
      filters.push(`COALESCE(a.last_occurrence_at, a.created_at) <= $${params.length}`);
    }
    let paginationSql = "";
    if (pagination.limit !== null) {
      params.push(pagination.limit, pagination.offset);
      paginationSql = `LIMIT $${params.length - 1} OFFSET $${params.length}`;
    }
    const result = await pool.query(
      `SELECT a.*, d.nickname, b.name AS breaker_name,
              COALESCE(s.read_occurrence_count, 0) >= a.occurrence_count AS is_read,
              COALESCE(s.acknowledged_occurrence_count, 0) >= a.occurrence_count AS is_acknowledged,
              s.read_at, s.acknowledged_at
       FROM alerts a
       JOIN devices d ON d.device_id = a.device_id
       LEFT JOIN breakers b ON b.breaker_id = a.breaker_id
       LEFT JOIN alert_user_states s ON s.alert_id = a.id AND s.user_id = $1
       WHERE ${filters.join(" AND ")}
       ORDER BY COALESCE(a.last_occurrence_at, a.created_at) DESC, a.id DESC
       ${paginationSql}`,
      params
    );
    res.json(result.rows);
  } catch (err) {
    console.error("Fetch alerts error:", err.message);
    res.status(500).json({ error: "Could not load alerts" });
  }
});

module.exports = router;
