import type { Battle, Card, CardZone, JudgmentPresentation } from '../model.ts';
import { JUDGMENT_REVEAL_MS } from '../judgment-timing.ts';

/** 阶段时长由服务端控制，翻牌阶段包含动画及至少 0.6 秒的正面停留。 */
const duration: Partial<Record<JudgmentPresentation['stage'], number>> = { enter: 200, reveal: JUDGMENT_REVEAL_MS, depart: 650 };
export function pendingJudgmentStage(battle: Battle) {
  const presentation = battle.judgmentPresentation;
  if (!presentation) return null;
  const delayMs = duration[presentation.stage];
  return delayMs !== undefined ? { key: presentation.eventId + ':' + presentation.stage, delayMs } : null;
}
export function startJudgmentPresentation(battle: Battle, eventId: string, playerId: string, card?: Card, sourceName?: string) {
  if (!battle.judgmentPresentationEnabled || battle.judgmentPresentation?.eventId === eventId) return;
  if (battle.judgmentPresentation) (battle.judgmentPresentationStack ??= []).push(battle.judgmentPresentation);
  battle.judgmentPresentation = { eventId, playerId, ...(card ? { delayed: { ...card } } : {}), ...(sourceName ? { sourceName } : {}), stage: card ? 'enter' : 'waiting' };
}
export function revealJudgmentPresentation(battle: Battle, eventId: string, card: Card, resultText: string, replacedBy?: string) {
  const current = battle.judgmentPresentation;
  if (current?.eventId !== eventId) return;
  current.revealed = { ...card };
  if (replacedBy) current.replacedBy = replacedBy; else delete current.replacedBy;
  current.resultText = resultText;
  current.stage = 'reveal';
}
export function departJudgmentPresentation(battle: Battle, eventId: string, destinations: { cardId: string; to: CardZone | null }[]) {
  const current = battle.judgmentPresentation;
  if (current?.eventId !== eventId) return;
  current.destinations = destinations;
  current.stage = 'depart';
}
export function endJudgmentPresentation(battle: Battle) {
  battle.judgmentPresentation = battle.result ? null : battle.judgmentPresentationStack?.pop() ?? null;
  if (!battle.judgmentPresentationStack?.length || battle.result) delete battle.judgmentPresentationStack;
}
export function advanceJudgmentStage(battle: Battle, key: string) {
  const current = battle.judgmentPresentation;
  if (!current || pendingJudgmentStage(battle)?.key !== key) throw new Error('判定展示阶段已变化');
  if (current.stage === 'enter') current.stage = 'waiting';
  else if (current.stage === 'reveal') current.stage = 'resolving';
  else if (current.stage === 'depart') endJudgmentPresentation(battle);
}
