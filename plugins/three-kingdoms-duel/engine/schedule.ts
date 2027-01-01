import { getCard } from '../cards/index.ts';
import { publicCardFace } from '../cards/display.ts';
import { log, logPlayers } from '../model.ts';
import type { AssistContinuation, AssistUseContinuation, Battle, CardLoss, EventFrame, Frame, HookRef, ModeDefinition, OrdinaryResponseContinuation, Registry, Result, Selection, Timing } from '../model.ts';
import { resolveEvent } from './effects.ts';
import { ask, clearMaterials, continueAttackResponse, describeCard, enqueueCardLosses, enqueueEvents, findPublicCard, record } from './frames.ts';
import { countUse, responseCards, responseConversions, targetOptions } from './queries.ts';
import { recordSkillAdjustment } from './skill-results.ts';
import { applicableHook, collectHooks, sameSkill, seatOrder, skillsInPlay } from './skills.ts';
import { cardZoneOf, heroName, moveCard, moveCardWithLoss, seatOf, shuffle, usableHandCards } from './zones.ts';
import { departJudgmentPresentation, endJudgmentPresentation, pendingJudgmentStage, revealJudgmentPresentation, startJudgmentPresentation } from './judgment-presentation.ts';
import { pendingCardPresentation, startCardPresentation } from './card-presentation.ts';
import { pendingDiscardPresentation } from './discard-presentation.ts';
import { endAllClashes, endClash, releaseClashResponse } from './clash-presentation.ts';
import { judgmentRank, judgmentSuit } from '../cards/judgment-text.ts';
import { skillVoice } from './skill-voice.ts';
import { effectiveCard } from './card-properties.ts';
import { beginBluff } from './bluff.ts';
import { cardDisplayLabel } from '../cards/display.ts';
import { countered, credit, nextSeat, useGift } from '../settlement/collector.ts';
import { observeBenefitCounter } from '../identity-evidence.ts';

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
  const target = heroName(battle, registry, frame.targetId);
  const origin = parentEvent(battle, frame.eventId)?.event;
  let description = `对 ${target} 的锦囊效果`;
  if (origin?.type === 'card-target') {
    const definition = getCard(origin.card.definitionId, registry.cards);
    const label = definition.label;
    const card = findPublicCard(battle, origin.card.materialIds);
    const extraLabel = definition.category !== 'equipment' && definition.category !== 'response' ? definition.orderedTargets?.labels[1] : undefined;
    const added = origin.addedTargetId ? `，${extraLabel ?? '附加目标'}：${heroName(battle, registry, origin.addedTargetId)}` : '';
    description = `${heroName(battle, registry, origin.sourceId)} 使用的${card ? describeCard(card, registry, label) : `「${label}」`}（目标：${target}${added}）`;
  } else if (origin?.type === 'judge' && origin.delayedCardId) {
    const entry = seatOf(battle, origin.targetId).judgments.find(item => item.card.id === origin.delayedCardId);
    if (entry) description = `${target} 判定区的${describeCard(entry.card, registry, entry.definitionId ? registry.cards.get(entry.definitionId)?.label : undefined)}`;
  }
  const previous = frame.lastResponseId && battle.history.findLast(entry => entry.type === 'responded' && entry.eventId === frame.lastResponseId);
  if (previous && previous.ids?.[0]) {
    const card = findPublicCard(battle, previous.cardIds);
    const name = card ? describeCard(card, registry) : '「无懈可击」';
    return `${heroName(battle, registry, previous.ids[0])} 打出的${name}（针对${description}）`;
  }
  return description;
}

function useHook(battle: Battle, registry: Registry, frame: EventFrame, ref: HookRef, selectedCardId?: string, selectedPlayerIds?: readonly string[], selectedOption?: string) {
  const hook = applicableHook(battle, registry, frame.event, ref);
  if (!hook || frame.cancelled) return;
  if (frame.skillLogGroup) (battle.interruptedSkillLogs ??= {})[frame.skillLogGroup] = true;
  const outcome = hook.run(frame.event, ref, battle, selectedCardId, selectedPlayerIds, selectedOption);
  const amountBefore = 'amount' in frame.event ? frame.event.amount : undefined;
  const armorWasIgnored = frame.event.type === 'attack' && frame.event.ignoreArmor === true;
  if (hook.timing === 'before') {
    if (outcome.cancel) frame.cancelled = true;
    if (outcome.ignoreArmor && frame.event.type === 'attack') frame.event.ignoreArmor = true;
    if (outcome.cardNature && frame.event.type === 'use-card') frame.event.card.nature = outcome.cardNature;
    if (outcome.amountSet !== undefined && 'amount' in frame.event) {
      if (!Number.isSafeInteger(outcome.amountSet)) throw new Error('效果数值无效');
      frame.event = { ...frame.event, amount: Math.max(0, outcome.amountSet) };
    }
    if (outcome.amountDelta !== undefined && 'amount' in frame.event && typeof frame.event.amount === 'number') {
      const value = frame.event.amount + outcome.amountDelta;
      if (!Number.isSafeInteger(value)) throw new Error('效果数值无效');
      frame.event = { ...frame.event, amount: Math.max(0, value) };
    }
  }
  record(battle, { type: 'skill-triggered', eventId: frame.id, ids: [ref.ownerId, ref.instance.id] });
  if (!hook.silent && (!hook.audioGroup || !frame.audioGroups?.includes(hook.audioGroup))) {
    if (skillVoice(battle, registry, ref.instance.id) && hook.audioGroup) (frame.audioGroups ??= []).push(hook.audioGroup);
  }
  const logGroup = 'skill-log-' + battle.nextId++;
  if (!hook.silent && ref.instance.source.kind !== 'equipment') {
    (battle.skillLogStarts ??= {})[logGroup] = battle.log.length;
    (battle.skillLogEntries ??= {})[battle.log.length] = logGroup;
    logPlayers(battle, [{ playerId: ref.ownerId }, ` 发动「${registry.skills.get(ref.instance.id)!.label}」。`]);
  }
  const cause = { ownerId: ref.ownerId, skillId: ref.instance.id, source: { ...ref.instance.source } };
  const amountAfter = 'amount' in frame.event ? frame.event.amount : undefined;
  if (ref.instance.source.kind === 'equipment') useGift(battle, ref.ownerId, [ref.instance.source.id]);
  const adjusted = frame.event;
  if (hook.timing === 'before' && (adjusted.type === 'attack' || adjusted.type === 'respond-or-damage' || adjusted.type === 'damage')
      && ref.ownerId === adjusted.targetId && amountBefore) {
    if (outcome.cancel && !outcome.effects?.some(e => e.type === 'damage' || e.type === 'choose-effect')) {
      credit(battle, { kind: 'block', actor: adjusted.sourceId, target: adjusted.targetId, amount: amountBefore });
    } else if (adjusted.type === 'damage' && adjusted.amount < amountBefore) {
      frame.resisted = (frame.resisted ?? 0) + amountBefore - adjusted.amount;
    }
  }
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
  if (!assist || seat.eliminated) return;
  const cards = responseCards(registry, seat, assist.window, battle).filter(id => {
    const card = usableHandCards(battle, seat).find(item => item.id === id)!;
    return assist.cardAllowed?.(card.definition) ?? true;
  });
  const conversions = responseConversions(battle, registry, seat, assist.window)
    .filter(option => assist.cardAllowed?.(option.definitionId) ?? true).map(({ owner: _owner, ...option }) => option);
  if (!cards.length && !conversions.length) return;
  const label = assist.window === 'sha' ? '杀' : '闪';
  ask(battle, { eventId: assistFrame.eventId, playerId: helperId, kind: 'respond',
    text: `是否打出${label}，代其他角色响应？`, cardIds: cards, conversions, canPass: true,
    wait: { action: '其他玩家响应', ownTitle: '请决定是否代为响应' },
  }, { kind: 'assist-response', original: assistFrame.original });
}

function finishAssist(battle: Battle, original: AssistContinuation, eventId: string) {
  if (original.kind === 'use-card-assist' || original.kind === 'followup-attack') return;
  if (original.kind === 'force-attack') {
    const actor = seatOf(battle, original.actorId);
    if (!actor.eliminated && !seatOf(battle, original.sourceId).eliminated && actor.equipment.weapon)
      enqueueEvents(battle, [{ type: 'move', cardId: actor.equipment.weapon.id, to: { kind: 'hand', playerId: original.sourceId }, reason: 'borrowed-weapon' }], eventId);
    return;
  }
  continueResponse(battle, original, 0, eventId);
}

function isAssistUse(original: AssistContinuation): original is AssistUseContinuation {
  return original.kind === 'use-card-assist' || original.kind === 'force-attack' || original.kind === 'followup-attack';
}

