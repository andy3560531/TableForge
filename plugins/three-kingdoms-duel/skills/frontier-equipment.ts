import type { SkillDefinition } from '../model.ts';

export const frontierBladeBonus: SkillDefinition = {
  id: 'frontier-blade-bonus',
  label: '边锻刀',
  hooks: [{
    on: 'attack', timing: 'before', scope: 'source',
    run: () => ({ amountDelta: 1 }),
  }],
};

export const rivetedShieldAbsorb: SkillDefinition = {
  id: 'riveted-shield-absorb',
  label: '铆甲盾',
  hooks: [{
    on: 'damage', timing: 'before', scope: 'target', priority: -100,
    when: (event, owner) => event.type === 'damage' && event.amount > 0 && owner.instance.source.kind === 'equipment',
    run: (_, owner) => ({
      amountDelta: -1,
      effects: [{ type: 'move', cardId: owner.instance.source.id, to: { kind: 'discard' }, reason: 'equipment-spent' }],
    }),
  }],
};
