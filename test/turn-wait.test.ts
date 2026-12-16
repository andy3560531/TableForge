import test from 'node:test';
import assert from 'node:assert/strict';
import type { Json } from '../packages/protocol/index.ts';
import { createBattle } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';
import type { BattleView } from '../plugins/three-kingdoms-duel/model.ts';

test('首回合和后续回合均在阶段开始前等待房间时长', () => {
  for (const delay of [0, 1200]) {
    const battle = createBattle(duel, registry, [{ id: 'a', nickname: '甲' }, { id: 'b', nickname: '乙' }],
      { cardCounts: { strike: 8, brace: 8 }, cardPresentationMs: delay }, 0, false, false, true);
    const state = battle as unknown as Json;
    const first = battle.activeId;
    const pending = rules.nextAutomatic!(state)!;
    assert.equal(pending.delayMs, delay);
    assert.equal(battle.history.some(entry => entry.type === 'turn-start'), false);
    assert.equal((rules.view(state, first) as BattleView).waiting?.title, '回合即将开始');
    assert.throws(() => rules.apply(state, first, { type: 'end-turn', turn: 1 }), /回合即将开始/);
    assert.equal(rules.botTiming!(state, first), null);
    rules.advanceAutomatic!(state, pending.key);
    assert.ok(battle.history.some(entry => entry.type === 'turn-start'));
    rules.apply(state, first, { type: 'end-turn', turn: 1 });
    assert.equal(battle.turn, 2);
    assert.notEqual(battle.activeId, first);
    assert.equal(rules.nextAutomatic!(state)!.delayMs, delay);
    assert.equal(battle.history.some(entry => entry.type === 'turn-start' && entry.turn === 2), false);
    assert.throws(() => rules.advanceAutomatic!(state, pending.key), /已变化/);
    rules.advanceAutomatic!(state, rules.nextAutomatic!(state)!.key);
    assert.ok(battle.history.some(entry => entry.type === 'turn-start' && entry.turn === 2));
  }
});
