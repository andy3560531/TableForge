import type { Battle, Choice, Frame, HistoryEntry, RuleEvent } from '../model.ts';
import { moveCard } from './zones.ts';

export function enqueueEvents(battle: Battle, events: readonly RuleEvent[], parentId: string | null = null) {
  // The rightmost entry runs first, so sibling effects are pushed in reverse.
  for (let index = events.length - 1; index >= 0; index--) {
    battle.frames.push({
      kind: 'event', id: 'event-' + battle.nextId++, parentId, event: events[index],
      step: 'before', cancelled: false,
    });
  }
}

export function ask(
  battle: Battle, choice: Omit<Choice, 'id'>, resume: Extract<Frame, { kind: 'choice' }>['resume'],
) {
  battle.frames.push({ kind: 'choice', choice: { ...choice, id: 'choice-' + battle.nextId++ }, selection: null, resume });
}

export function record(battle: Battle, entry: Omit<HistoryEntry, 'turn'>) {
  battle.history.push({ turn: battle.turn, ...entry });
}

export function clearMaterials(battle: Battle, cardIds: string[], eventId: string) {
  const remaining = cardIds.filter(id => battle.processing.some(card => card.id === id));
  if (!remaining.length) return;
  for (const id of remaining) moveCard(battle, id, { kind: 'discard' });
  record(battle, { type: 'materials-discarded', eventId, cardIds: remaining });
}

export function playWindow(battle: Battle, playerId: string) {
  const top = battle.frames.at(-1);
  return !battle.result && top?.kind === 'play' && top.playerId === playerId &&
    battle.seats.some(seat => seat.id === playerId && !seat.eliminated);
}
