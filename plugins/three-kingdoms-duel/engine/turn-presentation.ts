import type { Battle } from '../model.ts';
import { CARD_PRESENTATION_MS } from '../presentation-settings.ts';

export function pendingTurnStart(battle: Battle) {
  return battle.turnStartPending && !battle.result ? { key: `turn-start:${battle.turn}:${battle.activeId}`, delayMs: battle.cardPresentationMs ?? CARD_PRESENTATION_MS } : null;
}

export function advanceTurnStart(battle: Battle, key: string) {
  if (pendingTurnStart(battle)?.key !== key) throw new Error('回合等待阶段已变化');
  battle.turnStartPending = false;
}
