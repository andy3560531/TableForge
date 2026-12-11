import { getCard } from '../cards/index.ts';
import { log, logPlayers } from '../model.ts';
import type { Battle, EventFrame, Frame, HookRef, ModeDefinition, Registry, ResponseContinuation, Result, Selection, SkillCause, Timing } from '../model.ts';
import { resolveEvent } from './effects.ts';
import { ask, clearMaterials, describeCard, enqueueEvents, findPublicCard, record } from './frames.ts';
import { responseCards, responseConversions, targetOptions } from './queries.ts';
import { recordSkillAdjustment } from './skill-results.ts';
import { applicableHook, collectHooks, sameSkill, seatOrder, skillsInPlay } from './skills.ts';
import { cardZoneOf, moveCard, seatOf } from './zones.ts';
import { departJudgmentPresentation, endJudgmentPresentation, pendingJudgmentStage, startJudgmentPresentation } from './judgment-presentation.ts';
import { skillVoice } from './skill-voice.ts';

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

function counterContext(battle: Battle, registry: Registry, frame: Extract<Frame, { kind: 'counter' }>) {
  const target = seatOf(battle, frame.targetId).nickname;
  const origin = parentEvent(battle, frame.eventId)?.event;
  let description = `对 ${target} 的锦囊效果`;
  if (origin?.type === 'card-target') {
    const label = getCard(origin.card.definitionId, registry.cards).label;
    const card = findPublicCard(battle, origin.card.materialIds);
    description = `${seatOf(battle, origin.sourceId).nickname} 使用的${card ? describeCard(card, registry, label) : `「${label}」`}（目标：${target}）`;
  } else if (origin?.type === 'judge' && origin.delayedCardId) {
    const card = seatOf(battle, origin.targetId).judgments.find(entry => entry.card.id === origin.delayedCardId)?.card;
    if (card) description = `${target} 判定区的${describeCard(card, registry)}`;
  }
  const previous = frame.lastResponseId && battle.history.findLast(entry => entry.type === 'responded' && entry.eventId === frame.lastResponseId);
  if (previous && previous.ids?.[0]) {
    const card = findPublicCard(battle, previous.cardIds);
    const name = card ? describeCard(card, registry) : '「无懈可击」';
    return `${seatOf(battle, previous.ids[0]).nickname} 打出的${name}（针对${description}）`;
  }
  return description;
}

function useHook(battle: Battle, registry: Registry, frame: EventFrame, ref: HookRef) {
  const hook = applicableHook(battle, registry, frame.event, ref);
  if (!hook || frame.cancelled) return;
  if (frame.skillLogGroup) (battle.interruptedSkillLogs ??= {})[frame.skillLogGroup] = true;
  const outcome = hook.run(frame.event, ref, battle);
  const amountBefore = 'amount' in frame.event ? frame.event.amount : undefined;
  const armorWasIgnored = frame.event.type === 'attack' && frame.event.ignoreArmor === true;
  if (hook.timing === 'before') {
    if (outcome.cancel) frame.cancelled = true;
    if (outcome.ignoreArmor && frame.event.type === 'attack') frame.event.ignoreArmor = true;
    if (outcome.amountDelta !== undefined && 'amount' in frame.event) {
      const value = frame.event.amount + outcome.amountDelta;
      if (!Number.isSafeInteger(value)) throw new Error('效果数值无效');
      frame.event = { ...frame.event, amount: Math.max(0, value) };
    }
  }
  record(battle, { type: 'skill-triggered', eventId: frame.id, ids: [ref.ownerId, ref.instance.id] });
  if (!hook.audioGroup || !frame.audioGroups?.includes(hook.audioGroup)) {
    if (skillVoice(battle, registry, ref.instance.id) && hook.audioGroup) (frame.audioGroups ??= []).push(hook.audioGroup);
  }
  const logGroup = 'skill-log-' + battle.nextId++;
  if (ref.instance.source.kind !== 'equipment') {
    (battle.skillLogStarts ??= {})[logGroup] = battle.log.length;
    (battle.skillLogEntries ??= {})[battle.log.length] = logGroup;
    logPlayers(battle, [{ playerId: ref.ownerId }, ` 发动「${registry.skills.get(ref.instance.id)!.label}」。`]);
  }
  const cause = { ownerId: ref.ownerId, skillId: ref.instance.id, source: { ...ref.instance.source } };
  const amountAfter = 'amount' in frame.event ? frame.event.amount : undefined;
  if (outcome.cancel || outcome.ignoreArmor || amountBefore !== amountAfter) (battle.interruptedSkillLogs ??= {})[logGroup] = true;
  recordSkillAdjustment(battle, frame, cause, {
    eventType: frame.event.type,
    ...('targetId' in frame.event ? { targetId: frame.event.targetId } : {}),
    ...(hook.timing === 'before' && amountBefore !== undefined && amountAfter !== amountBefore ? { amountBefore, amountAfter } : {}),
    ...(hook.timing === 'before' && outcome.cancel ? { cancelled: true } : {}),
    ...(hook.timing === 'before' && frame.event.type === 'attack' && !armorWasIgnored && frame.event.ignoreArmor ? { armorIgnored: true } : {}),
  });
  if (outcome.effects) enqueueEvents(battle, outcome.effects, frame.id, cause, logGroup);
}

