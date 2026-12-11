import { useEffect, useState } from "react";
import { batteryStatus } from "../utils/batteryStatus";

export default function BatteryStatus({ battery }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const status = batteryStatus(battery, now);
  return <div className="power-source-status" role="status" aria-label={`Battery estimate: ${status.label}. ${status.detail}`}>
    <span className="power-source-status__label">Battery estimate</span>
    <strong>{status.label}</strong>
    <span>{status.detail}</span>
  </div>;
}
