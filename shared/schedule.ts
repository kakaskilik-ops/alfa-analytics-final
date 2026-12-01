/** Next UTC trigger for the numeric/list/star cron expressions used by ALFA. Never guesses unknown syntax. */
export function nextCronTime(
  expression: string,
  now = Date.now(),
): number | null {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5 || parts.some((p) => !/^\*$|^\d+(,\d+)*$/.test(p)))
    return null;
  const matches = (p: string, v: number) =>
    p === "*" || p.split(",").map(Number).includes(v);
  for (
    let t = Math.floor(now / 60000) * 60000 + 60000;
    t < now + 8 * 86400000;
    t += 60000
  ) {
    const d = new Date(t);
    if (
      matches(parts[0], d.getUTCMinutes()) &&
      matches(parts[1], d.getUTCHours()) &&
      matches(parts[2], d.getUTCDate()) &&
      matches(parts[3], d.getUTCMonth() + 1) &&
      matches(parts[4], d.getUTCDay())
    )
      return t;
  }
  return null;
}
