import type { CardDefinition, CardSource } from '../model.ts';

const source: CardSource = { packId: 'standard', packName: '标准牌包', reference: { project: 'noname', cardId: 'standard' } };

export const sha: CardDefinition = {
  id: 'standard-sha', label: '杀', description: '对一名其他角色造成 1 点伤害。', source,
  category: 'attack', targets: { relation: 'opponent', min: 1, max: 1, maxDistance: 1 }, usage: { key: 'attack', limit: 1 },
  response: { window: 'sha', amount: 1 },
  play: (player, target, card) => [{ type: 'attack', sourceId: player.id, targetId: target.id, label: '杀', amount: 1 + (card.damageBonus ?? 0), ...(card.nature ? { nature: card.nature } : {}) }],
};

export const shan: CardDefinition = {
  id: 'standard-shan', label: '闪', description: '响应杀，抵消本次杀。', source,
  category: 'response', window: 'attack', amount: 1, negateAttack: true,
};

export const tao: CardDefinition = {
  id: 'standard-tao', label: '桃', description: '出牌阶段回复 1 点体力，或在濒死时救援。', source,
  category: 'tactic', targets: { relation: 'self', min: 1, max: 1 },
  response: { window: 'rescue', amount: 1 },
  canUse: player => player.hp < player.maxHp,
  play: (_, target) => [{ type: 'heal', targetId: target.id, label: '桃', amount: 1 }],
};

export const fangtian: CardDefinition = {
  id: 'standard-fangtian', label: '方天画戟', description: '攻击范围 4；使用最后的手牌杀时，可额外指定至多两个目标。', source,
  category: 'equipment', slot: 'weapon', attackRange: 4, skillIds: ['standard-fangtian'],
};

export const zhuge: CardDefinition = {
  id: 'standard-zhuge', label: '诸葛连弩', description: '攻击范围 1；出牌阶段使用杀无次数限制。', source,
  category: 'equipment', slot: 'weapon', attackRange: 1, skillIds: ['standard-zhuge'],
};

export const standardBasicCards = [sha, shan, tao, fangtian, zhuge] as const;
