import type { Card } from '../model.ts';

/** 使用实际花色和点数，避免把不同视角的结果称为成功或失败。 */
export function judgmentSuit(card: Readonly<Card>) {
  const suits: Record<string, string> = { heart: '红桃', diamond: '方块', spade: '黑桃', club: '梅花' };
  return card.suit ? suits[card.suit] ?? card.suit : '花色未知';
}
export function judgmentRank(card: Readonly<Card>) {
  const ranks: Record<number, string> = { 1: 'A', 11: 'J', 12: 'Q', 13: 'K' };
  return card.rank === undefined ? '' : String(ranks[card.rank] ?? card.rank);
}