function breakFireAttack(battle: Battle, playerId: string) {
  logPlayers(battle, [{ playerId }, ' 未弃置同花色手牌，火攻未造成伤害。']);
}

function settleChoice(battle: Battle, registry: Registry, frame: Extract<Frame, { kind: 'choice' }>) {
  const { choice, selection } = frame;
  let { resume } = frame;
  if (!selection) throw new Error('缺少选择结果');
  const selected = selection.kind === 'card' ? selection.cardId : null;
  const { eventId } = choice;
  record(battle, { type: 'choice-made', eventId, ids: [choice.playerId, choice.kind], visibleTo: choice.playerId });
  if (resume.kind === 'assist-response') {
    if (selection.kind === 'pass') return;
    const index = battle.frames.findLastIndex(item => item.kind === 'assist' && item.eventId === eventId);
    const assistFrame = battle.frames[index];
    if (assistFrame?.kind !== 'assist') throw new Error('协助响应已失效');
    const assist = registry.skills.get(assistFrame.skillId)?.responseAssist;
    if (!assist) throw new Error('协助技能已失效');
    const actor = seatOf(battle, choice.playerId);
    let definitionId: string;
    let materials: string[];
    let conversionId: string | undefined;
    let bluffOption: { owner: import('../model.ts').SkillRef; nature?: import('../model.ts').DamageNature } | undefined;
    let cause = assistFrame.skillCause;
    if (selection.kind === 'conversion') {
      const offered = choice.conversions?.find(option => option.skillId === selection.skillId);
      const live = responseConversions(battle, registry, actor, assist.window).find(option => option.skillId === selection.skillId);
      if (!offered || !live || !(assist.cardAllowed?.(live.definitionId) ?? true) ||
          selection.materialIds.length !== live.materialCount || selection.materialIds.some(id => !live.materialIds.includes(id) || !offered.materialIds.includes(id))) throw new Error('协助响应材料已失效');
      definitionId = live.definitionId; materials = [...selection.materialIds]; conversionId = live.owner.instance.id;
      cause = { ownerId: actor.id, skillId: conversionId, source: { ...live.owner.instance.source } };
      if ('bluff' in live && live.bluff) bluffOption = { owner: live.owner, ...(live.nature ? { nature: live.nature } : {}) };
      else if (live.owner.instance.source.kind !== 'equipment') {
        record(battle, { type: 'skill-triggered', eventId, ids: [actor.id, conversionId] });
        skillVoice(battle, registry, conversionId);
        logPlayers(battle, [{ playerId: actor.id }, ` 发动「${live.label}」。`]);
      }
    } else if (selected && responseCards(registry, actor, assist.window, battle).includes(selected)) {
      const card = usableHandCards(battle, actor).find(item => item.id === selected)!;
      if (!(assist.cardAllowed?.(card.definition) ?? true)) throw new Error('该牌不能用于协助');
      definitionId = card.definition; materials = [selected];
    } else throw new Error('请选择协助响应牌');
    const definition = getCard(definitionId, registry.cards);
    const response = definition.category === 'response' ? definition : definition.category !== 'equipment' ? definition.response : undefined;
    if (!response || response.window !== assist.window) throw new Error('响应牌已失效');
    const original = resume.original;
    const targetId = original.kind === 'attack' || original.kind === 'respond-or-damage' ? original.damage.targetId
      : original.kind === 'use-card-assist' ? original.sourceId : original.kind === 'duel' ? original.targetId : original.actorId;
    if (bluffOption) {
      const nature = bluffOption.nature;
      beginBluff(battle, registry, { owner: bluffOption.owner, materialId: materials[0], definitionId, ...(nature ? { nature } : {}),
        targetIds: [], parentId: eventId, retry: { choice, resume, window: assist.window },
        success: { type: 'respond', playerId: actor.id, targetId, cardId: materials[0], materialIds: materials, definitionId,
          skillId: conversionId, ...(nature ? { nature } : {}), presentationAlreadyPlaced: true,
          amount: original.kind === 'attack' && definition.category === 'response' && definition.negateAttack ? original.damage.amount : response.amount,
          ...(original.kind === 'attack' && definition.category === 'response' && definition.negateAttack ? { negatesAttack: true } : {}),
          continuation: { kind: 'assist-result', original, definitionId, materialIds: materials, assistEventId: assistFrame.eventId,
            ...(conversionId ? { skillId: conversionId } : {}), ...(nature ? { nature } : {}) } } });
      return;
    }
    const losses: CardLoss[] = [];
    for (const cardId of materials) moveCardWithLoss(battle, cardId, { kind: 'processing' }, losses);
    enqueueEvents(battle, [{ type: 'respond', playerId: actor.id, targetId, cardId: materials[0], materialIds: materials,
      definitionId, ...(conversionId ? { skillId: conversionId } : {}),
      amount: original.kind === 'attack' && definition.category === 'response' && definition.negateAttack ? original.damage.amount : response.amount,
      ...(original.kind === 'attack' && definition.category === 'response' && definition.negateAttack ? { negatesAttack: true } : {}),
      continuation: { kind: 'assist-result', original, definitionId, materialIds: materials, assistEventId: assistFrame.eventId, ...(conversionId ? { skillId: conversionId } : {}) },
    }], eventId, cause);
    enqueueCardLosses(battle, losses, eventId);
    return;
  }
  if (selection.kind === 'conversion') {
    const actor = seatOf(battle, choice.playerId);
    const offered = choice.conversions?.find(option => option.skillId === selection.skillId);
    const targetId = resume.kind === 'force-attack' || resume.kind === 'followup-attack' ? resume.targetId : undefined;
    const parent = parentEvent(battle, eventId)?.event;
    const window = resume.kind === 'attack' ? 'attack' : resume.kind === 'rescue' ? 'rescue' : resume.kind === 'counter' ? 'counter'
      : resume.kind === 'respond-or-damage' && parent?.type === 'respond-or-damage' ? parent.window : 'sha';
    const live = responseConversions(battle, registry, actor, window, resume.kind === 'rescue' ? resume.targetId : targetId, resume.kind === 'followup-attack').find(option => option.skillId === selection.skillId);
    if (!offered || !live || offered.definitionId !== live.definitionId ||
        selection.materialIds.length !== live.materialCount || new Set(selection.materialIds).size !== selection.materialIds.length ||
        selection.materialIds.some(id => !live.materialIds.includes(id) || !offered.materialIds.includes(id))) throw new Error('响应技能或材料已失效');
    const definition = getCard(live.definitionId, registry.cards);
    if (resume.kind === 'force-attack' || resume.kind === 'followup-attack') {
      if (definition.category !== 'attack' && definition.category !== 'tactic') throw new Error('请选择有效的杀');
      const legal = targetOptions(battle, registry, { playerId: actor.id, definitionId: definition.id, category: definition.category, materialIds: selection.materialIds, ignoreDistance: resume.kind === 'followup-attack' }, definition.targets);
      if (!legal.ids.includes(resume.targetId)) throw new Error('目标已失效');
    } else if (resume.kind !== 'duel' && resume.kind !== 'respond-or-damage' && resume.kind !== 'attack' && resume.kind !== 'rescue' && resume.kind !== 'counter') {
      throw new Error('当前不能使用该响应技能');
    }
    const response = definition.category === 'response' ? definition : definition.category !== 'equipment' ? definition.response : undefined;
    if (!response || response.window !== window) throw new Error('请选择有效的响应牌');
    if ('bluff' in live && live.bluff) {
      const skillId = live.owner.instance.id;
      const nature = live.nature;
      const responseTarget = resume.kind === 'force-attack' || resume.kind === 'followup-attack' || resume.kind === 'duel' || resume.kind === 'rescue' || resume.kind === 'counter' ? resume.targetId : resume.damage.targetId;
      const negatesAttack = resume.kind === 'attack' && definition.category === 'response' && definition.negateAttack === true;
      const success = resume.kind === 'force-attack' || resume.kind === 'followup-attack'
        ? { type: 'use-card' as const, sourceId: actor.id, targetIds: [resume.targetId], presentationAlreadyPlaced: true,
          card: { definitionId: live.definitionId, materialIds: [...selection.materialIds], skillId, ...(nature ? { nature } : {}) }, ...(resume.kind === 'followup-attack' ? { ignoreUsage: true } : {}) }
        : { type: 'respond' as const, playerId: actor.id, targetId: responseTarget, cardId: selection.materialIds[0],
          materialIds: [...selection.materialIds], skillId, definitionId: live.definitionId, ...(nature ? { nature } : {}), presentationAlreadyPlaced: true,
          amount: negatesAttack && resume.kind === 'attack' ? resume.damage.amount : response.amount,
          ...(negatesAttack ? { negatesAttack: true } : {}), continuation: resume };
      beginBluff(battle, registry, { owner: live.owner, materialId: selection.materialIds[0], definitionId: live.definitionId,
        ...(nature ? { nature } : {}), targetIds: resume.kind === 'force-attack' || resume.kind === 'followup-attack' ? [resume.targetId] : [],
        success, parentId: eventId, retry: { choice, resume, window } });
      return;
    }
    const losses: CardLoss[] = [];
    for (const id of selection.materialIds) moveCardWithLoss(battle, id, { kind: 'processing' }, losses);
    if (resume.kind === 'rescue') {
      const rescue = battle.frames.findLast(item => item.kind === 'rescue' && item.eventId === eventId);
      if (rescue?.kind === 'rescue') rescue.responders.unshift(choice.playerId);
    }
    const cause = { ownerId: actor.id, skillId: live.skillId, source: { ...live.owner.instance.source } };
    if (live.owner.instance.source.kind !== 'equipment') {
      record(battle, { type: 'skill-triggered', eventId, ids: [actor.id, live.skillId] });
      skillVoice(battle, registry, live.skillId);
      logPlayers(battle, [{ playerId: actor.id }, ` 发动「${live.label}」。`]);
    }
    if (resume.kind === 'force-attack' || resume.kind === 'followup-attack') {
      enqueueEvents(battle, [{ type: 'use-card', sourceId: actor.id,
        card: { definitionId: live.definitionId, materialIds: [...selection.materialIds], skillId: live.skillId }, targetIds: [resume.targetId], ...(resume.kind === 'followup-attack' ? { ignoreUsage: true } : {}) }], eventId, cause);
    } else {
      const negatesAttack = resume.kind === 'attack' && definition.category === 'response' && definition.negateAttack === true;
      enqueueEvents(battle, [{ type: 'respond', playerId: actor.id, targetId: resume.kind === 'duel' || resume.kind === 'rescue' || resume.kind === 'counter' ? resume.targetId : resume.damage.targetId,
        cardId: selection.materialIds[0], materialIds: [...selection.materialIds], skillId: live.skillId,
        definitionId: live.definitionId, amount: negatesAttack && resume.kind === 'attack' ? resume.damage.amount : response.amount,
        ...(negatesAttack ? { negatesAttack: true } : {}), continuation: resume }], eventId, cause);
    }
    enqueueCardLosses(battle, losses, eventId);
    return;
  }
  if (resume.kind === 'ask-assist') {
    if (selection.kind === 'accept') {
      record(battle, { type: 'skill-triggered', eventId, ids: [resume.owner.ownerId, resume.owner.instance.id] });
      skillVoice(battle, registry, resume.owner.instance.id);
      if (resume.owner.instance.source.kind !== 'equipment') logPlayers(battle, [{ playerId: resume.owner.ownerId }, ` 发动「${registry.skills.get(resume.owner.instance.id)!.label}」。`]);
      battle.frames.push({ kind: 'assist', eventId, playerIds: resume.playerIds, skillId: resume.owner.instance.id,
        skillCause: { ownerId: resume.owner.ownerId, skillId: resume.owner.instance.id, source: { ...resume.owner.instance.source } }, original: resume.original });
    } else finishAssist(battle, resume.original, eventId);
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
  if (selection.kind === 'pass' && (resume.kind === 'attack' || resume.kind === 'respond-or-damage' || resume.kind === 'duel' || resume.kind === 'force-attack' || resume.kind === 'followup-attack')) {
    const event = parentEvent(battle, eventId)?.event;
    const window = resume.kind === 'attack' ? 'attack' : resume.kind === 'respond-or-damage' && event?.type === 'respond-or-damage' ? event.window : 'sha';
    const owner = skillsInPlay(battle, registry).find(ref => ref.ownerId === choice.playerId &&
      registry.skills.get(ref.instance.id)?.responseAssist?.window === window &&
      registry.skills.get(ref.instance.id)?.responseAssist?.canRequest(ref, battle));
    const assist = owner && registry.skills.get(owner.instance.id)?.responseAssist;
    const playerIds = owner && assist ? seatOrder(battle, choice.playerId).filter(seat => seat.id !== choice.playerId && !seat.eliminated &&
      assist.canAssist(owner, seat, battle, registry)).map(seat => seat.id) : [];
    if (owner && playerIds.length) {
      ask(battle, { eventId, playerId: choice.playerId, kind: 'trigger', text: '是否请求其他角色代为响应？', cardIds: [], canPass: true,
        wait: { action: '玩家响应', hiddenResponse: true } },
        { kind: 'ask-assist', owner, playerIds, original: resume });
      return;
    }
  }
  if (resume.kind === 'bluff-question') {
    const bluff = battle.frames.findLast(item => item.kind === 'bluff' && item.eventId === resume.bluffEventId);
    if (bluff?.kind !== 'bluff' || !selected || !['challenge', 'trust'].includes(selected)) throw new Error('质疑流程已失效');
    if (selected === 'challenge') { bluff.challengerId = choice.playerId; bluff.responders = []; }
    if (battle.bluffPresentation?.eventId === bluff.eventId) battle.bluffPresentation.decisions.push({ playerId: choice.playerId, challenged: selected === 'challenge' });
    logPlayers(battle, [{ playerId: choice.playerId }, selected === 'challenge' ? ' 质疑了声明。' : ' 选择不质疑。']);
  } else if (resume.kind === 'choose-effect') {
    if (selected) {
      const option = resume.options.find(item => item.id === selected);
      if (!option) throw new Error('所选技能效果已失效');
      enqueueEvents(battle, option.effects, eventId);
    }
  } else if (resume.kind === 'hook-option') {
    if (selected) {
      const parent = parentEvent(battle, eventId);
      const hook = parent && applicableHook(battle, registry, parent.event, resume.hook);
      if (!parent || !hook?.selectOption?.options(parent.event, resume.hook, battle, registry).some(option => option.id === selected)) throw new Error('所选技能效果已失效');
      useHook(battle, registry, parent, resume.hook, undefined, undefined, selected);
    }
  } else if (resume.kind === 'hook-players') {
    if (selection.kind === 'players') {
      const parent = parentEvent(battle, eventId);
      const hook = parent && applicableHook(battle, registry, parent.event, resume.hook);
      const selector = hook?.selectPlayers;
      if (!parent || !selector || selection.playerIds.some(id => !selector.canSelect(seatOf(battle, id), resume.hook, battle, registry))) throw new Error('所选角色已失效');
      const ordered = seatOrder(battle, choice.playerId).filter(seat => selection.playerIds.includes(seat.id)).map(seat => seat.id);
      useHook(battle, registry, parent, resume.hook, undefined, ordered);
    }
  } else if (resume.kind === 'hook-card-target') {
    if (selection.kind === 'card-target') {
      const parent = parentEvent(battle, eventId);
      const hook = parent && applicableHook(battle, registry, parent.event, resume.hook);
      if (!parent || !hook?.selectCardTarget?.options(parent.event, resume.hook, battle, registry)[selection.cardId]?.includes(selection.playerId)) throw new Error('所选牌或角色已失效');
      useHook(battle, registry, parent, resume.hook, selection.cardId, [selection.playerId]);
    }
  } else if (resume.kind === 'hook-card') {
    const chosen = selected ?? (selection.kind === 'cards' && selection.cardIds.length === 1 ? selection.cardIds[0] : null);
    if (chosen) {
      const parent = parentEvent(battle, eventId);
      const hook = parent && applicableHook(battle, registry, parent.event, resume.hook);
      const legal = hook?.selectCard ? hook.selectCard.options(parent!.event, resume.hook, battle, registry).includes(chosen)
        : seatOf(battle, choice.playerId).hand.some(card => card.id === chosen);
      if (parent && legal) useHook(battle, registry, parent, resume.hook, chosen);
      else throw new Error('所选牌已失效');
    }
  } else if (resume.kind === 'trigger') {
    if (selection.kind === 'accept') useHook(battle, registry, parentEvent(battle, eventId)!, resume.hook);
  } else if (resume.kind === 'arrange-deck') {
    if (selection.kind !== 'arrange-deck' || !choice.cardIds.every((id, index) => battle.deck[index]?.id === id)) throw new Error('牌堆已变化，请重试');
    const cards = battle.deck.splice(0, choice.cardIds.length);
    const byId = new Map(cards.map(card => [card.id, card]));
    battle.deck.unshift(...selection.topIds.map(id => byId.get(id)!));
    battle.deck.push(...selection.bottomIds.map(id => byId.get(id)!));
    logPlayers(battle, [{ playerId: choice.playerId }, ' 将 ' + selection.topIds.length + ' 张牌置于牌堆顶，' + selection.bottomIds.length + ' 张牌置于牌堆底。']);
    record(battle, { type: 'deck-arranged', eventId, ids: [choice.playerId], amount: selection.topIds.length });
  } else if (resume.kind === 'distribute-private') {
    if (selection.kind !== 'distribution' || !battle.privatePiles?.[resume.pileId]) throw new Error('待分配的牌已失效');
    enqueueEvents(battle, [
      ...selection.assignments.map(({ cardId, playerId }) => ({ type: 'move' as const, cardId, to: { kind: 'hand' as const, playerId } })),
      { type: 'close-private-pile', targetId: resume.ownerId, pileId: resume.pileId },
    ], eventId);
  } else if (resume.kind === 'discard') {
    const cards = selection.kind === 'cards' ? selection.cardIds : selected ? [selected] : [];
    if (battle.discardPresentationEnabled && cards.length) {
      const hand = seatOf(battle, resume.targetId).hand;
      battle.discardPresentation = { id: choice.id, playerId: resume.targetId, stage: 'enter', cards: cards.map(id => ({ ...hand.find(card => card.id === id)! })) };
    }
    enqueueEvents(battle, [
      ...cards.map(cardId => ({ type: 'move' as const, cardId, to: { kind: 'discard' as const }, reason: 'discard' as const })),
      { type: 'discard-excess', targetId: resume.targetId },
    ], eventId);
  } else if (resume.kind === 'discard-for-damage') {
    if (selection.kind === 'cards') {
      logPlayers(battle, [{ playerId: choice.playerId }, ' 发动「贯石斧」，令此杀继续结算伤害。']);
      enqueueEvents(battle, [
      ...selection.cardIds.map(cardId => ({ type: 'move' as const, cardId, to: { kind: 'discard' as const }, reason: 'discard' as const })),
      resume.damage,
      ], eventId);
    }
  } else if (resume.kind === 'discard-or-damage') {
    if (selection.kind === 'cards') enqueueEvents(battle,
      selection.cardIds.map(cardId => ({ type: 'move' as const, cardId, to: { kind: 'discard' as const }, reason: 'discard' as const })), eventId);
    else enqueueEvents(battle, [resume.damage], eventId);
  } else if (resume.kind === 'discard-or-draw') {
    const cards = selection.kind === 'cards' ? selection.cardIds : selected ? [selected] : [];
    if (cards.length) enqueueEvents(battle, cards.map(cardId => ({ type: 'move' as const, cardId, to: { kind: 'discard' as const }, reason: 'discard' as const })), eventId);
    else if (!seatOf(battle, resume.sourceId).eliminated) enqueueEvents(battle, [{ type: 'draw', targetId: resume.sourceId, amount: 1, label: '雌雄双股剑' }], eventId);
  } else if (resume.kind === 'reveal-hand') {
    const target = seatOf(battle, resume.targetId);
    const source = seatOf(battle, resume.sourceId);
    const shown = target.hand.find(card => card.id === selected);
    if (!shown || target.eliminated || source.eliminated) throw new Error('展示的手牌已失效');
    const shownFace = effectiveCard(battle, registry, shown, target.id);
    battle.revealedHandCard = { playerId: target.id, card: shownFace };
    // 展示只产生公开的牌面动画，不视为使用或打出，也不改变手牌归属。
    const flights = battle.cardFlights ??= [];
    flights.push({ seq: battle.cardFlightSeq = (battle.cardFlightSeq ?? 0) + 1, playerId: target.id,
      card: publicCardFace(shownFace, getCard(shown.definition, registry.cards)) });
    if (flights.length > 64) flights.splice(0, flights.length - 64);
    logPlayers(battle, [{ playerId: target.id }, ` 因火攻展示${describeCard(shownFace, registry)}。`]);
    const matching = shownFace.suit ? source.hand.filter(card => effectiveCard(battle, registry, card, source.id).suit === shownFace.suit) : [];
    ask(battle, { eventId, playerId: source.id, kind: 'respond',
      text: matching.length ? `可弃置一张与${describeCard(shownFace, registry)}相同花色的手牌，造成1点火焰伤害`
        : `没有与${describeCard(shownFace, registry)}相同花色的手牌，请放弃响应`,
      cardIds: matching.map(card => card.id), canPass: true, passLabel: matching.length ? '不弃牌' : '放弃响应',
      wait: { action: '决定是否弃牌', showPlayer: true,
        ownTitle: matching.length ? '请决定是否弃置同花色手牌' : '没有同花色的手牌，请放弃响应' },
    }, { kind: 'fire-attack-cost', damage: resume.damage });
    startCardPresentation(battle, eventId, 'reveal');
  } else if (resume.kind === 'fire-attack-cost') {
    const actor = seatOf(battle, choice.playerId);
    const shown = battle.revealedHandCard?.card;
    const card = actor.hand.find(item => item.id === selected);
    battle.revealedHandCard = null;
    if (selected && (!card || !shown?.suit || effectiveCard(battle, registry, card, actor.id).suit !== shown.suit)) throw new Error('弃置的手牌已失效');
    if (card) enqueueEvents(battle, [{ type: 'move', cardId: card.id, to: { kind: 'discard' }, reason: 'discard' }, resume.damage], eventId);
    else breakFireAttack(battle, actor.id);
  } else if (resume.kind === 'transfer-equipment') {
    if (selection.kind === 'players') {
      const owner = seatOf(battle, resume.sourceId), recipient = seatOf(battle, selection.playerIds[0]);
      if (owner.eliminated || recipient.eliminated || owner.equipment.treasure?.id !== resume.equipmentId || recipient.equipment.treasure) throw new Error('移交目标或装备已失效');
      enqueueEvents(battle, [{ type: 'move', cardId: resume.equipmentId, to: { kind: 'equipment', playerId: recipient.id, slot: 'treasure' } }], eventId);
    }
  } else if (resume.kind === 'choose-suit') {
    if (!selected || !['spade', 'heart', 'club', 'diamond'].includes(selected)) throw new Error('请选择有效花色');
    const source = seatOf(battle, resume.sourceId);
    if (source.eliminated || seatOf(battle, resume.targetId).eliminated || !source.hand.length) return;
    const names: Record<string, string> = { spade: '♠黑桃', heart: '♥红桃', club: '♣梅花', diamond: '♦方块' };
    logPlayers(battle, [{ playerId: resume.targetId }, ' 选择了' + names[selected] + '。']);
    const hidden = [...source.hand];
    shuffle(battle, hidden);
    const cards: Record<string, string> = {};
    const options = hidden.map(card => { const id = 'option-' + battle.nextId++; cards[id] = card.id; return { id, label: '手牌' }; });
    ask(battle, { eventId, playerId: resume.targetId, kind: 'zone-card', text: '请选择一张手牌获得',
      cardIds: options.map(option => option.id), options, canPass: false,
      wait: { action: '选择一张手牌', showPlayer: true, ownTitle: '请选择一张手牌获得' },
    }, { kind: 'suit-card', sourceId: resume.sourceId, targetId: resume.targetId, suit: selected, cards });
  } else if (resume.kind === 'suit-card') {
    const cardId = selected && resume.cards[selected];
    const card = seatOf(battle, resume.sourceId).hand.find(item => item.id === cardId);
    if (!card) throw new Error('所选牌已失效');
    enqueueEvents(battle, [{ type: 'move', cardId: card.id, to: { kind: 'hand', playerId: resume.targetId } },
      ...(card.suit !== resume.suit ? [{ type: 'damage' as const, sourceId: resume.sourceId, targetId: resume.targetId, amount: 1, label: '反间' }] : [])], eventId);
  } else if (resume.kind === 'zone-card') {
    const cardId = selected && resume.cards[selected];
    if (!cardId) throw new Error('所选牌已失效');
    enqueueEvents(battle, [{ type: 'move', cardId,
      to: resume.destination === 'hand' ? { kind: 'hand', playerId: resume.sourceId } : { kind: 'discard' },
      ...(choice.kind === 'zone-card' && resume.targetId ? { reason: 'zone-selection' as const, zoneAction: { actorId: resume.sourceId, targetId: resume.targetId } }
        : resume.destination === 'discard' ? { reason: 'discard' as const } : choice.kind === 'shared-card' ? { reason: 'shared-gain' as const } : {}),
    }], eventId);
  } else if (resume.kind === 'public-pile-card') {
    const pile = battle.publicPiles?.[`${resume.targetId}:${resume.pileId}`];
    const card = pile?.cards.find(item => item.id === (selected && resume.cards[selected]));
    if (!card || !pile || pile.cards.length <= resume.minRemaining) throw new Error('所选牌已失效');
    logPlayers(battle, [{ playerId: resume.targetId }, ` 移去「${pile.label}」${describeCard(card, registry)}。`]);
    enqueueEvents(battle, [{ type: 'move', cardId: card.id, to: { kind: 'discard' } },
      { type: 'remove-public-pile', targetId: resume.targetId, pileId: resume.pileId, count: resume.remaining, minRemaining: resume.minRemaining }], eventId);
  } else if (resume.kind === 'debug-card') {
    const cardIds = selection.kind === 'cards' ? selection.cardIds : selected ? [selected] : [];
    if (cardIds.length) {
      const available = new Set([...battle.deck, ...battle.discard].map(card => card.id));
      if (!battle.debugMode || cardIds.some(id => !available.has(id))) throw new Error('所选牌已失效');
      enqueueEvents(battle, cardIds.map(cardId => ({ type: 'move' as const, cardId, to: { kind: 'hand' as const, playerId: resume.playerId } })), eventId);
    }
  } else if (resume.kind === 'force-target') {
    const targetId = selected && resume.players[selected];
    if (!targetId) throw new Error('目标已失效');
    enqueueEvents(battle, [{ type: 'force-attack', sourceId: resume.sourceId, actorId: resume.actorId, targetId }], eventId);
  } else if (resume.kind === 'followup-attack') {
    const actor = seatOf(battle, resume.actorId);
    const target = seatOf(battle, resume.targetId);
    if (!selected || actor.eliminated || target.eliminated) return;
    const losses: CardLoss[] = [];
    const card = moveCardWithLoss(battle, selected, { kind: 'processing' }, losses);
    enqueueEvents(battle, [{ type: 'use-card', sourceId: actor.id,
      card: { definitionId: card.definition, materialIds: [card.id], ...(card.nature ? { nature: card.nature } : {}) }, targetIds: [target.id], ignoreUsage: true }], eventId);
    enqueueCardLosses(battle, losses, eventId);
  } else if (resume.kind === 'force-attack') {
    const actor = seatOf(battle, resume.actorId);
    const source = seatOf(battle, resume.sourceId);
    const target = seatOf(battle, resume.targetId);
    if (actor.eliminated || source.eliminated || target.eliminated || !actor.equipment.weapon) return;
    if (selected) {
      const losses: CardLoss[] = [];
      const card = moveCardWithLoss(battle, selected, { kind: 'processing' }, losses);
      enqueueEvents(battle, [{ type: 'use-card', sourceId: actor.id,
        card: { definitionId: card.definition, materialIds: [card.id], ...(card.nature ? { nature: card.nature } : {}) }, targetIds: [target.id] }], eventId);
      enqueueCardLosses(battle, losses, eventId);
    } else {
      enqueueEvents(battle, [{ type: 'move', cardId: actor.equipment.weapon.id, to: { kind: 'hand', playerId: source.id }, reason: 'borrowed-weapon' }], eventId);
    }
  } else if (selected) {
    const losses: CardLoss[] = [];
    const response = moveCardWithLoss(battle, selected, { kind: 'processing' }, losses);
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
    }], eventId);
    enqueueCardLosses(battle, losses, eventId);
  } else {
    continueResponse(battle, resume, 0, eventId);
  }
}

