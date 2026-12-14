import type { SkillDefinition } from '../model.ts';
import { extraSha } from './extra-sha.ts';
import { responseConversions, targetOptions } from '../engine/queries.ts';
import type { Battle } from '../model.ts';
import { usableHandCards } from '../engine/zones.ts';

export const fangtianSkill: SkillDefinition = {
  id: 'standard-fangtian', label: '方天画戟',
  modifiers: {
    targets(rule, query, owner, battle) {
      if (query.playerId !== owner.ownerId || query.definitionId !== 'standard-sha') return { ...rule };
      const player = battle.seats.find(seat => seat.id === owner.ownerId)!;
      const materials = query.materialIds ?? (query.cardId ? [query.cardId] : []);
      const lastHand = player.hand.length > 0 && player.hand.every(card => materials.includes(card.id));
      return { ...rule, maxDistance: 4, max: rule.max + (lastHand ? 2 : 0) };
    },
  },
};

export const zhugeSkill: SkillDefinition = {
  id: 'standard-zhuge', label: '诸葛连弩', audioVariants: 1,
  hooks: [{ on: 'use-card', timing: 'before', scope: 'source', audioGroup: 'extra-sha', when: extraSha, run: () => ({}) }],
  modifiers: {
    useLimit(limit, query, owner) {
      return query.playerId === owner.ownerId && query.usageKey === 'attack' ? Number.MAX_SAFE_INTEGER : limit;
    },
  },
};


/** 坐骑修正所有受距离限制的目标查询。 */
export const mountSkills: SkillDefinition[] = [
  ...['jueying', 'dilu', 'zhuahuang'].map(id => ({ id: `standard-${id}`, label: id,
    modifiers: { distance: (distance: number, query: import('../model.ts').Query, owner: import('../model.ts').SkillRef) =>
      query.targetId === owner.ownerId && query.playerId !== owner.ownerId ? distance + 1 : distance } })),
  ...['chitu', 'dawan', 'zixin'].map(id => ({ id: `standard-${id}`, label: id,
    modifiers: { distance: (distance: number, query: import('../model.ts').Query, owner: import('../model.ts').SkillRef) =>
      query.playerId === owner.ownerId && query.targetId !== owner.ownerId ? distance - 1 : distance } })),
];


export const qilinSkill: SkillDefinition = {
  id: 'standard-qilin', label: '麒麟弓',
  modifiers: { targets: (rule, query, owner) => query.playerId === owner.ownerId && query.definitionId === 'standard-sha' ? { ...rule, maxDistance: 5 } : { ...rule } },
  hooks: [{ on: 'damage', timing: 'after', scope: 'source', optional: true,
    when(event, _owner, battle) {
      if (event.type !== 'damage' || event.chained || event.label !== '杀' || event.amount <= 0) return false;
      const target = battle.seats.find(seat => seat.id === event.targetId);
      return !!target && !target.eliminated && !!(target.equipment.accessory1 || target.equipment.accessory2);
    },
    run(event, owner) { return event.type === 'damage' ? { effects: [{ type: 'choose-zone-card', sourceId: owner.ownerId, targetId: event.targetId, destination: 'discard', zones: ['equipment'], equipmentSlots: ['accessory1', 'accessory2'] }] } : {}; },
  }],
};


export const hanbingSkill: SkillDefinition = {
  id: 'standard-hanbing', label: '寒冰剑',
  modifiers: { targets: (rule, query, owner) => query.playerId === owner.ownerId && query.definitionId === 'standard-sha' ? { ...rule, maxDistance: 2 } : { ...rule } },
  hooks: [{ on: 'damage', timing: 'before', scope: 'source', optional: true,
    when(event, _owner, battle) {
      if (event.type !== 'damage' || event.chained || event.label !== '杀' || event.amount <= 0) return false;
      const target = battle.seats.find(seat => seat.id === event.targetId);
      return !!target && !target.eliminated && (target.hand.length > 0 || Object.values(target.equipment).some(Boolean));
    },
    run(event, owner) {
      if (event.type !== 'damage') return {};
      const select = { type: 'choose-zone-card' as const, sourceId: owner.ownerId, targetId: event.targetId,
        destination: 'discard' as const, zones: ['hand', 'equipment'] as const };
      return { cancel: true, effects: [select, select] };
    },
  }],
};


