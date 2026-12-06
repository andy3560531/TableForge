import type { Hero, SkillDefinition } from '../model.ts';
import { extraSha } from '../skills/extra-sha.ts';

export const kurou: SkillDefinition = {
  id: 'standard-kurou', label: '苦肉', audioVariants: 2, active: {
    unlimited: true, targets: { relation: 'self', min: 0, max: 0 },
    use: owner => [
      { type: 'lose-hp', targetId: owner.ownerId, amount: 1 },
      { type: 'draw', targetId: owner.ownerId, amount: 2 },
    ],
  },
};

export const paoxiao: SkillDefinition = {
  id: 'standard-paoxiao', label: '咆哮', audioVariants: 2,
  hooks: [{ on: 'use-card', timing: 'before', scope: 'source', priority: 10, audioGroup: 'extra-sha', when: extraSha, run: () => ({}) }],
  modifiers: {
    useLimit(value, query, owner) {
      return query.playerId === owner.ownerId && query.definitionId === 'standard-sha' ? Infinity : value;
    },
  },
};

export const jianxiong: SkillDefinition = {
  id: 'standard-jianxiong', label: '奸雄', audioVariants: 2, hooks: [{
    on: 'damage', timing: 'after', scope: 'target', optional: true,
    when(event, _owner, battle) {
      return event.type === 'damage' && event.amount > 0 && !!event.originMaterialIds?.length &&
        event.originMaterialIds.every(id => battle.processing.some(card => card.id === id));
    },
    run(event, owner) {
      return { effects: event.type === 'damage' ? (event.originMaterialIds ?? []).map(cardId => ({
        type: 'move' as const, cardId, to: { kind: 'hand' as const, playerId: owner.ownerId },
      })) : [] };
    },
  }],
};

export const hujia: SkillDefinition = {
  id: 'standard-hujia', label: '护驾', audioVariants: 2, responseAssist: {
    window: 'attack',
    canRequest(owner, battle) {
      return battle.seats.some(seat => seat.id === owner.ownerId && seat.identity === '主公' && !seat.eliminated);
    },
    canAssist(_owner, helper, _battle, registry) {
      return registry.heroes.get(helper.heroId)?.faction === 'wei';
    },
    cardAllowed: definitionId => definitionId === 'standard-shan',
  },
};

export const standardHeroes: Hero[] = [
  { id: 'standard-huanggai', label: '黄盖', gender: 'male', faction: 'wu', maxHp: 4, defaultSkillIds: [kurou.id] },
  { id: 'standard-zhangfei', label: '张飞', gender: 'male', faction: 'shu', maxHp: 4, defaultSkillIds: [paoxiao.id] },
  { id: 'standard-caocao', label: '曹操', gender: 'male', faction: 'wei', maxHp: 4, defaultSkillIds: [jianxiong.id, hujia.id] },
];
