import test from 'node:test';
import assert from 'node:assert/strict';
import type { Json } from '../packages/protocol/index.ts';
import { createBattle } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';

test('首回合与后续回合都直接开始，保留阶段记录', () => {
  for (const delay of [0, 1200]) {
    const battle = createBattle(duel, registry, [{ id: 'a', nickname: '甲' }, { id: 'b', nickname: '乙' }],
      { cardCounts: { strike: 8, brace: 8 }, cardPresentationMs: delay }, 0, false, false, true);
    const state = battle as unknown as Json;
    const first = battle.activeId;
    assert.equal(rules.nextAutomatic!(state), null);
    assert.ok(battle.history.some(entry => entry.type === 'turn-start'));
    rules.apply(state, first, { type: 'end-turn', turn: 1 });
    const player = battle.seats.find(seat => seat.id === first)!;
    const discardIndex = battle.log.findIndex(line => line === `${player.nickname} 进入弃牌阶段。`);
    const endIndex = battle.log.findIndex(line => line === `${player.nickname} 的回合结束。`);
    assert.ok(discardIndex >= 0 && endIndex > discardIndex);
    assert.equal(battle.turn, 2);
    assert.notEqual(battle.activeId, first);
    assert.equal(rules.nextAutomatic!(state), null);
    assert.ok(battle.history.some(entry => entry.type === 'turn-start' && entry.turn === 2));
    assert.ok(battle.log.some(line => /在摸牌阶段摸了 1 张牌。/.test(line)));
  }
});

test('调试等待记录区分机制，非调试模式不记录', () => {
  const battle = createBattle(duel, registry, [{ id: 'a', nickname: '甲' }, { id: 'b', nickname: '乙' }],
    { cardCounts: { strike: 8, brace: 8 }, cardPresentationMs: 1000 }, 0, false, false, true);
  const state = battle as unknown as Json;
  battle.judgmentPresentation = { eventId: 'j', playerId: 'a', stage: 'reveal', sourceName: '乐不思蜀' };
  const key = rules.nextAutomatic!(state)!.key;
  rules.recordWait!(state, 1000, { kind: 'automatic', key });
  assert.ok(!battle.log.some(line => line.includes('服务器等待')));
  battle.debugMode = true;
  rules.recordWait!(state, 1000, { kind: 'automatic', key });
  rules.recordWait!(state, 1000, { kind: 'bot', key: 'play:1:a', playerId: 'a' });
  assert.ok(battle.logTimes?.every(time => /^\d{2}:\d{2}:\d{2}\.\d{3}$/.test(time)));
  assert.match(battle.log.at(-2)!, /服务器等待（1000毫秒）：.*乐不思蜀判定牌翻面与展示 🐞/);
  assert.match(battle.log.at(-1)!, /甲 出牌前思考 🐞/);
  assert.equal(battle.logPlayers?.[battle.log.length - 1]?.[0].playerId, 'a');
  rules.recordWait!(state, 1330, { kind: 'automatic', key: 'j:reveal' });
  assert.match(battle.log.at(-1)!, /乐不思蜀判定牌翻面与展示/);
});

test('跳过弃牌阶段不会记录进入，回合结束仍有记录', () => {
  const battle = createBattle(duel, registry, [{ id: 'a', nickname: '甲' }, { id: 'b', nickname: '乙' }],
    { cardCounts: { strike: 8, brace: 8 } }, 0, false, false, true);
  const state = battle as unknown as Json;
  const actor = battle.activeId;
  battle.skipPhases.push({ playerId: actor, phase: 'discard' });
  rules.apply(state, actor, { type: 'end-turn', turn: 1 });
  const name = battle.seats.find(seat => seat.id === actor)!.nickname;
  assert.ok(!battle.log.includes(`${name} 进入弃牌阶段。`));
  assert.ok(battle.log.includes(`${name} 的回合结束。`));
});