function continueResponse(battle: Battle, resume: OrdinaryResponseContinuation, amount: number, eventId: string, negatesAttack = false, responseCardId?: string, responder?: string) {
  if (resume.kind === 'attack') {
    if (amount > 0 && (resume.remaining ?? 1) === 1 && (negatesAttack || amount >= resume.damage.amount)) {
      credit(battle, { kind: 'dodge', actor: resume.damage.sourceId, target: resume.damage.targetId,
        amount: 1, attack: resume.damage.originCard?.useEventId });
    }
    if (negatesAttack && amount > 0) continueAttackResponse(battle, resume.damage, resume.remaining ?? 1, eventId, resume.attackEventId);
    else enqueueEvents(battle, [{ ...resume.damage, amount: Math.max(0, resume.damage.amount - amount) }], resume.attackEventId ?? eventId);
  } else if (resume.kind === 'respond-or-damage') {
    if (amount > 0) credit(battle, { kind: 'dodge', actor: resume.damage.sourceId, target: resume.damage.targetId, amount: 1 });
    if (amount <= 0) enqueueEvents(battle, [resume.damage], eventId);
  } else if (resume.kind === 'duel') {
    const index = battle.frames.findLastIndex(frame => frame.kind === 'duel' && frame.eventId === resume.duelId);
    const duel = battle.frames[index];
    if (duel?.kind !== 'duel') return;
    if (amount > 0) {
      const remaining = (duel.remaining ?? duel.responseRequirements?.[duel.currentId] ?? 1) - 1;
      if (remaining > 0) duel.remaining = remaining;
      else { [duel.currentId, duel.opponentId] = [duel.opponentId, duel.currentId]; delete duel.remaining; }
    } else {
      battle.frames.splice(index, 1);
      enqueueEvents(battle, [{ type: 'damage', sourceId: duel.opponentId, targetId: duel.currentId,
        amount: 1, label: '决斗', originMaterialIds: duel.originMaterialIds, originCard: duel.originCard }], duel.eventId);
    }
  } else if (resume.kind === 'counter') {
    const counter = battle.frames.findLast(frame => frame.kind === 'counter' && frame.eventId === resume.counterId);
    if (counter?.kind === 'counter' && amount > 0) {
      counter.negated = !counter.negated;
      counter.passes = 0;
      counter.lastResponseId = eventId;
      if (responder && counter.targetId === battle.identityEvidence?.lord) {
        // Undoing one's own counter cannot earn loyalty or displace a prior responder.
        const actors = counter.evidenceActors ??= [];
        if (actors.at(-1) === responder) actors.pop();
        else actors.push(responder);
      }
    }
  } else if (amount > 0) {
    enqueueEvents(battle, [{ type: 'heal', targetId: resume.targetId, amount, healerId: responder, ...(responseCardId ? { originMaterialIds: [responseCardId] } : {}) }], eventId);
  }
}