function offerAssistHand(battle: Battle, registry: Registry, assistFrame: Extract<Frame, { kind: 'assist' }>, helperId: string) {
  const seat = seatOf(battle, helperId);
  const assist = registry.skills.get(assistFrame.skillId)?.responseAssist;
  const cards = seat.eliminated ? [] : responseCards(registry, seat, 'attack').filter(id => {
    const card = seat.hand.find(item => item.id === id)!;
    return assist?.cardAllowed?.(card.definition) ?? true;
  });
  if (!cards.length) return;
  ask(battle, { eventId: assistFrame.eventId, playerId: helperId, kind: 'respond',
    text: '是否打出闪，代其他角色响应？', cardIds: cards, canPass: true,
    wait: { action: '其他玩家响应', ownTitle: '请决定是否代为响应' },
  }, { kind: 'assist-response', original: assistFrame.original });
}

function settleChoice(battle: Battle, registry: Registry, frame: Extract<Frame, { kind: 'choice' }>) {
  const { choice, selection } = frame;
  let { resume } = frame;
  let responseCause: SkillCause | undefined;
  if (!selection) throw new Error('缺少选择结果');
  const selected = selection.kind === 'card' ? selection.cardId : null;
  const { eventId } = choice;
  record(battle, { type: 'choice-made', eventId, ids: [choice.playerId, choice.kind], visibleTo: choice.playerId });
  if (selection.kind === 'conversion') {
    const actor = seatOf(battle, choice.playerId);
    const offered = choice.conversions?.find(option => option.skillId === selection.skillId);
    const targetId = resume.kind === 'force-attack' || resume.kind === 'followup-attack' ? resume.targetId : undefined;
    const live = responseConversions(battle, registry, actor, 'sha', targetId, resume.kind === 'followup-attack').find(option => option.skillId === selection.skillId);
    if (!offered || !live || offered.definitionId !== live.definitionId ||
        selection.materialIds.length !== live.materialCount || new Set(selection.materialIds).size !== selection.materialIds.length ||
        selection.materialIds.some(id => !live.materialIds.includes(id) || !offered.materialIds.includes(id))) throw new Error('响应技能或材料已失效');
    const definition = getCard(live.definitionId, registry.cards);
    if (resume.kind === 'force-attack' || resume.kind === 'followup-attack') {
      if (definition.category !== 'attack' && definition.category !== 'tactic') throw new Error('请选择有效的杀');
      const legal = targetOptions(battle, registry, { playerId: actor.id, definitionId: definition.id, category: definition.category, materialIds: selection.materialIds, ignoreDistance: resume.kind === 'followup-attack' }, definition.targets);
      if (!legal.ids.includes(resume.targetId)) throw new Error('目标已失效');
    } else if (resume.kind !== 'duel' && resume.kind !== 'respond-or-damage') {
      throw new Error('当前不能使用该响应技能');
    }
    const response = definition.category === 'response' ? definition : definition.category !== 'equipment' ? definition.response : undefined;
    if (!response || response.window !== 'sha') throw new Error('请选择有效的杀');
    for (const id of selection.materialIds) moveCard(battle, id, { kind: 'processing' });
    const cause = { ownerId: actor.id, skillId: live.skillId, source: { ...live.owner.instance.source } };
    if (resume.kind === 'force-attack' || resume.kind === 'followup-attack') {
      enqueueEvents(battle, [{ type: 'use-card', sourceId: actor.id,
        card: { definitionId: live.definitionId, materialIds: [...selection.materialIds], skillId: live.skillId }, targetIds: [resume.targetId], ...(resume.kind === 'followup-attack' ? { ignoreUsage: true } : {}) }], eventId, cause);
    } else {
      enqueueEvents(battle, [{ type: 'respond', playerId: actor.id, targetId: resume.kind === 'duel' ? resume.targetId : resume.damage.targetId,
        cardId: selection.materialIds[0], materialIds: [...selection.materialIds], skillId: live.skillId,
        definitionId: live.definitionId, amount: response.amount, continuation: resume }], eventId, cause);
    }
    return;
  }
  if (resume.kind === 'ask-assist') {
    if (selection.kind === 'accept') {
      record(battle, { type: 'skill-triggered', eventId, ids: [resume.owner.ownerId, resume.owner.instance.id] });
      skillVoice(battle, registry, resume.owner.instance.id);
      if (resume.owner.instance.source.kind !== 'equipment') logPlayers(battle, [{ playerId: resume.owner.ownerId }, ` 发动「${registry.skills.get(resume.owner.instance.id)!.label}」。`]);
      battle.frames.push({ kind: 'assist', eventId, playerIds: resume.playerIds, skillId: resume.owner.instance.id,
        skillCause: { ownerId: resume.owner.ownerId, skillId: resume.owner.instance.id, source: { ...resume.owner.instance.source } }, original: resume.original });
    } else continueResponse(battle, resume.original, 0, eventId);
    return;
  }
  if (resume.kind === 'assist-judgment-offer') {
    const skill = resume.skill;
    const assist = battle.frames.findLast(item => item.kind === 'assist' && item.eventId === eventId);
    if (assist?.kind !== 'assist') throw new Error('协助响应已失效');
    const definition = registry.skills.get(skill.instance.id)?.responseJudgment;
    const stillActive = skillsInPlay(battle, registry).some(ref => ref.ownerId === skill.ownerId && sameSkill(ref.instance, skill.instance));
    if (selection.kind === 'accept' && definition && stillActive) {
      record(battle, { type: 'skill-triggered', eventId, ids: [skill.ownerId, skill.instance.id] });
      skillVoice(battle, registry, skill.instance.id);
      logPlayers(battle, [{ playerId: skill.ownerId }, ` 发动「${registry.skills.get(skill.instance.id)!.label}」，为其他角色判定。`]);
      battle.frames.push({ kind: 'assist-judgment', eventId, helperId: skill.ownerId, skill, success: false });
      enqueueEvents(battle, [{ type: 'judge', targetId: skill.ownerId, ruleId: definition.ruleId,
        assistFor: { eventId, helperId: skill.ownerId } }], eventId,
        { ownerId: skill.ownerId, skillId: skill.instance.id, source: { ...skill.instance.source } });
    } else offerAssistHand(battle, registry, assist, skill.ownerId);
    return;
  }
  if (resume.kind === 'assist-response') {
    if (!selected) return;
    const index = battle.frames.findLastIndex(item => item.kind === 'assist' && item.eventId === eventId);
    if (index < 0) throw new Error('响应已失效');
    const assist = battle.frames[index];
    if (assist.kind === 'assist') responseCause = assist.skillCause;
    battle.frames.splice(index, 1);
    resume = resume.original;
  }
  if (resume.kind === 'trigger') {
    if (selection.kind === 'accept') useHook(battle, registry, parentEvent(battle, eventId)!, resume.hook);
  } else if (resume.kind === 'arrange-deck') {
    if (selection.kind !== 'arrange-deck' || !choice.cardIds.every((id, index) => battle.deck[index]?.id === id)) throw new Error('牌堆已变化，请重试');
    const cards = battle.deck.splice(0, choice.cardIds.length);
    const byId = new Map(cards.map(card => [card.id, card]));
    battle.deck.unshift(...selection.topIds.map(id => byId.get(id)!));
    battle.deck.push(...selection.bottomIds.map(id => byId.get(id)!));
    logPlayers(battle, [{ playerId: choice.playerId }, ' 将 ' + selection.topIds.length + ' 张牌置于牌堆顶，' + selection.bottomIds.length + ' 张牌置于牌堆底。']);
    record(battle, { type: 'deck-arranged', eventId, ids: [choice.playerId], amount: selection.topIds.length });
  } else if (resume.kind === 'discard') {
    const cards = selection.kind === 'cards' ? selection.cardIds : selected ? [selected] : [];
    enqueueEvents(battle, [
      ...cards.map(cardId => ({ type: 'move' as const, cardId, to: { kind: 'discard' as const }, reason: 'discard' as const })),
      { type: 'discard-excess', targetId: resume.targetId },
    ], eventId);
  } else if (resume.kind === 'discard-for-damage') {
    if (selection.kind === 'cards') enqueueEvents(battle, [
      ...selection.cardIds.map(cardId => ({ type: 'move' as const, cardId, to: { kind: 'discard' as const }, reason: 'discard' as const })),
      resume.damage,
    ], eventId);
  } else if (resume.kind === 'discard-or-draw') {
    const cards = selection.kind === 'cards' ? selection.cardIds : selected ? [selected] : [];
    if (cards.length) enqueueEvents(battle, cards.map(cardId => ({ type: 'move' as const, cardId, to: { kind: 'discard' as const }, reason: 'discard' as const })), eventId);
    else if (!seatOf(battle, resume.sourceId).eliminated) enqueueEvents(battle, [{ type: 'draw', targetId: resume.sourceId, amount: 1, label: '雌雄双股剑' }], eventId);
  } else if (resume.kind === 'zone-card') {
    const cardId = selected && resume.cards[selected];
    if (!cardId) throw new Error('所选牌已失效');
    enqueueEvents(battle, [{ type: 'move', cardId,
      to: resume.destination === 'hand' ? { kind: 'hand', playerId: resume.sourceId } : { kind: 'discard' },
      ...(choice.kind === 'zone-card' && resume.targetId ? { reason: 'zone-selection' as const, zoneAction: { actorId: resume.sourceId, targetId: resume.targetId } }
        : resume.destination === 'discard' ? { reason: 'discard' as const } : choice.kind === 'shared-card' ? { reason: 'shared-gain' as const } : {}),
    }], eventId);
  } else if (resume.kind === 'debug-card') {
    if (selected) {
      if (!battle.debugMode || ![...battle.deck, ...battle.discard].some(card => card.id === selected)) throw new Error('所选牌已失效');
      enqueueEvents(battle, [{ type: 'move', cardId: selected, to: { kind: 'hand', playerId: resume.playerId } }], eventId);
    }
  } else if (resume.kind === 'force-target') {
    const targetId = selected && resume.players[selected];
    if (!targetId) throw new Error('目标已失效');
    enqueueEvents(battle, [{ type: 'force-attack', sourceId: resume.sourceId, actorId: resume.actorId, targetId }], eventId);
  } else if (resume.kind === 'followup-attack') {
    const actor = seatOf(battle, resume.actorId);
    const target = seatOf(battle, resume.targetId);
    if (!selected || actor.eliminated || target.eliminated) return;
    const card = moveCard(battle, selected, { kind: 'processing' });
    enqueueEvents(battle, [{ type: 'use-card', sourceId: actor.id,
      card: { definitionId: card.definition, materialIds: [card.id] }, targetIds: [target.id], ignoreUsage: true }], eventId);
  } else if (resume.kind === 'force-attack') {
    const actor = seatOf(battle, resume.actorId);
    const source = seatOf(battle, resume.sourceId);
    const target = seatOf(battle, resume.targetId);
    if (actor.eliminated || source.eliminated || target.eliminated || !actor.equipment.weapon) return;
    if (selected) {
      const card = moveCard(battle, selected, { kind: 'processing' });
      enqueueEvents(battle, [{ type: 'use-card', sourceId: actor.id,
        card: { definitionId: card.definition, materialIds: [card.id] }, targetIds: [target.id] }], eventId);
    } else {
      enqueueEvents(battle, [{ type: 'move', cardId: actor.equipment.weapon.id, to: { kind: 'hand', playerId: source.id } }], eventId);
    }
  } else if (selected) {
    const response = moveCard(battle, selected, { kind: 'processing' });
    const definition = getCard(response.definition, registry.cards);
    const responseEffect = definition.category === 'response' ? definition
      : definition.category !== 'equipment' ? definition.response : undefined;
    if (!responseEffect) throw new Error('请选择响应牌');
    if (resume.kind === 'rescue') {
      const rescue = battle.frames.findLast(item => item.kind === 'rescue' && item.eventId === eventId);
      if (rescue?.kind === 'rescue') rescue.responders.unshift(choice.playerId);
    }
    enqueueEvents(battle, [{
      type: 'respond', playerId: choice.playerId, cardId: selected, definitionId: definition.id,
      targetId: resume.kind === 'attack' || resume.kind === 'respond-or-damage' ? resume.damage.targetId : resume.targetId,
      amount: resume.kind === 'attack' && definition.category === 'response' && definition.negateAttack
        ? resume.damage.amount : responseEffect.amount,
      negatesAttack: resume.kind === 'attack' && definition.category === 'response' && definition.negateAttack === true,
      continuation: resume,
    }], eventId, responseCause);
  } else {
    const event = parentEvent(battle, eventId)?.event;
    const eligible = resume.kind === 'attack' || (resume.kind === 'respond-or-damage' && event?.type === 'respond-or-damage' && event.window === 'attack');
    if (eligible && (resume.kind === 'attack' || resume.kind === 'respond-or-damage')) {
      const owner = skillsInPlay(battle, registry).find(ref => ref.ownerId === choice.playerId &&
        registry.skills.get(ref.instance.id)?.responseAssist?.window === 'attack' &&
        registry.skills.get(ref.instance.id)?.responseAssist?.canRequest(ref, battle));
      const assist = owner && registry.skills.get(owner.instance.id)?.responseAssist;
      const playerIds = owner && assist ? seatOrder(battle, choice.playerId).filter(seat => seat.id !== choice.playerId && !seat.eliminated &&
        assist.canAssist(owner, seat, battle, registry)).map(seat => seat.id) : [];
      if (owner && playerIds.length) {
        ask(battle, { eventId, playerId: choice.playerId, kind: 'trigger', text: '是否请求其他角色代为响应？', cardIds: [], canPass: true },
          { kind: 'ask-assist', owner, playerIds, original: resume });
        return;
      }
    }
    continueResponse(battle, resume, 0, eventId);
  }
}

