import type { Card, CardDefinition, DamageNature } from '../model.ts';

/** 属性杀保留同一个逻辑牌名，展示时再区分牌面。 */
export function cardDisplayLabel(id: string, label: string, nature?: DamageNature) {
  return id === 'standard-sha' && nature === 'fire' ? '火杀'
    : id === 'standard-sha' && nature === 'thunder' ? '雷杀' : label;
}

/** 将实体牌转换成对所有玩家公开的牌面。 */
export function publicCardFace(card: Card, definition: CardDefinition) {
  return { id: card.id, label: cardDisplayLabel(definition.id, definition.label, card.nature), definitionId: definition.id,
    description: definition.description, category: definition.category, suit: card.suit, rank: card.rank,
    ...(card.nature ? { nature: card.nature } : {}), ...(definition.displayType ? { displayType: definition.displayType } : {}),
    ...(definition.category === 'equipment' && definition.attackRange !== undefined ? { attackRange: definition.attackRange } : {}) };
}