export function answer(battle: Battle, playerId: string, choiceId: unknown, selection: Selection) {
  const frame = waitingChoice(battle);
  if (!frame || frame.choice.id !== choiceId) throw new Error('选择已变化，请重试');
  const { choice } = frame;
  if (choice.playerId !== playerId) throw new Error('等待被攻击者或当前玩家完成选择');
  if (choice.kind === 'debug-card' && (selection.kind === 'card' || selection.kind === 'cards')) {
    const available = new Set([...battle.deck, ...battle.discard].map(card => card.id));
    const cardIds = selection.kind === 'card' ? [selection.cardId] : selection.cardIds;
    if (!battle.debugMode || cardIds.some(id => !available.has(id))) throw new Error('所选牌已失效');
  }
  const valid = selection.kind === 'card-target' ? choice.kind === 'select-card-target' &&
    choice.cardIds.includes(selection.cardId) && !!choice.cardTargets?.[selection.cardId]?.includes(selection.playerId)
    : selection.kind === 'distribution' ? choice.kind === 'distribute-private' && frame.resume.kind === 'distribute-private' &&
    battle.privatePiles?.[frame.resume.pileId]?.ownerId === playerId &&
    selection.assignments.length === choice.cardIds.length && new Set(selection.assignments.map(item => item.cardId)).size === choice.cardIds.length &&
    selection.assignments.every(item => choice.cardIds.includes(item.cardId) && battle.privatePiles?.[frame.resume.kind === 'distribute-private' ? frame.resume.pileId : '']?.cards.some(card => card.id === item.cardId) &&
      choice.playerIds?.includes(item.playerId) && battle.seats.some(seat => seat.id === item.playerId && !seat.eliminated))
    : selection.kind === 'arrange-deck' ? choice.kind === 'arrange-deck' &&
    choice.cardIds.every((id, index) => battle.deck[index]?.id === id) &&
    selection.topIds.length + selection.bottomIds.length === choice.cardIds.length &&
    new Set([...selection.topIds, ...selection.bottomIds]).size === choice.cardIds.length &&
    [...selection.topIds, ...selection.bottomIds].every(id => choice.cardIds.includes(id))
    : selection.kind === 'conversion' ? !!choice.conversions?.some(option => option.skillId === selection.skillId &&
    option.materialCount === selection.materialIds.length && new Set(selection.materialIds).size === selection.materialIds.length &&
    selection.materialIds.every(id => option.materialIds.includes(id)))
    : selection.kind === 'cards' ? (choice.kind === 'discard' && selection.cardIds.length === (choice.count ?? 1) ||
        choice.kind === 'debug-card' && selection.cardIds.length > 0) && new Set(selection.cardIds).size === selection.cardIds.length && selection.cardIds.every(id => choice.cardIds.includes(id))
    : selection.kind === 'players' ? choice.kind === 'select-players' && selection.playerIds.length >= (choice.min ?? 1) && selection.playerIds.length <= (choice.max ?? 1) && new Set(selection.playerIds).size === selection.playerIds.length && selection.playerIds.every(id => choice.playerIds?.includes(id))
    : selection.kind === 'pass' ? choice.canPass
    : selection.kind === 'accept' ? choice.kind === 'trigger'
      : choice.kind !== 'arrange-deck' && choice.kind !== 'distribute-private' && choice.kind !== 'select-players' && choice.kind !== 'select-card-target' && (choice.kind !== 'discard' || (choice.count ?? 1) === 1) && choice.cardIds.includes(selection.cardId);
  if (!valid) throw new Error(choice.kind === 'respond' || choice.kind === 'rescue' ? '请选择响应牌' : '所选操作无效');
  frame.selection = selection;
}

