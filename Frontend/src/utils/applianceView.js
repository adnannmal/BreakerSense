import { circuitState, liveValue } from './circuitView.js';
import { mlAllowed } from './systemStatus.js';

const NO_LOAD_W = 1.5; // Same load floor as Backend/ml/features.js.
const READING_MAX_AGE_MS = 30000;

function fresh(timestamp, now, maxAgeMs) {
  const age = now - Date.parse(timestamp);
  return Number.isFinite(age) && age >= -5000 && age <= maxAgeMs;
}

function matchesLoad(power, predictedPower) {
  if (predictedPower === null || predictedPower === undefined) return false;
  const previous = Number(predictedPower);
  return Number.isFinite(previous) && previous >= NO_LOAD_W &&
    Math.abs(power - previous) <= Math.max(2.5, .25 * Math.max(power, previous));
}

// Consume /current-guess: its status is PREDICTED/UNKNOWN and the saved
// prediction's time/power are nested under `guess`, not on the response itself.
export function applianceView({ breaker, response, failed = false, now = Date.now() }) {
  const view = (state, title, description) => ({ state, title, description });
  if (!mlAllowed(breaker) || response?.status === 'NOT_CONFIGURED') {
    return view('disabled', 'Appliance detection off', 'Identification is not enabled for this circuit.');
  }
  const state = circuitState(breaker);
  if (state === 'TRIPPED') return view('off', 'Circuit tripped', 'Appliance detection resumes when the circuit is running.');
  if (state === 'OFF') return view('off', 'Circuit is off', 'Turn the circuit on to identify its connected appliance.');

  const power = liveValue(breaker, 'power');
  if (power === null) return view('unavailable', 'Waiting for readings', 'Waiting for a fresh meter reading.');
  if (power < NO_LOAD_W) return view('no_load', 'No active load', 'No appliance is drawing measurable power.');
  if (failed) return view('unavailable', 'Detection unavailable', 'Could not load appliance detection. Retrying automatically.');
  if (response?.breaker_id !== breaker?.breaker_id) {
    return view('waiting', 'Taking measurements', 'Usually identifies a stable load within 10–30 seconds.');
  }
  if (response.status === 'LEARNING') return view('learning', 'No trained model', 'Record appliance examples to enable identification.');
  if (response.status === 'NO_RECENT_DATA' || (response.reading?.measured_at && !fresh(response.reading.measured_at, now, READING_MAX_AGE_MS))) {
    return view('unavailable', 'Waiting for readings', 'Waiting for a fresh meter reading.');
  }

  const prediction = response.guess;
  const configuredAge = Number(response.max_guess_age_seconds ?? 60);
  const maxAgeMs = (Number.isFinite(configuredAge) && configuredAge > 0 ? configuredAge : 60) * 1000;
  const usable = state === 'ON' && fresh(prediction?.predicted_at, now, maxAgeMs) &&
    fresh(prediction?.measured_at, now, READING_MAX_AGE_MS) && matchesLoad(power, prediction?.power_w);
  if (usable && response.status === 'PREDICTED' && response.is_unknown === false && response.appliance_label) {
    return view('identified', response.appliance_label, `Detected on ${breaker.name || 'this circuit'}`);
  }
  if (usable && response.status === 'UNKNOWN' && response.is_unknown === true) {
    return view('unknown', 'Unknown appliance', 'This load does not match the recorded examples closely enough.');
  }
  return view('waiting', 'Taking measurements', 'Usually identifies a stable load within 10–30 seconds.');
}
