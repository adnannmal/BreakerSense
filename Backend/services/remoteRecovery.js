const bcrypt = require("bcryptjs");
const { loadOwnedBreaker } = require("./breakers");
const { createCommand, CommandError } = require("./commands");

async function requestRecovery(pool, userId, breakerId, { password, action, fault_event_id: eventId } = {}) {
  const breaker = await loadOwnedBreaker(pool, userId, breakerId);
  if (!breaker) throw new CommandError(404, "BREAKER_NOT_FOUND", "Breaker not found");
  if (!["RECOVER", "ENABLE"].includes(action)) throw new CommandError(400, "VALIDATION_ERROR", "Choose reset fault or enable controls.");
  if (typeof password !== "string" || !password || password.length > 128) throw new CommandError(400, "PASSWORD_REQUIRED", "Enter your current account password.");
  const { rows } = await pool.query("SELECT password_hash FROM users WHERE id = $1", [userId]);
  if (!rows[0] || !await bcrypt.compare(password, rows[0].password_hash)) throw new CommandError(403, "PASSWORD_INCORRECT", "Your current password is incorrect.");
  // Passwords never enter the command table or device protocol. The authenticated,
  // expiring request is bound to the current boot and the specific fault identity.
  return createCommand(pool, { userId, breakerId, action, authorizedControl: true,
    expectedFaultEventId: eventId || null });
}
module.exports = { requestRecovery };