function continueResponse(battle: Battle, resume: ResponseContinuation, amount: number, eventId: string, negatesAttack = false, responseCardId?: string) {
  if (resume.kind === 'attack') {
    const remaining = Math.max(0, resume.damage.amount - amount);
    if (!negatesAttack || remaining > 0) enqueueEvents(battle, [{ ...resume.damage, amount: remaining }], eventId);
    else if (resume.damage.label === '杀' && resume.damage.sourceId) enqueueEvents(battle,
      [{ type: 'slash-dodged', sourceId: resume.damage.sourceId, targetId: resume.damage.targetId, damage: resume.damage }], eventId);
  } else if (resume.kind === 'respond-or-damage') {
    if (amount <= 0) enqueueEvents(battle, [resume.damage], eventId);
  } else if (resume.kind === 'duel') {
    const index = battle.frames.findLastIndex(frame => frame.kind === 'duel' && frame.eventId === resume.duelId);
    const duel = battle.frames[index];
    if (duel?.kind !== 'duel') return;
    if (amount > 0) {
      [duel.currentId, duel.opponentId] = [duel.opponentId, duel.currentId];
    } else {
      battle.frames.splice(index, 1);
      enqueueEvents(battle, [{ type: 'damage', sourceId: duel.opponentId, targetId: duel.currentId,
        amount: 1, label: '决斗', originMaterialIds: duel.originMaterialIds }], eventId);
    }
  } else if (resume.kind === 'counter') {
    const counter = battle.frames.findLast(frame => frame.kind === 'counter' && frame.eventId === resume.counterId);
    if (counter?.kind === 'counter' && amount > 0) {
      counter.negated = !counter.negated;
      counter.passes = 0;
      counter.lastResponseId = eventId;
    }
  } else if (amount > 0) {
    enqueueEvents(battle, [{ type: 'heal', targetId: resume.targetId, amount, ...(responseCardId ? { originMaterialIds: [responseCardId] } : {}) }], eventId);
  }
}

