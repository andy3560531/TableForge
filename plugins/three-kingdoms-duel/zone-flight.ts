/** 卡牌从交锋区飞入角色区域时共用的轨迹参数。 */
export const ZONE_FLIGHT_MS = 500;
export const ZONE_FLIGHT_EASING = 'cubic-bezier(.22,.75,.25,1)';
export function zoneFlightEndScale(target: DOMRect, width: number, height: number) {
  return Math.max(.2, Math.min(1, target.width / width, target.height / height));
}
export function findJudgmentIcon(table: HTMLElement, cardId: string) {
  return [...table.querySelectorAll<HTMLElement>('.duel-judgment-card[data-card-id]')].find(node => node.dataset.cardId === cardId);
}
