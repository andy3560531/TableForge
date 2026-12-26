import type { Battle, CardZone, EventFrame, RuleEvent, Seat } from '../model.ts';
import type { Contribution, Journal } from './model.ts';
import { observe } from '../identity-evidence.ts';

export function journal(battle: Battle): Journal {
  return battle.journal ??= { events: [], round: 1, first: battle.seats.findIndex(s => s.id === battle.activeId), gifts: {}, delayed: {} };
}

export function nextSeat(battle: Battle, next: Seat) {
  const log = journal(battle);
  const offset = (index: number) => (index - log.first + battle.seats.length) % battle.seats.length;
  if (offset(battle.seats.indexOf(next)) <= offset(battle.seats.findIndex(s => s.id === battle.activeId))) {
    log.round++;
    if (battle.identityEvidence) for (const player of Object.values(battle.identityEvidence.players)) player.gifts = 0;
  }
}

export function credit(battle: Battle, event: Contribution) {
  const log = journal(battle);
  log.events.push({ ...event, round: log.round });
  if (event.kind === 'protect' || event.kind === 'assist' || event.kind === 'cleanse' ||
      event.kind === 'strip' || event.kind === 'disarm') {
    observe(battle.identityEvidence, event.actor, event.target, event.kind);
  }
}

function parent(battle: Battle, frame: EventFrame) {
  return battle.frames.findLast((f): f is EventFrame => f.kind === 'event' && f.id === frame.parentId)?.event;
}

export function healthChange(battle: Battle, frame: EventFrame, target: Seat, before: number) {
  const event = frame.event;
  const after = target.hp;
  if (event.type === 'heal') {
    const origin = parent(battle, frame);
    const actor = event.healerId ?? (origin?.type === 'card-target' ? origin.sourceId : frame.skillCause?.ownerId);
    const rescue = battle.frames.findLast(f => f.kind === 'rescue' && f.targetId === target.id && !f.stabilized);
    if (after > before) credit(battle, { kind: 'heal', actor, target: target.id, before, after,
      rescueSource: rescue?.kind === 'rescue' ? rescue.sourceId : undefined });
    if (after > before && event.healerId && rescue && after > 0) {
      observe(battle.identityEvidence, event.healerId, target.id, 'rescue');
    } else if (after > before && (frame.skillCause?.skillId === 'standard-qingnang' || frame.skillCause?.skillId === 'standard-jieyin')) {
      observe(battle.identityEvidence, actor, target.id, 'heal');
    }
  } else if (event.type === 'damage' || event.type === 'lose-hp') {
    const actor = event.type === 'damage' ? event.sourceId : undefined;
    const damage = event.type === 'damage' ? event : undefined;
    const origin = damage?.originCard;
    const redirected = damage?.chained ? undefined : damage?.redirectedFrom ??
      (frame.skillCause?.skillId === 'wind-tianxiang' ? frame.skillCause.ownerId : undefined);
    const forced = !!(redirected || damage?.chained || origin?.definitionId === 'standard-nanman' ||
      origin?.definitionId === 'standard-wanjian' || (origin?.definitionId === 'standard-juedou' && origin.playerId !== actor) ||
      battle.frames.some(f => f.kind === 'event' && f.event.type === 'force-attack' && f.event.actorId === actor));
    if (after < before || frame.resisted) credit(battle, { kind: 'loss', actor, target: target.id, before, after,
      forced, resisted: frame.resisted, coveredFor: redirected, attack: origin?.useEventId });
    if (after < before && actor && actor === battle.activeId && !damage?.chained && !redirected) {
      if (origin?.definitionId === 'standard-nanman' || origin?.definitionId === 'standard-wanjian') {
        observe(battle.identityEvidence, actor, target.id, 'mass');
      } else if (!forced) {
        observe(battle.identityEvidence, actor, target.id, 'damage', before - after);
        if (before > 0 && after <= 0) observe(battle.identityEvidence, actor, target.id, 'dying');
      }
    }
  }
}

export function death(battle: Battle, target: string, actor?: string) {
  const last = battle.journal?.events.findLast(e => e.kind === 'loss' && e.target === target);
  credit(battle, { kind: 'death', actor, target, forced: last?.kind === 'loss' && last.actor === actor && last.forced });
}

export function useGift(battle: Battle, player: string, cards: readonly string[]) {
  const gifts = battle.journal?.gifts;
  if (!gifts) return;
  for (const card of cards) {
    const gift = gifts[card];
    if (gift?.target !== player) continue;
    credit(battle, { kind: 'gift', ...gift, card });
    delete gifts[card];
  }
}

export function cardMoved(battle: Battle, frame: EventFrame, from: CardZone | null) {
  const event = frame.event;
  if (!from || event.type !== 'move') return;
  const { cardId: card, to, zoneAction } = event;
  const origin = parent(battle, frame);
  if (to.kind === 'judgment' && origin?.type === 'card-target') journal(battle).delayed[card] = origin.sourceId;
  const giver = frame.skillCause?.ownerId;
  if (to.kind === 'hand' && giver && giver !== to.playerId && (from.kind === 'hand' || from.kind === 'private') &&
      from.playerId === giver && ['standard-rende', 'standard-yiji', 'wind-huangtian'].includes(frame.skillCause!.skillId)) {
    journal(battle).gifts[card] = { actor: giver, target: to.playerId };
    observe(battle.identityEvidence, giver, to.playerId, 'gift');
  }
  const actor = zoneAction?.actorId ?? (event.reason === 'borrowed-weapon' && to.kind === 'hand' ? to.playerId : undefined);
  if (!actor || !('playerId' in from) || actor === from.playerId) return;
  if (from.kind === 'judgment' || from.kind === 'equipment' || from.kind === 'hand') {
    credit(battle, { kind: from.kind === 'judgment' ? 'cleanse' : from.kind === 'equipment' ? 'disarm' : 'strip',
      actor, target: from.playerId, card });
  }
}

// Resolve the whole counter chain before crediting the final responder.
export function countered(battle: Battle, event: RuleEvent, actor?: string) {
  if (!actor) return;
  if (event.type === 'judge' && event.delayedCardId) {
    credit(battle, { kind: 'protect', actor, target: event.targetId });
  } else if (event.type === 'card-target') {
    const id = event.card.definitionId;
    if (['standard-wuzhong', 'standard-taoyuan', 'standard-wugu'].includes(id)) {
      credit(battle, { kind: 'counter', actor, target: event.targetId });
    } else if (['standard-guohe', 'standard-shunshou', 'standard-nanman', 'standard-wanjian', 'standard-juedou',
      'standard-jiedao', 'standard-lebu', 'extra-bingliang', 'extra-huogong'].includes(id)) {
      credit(battle, { kind: 'protect', actor, target: event.targetId });
    }
  }
}
