import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { Rooms } from '../apps/server/src/rooms.ts';
import type { Plugin } from '../apps/server/src/plugins.ts';
import type { Json, Player } from '../packages/protocol/index.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';
import { passiveAction } from '../plugins/three-kingdoms-duel/bot/passive.ts';
import { createBattle } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { enqueueEvents } from '../plugins/three-kingdoms-duel/engine/frames.ts';
import { drain } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import type { BattleView } from '../plugins/three-kingdoms-duel/model.ts';

async function until<T>(fn: () => T | undefined, timeout = 5000): Promise<T> {
  const end = Date.now() + timeout;
  while (Date.now() < end) { const value = fn(); if (value) return value; await delay(20); }
  throw new Error('等待判定阶段超时');
}
test('房间自动广播判定阶段，公开翻牌后按阶段时长展示再继续', async () => {
  const host = { id: 'a', nickname: '甲' }, guest = { id: 'b', nickname: '乙' };
  const plugin: Plugin = {
    directory: '', info: { id: 'three-kingdoms-duel', version: '0.14.0', apiVersion: 5, name: '测试', clientUrl: '', assetBase: '', modes: [{ id: 'duel', label: '测试', minPlayers: 2, maxPlayers: 2 }] },
    rules: { ...rules, create(players: Player[]) {
      const options = rules.configureRoom!('duel');
      const battle = createBattle(duel, registry, players, options as never, 0, true);
      const delayed = battle.deck[0]; delayed.definition = 'standard-lebu';
      moveCard(battle, delayed.id, { kind: 'judgment', playerId: guest.id, ruleId: 'standard-lebu' });
      battle.deck[0].suit = 'spade'; battle.deck[0].rank = 5;
      battle.responseWindows = [];
      enqueueEvents(battle, [{ type: 'judge', targetId: guest.id, ruleId: 'standard-lebu', delayedCardId: delayed.id }]);
      drain(battle, duel, registry);
      return battle as unknown as Json;
    } },
  };
  const rooms = new Rooms(new Map([[plugin.info.id, plugin]]), 5000, () => {});
  rooms.create(host, '测试', plugin.info.id, 'duel', '');
  rooms.join(guest, rooms.snapshot(host).room!.id, '');
  rooms.ready(host.id, true); rooms.ready(guest.id, true); rooms.start(host.id);
  const view = () => rooms.snapshot(host).room!.view as unknown as BattleView;
  try {
    assert.equal(view().judgmentPresentation?.stage, 'enter');
    assert.equal(view().judgmentPresentation?.revealed, undefined);
    assert.equal(passiveAction(view() as unknown as Json, view().activeId), null);
    assert.equal(view().waiting?.title, '正在展示判定');
    assert.equal(view().seats.find(seat => seat.id === guest.id)!.judgmentCards?.length, 0);
    await until(() => view().judgmentPresentation?.stage === 'reveal');
    const revealedAt = Date.now();
    assert.equal(view().judgmentPresentation?.revealed?.suit, 'spade');
    const matchId = rooms.snapshot(host).room!.matchId!;
    assert.throws(() => rooms.action(host.id, matchId, { type: 'end-turn', turn: view().turn }), /展示判定/);
    await until(() => view().judgmentPresentation?.stage === 'depart');
    assert.ok(Date.now() - revealedAt >= 1200);
    assert.deepEqual(view().judgmentPresentation?.destinations?.map(item => item.to?.kind), ['discard', 'discard']);
    await until(() => !view().judgmentPresentation && true);
  } finally { rooms.finishByHost(host.id); }
});


test('最终胜负在判定牌离场展示结束后才公开', () => {
  const options = rules.configureRoom!('duel');
  const players = [{ id: 'a', nickname: '甲' }, { id: 'b', nickname: '乙' }];
  const battle = createBattle(duel, registry, players, options as never, 0, true);
  const card = battle.deck[0];
  battle.result = { winnerIds: ['a'], reason: 'elimination' };
  battle.judgmentPresentation = { eventId: 'j', playerId: 'b', stage: 'depart', revealed: card, destinations: [{ cardId: card.id, to: { kind: 'discard' } }] };
  let view = rules.view(battle as unknown as Json, 'a') as unknown as BattleView;
  assert.equal(view.result, null); assert.equal(view.winnerId, null);
  battle.judgmentPresentation = null;
  view = rules.view(battle as unknown as Json, 'a') as unknown as BattleView;
  assert.deepEqual(view.result?.winnerIds, ['a']); assert.equal(view.winnerId, 'a');
});


test('主动机器人在入场结束后用无懈保护自己', async () => {
  const host = { id: 'a', nickname: '甲' };
  const plugin: Plugin = {
    directory: '', info: { id: 'three-kingdoms-duel', version: '0.14.0', apiVersion: 5, name: '测试', clientUrl: '', assetBase: '', modes: [{ id: 'duel', label: '测试', minPlayers: 2, maxPlayers: 2 }] },
    rules: { ...rules, create(players: Player[]) {
      const battle = createBattle(duel, registry, players, rules.configureRoom!('duel') as never, 0, true);
      const delayed = battle.deck[0]; delayed.definition = 'standard-lebu';
      moveCard(battle, delayed.id, { kind: 'judgment', playerId: players[1].id, ruleId: 'standard-lebu' });
      const counter = battle.deck[0]; counter.definition = 'standard-wuxie';
      moveCard(battle, counter.id, { kind: 'hand', playerId: players[1].id });
      battle.responseWindows = ['counter'];
      enqueueEvents(battle, [{ type: 'judge', targetId: players[1].id, ruleId: 'standard-lebu', delayedCardId: delayed.id }]);
      drain(battle, duel, registry);
      return battle as unknown as Json;
    } },
  };
  const rooms = new Rooms(new Map([[plugin.info.id, plugin]]), 5000, () => {});
  rooms.create(host, '测试', plugin.info.id, 'duel', '');
  rooms.addBot(host.id); rooms.ready(host.id, true); rooms.start(host.id);
  try {
    const view = () => rooms.snapshot(host).room!.view as unknown as BattleView;
    assert.equal(view().judgmentPresentation?.stage, 'enter');
    await until(() => view().judgmentPresentation?.stage === 'depart', 3000);
    assert.equal(view().judgmentPresentation?.revealed, undefined);
    assert.ok(view().log.some(line => line.includes('跳过') && line.includes('判定')));
    assert.equal(rooms.snapshot(host).notice, null);
  } finally { rooms.finishByHost(host.id); }
});
