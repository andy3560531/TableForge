import test from 'node:test';
import assert from 'node:assert/strict';
import { createBattle, applyAction } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { drain, waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { advanceTurnStart, pendingTurnStart } from '../plugins/three-kingdoms-duel/engine/turn-presentation.ts';
import { advanceDiscardPresentation, pendingDiscardPresentation } from '../plugins/three-kingdoms-duel/engine/discard-presentation.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';
import type { BattleView, ModeDefinition } from '../plugins/three-kingdoms-duel/model.ts';
import type { Json } from '../packages/protocol/index.ts';

test('弃牌阶段先公开展示，依次等待入场、房间设定时长和离场后再结算', () => {
  const mode: ModeDefinition = { ...duel, discard: { kind: 'hand-limit', limit: () => 0 } };
  const battle = createBattle(mode, registry, [{ id: 'a', nickname: '甲' }, { id: 'b', nickname: '乙' }],
    { cardCounts: { strike: 16 }, cardPresentationMs: 1200 }, 0, false, false, true);
  advanceTurnStart(battle, pendingTurnStart(battle)!.key); drain(battle, mode, registry);
  const actor = battle.activeId;
  applyAction(battle, mode, registry, actor, { type: 'end-turn', turn: 1 });
  const choice = waitingChoice(battle)!.choice;
  const cards = choice.cardIds.slice(0, choice.count);
  applyAction(battle, mode, registry, actor, { type: 'choose', turn: 1, choiceId: choice.id, selection: 'cards', cardIds: cards });
  const visible = rules.view(battle as unknown as Json, actor === 'a' ? 'b' : 'a') as BattleView;
  assert.deepEqual(visible.discardPresentation!.cards.map(card => card.id), cards);
  assert.equal(battle.discard.length, 0);
  assert.equal(pendingDiscardPresentation(battle)!.delayMs, 500);
  advanceDiscardPresentation(battle, pendingDiscardPresentation(battle)!.key);
  assert.equal(pendingDiscardPresentation(battle)!.delayMs, 1200);
  advanceDiscardPresentation(battle, pendingDiscardPresentation(battle)!.key);
  assert.equal(pendingDiscardPresentation(battle)!.delayMs, 500);
  advanceDiscardPresentation(battle, pendingDiscardPresentation(battle)!.key); drain(battle, mode, registry);
  assert.deepEqual(battle.discard.map(card => card.id), cards);
});
