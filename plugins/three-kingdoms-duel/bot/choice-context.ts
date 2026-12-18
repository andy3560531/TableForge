import { getCard } from '../cards/index.ts';
import { publicCardFace } from '../cards/display.ts';
import type { Battle, ChoiceContext, Frame, Registry } from '../model.ts';

/** 只导出当前响应者已经能看到的事件信息。 */
export function choiceContext(battle: Battle, frame: Extract<Frame, { kind: 'choice' }>, registry: Registry): ChoiceContext {
  const { resume, choice } = frame;
  const context: ChoiceContext = { kind: resume.kind };
  if ('targetId' in resume && typeof resume.targetId === 'string') context.targetId = resume.targetId;
  if ('sourceId' in resume && typeof resume.sourceId === 'string') context.sourceId = resume.sourceId;
  if ('damage' in resume) {
    context.targetId = resume.damage.targetId;
    if (resume.damage.sourceId) context.sourceId = resume.damage.sourceId;
  }
  if (resume.kind === 'attack') context.remaining = resume.remaining ?? 1;
  if (resume.kind === 'duel') {
    const duel = battle.frames.findLast(item => item.kind === 'duel' && item.eventId === resume.duelId);
    if (duel?.kind === 'duel') { context.sourceId = duel.opponentId; context.remaining = duel.remaining ?? 1; }
  }
  if (resume.kind === 'force-target') context.optionPlayers = { ...resume.players };
  if (resume.kind === 'bluff-question') {
    const bluff = battle.frames.findLast(item => item.kind === 'bluff' && item.eventId === resume.bluffEventId);
    if (bluff?.kind === 'bluff') {
      context.sourceId = bluff.owner.ownerId;
      context.targetId = bluff.targetIds[0];
      context.declaredCard = { definitionId: bluff.definitionId, ...(bluff.nature ? { nature: bluff.nature } : {}), sourceId: bluff.owner.ownerId, targetIds: [...bluff.targetIds] };
    }
  }
  if ('hook' in resume) context.skillId = resume.hook.instance.id;
  if (resume.kind === 'ask-assist') context.skillId = resume.owner.instance.id;
  if (resume.kind === 'assist-judgment-offer') context.skillId = resume.skill.instance.id;
  if (resume.kind === 'assist-response' || resume.kind === 'assist-judgment-offer') {
    const assist = battle.frames.findLast(item => item.kind === 'assist' && item.eventId === choice.eventId);
    if (assist?.kind === 'assist') {
      const original = assist.original;
      context.targetId = original.kind === 'attack' || original.kind === 'respond-or-damage' ? original.damage.targetId
        : original.kind === 'use-card-assist' ? original.sourceId
        : original.kind === 'duel' ? original.targetId : original.actorId;
    }
  }
  const parent = battle.frames.findLast(item => item.kind === 'event' && item.id === choice.eventId);
  if (parent?.kind === 'event') {
    const event = parent.event;
    if (event.type === 'phase') context.phase = event.phase;
    if (resume.kind === 'choose-effect' && event.type === 'choose-effect') {
      context.skillId = parent.skillCause?.skillId;
      const effect = event.options[0]?.effects.find(item => 'targetId' in item);
      if (effect && 'targetId' in effect) context.targetId = effect.targetId;
    }
    if (!context.targetId && 'targetId' in event && typeof event.targetId === 'string') context.targetId = event.targetId;
    if (!context.sourceId && 'sourceId' in event && typeof event.sourceId === 'string') context.sourceId = event.sourceId;
    if (!context.targetId && event.type === 'use-card') context.targetId = event.targetIds[0];
    if (event.type === 'judged') context.judgment = {
      ruleId: event.ruleId, targetId: event.targetId, card: publicCardFace(event.card, getCard(event.card.definition, registry.cards)),
      ...(event.context ? { relatedTargetId: event.context.targetId } : {}),
    };
  }
  if (resume.kind === 'counter') {
    const counter = battle.frames.findLast(item => item.kind === 'counter' && item.eventId === resume.counterId);
    const origin = battle.frames.findLast(item => item.kind === 'event' && item.id === resume.counterId);
    if (counter?.kind === 'counter' && origin?.kind === 'event') {
      const event = origin.event;
      const delayed = event.type === 'judge' && event.delayedCardId
        ? battle.seats.find(seat => seat.id === event.targetId)?.judgments.find(item => item.card.id === event.delayedCardId) : undefined;
      const definitionId = event.type === 'card-target' ? event.card.definitionId : delayed?.definitionId ?? delayed?.card.definition;
      if (definitionId) context.counter = { definitionId, negated: counter.negated };
      if (event.type === 'card-target') context.sourceId = event.sourceId;
    }
  }
  return context;
}