/** 未定义性别的角色不满足异性条件。 */
export const cixiongSkill: SkillDefinition = {
  id: 'standard-cixiong', label: '雌雄双股剑',
  modifiers: { targets: (rule, query, owner) => query.playerId === owner.ownerId && query.definitionId === 'standard-sha' ? { ...rule, maxDistance: 2 } : { ...rule } },
  hooks: [{ on: 'card-target', timing: 'before', scope: 'source', optional: true,
    when(event, _owner, battle, registry) {
      if (event.type !== 'card-target' || event.card.definitionId !== 'standard-sha') return false;
      const source = battle.seats.find(seat => seat.id === event.sourceId);
      const target = battle.seats.find(seat => seat.id === event.targetId);
      if (!source || !target || target.eliminated) return false;
      const a = registry.heroes.get(source.heroId)?.gender, b = registry.heroes.get(target.heroId)?.gender;
      return !!a && !!b && a !== b;
    },
    run(event, owner) { return event.type === 'card-target' ? { effects: [{ type: 'discard-hand-or-draw', sourceId: owner.ownerId, targetId: event.targetId }] } : {}; },
  }],
};


/** 多张实体手牌作为一张逻辑杀使用，保留材料供伤害后的技能使用。 */
export const zhangbaSkill: SkillDefinition = {
  id: 'standard-zhangba', label: '丈八蛇矛',
  responseAsCard: { window: 'sha', definitionId: 'standard-sha', materials: { count: 2 } },
  modifiers: { targets: (rule, query, owner) => query.playerId === owner.ownerId && query.definitionId === 'standard-sha' ? { ...rule, maxDistance: 3 } : { ...rule } },
  active: { asCard: 'standard-sha', unlimited: true, materials: { count: 2 }, targets: { relation: 'opponent', min: 1, max: 1 } },
};


/** 追击沿用目标合法性，但不受距离与出杀次数限制。 */
export const qinglongSkill: SkillDefinition = {
  id: 'standard-qinglong', label: '青龙偃月刀',
  modifiers: { targets: (rule, query, owner) => query.playerId === owner.ownerId && query.definitionId === 'standard-sha' ? { ...rule, maxDistance: 3 } : { ...rule } },
  hooks: [{ on: 'slash-dodged', timing: 'after', scope: 'source', optional: true,
    when(event, owner, state, registry) {
      if (event.type !== 'slash-dodged') return false;
      const battle = state as Battle;
      const actor = battle.seats.find(seat => seat.id === owner.ownerId);
      const target = battle.seats.find(seat => seat.id === event.targetId);
      const sha = registry.cards.get('standard-sha');
      if (!actor || actor.eliminated || !target || target.eliminated || !sha || sha.category !== 'attack') return false;
      if (!targetOptions(battle, registry, { playerId: actor.id, definitionId: sha.id, category: 'attack', ignoreDistance: true }, sha.targets).ids.includes(target.id)) return false;
      return usableHandCards(battle, actor).some(card => card.definition === sha.id) || responseConversions(battle, registry, actor, 'sha', target.id, true).length > 0;
    },
    run(event, owner) { return event.type === 'slash-dodged' ? { effects: [{ type: 'choose-followup-attack', sourceId: owner.ownerId, targetId: event.targetId }] } : {}; },
  }],
};

export const guanshiSkill: SkillDefinition = {
  id: 'standard-guanshi', label: '贯石斧',
  modifiers: { targets: (rule, query, owner) => query.playerId === owner.ownerId && query.definitionId === 'standard-sha' ? { ...rule, maxDistance: 3 } : { ...rule } },
  hooks: [{ on: 'slash-dodged', timing: 'after', scope: 'source', optional: true,
    when(event, owner, battle) {
      if (event.type !== 'slash-dodged') return false;
      const actor = battle.seats.find(seat => seat.id === owner.ownerId);
      const target = battle.seats.find(seat => seat.id === event.targetId);
      return !!actor && !actor.eliminated && !!target && !target.eliminated &&
        [...actor.hand, ...Object.values(actor.equipment).filter(card => card !== null)].filter(card => card.id !== owner.instance.source.id).length >= 2;
    },
    run(event, owner) { return event.type === 'slash-dodged' ? { effects: [{ type: 'choose-damage-cost', sourceId: owner.ownerId,
      targetId: event.targetId, damage: event.damage, excludeCardIds: [owner.instance.source.id] }] } : {}; },
  }],
};
