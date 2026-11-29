import type { CardDefinition } from '../model.ts';
import { strike, brace, fieldDressing, scouting, frontierBlade, rivetedShield } from './frontier-standard.ts';

export const cards: ReadonlyMap<string, CardDefinition> = new Map(
  [strike, brace, fieldDressing, scouting, frontierBlade, rivetedShield].map(card => [card.id, card]),
);

export function getCard(id: string, catalog = cards): CardDefinition {
  const card = catalog.get(id);
  if (!card) throw new Error('未注册的卡牌：' + id);
  return card;
}
