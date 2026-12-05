/** Format whole elapsed seconds using absolute server timestamps, including across midnight. */
export function elapsedLabel(previous: number | null | undefined, current: number | null | undefined): string | null {
  if (previous == null || current == null) return null;
  const seconds = Math.floor((current - previous) / 1000);
  if (seconds < 2) return null;
  return seconds > 99 ? '99+s' : `+${seconds}s`;
}
