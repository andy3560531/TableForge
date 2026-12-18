import { cardDisplayLabel } from '../cards/display.ts';
import { logPlayers } from '../model.ts';
import type { Battle, BluffRetryResume, Choice, DamageNature, Registry, ResponseWindow, RuleEvent, SkillRef } from '../model.ts';
import { enqueueCardLosses, record } from './frames.ts';
import { skillVoice } from './skill-voice.ts';
import { seatOrder, skillsInPlay } from './skills.ts';
import { moveCardWithLoss, seatOf, usableHandCards } from './zones.ts';

/** 扣置实体牌并启动质疑，不在公开处理区保存未揭示的牌面。 */
export function beginBluff(battle: Battle, registry: Registry, args: {
  owner: SkillRef; materialId: string; definitionId: string; nature?: DamageNature; targetIds: string[];
  success: RuleEvent; parentId: string | null; retry?: { choice: Choice; resume: BluffRetryResume; window: ResponseWindow };
}) {
  const { owner, materialId, definitionId, nature, targetIds, success, parentId, retry } = args;
  const rule = registry.skills.get(owner.instance.id)?.bluff;
  const actor = seatOf(battle, owner.ownerId);
  if (!rule || actor.eliminated || !usableHandCards(battle, actor).some(card => card.id === materialId) ||
      battle.usage[`turn-mark:${actor.id}:bluff:${owner.instance.id}`]) throw new Error('当前无法发动声明技能');
  const eventId = 'bluff-' + battle.nextId++;
  const pileId = 'bluff-pile-' + battle.nextId++;
  (battle.privatePiles ??= {})[pileId] = { ownerId: actor.id, cards: [] };
  const losses: import('../model.ts').CardLoss[] = [];
  moveCardWithLoss(battle, materialId, { kind: 'private', playerId: actor.id, pileId }, losses);
  battle.usage[`turn-mark:${actor.id}:bluff:${owner.instance.id}`] = 1;
  const refs = skillsInPlay(battle, registry);
  const responders = seatOrder(battle).filter(seat => seat.id !== actor.id && !seat.eliminated &&
    !refs.some(ref => ref.ownerId === seat.id && ref.instance.id === rule.challengePenaltySkillId)).map(seat => seat.id);
  battle.frames.push({ kind: 'bluff', eventId, parentId, owner, materialId, pileId, definitionId,
    ...(nature ? { nature } : {}), targetIds: [...targetIds], responders, stage: 'question', success, ...(retry ? { retry } : {}) });
  battle.bluffPresentation = { eventId, playerId: actor.id, definitionId, ...(nature ? { nature } : {}), targetIds: [...targetIds], stage: 'hidden', decisions: [] };
  record(battle, { type: 'skill-triggered', eventId, ids: [actor.id, owner.instance.id] });
  skillVoice(battle, registry, owner.instance.id);
  const label = cardDisplayLabel(definitionId, registry.cards.get(definitionId)!.label, nature);
  const parts: (string | { playerId: string })[] = [{ playerId: actor.id }, ` 发动「${registry.skills.get(owner.instance.id)!.label}」，声明${success.type === 'use-card' ? '使用' : '打出'}「${label}」`];
  if (targetIds.length) {
    parts.push('，目标为 ');
    targetIds.forEach((id, index) => { if (index) parts.push('、'); parts.push({ playerId: id }); });
  }
  parts.push('。');
  logPlayers(battle, parts);
  enqueueCardLosses(battle, losses, eventId);
}