export function answer(battle: Battle, playerId: string, choiceId: unknown, selection: Selection) {
  const frame = waitingChoice(battle);
  if (!frame || frame.choice.id !== choiceId) throw new Error('选择已变化，请重试');
  const { choice } = frame;
  if (choice.playerId !== playerId) throw new Error('等待被攻击者或当前玩家完成选择');
  const valid = selection.kind === 'arrange-deck' ? choice.kind === 'arrange-deck' &&
    choice.cardIds.every((id, index) => battle.deck[index]?.id === id) &&
    selection.topIds.length + selection.bottomIds.length === choice.cardIds.length &&
    new Set([...selection.topIds, ...selection.bottomIds]).size === choice.cardIds.length &&
    [...selection.topIds, ...selection.bottomIds].every(id => choice.cardIds.includes(id))
    : selection.kind === 'conversion' ? !!choice.conversions?.some(option => option.skillId === selection.skillId &&
    option.materialCount === selection.materialIds.length && new Set(selection.materialIds).size === selection.materialIds.length &&
    selection.materialIds.every(id => option.materialIds.includes(id)))
    : selection.kind === 'cards' ? choice.kind === 'discard' && selection.cardIds.length === (choice.count ?? 1) && new Set(selection.cardIds).size === selection.cardIds.length && selection.cardIds.every(id => choice.cardIds.includes(id))
    : selection.kind === 'pass' ? choice.canPass
    : selection.kind === 'accept' ? choice.kind === 'trigger'
      : choice.kind !== 'arrange-deck' && (choice.kind !== 'discard' || (choice.count ?? 1) === 1) && choice.cardIds.includes(selection.cardId);
  if (!valid) throw new Error(choice.kind === 'respond' || choice.kind === 'rescue' ? '请选择响应牌' : '所选操作无效');
  frame.selection = selection;
}

