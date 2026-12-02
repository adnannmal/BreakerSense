export function estimateEnergyKwh(powerSeries) {
  const points = powerSeries?.points;
  const bucketSeconds = Number(powerSeries?.bucket_seconds);
  const rangeStart = Date.parse(powerSeries?.from);
  const rangeEnd = Date.parse(powerSeries?.to);
  if (
    !Array.isArray(points) ||
    !Number.isFinite(bucketSeconds) ||
    bucketSeconds <= 0 ||
    !Number.isFinite(rangeStart) ||
    !Number.isFinite(rangeEnd)
  ) {
    return null;
  }

  let wattHours = 0;
  let hasSamples = false;
  for (const point of points) {
    const watts = Number(point.value);
    const pointStart = Date.parse(point.t);
    const sampleCount = Number(point.samples);
    if (
      point.value === null ||
      point.value === undefined ||
      typeof point.value === "boolean" ||
      (typeof point.value === "string" && !point.value.trim()) ||
      !Number.isFinite(watts) ||
      !Number.isFinite(pointStart) ||
      !Number.isFinite(sampleCount) ||
      sampleCount <= 0
    ) {
      continue;
    }

    const overlapStart = Math.max(pointStart, rangeStart);
    const overlapEnd = Math.min(
      pointStart + bucketSeconds * 1000,
      rangeEnd
    );
    if (overlapEnd <= overlapStart) continue;

    hasSamples = true;
    wattHours += Math.max(0, watts) * (overlapEnd - overlapStart) / 3600000;
  }

  return hasSamples ? wattHours / 1000 : null;
}