function finishBattle(battle: Battle, result: Result, eventId: string) {
  battle.result = result;
  battle.bluffPresentation = null;
  clearMaterials(battle, battle.processing.map(card => card.id), eventId);
  endAllClashes(battle);
  for (const pile of Object.values(battle.privatePiles ?? {})) for (const card of [...pile.cards]) moveCard(battle, card.id, { kind: 'discard' });
  delete battle.privatePiles;
  for (const pile of Object.values(battle.publicPiles ?? {})) for (const card of [...pile.cards]) moveCard(battle, card.id, { kind: 'discard' });
  delete battle.publicPiles;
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
  logPlayers(battle, [{ playerId: battle.activeId }, ' 的回合结束。']);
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
  nextSeat(battle, player);
  battle.activeId = next;
  battle.turn++;
  battle.usage = {};
  battle.impact = null;
  battle.impactSeq = null;
  for (const seat of battle.seats) {
    seat.skills = seat.skills.filter(skill => (skill.expiresAfterTurn ?? Infinity) >= battle.turn);
  }
  logPlayers(battle, [{ playerId: player.id }, ' 开始回合。']);
  if (player.faceDown) {
    player.faceDown = false;
    logPlayers(battle, [{ playerId: player.id }, ' 将武将牌翻至正面，跳过此回合。']);
    record(battle, { type: 'turned-face-up', eventId: 'turn-' + battle.turn, ids: [player.id] });
    record(battle, { type: 'turn-skipped', eventId: 'turn-' + battle.turn, ids: [player.id] });
    battle.frames.push({ kind: 'turn', nextPhase: mode.phases.length + 1 });
  } else battle.frames.push({ kind: 'turn', nextPhase: -1 });
}

