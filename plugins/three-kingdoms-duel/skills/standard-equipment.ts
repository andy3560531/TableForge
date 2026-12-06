import type { SkillDefinition } from '../model.ts';
import { extraSha } from './extra-sha.ts';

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
