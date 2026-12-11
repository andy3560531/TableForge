import { getCard } from '../cards/index.ts';
import type { Battle, Card, Choice, Frame, HistoryEntry, Registry, RuleEvent, SkillCause } from '../model.ts';
import { moveCard } from './zones.ts';

export function describeCard(card: Card, registry: Registry, label = getCard(card.definition, registry.cards).label) {
  const suits: Record<string, string> = { heart: '♥', diamond: '♦', spade: '♠', club: '♣' };
  const ranks: Record<number, string> = { 1: 'A', 11: 'J', 12: 'Q', 13: 'K' };
  const face = card.suit && card.rank !== undefined ? `「${suits[card.suit] ?? card.suit}${ranks[card.rank] ?? card.rank}」` : '';
  return face + label;
}

export function findPublicCard(battle: Battle, ids: readonly string[] | undefined) {
  if (!ids?.length) return undefined;
  return [...battle.processing, ...battle.discard, ...battle.seats.flatMap(seat => [
    ...seat.judgments.map(entry => entry.card), ...Object.values(seat.equipment).filter((card): card is Card => !!card),
  ])].find(card => ids.includes(card.id));
}

export function enqueueEvents(battle: Battle, events: readonly RuleEvent[], parentId: string | null = null, cause?: SkillCause, logGroup?: string) {
  const parent = parentId ? battle.frames.findLast(frame => frame.kind === 'event' && frame.id === parentId) : undefined;
  // Some continuations enqueue children after their parent frame has finished.
  const inherited = cause ?? (parent?.kind === 'event' ? parent.skillCause
    : parentId ? battle.history.findLast(entry => entry.eventId === parentId)?.skillCause : undefined);
  const inheritedLogGroup = logGroup ?? (parent?.kind === 'event' ? parent.skillLogGroup : undefined);
  // The rightmost entry runs first, so sibling effects are pushed in reverse.
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index];
    battle.frames.push({
      kind: 'event', id: 'event-' + battle.nextId++, parentId,
      event: event.type === 'damage' ? { ...event, nature: event.nature ?? 'normal' } : event,
      step: 'before', cancelled: false, ...(inherited ? { skillCause: inherited } : {}),
      ...(inheritedLogGroup ? { skillLogGroup: inheritedLogGroup } : {}),
    });
  }
}

export function ask(
  battle: Battle, choice: Omit<Choice, 'id'>, resume: Extract<Frame, { kind: 'choice' }>['resume'],
) {
  const parent = battle.frames.findLast(frame => frame.kind === 'event' && frame.id === choice.eventId);
  if (parent?.kind === 'event' && parent.skillLogGroup) (battle.interruptedSkillLogs ??= {})[parent.skillLogGroup] = true;
  battle.frames.push({ kind: 'choice', choice: { ...choice, id: 'choice-' + battle.nextId++ }, selection: null, resume });
}

export function record(battle: Battle, entry: Omit<HistoryEntry, 'turn'>) {
  const frame = battle.frames.findLast(item => item.kind === 'event' && item.id === entry.eventId);
  const cause = entry.skillCause ?? (frame?.kind === 'event' ? frame.skillCause : undefined);
  battle.history.push({ turn: battle.turn, ...entry, ...(cause ? { skillCause: cause } : {}) });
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
