import { getCard } from '../cards/index.ts';
import { log } from '../model.ts';
import type { Battle, EventFrame, Frame, HookRef, ModeDefinition, Registry, ResponseContinuation, Result, Selection, Timing } from '../model.ts';
import { resolveEvent } from './effects.ts';
import { ask, clearMaterials, enqueueEvents, record } from './frames.ts';
import { responseCards } from './queries.ts';
import { applicableHook, collectHooks, seatOrder } from './skills.ts';
import { moveCard, seatOf } from './zones.ts';

export function waitingChoice(battle: Battle) {
  const frame = battle.frames.at(-1);
  return frame?.kind === 'choice' && frame.selection === null ? frame : null;
}

export function parentEvent(battle: Battle, id?: string) {
  return battle.frames.findLast((frame): frame is EventFrame => frame.kind === 'event' && (!id || frame.id === id));
}

function queueHooks(battle: Battle, registry: Registry, frame: EventFrame, timing: Timing) {
  const remaining = collectHooks(battle, registry, frame.event, timing);
  if (remaining.length) battle.frames.push({ kind: 'hooks', eventId: frame.id, remaining });
}

function useHook(battle: Battle, registry: Registry, frame: EventFrame, ref: HookRef) {
  const hook = applicableHook(battle, registry, frame.event, ref);
  if (!hook || frame.cancelled) return;
  const outcome = hook.run(frame.event, ref, battle);
  if (hook.timing === 'before') {
    if (outcome.cancel) frame.cancelled = true;
    if (outcome.amountDelta !== undefined && 'amount' in frame.event) {
      const value = frame.event.amount + outcome.amountDelta;
      if (!Number.isSafeInteger(value)) throw new Error('效果数值无效');
      frame.event = { ...frame.event, amount: Math.max(0, value) };
    }
  }
  record(battle, { type: 'skill-triggered', eventId: frame.id, ids: [ref.ownerId, ref.instance.id] });
  if (outcome.effects) enqueueEvents(battle, outcome.effects, frame.id);
}

function settleChoice(battle: Battle, registry: Registry, frame: Extract<Frame, { kind: 'choice' }>) {
  const { choice, resume, selection } = frame;
  if (!selection) throw new Error('缺少选择结果');
  const selected = selection.kind === 'card' ? selection.cardId : null;
  const { eventId } = choice;
  record(battle, { type: 'choice-made', eventId, ids: [choice.playerId, choice.kind], visibleTo: choice.playerId });
  if (resume.kind === 'trigger') {
    if (selection.kind === 'accept') useHook(battle, registry, parentEvent(battle, eventId)!, resume.hook);
  } else if (resume.kind === 'discard') {
    enqueueEvents(battle, [
      { type: 'move', cardId: selected!, to: { kind: 'discard' }, reason: 'discard' },
      { type: 'discard-excess', targetId: resume.targetId },
    ], eventId);
  } else if (selected) {
    const response = moveCard(battle, selected, { kind: 'processing' });
    const definition = getCard(response.definition, registry.cards);
    if (definition.category !== 'response') throw new Error('请选择响应牌');
    enqueueEvents(battle, [{
      type: 'respond', playerId: choice.playerId, cardId: selected, definitionId: definition.id,
      targetId: resume.kind === 'attack' ? resume.damage.targetId : resume.targetId,
      amount: definition.amount, continuation: resume,
    }], eventId);
  } else {
    continueResponse(battle, resume, 0, eventId);
  }
}

function continueResponse(battle: Battle, resume: ResponseContinuation, amount: number, eventId: string) {
  if (resume.kind === 'attack') {
    enqueueEvents(battle, [{ ...resume.damage, amount: Math.max(0, resume.damage.amount - amount) }], eventId);
  } else if (amount > 0) {
    enqueueEvents(battle, [{ type: 'heal', targetId: resume.targetId, amount }], eventId);
  }
}

export function answer(battle: Battle, playerId: string, choiceId: unknown, selection: Selection) {
  const frame = waitingChoice(battle);
  if (!frame || frame.choice.id !== choiceId) throw new Error('选择已变化，请重试');
  const { choice } = frame;
  if (choice.playerId !== playerId) throw new Error('等待被攻击者或当前玩家完成选择');
  const valid = selection.kind === 'pass' ? choice.canPass
    : selection.kind === 'accept' ? choice.kind === 'trigger'
      : choice.cardIds.includes(selection.cardId);
  if (!valid) throw new Error(choice.kind === 'respond' || choice.kind === 'rescue' ? '请选择响应牌' : '所选操作无效');
  frame.selection = selection;
}

function finishBattle(battle: Battle, result: Result, eventId: string) {
  battle.result = result;
  clearMaterials(battle, battle.processing.map(card => card.id), eventId);
  battle.frames = [];
  record(battle, { type: 'match-ended', eventId, ids: result.winnerIds });
  log(battle, result.winnerIds.length
    ? result.winnerIds.map(id => seatOf(battle, id).nickname).join('、') + ' 获胜。' : '本局平局。');
}

