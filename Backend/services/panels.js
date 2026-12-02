const PANEL_ID_RE = /^[1-9]\d{0,17}$/;

function parsePanelId(value) {
  if (value === undefined || value === null) return { value: null };
  const normalized = String(value);
  if (!PANEL_ID_RE.test(normalized)) return { error: "panel_id must be a positive panel ID" };
  return { value: normalized };
}

async function ownsPanel(db, userId, panelId) {
  const result = await db.query(
    `SELECT panel_id FROM panels WHERE panel_id = $1 AND user_id = $2`,
    [panelId, userId]
  );
  return result.rows.length > 0;
}

module.exports = { PANEL_ID_RE, parsePanelId, ownsPanel };