function finishBattle(battle: Battle, result: Result, eventId: string) {
  battle.result = result;
  clearMaterials(battle, battle.processing.map(card => card.id), eventId);
  const presentation = battle.judgmentPresentation;
  if (presentation && presentation.stage !== 'depart') {
    const cards = [...(presentation.delayed ? [presentation.delayed] : []), ...(presentation.revealed ? [presentation.revealed] : [])];
    departJudgmentPresentation(battle, presentation.eventId, cards.map(card => ({ cardId: card.id, to: cardZoneOf(battle, card.id) })));
  }
  battle.frames = [];
  if (battle.judgmentPresentation) battle.pendingResultAnnouncement = eventId;
  else announceBattleResult(battle, result, eventId);
}

function announceBattleResult(battle: Battle, result: Result, eventId: string) {
  record(battle, { type: 'match-ended', eventId, ids: result.winnerIds });
  if (result.winnerIds.length) {
    const parts: (string | { playerId: string })[] = [];
    result.winnerIds.forEach((playerId, index) => { if (index) parts.push('、'); parts.push({ playerId }); });
    logPlayers(battle, [...parts, ' 获胜。']);
  } else log(battle, '本局平局。');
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
  logPlayers(battle, [{ playerId: player.id }, ' 开始回合。']);
  battle.frames.push({ kind: 'turn', nextPhase: -1 });
}

