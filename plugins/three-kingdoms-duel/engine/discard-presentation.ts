import type { Battle } from '../model.ts';
import { CARD_PRESENTATION_MS } from '../presentation-settings.ts';

export function pendingDiscardPresentation(battle: Battle) {
  const current = battle.discardPresentation;
  return current ? { key: `discard:${current.id}:${current.stage}`, delayMs: current.stage === 'hold' ? (battle.cardPresentationMs ?? CARD_PRESENTATION_MS) : 500 } : null;
}

export function advanceDiscardPresentation(battle: Battle, key: string) {
  if (pendingDiscardPresentation(battle)?.key !== key) throw new Error('弃牌展示阶段已变化');
  const current = battle.discardPresentation!;
  if (current.stage === 'enter') current.stage = 'hold';
  else if (current.stage === 'hold') current.stage = 'depart';
  else battle.discardPresentation = null;
}
