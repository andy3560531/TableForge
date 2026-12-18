import type { Battle, Card, Registry } from '../model.ts';
import { skillsInPlay } from './skills.ts';

/** 仅计算牌在指定角色区域或其判定过程中的有效花色，不修改实体牌。 */
export function effectiveCard(battle: Battle, registry: Registry, card: Readonly<Card>, playerId: string): Card {
  let suit = card.suit;
  for (const ref of skillsInPlay(battle, registry)) {
    const modifier = registry.skills.get(ref.instance.id)?.modifiers?.suit;
    if (modifier) suit = modifier(suit, card, playerId, ref, battle);
  }
  return suit === card.suit ? { ...card } : { ...card, suit };
}