function stepEvent(battle: Battle, mode: ModeDefinition, registry: Registry, frame: EventFrame) {
  switch (frame.step) {
    case 'before':
      if (frame.event.type === 'use-skill') frame.skillLogGroup = frame.id;
      frame.step = 'counter';
      if (frame.event.type === 'judge') {
        const event = frame.event;
        const target = seatOf(battle, event.targetId);
        const entry = event.delayedCardId ? target.judgments.find(item => item.card.id === event.delayedCardId) : undefined;
        const delayed = entry?.card;
        const logical = delayed && entry?.definitionId ? { ...delayed, definition: entry.definitionId } : delayed;
        if (delayed) logPlayers(battle, [{ playerId: target.id }, ` 正在进行${describeCard(delayed, registry, entry?.definitionId ? registry.cards.get(entry.definitionId)?.label : undefined)}判定。`]);
        const sourceName = (logical && registry.cards.get(logical.definition)?.label) ?? registry.skills.get(event.ruleId)?.label ?? registry.cards.get(event.ruleId)?.label;
        if (!event.delayedCardId || delayed) startJudgmentPresentation(battle, frame.id, target.id, logical, sourceName);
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
      if (event.type === 'card-target' && event.uncounterable) break;
      const delayed = event.type === 'judge' && event.delayedCardId
        ? seatOf(battle, event.targetId).judgments.find(item => item.card.id === event.delayedCardId) : undefined;
      const definitionId = event.type === 'card-target' ? event.card.definitionId
        : delayed ? (delayed.definitionId ?? delayed.card.definition) : undefined;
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
      // 出牌阶段的协助请求失败后，待其他用牌、技能或阶段结束再允许重新请求。
      if (event.type === 'use-card' || event.type === 'use-skill' || event.type === 'phase') {
        for (const key of Object.keys(battle.usage)) {
          if (!key.startsWith('assist-failed:')) continue;
          if (event.type === 'use-skill' && key.endsWith(':' + event.owner.instance.id)) continue;
          delete battle.usage[key];
        }
      }
      if (event.type === 'judge' && battle.judgmentPresentation?.eventId === frame.id && battle.judgmentPresentation.stage === 'waiting') {
        const current = battle.judgmentPresentation;
        if (current.delayed) departJudgmentPresentation(battle, frame.id, [{ cardId: current.delayed.id, to: cardZoneOf(battle, current.delayed.id) }]);
        else endJudgmentPresentation(battle);
      }
      if (event.type === 'use-card') {
        if (frame.sharedSelections?.length) {
          const batches = battle.sharedBatches ??= [];
          batches.push({ seq: battle.sharedBatchSeq = (battle.sharedBatchSeq ?? 0) + 1, selections: frame.sharedSelections });
          if (batches.length > 32) batches.splice(0, batches.length - 32);
        }
        clearMaterials(battle, [...event.card.materialIds, ...(frame.sharedCardIds ?? [])], frame.id);
        endClash(battle, frame.id);
      }
      if (event.type === 'use-skill') clearMaterials(battle, event.materialIds, frame.id);
      if (event.type === 'respond' && !frame.cancelled && event.amount > 0 && !event.assisted) {
        useGift(battle, event.playerId, event.materialIds ?? (event.cardId ? [event.cardId] : []));
      }
      if (event.type === 'respond' && (!['assist-result', 'judgment-replacement'].includes(event.continuation.kind) || frame.cancelled)) clearMaterials(battle, event.materialIds ?? (event.cardId ? [event.cardId] : []), frame.id);
      record(battle, { type: frame.cancelled ? event.type + '-cancelled' : event.type, eventId: frame.id, parentId: frame.parentId,
        ...(frame.skillCause ? { skillCause: frame.skillCause } : {}),
        ...(event.type === 'damage' ? { nature: event.nature ?? 'normal' } : {}) });
      if (!frame.cancelled && frame.chainDamage) {
        const damage = frame.chainDamage;
        enqueueEvents(battle, seatOrder(battle).filter(seat => seat.id !== damage.targetId && !seat.eliminated && seat.linked)
          .map(seat => ({ type: 'chain-damage' as const, targetId: seat.id, damage })), frame.id);
      }
      if (event.type === 'respond') {
        const continuation = event.continuation;
        if (continuation.kind === 'assist-result') {
          const original = continuation.original;
          const index = battle.frames.findLastIndex(item => item.kind === 'assist' && item.eventId === continuation.assistEventId);
          const assist = battle.frames[index];
          if (assist?.kind !== 'assist') throw new Error('协助响应已失效');
          if (!frame.cancelled) {
            battle.frames.splice(index, 1);
            if (!isAssistUse(original)) {
              if (event.amount > 0) credit(battle, { kind: 'assist', actor: event.playerId, target: assist.skillCause!.ownerId });
              const rule = registry.skills.get(assist.skillId)?.responseAssist;
              if (rule?.window === 'sha') {
                const targetId = original.kind === 'attack' || original.kind === 'respond-or-damage' ? original.damage.targetId : original.targetId;
                enqueueEvents(battle, [{ type: 'respond', playerId: assist.skillCause!.ownerId, targetId,
                  definitionId: continuation.definitionId, materialIds: continuation.materialIds, cardId: continuation.materialIds[0],
                  skillId: assist.skillId, assisted: true, amount: event.amount, continuation: original }], frame.id, assist.skillCause);
              } else {
                clearMaterials(battle, continuation.materialIds, frame.id);
                continueResponse(battle, original, event.amount, frame.id, event.negatesAttack, event.cardId, event.playerId);
              }
            } else {
              const sourceId = original.kind === 'use-card-assist' ? original.sourceId : original.actorId;
              const targetIds = original.kind === 'use-card-assist' ? original.targetIds : [original.targetId];
              const definition = getCard(continuation.definitionId, registry.cards);
              const source = seatOf(battle, sourceId);
              const legal = definition.category === 'attack' || definition.category === 'tactic' ? targetOptions(battle, registry,
                { playerId: sourceId, definitionId: definition.id, category: definition.category, materialIds: continuation.materialIds, ignoreDistance: original.kind === 'followup-attack' }, definition.targets) : null;
              if (source.eliminated || !legal || targetIds.some(id => !legal.ids.includes(id))) {
                clearMaterials(battle, continuation.materialIds, frame.id);
                finishAssist(battle, original, frame.id);
              } else {
                if (original.kind === 'use-card-assist') countUse(battle, definition.category === 'attack' || definition.category === 'tactic' ? definition.usage : undefined);
                credit(battle, { kind: 'assist', actor: event.playerId, target: sourceId });
                enqueueEvents(battle, [{ type: 'use-card', sourceId, targetIds,
                  card: { definitionId: continuation.definitionId, materialIds: continuation.materialIds, ...(continuation.skillId ? { skillId: continuation.skillId } : {}),
                    ...(continuation.nature ? { nature: continuation.nature } : {}),
                    ...(!continuation.skillId && continuation.materialIds.length === 1 && battle.processing.find(card => card.id === continuation.materialIds[0])?.nature
                      ? { nature: battle.processing.find(card => card.id === continuation.materialIds[0])!.nature } : {}) },
                  ...(original.kind === 'followup-attack' ? { ignoreUsage: true } : {}) }], frame.id, assist.skillCause);
              }
            }
          }
        } else if (continuation.kind === 'judgment-replacement') {
          if (!frame.cancelled) {
            const judged = battle.frames.findLast(item => item.kind === 'event' && item.id === continuation.judgedEventId);
            const card = event.cardId && battle.processing.find(item => item.id === event.cardId);
            if (!card || judged?.kind !== 'event' || judged.event.type !== 'judged') {
              clearMaterials(battle, event.materialIds ?? [], frame.id);
            } else {
              const previous = judged.event.card;
              if (battle.processing.some(item => item.id === previous.id)) moveCard(battle, previous.id,
                continuation.gainOriginal ? { kind: 'hand', playerId: event.playerId } : { kind: 'discard' });
              const judgedCard = effectiveCard(battle, registry, card, judged.event.targetId);
              judged.event.card = judgedCard;
              const cleanup = battle.frames.findLast(item => item.kind === 'cleanup' && item.eventId === judged.parentId);
              if (cleanup?.kind === 'cleanup') cleanup.cardIds.push(card.id);
              const rule = registry.judgments.get(judged.event.ruleId)!;
              logPlayers(battle, [{ playerId: event.playerId }, ' 将 ', { playerId: judged.event.targetId }, ` 的判定牌改为${describeCard(judgedCard, registry)}。`]);
              record(battle, { type: 'judgment-replaced', eventId: frame.id, ids: [event.playerId, judged.event.targetId], cardIds: [previous.id, card.id] });
              if (judged.parentId) revealJudgmentPresentation(battle, judged.parentId, judgedCard,
                rule.describeResult?.(judgedCard) ?? `判定结果：${judgmentSuit(judgedCard)}${judgmentRank(judgedCard)}`, event.playerId);
            }
          }
        } else continueResponse(battle, continuation, frame.cancelled ? 0 : event.amount, frame.id, !frame.cancelled && event.negatesAttack, event.cardId, event.playerId);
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
    if (pendingCardPresentation(battle) || pendingJudgmentStage(battle) || pendingDiscardPresentation(battle)) return;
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
      case 'card-loss-batch':
        battle.frames.pop();
        enqueueCardLosses(battle, frame.losses, frame.parentId);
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
          if (skip >= 0) {
            const [{ control }] = battle.skipPhases.splice(skip, 1);
            if (control && (phase === 'draw' || phase === 'play')) credit(battle, { kind: 'skip', ...control, target: battle.activeId, phase });
          }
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
        if (hook.selectOption) {
          const options = hook.selectOption.options(event.event, ref, battle, registry);
          if (!options.length) break;
          ask(battle, { eventId: event.id, playerId: ref.ownerId, kind: 'select-player', text: hook.selectOption.prompt,
            cardIds: options.map(option => option.id), options, canPass: true, passLabel: '不发动',
            wait: { action: '决定是否发动技能', showPlayer: true, ownTitle: hook.selectOption.prompt } },
          { kind: 'hook-option', hook: ref });
        } else if (hook.selectCardTarget) {
          const cardTargets = Object.fromEntries(Object.entries(hook.selectCardTarget.options(event.event, ref, battle, registry)).filter(([, ids]) => ids.length));
          const cardIds = Object.keys(cardTargets);
          if (!cardIds.length) break;
          ask(battle, { eventId: event.id, playerId: ref.ownerId, kind: 'select-card-target', text: hook.selectCardTarget.prompt,
            cardIds, cardTargets, playerIds: [...new Set(Object.values(cardTargets).flat())], canPass: true, passLabel: '不发动',
            wait: { action: '选择技能牌和目标', showPlayer: true, ownTitle: hook.selectCardTarget.prompt } },
          { kind: 'hook-card-target', hook: ref });
        } else if (hook.selectPlayers) {
          const eligible = seatOrder(battle, ref.ownerId).filter(seat => hook.selectPlayers!.canSelect(seat, ref, battle, registry));
          const max = Math.min(hook.selectPlayers.max, eligible.length);
          if (max < hook.selectPlayers.min) break;
          ask(battle, { eventId: event.id, playerId: ref.ownerId, kind: 'select-players', text: hook.selectPlayers.prompt,
            cardIds: [], playerIds: eligible.map(seat => seat.id), min: hook.selectPlayers.min, max, canPass: true, passLabel: '不发动',
            wait: { action: '选择技能目标', showPlayer: true, ownTitle: hook.selectPlayers.prompt } },
          { kind: 'hook-players', hook: ref });
        } else if (hook.selectCard) {
          const cardIds = hook.selectCard.options(event.event, ref, battle, registry);
          if (!cardIds.length) break;
          ask(battle, { eventId: event.id, playerId: ref.ownerId, kind: 'discard', count: 1,
            text: hook.selectCard.prompt, cardIds, canPass: true, passLabel: '不发动',
            ...(hook.selectCard.confirmLabel ? { confirmLabel: hook.selectCard.confirmLabel } : {}),
            wait: { action: '决定是否发动技能', showPlayer: true, ownTitle: hook.selectCard.prompt } },
          { kind: 'hook-card', hook: ref });
        } else if (hook.selectHandCard) {
          const hand = seatOf(battle, ref.ownerId).hand;
          if (!hand.length) break;
          ask(battle, { eventId: event.id, playerId: ref.ownerId, kind: 'respond',
            text: hook.selectHandCard.prompt, cardIds: hand.map(card => card.id), canPass: true,
            wait: { action: '决定是否发动技能', showPlayer: true, ownTitle: hook.selectHandCard.prompt } },
          { kind: 'hook-card', hook: ref });
        } else if (hook.optional) {
          ask(battle, {
            eventId: event.id, playerId: ref.ownerId, kind: 'trigger',
            text: '发动「' + registry.skills.get(ref.instance.id)!.label + '」？', cardIds: [], canPass: true,
            ...(event.event.type === 'attack-response' || event.event.type === 'respond-or-damage'
              ? { wait: { action: '玩家响应', hiddenResponse: true } } : {}),
          }, { kind: 'trigger', hook: ref });
        } else {
          useHook(battle, registry, event, ref);
        }
        break;
      }
      case 'bluff': {
        const actor = seatOf(battle, frame.owner.ownerId);
        const pile = battle.privatePiles?.[frame.pileId];
        const card = pile?.cards.find(item => item.id === frame.materialId);
        const rule = registry.skills.get(frame.owner.instance.id)?.bluff;
        if (!card || !rule || actor.eliminated) {
          battle.frames.pop();
          if (card) moveCard(battle, card.id, { kind: 'discard' });
          if (battle.privatePiles) delete battle.privatePiles[frame.pileId];
          if (battle.bluffPresentation?.eventId === frame.eventId) battle.bluffPresentation = null;
          break;
        }
        if (frame.stage === 'question') {
          const responder = frame.responders.shift();
          if (!responder) { frame.stage = 'reveal'; break; }
          const seat = seatOf(battle, responder);
          if (seat.eliminated || seat.skills.some(skill => skill.id === rule.challengePenaltySkillId)) break;
          const declared = cardDisplayLabel(frame.definitionId, getCard(frame.definitionId, registry.cards).label, frame.nature);
          ask(battle, { eventId: frame.eventId, playerId: responder, kind: 'select-player',
            text: `${heroName(battle, registry, actor.id)} 声明${frame.success.type === 'use-card' ? '使用' : '打出'}「${declared}」，是否质疑？`,
            cardIds: ['trust', 'challenge'], options: [{ id: 'trust', label: '不质疑' }, { id: 'challenge', label: '质疑' }], canPass: false,
            wait: { action: '决定是否质疑', showPlayer: true, ownTitle: '请选择是否质疑' } },
          { kind: 'bluff-question', bluffEventId: frame.eventId });
          break;
        }
        if (frame.stage === 'reveal') {
          frame.stage = 'finish';
          if (battle.bluffPresentation?.eventId === frame.eventId) {
            battle.bluffPresentation.stage = 'reveal';
            battle.bluffPresentation.revealed = { ...card };
          }
          logPlayers(battle, [{ playerId: actor.id }, ` 展示了${describeCard(card, registry)}。`]);
          startCardPresentation(battle, frame.eventId, 'reveal');
          break;
        }
        battle.frames.pop();
        const genuine = card.definition === frame.definitionId &&
          (frame.definitionId !== 'standard-sha' || (card.nature ?? 'normal') === (frame.nature ?? 'normal'));
        moveCard(battle, card.id, { kind: 'processing' });
        delete battle.privatePiles![frame.pileId];
        if (battle.bluffPresentation?.eventId === frame.eventId) battle.bluffPresentation = null;
        if (frame.challengerId && !genuine) {
          logPlayers(battle, [{ playerId: frame.challengerId }, ' 质疑正确，声明的牌作废。']);
          moveCard(battle, card.id, { kind: 'discard' });
          if (frame.retry) {
            const retry = frame.retry;
            const targetId = 'targetId' in retry.resume ? retry.resume.targetId : undefined;
            let cards = responseCards(registry, actor, retry.window, battle, targetId);
            let conversions = responseConversions(battle, registry, actor, retry.window, targetId, retry.resume.kind === 'followup-attack').map(({ owner: _owner, ...option }) => option);
            if (retry.resume.kind === 'assist-response') {
              const assistFrame = battle.frames.findLast(item => item.kind === 'assist' && item.eventId === retry.choice.eventId);
              const assist = assistFrame?.kind === 'assist' ? registry.skills.get(assistFrame.skillId)?.responseAssist : undefined;
              cards = cards.filter(id => { const item = usableHandCards(battle, actor).find(candidate => candidate.id === id); return !!item && (assist?.cardAllowed?.(item.definition) ?? true); });
              conversions = conversions.filter(option => assist?.cardAllowed?.(option.definitionId) ?? true);
            }
            const { id: _oldId, ...oldChoice } = retry.choice;
            ask(battle, { ...oldChoice, cardIds: cards, conversions }, retry.resume);
          }
          break;
        }
        const effects: import('../model.ts').RuleEvent[] = [];
        if (frame.challengerId) {
          logPlayers(battle, [{ playerId: frame.challengerId }, ' 质疑错误。']);
          effects.push({ type: 'add-skill', targetId: frame.challengerId,
            skill: { id: rule.challengePenaltySkillId, source: { kind: 'effect', id: frame.owner.instance.id } } });
        }
        if (!frame.retry && frame.success.type === 'use-card') {
          const definition = getCard(frame.definitionId, registry.cards);
          if (definition.category === 'attack' || definition.category === 'tactic') countUse(battle, definition.usage);
        }
        if (frame.retry?.resume.kind === 'rescue') {
          const rescue = battle.frames.findLast(item => item.kind === 'rescue' && item.eventId === frame.retry!.choice.eventId);
          if (rescue?.kind === 'rescue') rescue.responders.unshift(actor.id);
        }
        effects.push(frame.success);
        enqueueEvents(battle, effects, frame.parentId, { ownerId: actor.id, skillId: frame.owner.instance.id, source: { ...frame.owner.instance.source } });
        break;
      }
      case 'assist': {
        const helper = frame.playerIds.shift();
        if (!helper) {
          battle.frames.pop();
          if (frame.original.kind === 'use-card-assist' && frame.skillCause) {
            battle.usage['assist-failed:' + frame.skillCause.ownerId + ':' + frame.skillId] = 1;
            logPlayers(battle, [{ playerId: frame.skillCause.ownerId }, ' 未获得其他角色的协助。']);
          }
          finishAssist(battle, frame.original, frame.eventId);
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
        if (!frame.success || !judgment || (assist.original.kind !== 'attack' && assist.original.kind !== 'respond-or-damage')) { offerAssistHand(battle, registry, assist, frame.helperId); break; }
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
        const cards = responseCards(registry, actor, 'sha', battle);
        const conversions = responseConversions(battle, registry, actor, 'sha').map(({ owner: _owner, ...option }) => option);
        const assist = skillsInPlay(battle, registry).some(owner => owner.ownerId === actor.id &&
          registry.skills.get(owner.instance.id)?.responseAssist?.window === 'sha' && registry.skills.get(owner.instance.id)?.responseAssist?.canRequest(owner, battle));
        if (!cards.length && !conversions.length && !assist) {
          battle.frames.pop();
          enqueueEvents(battle, [{ type: 'damage', sourceId: frame.opponentId, targetId: frame.currentId,
            amount: 1, label: '决斗', originMaterialIds: frame.originMaterialIds, originCard: frame.originCard }], frame.eventId);
          break;
        }
        frame.remaining ??= frame.responseRequirements?.[actor.id] ?? 1;
        ask(battle, { eventId: frame.eventId, playerId: actor.id, kind: 'respond',
          text: frame.remaining > 1 ? `请再打出 ${frame.remaining} 张杀，或受到 1 点伤害` : '请打出杀，或受到 1 点伤害', cardIds: cards, conversions, canPass: true,
          wait: { action: '响应「决斗」', showPlayer: true, ownTitle: frame.remaining > 1 ? `请再打出 ${frame.remaining} 张杀` : '请响应「决斗」' } },
        { kind: 'duel', targetId: actor.id, duelId: frame.eventId });
        break;
      }
      case 'counter': {
        if (!frame.order.length || frame.passes >= frame.order.length) {
          battle.frames.pop();
          releaseClashResponse(battle, frame.lastResponseId);
          const targetEvent = parentEvent(battle, frame.eventId);
          const actor = frame.evidenceActors?.at(-1);
          if (targetEvent && actor) observeBenefitCounter(battle, targetEvent, actor, frame.negated);
          if (targetEvent && frame.negated) {
            targetEvent.cancelled = true;
            const event = targetEvent.event;
            const response = battle.history.findLast(entry => entry.type === 'responded' && entry.eventId === frame.lastResponseId);
            const responder = response?.ids?.[0];
            countered(battle, event, responder);
            if (event.type === 'judge' && event.delayedCardId &&
                seatOf(battle, event.targetId).judgments.some(item => item.card.id === event.delayedCardId)) {
              const entry = seatOf(battle, event.targetId).judgments.find(item => item.card.id === event.delayedCardId)!;
              const delayed = entry.card;
              const counterCard = findPublicCard(battle, response?.cardIds);
              const delayedName = describeCard(delayed, registry, entry.definitionId ? registry.cards.get(entry.definitionId)?.label : undefined);
              if (responder) logPlayers(battle, [{ playerId: responder }, ` 使用${counterCard ? describeCard(counterCard, registry, '无懈可击') : '无懈可击'}，跳过${delayedName}判定。`]);
              log(battle, `${delayedName}未生效。`);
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
        const cards = responseCards(registry, actor, 'counter', battle);
        const conversions = responseConversions(battle, registry, actor, 'counter').map(({ owner: _owner, ...option }) => option);
        if (!cards.length && !conversions.length) break;
        const context = counterContext(battle, registry, frame);
        ask(battle, { eventId: frame.lastResponseId ?? frame.eventId, playerId, kind: 'respond',
          text: `是否使用无懈可击，响应 ${context}？`, cardIds: cards, conversions, canPass: true,
          wait: { action: `对 ${context} 的响应`, ownTitle: '请决定是否使用无懈可击' } },
        { kind: 'counter', targetId: frame.targetId, counterId: frame.eventId });
        break;
      }
      case 'rescue': {
        const target = seatOf(battle, frame.targetId);
        if (target.hp > 0 || target.eliminated || frame.stabilized) {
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
          const conversions = responseConversions(battle, registry, actor, 'rescue', target.id).map(({ owner: _owner, ...option }) => option);
          ask(battle, {
            eventId: frame.eventId, playerId: actor.id, kind: 'rescue',
            text: `救援 ${heroName(battle, registry, target.id)}，或放弃响应`, cardIds: responseCards(registry, actor, 'rescue', battle, target.id), conversions, canPass: true,
            wait: { action: `决定是否救援 ${heroName(battle, registry, target.id)}`, showPlayer: true, ownTitle: `请决定是否救援 ${heroName(battle, registry, target.id)}` },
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
