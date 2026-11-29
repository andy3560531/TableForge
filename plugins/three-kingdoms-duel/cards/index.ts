import type { CardDefinition } from '../model.ts';
import { strike, brace, fieldDressing, scouting, frontierBlade, rivetedShield } from './frontier-standard.ts';

const cards = new Map<string, CardDefinition>(
  [strike, brace, fieldDressing, scouting, frontierBlade, rivetedShield].map(card => [card.id, card]),
);

export function getCard(id: string): CardDefinition {
  const card = cards.get(id);
  if (!card) throw new Error('未注册的卡牌：' + id);
  return card;
}
