/** Relative to the viewer, walk from the southwest around the table to the southeast. */
export function arrangeOpponents<T extends { id: string }>(seats: readonly T[], viewerId: string) {
  const ownIndex = seats.findIndex(seat => seat.id === viewerId);
  if (ownIndex < 0) throw new Error('玩家没有座位');
  const opponents = [...seats.slice(ownIndex + 1), ...seats.slice(0, ownIndex)];
  // The north edge can fit more seats than either side on a wide playing surface.
  const side = Math.floor(opponents.length / 3);
  return {
    west: opponents.slice(0, side),
    north: opponents.slice(side, opponents.length - side),
    east: opponents.slice(opponents.length - side),
  };
}
