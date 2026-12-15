/** 机器人行动和响应前的等待时间，以毫秒计；保留原字段名以兼容已有房间配置。 */
export const CARD_PRESENTATION_MS = 1000;
export const MAX_CARD_PRESENTATION_MS = 10_000;

export function validCardPresentationMs(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_CARD_PRESENTATION_MS;
}
