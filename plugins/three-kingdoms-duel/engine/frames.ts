import { getCard } from '../cards/index.ts';
import type { Battle, Card, CardLoss, Choice, Damage, Frame, HistoryEntry, Registry, RuleEvent, SkillCause } from '../model.ts';
import { moveCard } from './zones.ts';

export function describeCard(card: Card, registry: Registry, label = getCard(card.definition, registry.cards).label) {
  const suits: Record<string, string> = { heart: '♥', diamond: '♦', spade: '♠', club: '♣' };
  const ranks: Record<number, string> = { 1: 'A', 11: 'J', 12: 'Q', 13: 'K' };
  const face = card.suit && card.rank !== undefined ? `「${suits[card.suit] ?? card.suit}${ranks[card.rank] ?? card.rank}」` : '';
  return face + label;
}

export function findPublicCard(battle: Battle, ids: readonly string[] | undefined) {
  if (!ids?.length) return undefined;
  return [...battle.processing, ...battle.discard, ...Object.values(battle.publicPiles ?? {}).flatMap(pile => pile.cards), ...battle.seats.flatMap(seat => [
    ...seat.judgments.map(entry => entry.card), ...Object.values(seat.equipment).filter((card): card is Card => !!card),
  ])].find(card => ids.includes(card.id));
}

export function enqueueEvents(battle: Battle, events: readonly RuleEvent[], parentId: string | null = null, cause?: SkillCause, logGroup?: string) {
  const parent = parentId ? battle.frames.findLast(frame => frame.kind === 'event' && frame.id === parentId) : undefined;
  // Some continuations enqueue children after their parent frame has finished.
  const inherited = cause ?? (parent?.kind === 'event' ? parent.skillCause
    : parentId ? battle.history.findLast(entry => entry.eventId === parentId)?.skillCause : undefined);
  const inheritedLogGroup = logGroup ?? (parent?.kind === 'event' ? parent.skillLogGroup : undefined);
  // 连续的移动效果属于同一批：先完成所有移动，再统一触发各角色的失牌技能。
  // 栈帧均可序列化，以便选择、断线恢复时保留尚未结算的失牌信息。
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index];
    let lossBatchId: string | undefined;
    if (event.type === 'move') {
      let first = index;
      while (first > 0 && events[first - 1].type === 'move') first--;
      lossBatchId = 'loss-batch-' + battle.nextId++;
      battle.frames.push({ kind: 'card-loss-batch', id: lossBatchId, parentId, losses: [] });
      for (; index >= first; index--) {
        battle.frames.push({ kind: 'event', id: 'event-' + battle.nextId++, parentId,
          event: events[index], step: 'before', cancelled: false, lossBatchId,
          ...(inherited ? { skillCause: inherited } : {}), ...(inheritedLogGroup ? { skillLogGroup: inheritedLogGroup } : {}) });
      }
      index++;
      continue;
    }
    battle.frames.push({
      kind: 'event', id: 'event-' + battle.nextId++, parentId,
      event: event.type === 'damage' ? { ...event, nature: event.nature ?? 'normal' } : event,
      step: 'before', cancelled: false, ...(inherited ? { skillCause: inherited } : {}),
      ...(inheritedLogGroup ? { skillLogGroup: inheritedLogGroup } : {}),
    });
  }
}

export function enqueueCardLosses(battle: Battle, losses: readonly CardLoss[], parentId: string | null = null) {
  enqueueEvents(battle, losses.map(loss => ({ type: 'cards-lost', ...loss })), parentId);
}

/** 一次闪避成功只满足一个响应名额，全部满足后才视为杀被闪避。 */
export function continueAttackResponse(battle: Battle, damage: Damage, remaining: number, eventId: string, attackEventId?: string) {
  const parentId = attackEventId ?? eventId;
  if (remaining > 1) enqueueEvents(battle, [{ type: 'attack-response', targetId: damage.targetId,
    damage, remaining: remaining - 1, ...(attackEventId ? { attackEventId } : {}), ...(damage.ignoreArmor ? { ignoreArmor: true } : {}) }], parentId);
  else if (damage.label === '杀' && damage.sourceId) enqueueEvents(battle,
    [{ type: 'slash-dodged', sourceId: damage.sourceId, targetId: damage.targetId, damage }], parentId);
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
