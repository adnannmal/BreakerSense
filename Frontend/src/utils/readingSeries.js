function valueOf(point) {
  const value = point?.value;
  if (value === null || value === undefined || typeof value === 'boolean' || value === '' || !(point.samples > 0)) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}
export function readingSeries(points) {
  const values = points.map(valueOf);
  // Isolated readings need a visible marker because a line cannot join them.
  const radii = values.map((value, index) => value !== null && (index === 0 || values[index - 1] === null) && (index === values.length - 1 || values[index + 1] === null) ? 3 : 0);
  const present = points.filter((_, index) => values[index] !== null);
  const count = present.reduce((sum, point) => sum + Number(point.samples), 0);
  const valid = values.filter(value => value !== null);
  const stats = count ? [present.reduce((sum, point) => sum + valueOf(point) * point.samples, 0) / count, Math.min(...valid), Math.max(...valid)] : [];
  return { values, radii, count, stats };
}
