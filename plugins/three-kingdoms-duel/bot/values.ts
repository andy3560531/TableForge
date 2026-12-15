import { registry } from '../registry.ts';
import type { BattleView, PublicCard } from '../model.ts';

export type HandCard = BattleView['seats'][number]['hand'][number];
export type AnyCard = HandCard | PublicCard;

/** 卡牌保留价值是启发式，不参与规则合法性判断。 */
export function cardValue(card: AnyCard | undefined, view: BattleView, playerId: string): number {
  if (!card) return 2;
  const me = view.seats.find(seat => seat.id === playerId);
  const id = card.definitionId ?? '';
  const duplicates = me?.hand.filter(item => item.definitionId === id).length ?? 1;
  if (id === 'standard-tao') return (me?.hp ?? 3) <= 2 ? 7.8 : 6.5;
  if (id === 'standard-shan' || id === 'brace') return Math.max(2.8, 5.7 - Math.max(0, duplicates - 1) * 1.5);
  if (id === 'standard-wuxie') return 5.2;
  if (id === 'standard-sha' || id === 'strike') return Math.max(1.5, 3.8 - Math.max(0, duplicates - 1) * 1.1);
  if (id === 'standard-wuzhong' || id === 'scouting') return 5.4;
  if (id === 'extra-jiu') return 3.5;
  if (card.category === 'equipment') {
    const definition = registry.cards.get(id);
    if (definition?.category === 'equipment') {
      const equipped = me?.equipmentCards?.[definition.slot];
      return equipped ? 1.8 : definition.slot === 'armor' ? 4.1 : 3.4;
    }
    return 3;
  }
  if (id === 'standard-shandian') return 0.8;
  if (id === 'extra-tiesuo') return 2.2;
  return card.category === 'tactic' ? 3.6 : 2.5;
}

export function ownCard(view: BattleView, playerId: string, cardId: string): AnyCard | undefined {
  const seat = view.seats.find(item => item.id === playerId);
  return seat?.hand.find(card => card.id === cardId)
    ?? Object.values(seat?.equipmentCards ?? {}).find(card => card?.id === cardId) ?? undefined;
}

export function cheapest(view: BattleView, playerId: string, ids: readonly string[]): string[] {
  return [...ids].sort((a, b) => cardValue(ownCard(view, playerId, a), view, playerId) - cardValue(ownCard(view, playerId, b), view, playerId));
}
