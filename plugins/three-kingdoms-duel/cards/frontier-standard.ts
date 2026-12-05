import type { CardDefinition, CardSource } from '../model.ts';

const source: CardSource = { packId: 'frontier-standard', packName: '边烽标准牌包' };

export const strike = {
  id: 'strike', label: '杀', source, category: 'attack',
  description: '对对手造成 1 点伤害。每回合限用一张攻击牌。',
  targets: { relation: 'opponent', min: 1, max: 1 },
  usage: { key: 'attack', limit: 1 },
  play(source, target) {
    return [{ type: 'attack', sourceId: source.id, targetId: target.id, label: '杀', amount: 1 }];
  },
} satisfies CardDefinition;

export const brace = {
  id: 'brace', label: '架势', source, category: 'response', window: 'attack', amount: 1,
  description: '受到攻击时打出，本次伤害减少 1 点。',
} satisfies CardDefinition;

export const fieldDressing = {
  id: 'field-dressing', label: '行囊药', source, category: 'tactic',
  targets: { relation: 'self', min: 1, max: 1 },
  description: '受伤时使用，回复 1 点体力。',
  canUse: player => player.hp < player.maxHp,
  play: (_, target) => [{ type: 'heal', targetId: target.id, label: '行囊药', amount: 1 }],
} satisfies CardDefinition;

export const scouting = {
  id: 'scouting', label: '巡阵', source, category: 'tactic',
  targets: { relation: 'self', min: 1, max: 1 },
  description: '摸 1 张牌。若你的体力不超过上限一半，改为摸 2 张。',
  play: (player, target) => [{ type: 'draw', targetId: target.id, label: '巡阵', amount: player.hp * 2 <= player.maxHp ? 2 : 1 }],
} satisfies CardDefinition;

export const frontierBlade = {
  id: 'frontier-blade', label: '边锻刀', source, category: 'equipment', slot: 'weapon', attackRange: 1,
  skillIds: ['frontier-blade-bonus'],
  description: '装入武器槽。你用攻击牌造成的待结算伤害增加 1 点。',
} satisfies CardDefinition;

export const rivetedShield = {
  id: 'riveted-shield', label: '铆甲盾', source, category: 'equipment', slot: 'armor',
  skillIds: ['riveted-shield-absorb'],
  description: '装入防具槽。抵消下一次正伤害中的 1 点，随后弃置此盾。',
} satisfies CardDefinition;
