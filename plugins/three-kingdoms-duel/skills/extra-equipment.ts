import type { SkillDefinition } from '../model.ts';

export const hualiuSkill: SkillDefinition = {
  id: 'extra-hualiu', label: '骅骝',
  modifiers: { distance: (value, query, owner) => query.targetId === owner.ownerId && query.playerId !== owner.ownerId ? value + 1 : value },
};
export const gudingSkill: SkillDefinition = {
  id: 'extra-guding', label: '古锭刀',
  modifiers: { targets: (rule, query, owner) => query.playerId === owner.ownerId && query.definitionId === 'standard-sha' ? { ...rule, maxDistance: 2 } : { ...rule } },
  hooks: [{ on: 'damage', timing: 'before', scope: 'source', priority: 10,
    when: (event, _owner, state) => event.type === 'damage' && !event.chained && event.originCard?.definitionId === 'standard-sha' &&
      state.seats.some(seat => seat.id === event.targetId && seat.hand.length === 0),
    run: () => ({ amountDelta: 1 }),
  }],
};
export const zhuqueSkill: SkillDefinition = {
  id: 'extra-zhuque', label: '朱雀羽扇',
  modifiers: { targets: (rule, query, owner) => query.playerId === owner.ownerId && query.definitionId === 'standard-sha' ? { ...rule, maxDistance: 4 } : { ...rule } },
  hooks: [{ on: 'use-card', timing: 'before', scope: 'source', optional: true,
    when: event => event.type === 'use-card' && event.card.definitionId === 'standard-sha' && (!event.card.nature || event.card.nature === 'normal'),
    run: () => ({ cardNature: 'fire' }),
  }],
};
export const tengjiaSkill: SkillDefinition = {
  id: 'extra-tengjia', label: '藤甲',
  hooks: [{ on: 'attack', timing: 'before', scope: 'target',
    when: event => event.type === 'attack' && event.originCard?.definitionId === 'standard-sha' && (!event.nature || event.nature === 'normal'),
    run: () => ({ cancel: true }),
  }, { on: 'respond-or-damage', timing: 'before', scope: 'target',
    when: event => event.type === 'respond-or-damage' && ['standard-nanman', 'standard-wanjian'].includes(event.originCard?.definitionId ?? ''),
    run: () => ({ cancel: true }),
  }, { on: 'damage', timing: 'before', scope: 'target', priority: 0,
    when: event => event.type === 'damage' && event.nature === 'fire' && event.amount > 0,
    run: () => ({ amountDelta: 1 }),
  }],
};
export const baiyinSkill: SkillDefinition = {
  id: 'extra-baiyin', label: '白银狮子',
  hooks: [{ on: 'damage', timing: 'before', scope: 'target', priority: -100,
    when: event => event.type === 'damage' && event.amount > 1,
    run: () => ({ amountSet: 1 }),
  }, { on: 'cards-lost', timing: 'after', scope: 'target', activeOnLoss: true,
    when: (event, owner, state) => event.type === 'cards-lost' && event.equipmentCardIds.includes(owner.instance.source.id) &&
      state.seats.some(seat => seat.id === owner.ownerId && seat.hp < seat.maxHp),
    run: (_event, owner) => ({ effects: [{ type: 'heal', targetId: owner.ownerId, amount: 1 }] }),
  }],
};

export const muniuSkill: SkillDefinition = {
  id: 'extra-muniu', label: '木牛流马',
  active: { unlimited: true, targets: { relation: 'self', min: 0, max: 0 }, materials: { count: 1, retain: true },
    canUse: (owner, state) => owner.instance.source.kind === 'equipment' &&
      !state.usage[`turn-mark:${owner.ownerId}:attached:${owner.instance.source.id}`],
    use: (owner, _targets, materials) => [
      { type: 'store-on-equipment', sourceId: owner.ownerId, equipmentId: owner.instance.source.id, cardId: materials[0] },
      { type: 'offer-equipment-transfer', sourceId: owner.ownerId, equipmentId: owner.instance.source.id },
    ],
  },
};

export const extraEquipmentSkills = [hualiuSkill, gudingSkill, zhuqueSkill, tengjiaSkill, baiyinSkill, muniuSkill] as const;
