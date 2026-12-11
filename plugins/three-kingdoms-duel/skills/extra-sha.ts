import type { ReadonlyBattle, ReadonlyEvent, SkillRef } from '../model.ts';

export function extraSha(event: ReadonlyEvent, owner: SkillRef, battle: ReadonlyBattle) {
  return event.type === 'use-card' && !event.ignoreUsage && event.card.definitionId === 'standard-sha' &&
    event.sourceId === owner.ownerId && battle.activeId === owner.ownerId && battle.phase === 'play' &&
    battle.shaUseTurn === battle.turn && (battle.shaUseCount ?? 0) >= 1;
}