function advanceTurn(battle: Battle, mode: ModeDefinition) {
  const next = mode.nextPlayer
    ? mode.nextPlayer(battle)
    : seatOrder(battle).slice(1).find(seat => !seat.eliminated)?.id ??
      battle.seats.find(seat => !seat.eliminated)?.id;
  if (next == null) {
    finishBattle(battle, mode.result(battle) ?? { winnerIds: [], reason: 'no-active-player' }, 'turn-' + battle.turn);
    return;
  }
  const player = seatOf(battle, next);
  if (player.eliminated) throw new Error('模式指定的行动玩家已退场');
  battle.activeId = next;
  battle.turn++;
  battle.usage = {};
  battle.impact = null;
  battle.impactSeq = null;
  for (const seat of battle.seats) {
    seat.skills = seat.skills.filter(skill => (skill.expiresAfterTurn ?? Infinity) >= battle.turn);
  }
  log(battle, player.nickname + ' 开始回合。');
  battle.frames.push({ kind: 'turn', nextPhase: 0 });
}

function stepEvent(battle: Battle, mode: ModeDefinition, registry: Registry, frame: EventFrame) {
  switch (frame.step) {
    case 'before':
      frame.step = 'resolve';
      if (frame.event.type === 'phase' && frame.event.skipped) {
        frame.step = 'after';
        record(battle, { type: 'phase-skipped', eventId: frame.id, ids: [frame.event.playerId, frame.event.phase] });
      } else if (frame.event.type !== 'damage' || frame.event.amount > 0) {
        queueHooks(battle, registry, frame, 'before');
      }
      break;
    case 'resolve':
      frame.step = 'after';
      if (!frame.cancelled) resolveEvent(battle, mode, registry, frame);
      break;
    case 'after':
      frame.step = 'finish';
      if (!frame.cancelled) queueHooks(battle, registry, frame, 'after');
      break;
    case 'finish': {
      battle.frames.pop();
      const { event } = frame;
      if (event.type === 'use-card') clearMaterials(battle, event.card.materialIds, frame.id);
      if (event.type === 'use-skill') clearMaterials(battle, event.materialIds, frame.id);
      if (event.type === 'respond') clearMaterials(battle, [event.cardId], frame.id);
      record(battle, { type: frame.cancelled ? event.type + '-cancelled' : event.type, eventId: frame.id, parentId: frame.parentId });
      if (event.type === 'respond') {
        continueResponse(battle, event.continuation, frame.cancelled ? 0 : event.amount, frame.id);
      }
      if (event.type === 'death') {
        const result = mode.result(battle);
        if (result) finishBattle(battle, result, frame.id);
      }
      break;
    }
  }
}

export function drain(battle: Battle, mode: ModeDefinition, registry: Registry) {
  for (let work = 0; work < 10_000; work++) {
    const frame = battle.frames.at(-1);
    if (battle.result) return;
    if (frame?.kind === 'play' && seatOf(battle, frame.playerId).eliminated) {
      battle.frames.pop();
      continue;
    }
    if (!frame || frame.kind === 'play') {
      const result = mode.result(battle);
      if (result) finishBattle(battle, result, parentEvent(battle)?.id ?? 'turn-' + battle.turn);
      return;
    }

    switch (frame.kind) {
      case 'event':
        stepEvent(battle, mode, registry, frame);
        break;
      case 'turn': {
        const phase = mode.phases[frame.nextPhase++];
        if (phase && !seatOf(battle, battle.activeId).eliminated) {
          battle.phase = phase;
          const skip = battle.skipPhases.findIndex(entry => entry.playerId === battle.activeId && entry.phase === phase);
          if (skip >= 0) battle.skipPhases.splice(skip, 1);
          enqueueEvents(battle, [{ type: 'phase', playerId: battle.activeId, phase, skipped: skip >= 0 }]);
        } else {
          battle.frames.pop();
          advanceTurn(battle, mode);
        }
        break;
      }
      case 'hooks': {
        const event = parentEvent(battle, frame.eventId)!;
        const ref = frame.remaining.shift();
        if (!ref || event.cancelled) {
          battle.frames.pop();
          break;
        }
        const hook = applicableHook(battle, registry, event.event, ref);
        if (!hook) break;
        if (hook.optional) {
          ask(battle, {
            eventId: event.id, playerId: ref.ownerId, kind: 'trigger',
            text: '发动「' + registry.skills.get(ref.instance.id)!.label + '」？', cardIds: [], canPass: true,
          }, { kind: 'trigger', hook: ref });
        } else {
          useHook(battle, registry, event, ref);
        }
        break;
      }
      case 'rescue': {
        const target = seatOf(battle, frame.targetId);
        if (target.hp > 0 || target.eliminated) {
          battle.frames.pop();
          break;
        }
        const responder = frame.responders.shift();
        if (!responder) {
          battle.frames.pop();
          enqueueEvents(battle, [{ type: 'death', targetId: target.id }], frame.eventId);
          break;
        }
        const actor = seatOf(battle, responder);
        if (!actor.eliminated) {
          ask(battle, {
            eventId: frame.eventId, playerId: actor.id, kind: 'rescue',
            text: `救援 ${target.nickname}，或放弃响应`, cardIds: responseCards(registry, actor, 'rescue'), canPass: true,
          }, { kind: 'rescue', targetId: target.id });
        }
        break;
      }
      case 'choice':
        if (!frame.selection) return;
        battle.frames.pop();
        settleChoice(battle, registry, frame);
        break;
      case 'cleanup':
        battle.frames.pop();
        clearMaterials(battle, frame.cardIds, frame.eventId);
        break;
    }
  }
  throw new Error('规则事件超出单次结算上限');
}
