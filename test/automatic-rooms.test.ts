import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { Rooms } from '../apps/server/src/rooms.ts';
import type { Plugin } from '../apps/server/src/plugins.ts';
import type { Json } from '../packages/protocol/index.ts';

function fixture() {
  const plugin: Plugin = {
    directory: '', info: { id: 'auto-test', version: '1.0.0', apiVersion: 5, name: '自动阶段', clientUrl: '', assetBase: '', modes: [{ id: 'test', label: '测试', minPlayers: 1, maxPlayers: 1 }] },
    rules: {
      create: () => ({ stage: 0 }),
      view: state => state,
      apply(state) { (state as { stage: number }).stage = 3; return { state }; },
      nextAutomatic(state) { const { stage } = state as { stage: number }; return stage < 2 ? { key: String(stage), delayMs: 80 } : null; },
      advanceAutomatic(state, key) { const value = state as { stage: number }; assert.equal(key, String(value.stage)); value.stage++; return { state }; },
    },
  };
  const host = { id: 'a', nickname: '甲' };
  let publishes = 0;
  const rooms = new Rooms(new Map([[plugin.info.id, plugin]]), 5000, () => { publishes++; });
  rooms.create(host, '测试', plugin.info.id, 'test', ''); rooms.ready(host.id, true); rooms.start(host.id);
  const stage = () => ((rooms.snapshot(host).room!.view as { stage: number }).stage);
  return { rooms, host, stage, publishes: () => publishes };
}

test('服务端自动阶段在断线时暂停并在重连后恢复', async () => {
  const { rooms, host, stage, publishes } = fixture();
  rooms.disconnect(host.id);
  await delay(125); assert.equal(stage(), 0);
  rooms.reconnect(host.id);
  await delay(230); assert.equal(stage(), 2); assert.ok(publishes() >= 2);
  rooms.finishByHost(host.id);
});

test('状态变化或结束对局后旧自动阶段不会推进', async () => {
  const { rooms, host, stage } = fixture();
  const matchId = rooms.snapshot(host).room!.matchId!;
  rooms.action(host.id, matchId, {} as Json);
  await delay(120); assert.equal(stage(), 3);
  rooms.finishByHost(host.id);
  await delay(100); assert.equal(rooms.snapshot(host).room!.matchId, null);
});