function stepEvent(battle: Battle, mode: ModeDefinition, registry: Registry, frame: EventFrame) {
  switch (frame.step) {
    case 'before':
      if (frame.event.type === 'use-skill') frame.skillLogGroup = frame.id;
      frame.step = 'counter';
      if (frame.event.type === 'judge') {
        const event = frame.event;
        const target = seatOf(battle, event.targetId);
        const delayed = event.delayedCardId ? target.judgments.find(item => item.card.id === event.delayedCardId)?.card : undefined;
        if (delayed) logPlayers(battle, [{ playerId: target.id }, ` 正在进行${describeCard(delayed, registry)}判定。`]);
        if (!event.delayedCardId || delayed) startJudgmentPresentation(battle, frame.id, target.id, delayed);
      }
      if (frame.event.type === 'phase' && frame.event.skipped) {
        frame.step = 'after';
        record(battle, { type: 'phase-skipped', eventId: frame.id, ids: [frame.event.playerId, frame.event.phase] });
      } else if (frame.event.type !== 'damage' || frame.event.amount > 0) {
        queueHooks(battle, registry, frame, 'before');
      }
      break;
    case 'counter': {
      frame.step = 'resolve';
      if (frame.cancelled || !battle.responseWindows.includes('counter')) break;
      const event = frame.event;
      const delayed = event.type === 'judge' && event.delayedCardId
        ? seatOf(battle, event.targetId).judgments.find(item => item.card.id === event.delayedCardId)?.card : undefined;
      const definitionId = event.type === 'card-target' ? event.card.definitionId : delayed?.definition;
      if (!definitionId || !('targetId' in event)) break;
      const card = getCard(definitionId, registry.cards);
      if (card.category !== 'tactic' || !card.counterable) break;
      if (event.type === 'card-target' && card.judgmentRuleId) break;
      battle.frames.push({ kind: 'counter', eventId: frame.id, targetId: event.targetId,
        order: seatOrder(battle).filter(seat => !seat.eliminated).map(seat => seat.id),
        cursor: 0, passes: 0, negated: false, lastResponseId: null });
      break;
    }
    case 'resolve':
      frame.step = 'after';
      if (!frame.cancelled) resolveEvent(battle, mode, registry, frame);
      break;
    case 'after':
      frame.step = 'finish';
      if (!frame.cancelled) queueHooks(battle, registry, frame, 'after');
      break;
    case 'finish': {
      if (frame.cancelled && frame.skillLogGroup) (battle.interruptedSkillLogs ??= {})[frame.skillLogGroup] = true;
      battle.frames.pop();
      const { event } = frame;
      if (event.type === 'judge' && battle.judgmentPresentation?.eventId === frame.id && battle.judgmentPresentation.stage === 'waiting') {
        const current = battle.judgmentPresentation;
        if (current.delayed) departJudgmentPresentation(battle, frame.id, [{ cardId: current.delayed.id, to: cardZoneOf(battle, current.delayed.id) }]);
        else endJudgmentPresentation(battle);
      }
      if (event.type === 'use-card') clearMaterials(battle, [...event.card.materialIds, ...(frame.sharedCardIds ?? [])], frame.id);
      if (event.type === 'use-skill') clearMaterials(battle, event.materialIds, frame.id);
      if (event.type === 'respond') clearMaterials(battle, event.materialIds ?? (event.cardId ? [event.cardId] : []), frame.id);
      record(battle, { type: frame.cancelled ? event.type + '-cancelled' : event.type, eventId: frame.id, parentId: frame.parentId,
        ...(frame.skillCause ? { skillCause: frame.skillCause } : {}),
        ...(event.type === 'damage' ? { nature: event.nature ?? 'normal' } : {}) });
      if (event.type === 'respond') {
        continueResponse(battle, event.continuation, frame.cancelled ? 0 : event.amount, frame.id, !frame.cancelled && event.negatesAttack, event.cardId);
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
    if (pendingJudgmentStage(battle)) return;
    const frame = battle.frames.at(-1);
    if (battle.result) {
      if (battle.pendingResultAnnouncement && !battle.judgmentPresentation) {
        announceBattleResult(battle, battle.result, battle.pendingResultAnnouncement);
        delete battle.pendingResultAnnouncement;
      }
      return;
    }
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
        if (frame.nextPhase === -1) {
          frame.nextPhase = 0;
          enqueueEvents(battle, [{ type: 'turn-start', playerId: battle.activeId }]);
          break;
        }
        if (frame.nextPhase === mode.phases.length && !seatOf(battle, battle.activeId).eliminated) {
          frame.nextPhase++;
          enqueueEvents(battle, [{ type: 'turn-end', playerId: battle.activeId }]);
          break;
        }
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
      case 'assist': {
        const helper = frame.playerIds.shift();
        if (!helper) {
          battle.frames.pop();
          continueResponse(battle, frame.original, 0, frame.eventId);
          break;
        }
        const seat = seatOf(battle, helper);
        const assist = registry.skills.get(frame.skillId)?.responseAssist;
        if (seat.eliminated) break;
        const judgmentSkill = skillsInPlay(battle, registry).find(ref => {
          if (ref.ownerId !== helper) return false;
          const judgment = registry.skills.get(ref.instance.id)?.responseJudgment;
          return !!judgment && judgment.window === 'attack' &&
            (assist?.cardAllowed?.(judgment.definitionId) ?? true) &&
            !!registry.judgments.get(judgment.ruleId)?.responseSuccess;
        });
        if (judgmentSkill) {
          const label = registry.skills.get(judgmentSkill.instance.id)!.label;
          ask(battle, { eventId: frame.eventId, playerId: helper, kind: 'trigger',
            text: `是否发动「${label}」判定，代其他角色打出闪？`, cardIds: [], canPass: true,
            wait: { action: '决定是否进行协助判定', showPlayer: true, ownTitle: '请决定是否发动判定' },
          }, { kind: 'assist-judgment-offer', skill: judgmentSkill });
        } else offerAssistHand(battle, registry, frame, helper);
        break;
      }
      case 'assist-judgment': {
        battle.frames.pop();
        const index = battle.frames.findLastIndex(item => item.kind === 'assist' && item.eventId === frame.eventId);
        const assist = battle.frames[index];
        if (assist?.kind !== 'assist') break;
        const judgment = registry.skills.get(frame.skill.instance.id)?.responseJudgment;
        if (!frame.success || !judgment) { offerAssistHand(battle, registry, assist, frame.helperId); break; }
        battle.frames.splice(index, 1);
        const original = assist.original;
        enqueueEvents(battle, [{ type: 'respond', playerId: frame.helperId, targetId: original.damage.targetId,
          materialIds: [], skillId: frame.skill.instance.id, definitionId: judgment.definitionId,
          amount: original.kind === 'attack' ? original.damage.amount : 1,
          ...(original.kind === 'attack' ? { negatesAttack: true } : {}), continuation: original,
        }], frame.eventId, { ownerId: frame.helperId, skillId: frame.skill.instance.id, source: { ...frame.skill.instance.source } });
        break;
      }
      case 'duel': {
        const actor = seatOf(battle, frame.currentId);
        if (actor.eliminated || seatOf(battle, frame.opponentId).eliminated) {
          battle.frames.pop();
          break;
        }
        const cards = responseCards(registry, actor, 'sha');
        const conversions = responseConversions(battle, registry, actor, 'sha').map(({ owner: _owner, ...option }) => option);
        if (!cards.length && !conversions.length) {
          battle.frames.pop();
          enqueueEvents(battle, [{ type: 'damage', sourceId: frame.opponentId, targetId: frame.currentId,
            amount: 1, label: '决斗', originMaterialIds: frame.originMaterialIds }], frame.eventId);
          break;
        }
        ask(battle, { eventId: frame.eventId, playerId: actor.id, kind: 'respond',
          text: '请打出杀，或受到 1 点伤害', cardIds: cards, conversions, canPass: true,
          wait: { action: '响应「决斗」', showPlayer: true, ownTitle: '请响应「决斗」' } },
        { kind: 'duel', targetId: actor.id, duelId: frame.eventId });
        break;
      }
      case 'counter': {
        if (!frame.order.length || frame.passes >= frame.order.length) {
          battle.frames.pop();
          const targetEvent = parentEvent(battle, frame.eventId);
          if (targetEvent && frame.negated) {
            targetEvent.cancelled = true;
            const event = targetEvent.event;
            if (event.type === 'judge' && event.delayedCardId &&
                seatOf(battle, event.targetId).judgments.some(item => item.card.id === event.delayedCardId)) {
              const delayed = seatOf(battle, event.targetId).judgments.find(item => item.card.id === event.delayedCardId)!.card;
              const response = battle.history.findLast(entry => entry.type === 'responded' && entry.eventId === frame.lastResponseId);
              const responder = response?.ids?.[0];
              const counterCard = findPublicCard(battle, response?.cardIds);
              if (responder) logPlayers(battle, [{ playerId: responder }, ` 使用${counterCard ? describeCard(counterCard, registry, '无懈可击') : '无懈可击'}，跳过${describeCard(delayed, registry)}判定。`]);
              log(battle, `${describeCard(delayed, registry)}未生效。`);
              const effects = registry.judgments.get(event.ruleId)?.onCounter?.(event.targetId, event.delayedCardId, battle)
                ?? [{ type: 'move' as const, cardId: event.delayedCardId, to: { kind: 'discard' as const } }];
              enqueueEvents(battle, effects, targetEvent.id);
              const movement = effects.find(effect => effect.type === 'move' && effect.cardId === delayed.id);
              departJudgmentPresentation(battle, targetEvent.id, [{ cardId: delayed.id, to: movement?.type === 'move' ? movement.to : cardZoneOf(battle, delayed.id) }]);
            }
          }
          break;
        }
        const playerId = frame.order[frame.cursor++ % frame.order.length];
        frame.passes++;
        const actor = seatOf(battle, playerId);
        if (actor.eliminated) break;
        const cards = responseCards(registry, actor, 'counter');
        if (!cards.length) break;
        const context = counterContext(battle, registry, frame);
        ask(battle, { eventId: frame.lastResponseId ?? frame.eventId, playerId, kind: 'respond',
          text: `是否使用无懈可击，响应 ${context}？`, cardIds: cards, canPass: true,
          wait: { action: `对 ${context} 的响应`, ownTitle: '请决定是否使用无懈可击' } },
        { kind: 'counter', targetId: frame.targetId, counterId: frame.eventId });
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
          enqueueEvents(battle, [{ type: 'death', targetId: target.id, sourceId: frame.sourceId }], frame.eventId);
          break;
        }
        const actor = seatOf(battle, responder);
        if (!actor.eliminated) {
          ask(battle, {
            eventId: frame.eventId, playerId: actor.id, kind: 'rescue',
            text: `救援 ${target.nickname}，或放弃响应`, cardIds: responseCards(registry, actor, 'rescue'), canPass: true,
            wait: { action: `决定是否救援 ${target.nickname}`, showPlayer: true, ownTitle: `请决定是否救援 ${target.nickname}` },
          }, { kind: 'rescue', targetId: target.id });
        }
        break;
      }
      case 'choice':
        if (!frame.selection) return;
        battle.frames.pop();
        settleChoice(battle, registry, frame);
        break;
      case 'cleanup': {
        battle.frames.pop();
        clearMaterials(battle, frame.cardIds, frame.eventId);
        const current = battle.judgmentPresentation;
        if (current?.eventId === frame.eventId) {
          const cards = [...(current.delayed ? [current.delayed] : []), ...(current.revealed ? [current.revealed] : [])];
          if (cards.length) departJudgmentPresentation(battle, frame.eventId, cards.map(card => ({ cardId: card.id, to: cardZoneOf(battle, card.id) })));
          else endJudgmentPresentation(battle);
        }
        break;
      }
    }
  }
  throw new Error('规则事件超出单次结算上限');
}
