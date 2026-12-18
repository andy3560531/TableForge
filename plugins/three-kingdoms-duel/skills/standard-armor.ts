import type { SkillDefinition } from '../model.ts';

export const baguaSkill: SkillDefinition = {
  id: 'standard-bagua', label: '八卦阵',
  responseJudgment: { window: 'attack', definitionId: 'standard-shan', ruleId: 'standard-bagua' },
  hooks: [{ on: 'attack-response', timing: 'before', scope: 'target', optional: true,
    when: event => event.type === 'attack-response' && event.damage.amount > 0,
    run: (_, owner) => ({ effects: [{ type: 'judge', targetId: owner.ownerId, ruleId: 'standard-bagua' }] }),
  }, { on: 'respond-or-damage', timing: 'before', scope: 'target', optional: true,
    when: event => event.type === 'respond-or-damage' && event.window === 'attack' && event.amount > 0,
    run: (_, owner) => ({ effects: [{ type: 'judge', targetId: owner.ownerId, ruleId: 'standard-bagua' }] }),
  }],
};
export const qinggangSkill: SkillDefinition = {
  id: 'standard-qinggang', label: '青釭剑',
  modifiers: { targets(rule, query, owner) {
    return query.playerId === owner.ownerId && query.definitionId === 'standard-sha' ? { ...rule, maxDistance: 2 } : { ...rule };
  } },
  hooks: [{ on: 'attack', timing: 'before', scope: 'source', priority: 100,
    when: event => event.type === 'attack' && event.label === '杀', run: () => ({ ignoreArmor: true }),
  }],
};


export const renwangSkill: SkillDefinition = {
  id: 'standard-renwang', label: '仁王盾',
  hooks: [{ on: 'attack', timing: 'before', scope: 'target',
    when(event, _owner, battle) {
      if (event.type !== 'attack' || event.label !== '杀' || !event.originMaterialIds?.length) return false;
      if (event.originSuits?.length === event.originMaterialIds.length)
        return event.originSuits.every(suit => suit === 'spade' || suit === 'club');
      const materials = event.originMaterialIds.map(id => battle.processing.find(card => card.id === id));
      return materials.every(card => card && (card.suit === 'spade' || card.suit === 'club'));
    },
    run: () => ({ cancel: true }),
  }],
};
