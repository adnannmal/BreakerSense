const express = require("express");
const { pool } = require("../db");
const { requireAuth } = require("../middleware/auth");
const { apiError } = require("../middleware/errors");
const { BREAKER_SELECT, serializeBreaker, latestFromRow, iso } = require("../services/breakers");
const { PANEL_ID_RE } = require("../services/panels");

const router = express.Router();
router.use(requireAuth);

function serializePanel(row, breakers = []) {
  return {
    panel_id: String(row.panel_id),
    name: row.name,
    location: row.location,
    created_at: iso(row.created_at),
    updated_at: iso(row.updated_at),
    breakers,
  };
}

function parsePanelBody(body, { creating = false } = {}) {
  const result = {};
  if (creating || body.name !== undefined) {
    if (typeof body.name !== "string" || !body.name.trim() || body.name.trim().length > 100) {
      return { error: "name must be a non-empty string of at most 100 characters" };
    }
    result.name = body.name.trim();
  }
  if (body.location !== undefined) {
    if (body.location !== null && (typeof body.location !== "string" || body.location.length > 100)) {
      return { error: "location must be a string of at most 100 characters or null" };
    }
    result.location = typeof body.location === "string" ? body.location.trim() || null : null;
  }
  return { value: result };
}

router.get("/", async (req, res) => {
  try {
    const [panelRows, breakerRows] = await Promise.all([
      pool.query(
        `SELECT panel_id, name, location, created_at, updated_at
         FROM panels WHERE user_id = $1 ORDER BY lower(name), panel_id`,
        [req.userId]
      ),
      pool.query(
        `${BREAKER_SELECT} WHERE b.user_id = $1 ORDER BY b.controller_id, b.channel_number`,
        [req.userId]
      ),
    ]);
    const byPanel = new Map(panelRows.rows.map((row) => [String(row.panel_id), []]));
    const unassignedBreakers = [];
    for (const row of breakerRows.rows) {
      const breaker = serializeBreaker(row, { latest: latestFromRow(row) });
      if (row.panel_id === null) {
        unassignedBreakers.push(breaker);
      } else {
        byPanel.get(String(row.panel_id))?.push(breaker);
      }
    }
    return res.json({
      panels: panelRows.rows.map((row) => serializePanel(row, byPanel.get(String(row.panel_id)))),
      unassigned_breakers: unassignedBreakers,
    });
  } catch (err) {
    console.error("List panels error:", err.message);
    return apiError(res, 500, "INTERNAL_ERROR", "Could not load panels");
  }
});

router.post("/", async (req, res) => {
  const parsed = parsePanelBody(req.body || {}, { creating: true });
  if (parsed.error) return apiError(res, 400, "VALIDATION_ERROR", parsed.error);
  try {
    const result = await pool.query(
      `INSERT INTO panels (user_id, name, location)
       VALUES ($1, $2, $3)
       RETURNING panel_id, name, location, created_at, updated_at`,
      [req.userId, parsed.value.name, parsed.value.location ?? null]
    );
    return res.status(201).json(serializePanel(result.rows[0]));
  } catch (err) {
    if (err.code === "23505") return apiError(res, 409, "PANEL_NAME_TAKEN", "A panel with this name already exists");
    console.error("Create panel error:", err.message);
    return apiError(res, 500, "INTERNAL_ERROR", "Could not create panel");
  }
});

router.patch("/:panel_id", async (req, res) => {
  if (!PANEL_ID_RE.test(req.params.panel_id)) {
    return apiError(res, 400, "VALIDATION_ERROR", "panel_id must be a positive panel ID", { field: "panel_id" });
  }
  const parsed = parsePanelBody(req.body || {});
  if (parsed.error) return apiError(res, 400, "VALIDATION_ERROR", parsed.error);
  const fields = Object.keys(parsed.value);
  if (fields.length === 0) return apiError(res, 400, "VALIDATION_ERROR", "Nothing to update");
  const params = fields.map((field) => parsed.value[field]);
  const assignments = fields.map((field, index) => `${field} = $${index + 1}`);
  params.push(req.params.panel_id, req.userId);
  try {
    const result = await pool.query(
      `UPDATE panels SET ${assignments.join(", ")}, updated_at = NOW()
       WHERE panel_id = $${params.length - 1} AND user_id = $${params.length}
       RETURNING panel_id, name, location, created_at, updated_at`,
      params
    );
    if (!result.rows[0]) return apiError(res, 404, "PANEL_NOT_FOUND", "Panel not found");
    return res.json(serializePanel(result.rows[0]));
  } catch (err) {
    if (err.code === "23505") return apiError(res, 409, "PANEL_NAME_TAKEN", "A panel with this name already exists");
    console.error("Update panel error:", err.message);
    return apiError(res, 500, "INTERNAL_ERROR", "Could not update panel");
  }
});

router.delete("/:panel_id", async (req, res) => {
  if (!PANEL_ID_RE.test(req.params.panel_id)) {
    return apiError(res, 400, "VALIDATION_ERROR", "panel_id must be a positive panel ID", { field: "panel_id" });
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const panel = await client.query(
      `SELECT panel_id FROM panels WHERE panel_id = $1 AND user_id = $2 FOR UPDATE`,
      [req.params.panel_id, req.userId]
    );
    if (!panel.rows[0]) {
      await client.query("ROLLBACK");
      return apiError(res, 404, "PANEL_NOT_FOUND", "Panel not found");
    }
    const moved = await client.query(
      `UPDATE breakers SET panel_id = NULL, updated_at = NOW()
       WHERE panel_id = $1 AND user_id = $2 RETURNING breaker_id`,
      [req.params.panel_id, req.userId]
    );
    await client.query(
      `DELETE FROM panels WHERE panel_id = $1 AND user_id = $2`,
      [req.params.panel_id, req.userId]
    );
    await client.query("COMMIT");
    return res.json({
      deleted: true,
      panel_id: req.params.panel_id,
      breakers_unassigned: moved.rows.map((row) => row.breaker_id),
    });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Delete panel error:", err.message);
    return apiError(res, 500, "INTERNAL_ERROR", "Could not delete panel");
  } finally {
    client.release();
  }
});

module.exports = router;
