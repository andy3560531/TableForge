/** Select the active health marker using the same thresholds as noname. */
export function healthImage(hp: number, maxHp: number): string {
  if (hp === maxHp || hp > Math.round(maxHp / 2)) return 'h1.png';
  if (hp > Math.floor(maxHp / 3)) return 'h2.png';
  return 'h3.png';
}
