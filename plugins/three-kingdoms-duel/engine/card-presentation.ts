import type { Battle, CardPresentation } from '../model.ts';
import { CARD_PRESENTATION_MS } from '../presentation-settings.ts';

export { CARD_PRESENTATION_MS } from '../presentation-settings.ts';

export function pendingCardPresentation(battle: Battle) {
  const current = battle.cardPresentation;
  return current ? { key: 'card:' + current.eventId, delayMs: battle.cardPresentationMs ?? CARD_PRESENTATION_MS } : null;
}

export function startCardPresentation(battle: Battle, eventId: string, kind: CardPresentation['kind']) {
  if (!battle.cardPresentationEnabled) return;
  if (battle.cardPresentation) throw new Error('已有未完成的卡牌展示');
  battle.cardPresentation = { eventId, kind };
}

export function advanceCardPresentation(battle: Battle, key: string) {
  if (pendingCardPresentation(battle)?.key !== key) throw new Error('卡牌展示阶段已变化');
  battle.cardPresentation = null;
}
