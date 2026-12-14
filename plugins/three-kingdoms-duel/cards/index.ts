import type { CardDefinition } from '../model.ts';
import { strike, brace, fieldDressing, scouting, frontierBlade, rivetedShield } from './frontier-standard.ts';
import { standardBasicCards } from './standard-basic.ts';
import { standardTactics } from './standard-tactics.ts';
import { standardDelayCards } from './standard-delay.ts';
import { standardArmory } from './standard-armory.ts';
import { extraCards } from './extra.ts';

export const cards: ReadonlyMap<string, CardDefinition> = new Map(
  [strike, brace, fieldDressing, scouting, frontierBlade, rivetedShield, ...standardBasicCards, ...standardTactics, ...standardDelayCards, ...standardArmory, ...extraCards].map(card => [card.id, card]),
);

export function getCard(id: string, catalog = cards): CardDefinition {
  const card = catalog.get(id);
  if (!card) throw new Error('未注册的卡牌：' + id);
  return card;
}
