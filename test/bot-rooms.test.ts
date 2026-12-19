import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { Json } from '@tableforge/protocol';
import { Rooms } from '../apps/server/src/rooms.ts';
import type { Plugin } from '../apps/server/src/plugins.ts';

function fixture(fail = false) {
  const seen: string[] = [];
  const plugin: Plugin = {
    directory: '', info: { id: 'test', version: '1.0.0', apiVersion: 4, name: 'test', clientUrl: '', assetBase: '',
      modes: [{ id: 'test', label: 'test', minPlayers: 2, maxPlayers: 3 }] },
    rules: {
      create(players) { return { botId: players[1].id, count: 0 }; },
      view(state, id) { const s = state as { botId: string; count: number }; return { mine: id, turn: s.botId === id && s.count === 0 }; },
      botAction(view, id) { const v = view as { mine: string; turn: boolean }; seen.push(v.mine); if (fail) throw new Error('bad'); return v.turn ? { type: 'pass' } : null; },
      apply(state) { const s = state as { botId: string; count: number }; s.count++; return { state: s as unknown as Json }; },
    },
  };
  const host = { id: 'host', nickname: 'host' };
  const rooms = new Rooms(new Map([['test', plugin]]), 1000, () => {});
  rooms.create(host, 'room', 'test', 'test', '');
  return { rooms, host, seen };
}

test('bot members are host-managed, isolated, and act through game rules', async () => {
  const { rooms, host, seen } = fixture();
  rooms.fillBots(host.id);
  const room = rooms.snapshot(host).room!;
  const bot = room.members.find(member => member.bot)!;
  assert.equal(bot.ready, true);
  assert.throws(() => rooms.action(bot.id, 'fake', {}), /尚未加入/);
  assert.throws(() => rooms.removeBot('outsider', bot.id));
  rooms.ready(host.id, true);
  rooms.start(host.id);
  await delay(250);
  assert.ok(seen.includes(bot.id));
  assert.equal(seen.includes(host.id), false);
  rooms.finishByHost(host.id);
  assert.equal(rooms.snapshot(host).room!.members.find(member => member.bot)!.ready, true);
  rooms.removeBot(host.id, bot.id);
  assert.equal(rooms.snapshot(host).room!.members.length, 1);
});

test('房主可以移除已准备或未准备的人类玩家，其他人不能移除成员', () => {
  const { rooms, host } = fixture();
  const player = { id: 'player', nickname: '玩家' };
  const other = { id: 'other', nickname: '其他玩家' };
  const roomId = rooms.snapshot(host).room!.id;
  rooms.join(player, roomId, ''); rooms.join(other, roomId, '');
  assert.throws(() => rooms.removePlayer(player.id, other.id), /只有房主/);
  assert.throws(() => rooms.removePlayer(host.id, host.id), /不能移除房主/);
  rooms.ready(player.id, true);
  rooms.removePlayer(host.id, player.id);
  const removed = rooms.snapshot(player);
  assert.equal(removed.room, null);
  assert.match(removed.notice!, /移出房间/);
  assert.equal(rooms.snapshot(host).room!.members.some(member => member.id === player.id), false);
  rooms.removePlayer(host.id, other.id);
  assert.equal(rooms.snapshot(other).room, null);
  rooms.join(player, roomId, '');
  rooms.ready(host.id, true); rooms.ready(player.id, true); rooms.start(host.id);
  assert.throws(() => rooms.removePlayer(host.id, player.id), /对局进行中/);
  rooms.finishByHost(host.id);
});

test('bot scheduling pauses on disconnect, resumes on reconnect and stops on errors', async () => {
  const { rooms, host, seen } = fixture();
  rooms.fillBots(host.id); rooms.ready(host.id, true); rooms.start(host.id);
  rooms.disconnect(host.id);
  await delay(160);
  assert.equal(seen.length, 0);
  rooms.reconnect(host.id);
  await delay(160);
  assert.ok(seen.length > 0);
  rooms.finishByHost(host.id);
  const bad = fixture(true);
  bad.rooms.fillBots(bad.host.id); bad.rooms.ready(bad.host.id, true); bad.rooms.start(bad.host.id);
  await delay(160);
  assert.match(bad.rooms.snapshot(bad.host).notice!, /机器人行动失败/);
  bad.rooms.finishByHost(bad.host.id);
});

test('机器人连续行动保护在游戏推进后重置，同一进度下仍会阻止死循环', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const progresses of [true, false]) {
    const plugin: Plugin = {
      directory: '', info: { id: 'loop-test', version: '1.0.0', apiVersion: 5, name: 'test', clientUrl: '', assetBase: '',
        modes: [{ id: 'test', label: 'test', minPlayers: 2, maxPlayers: 2 }] },
      rules: {
        create: () => ({ count: 0 }), view: state => state,
        botAction: () => ({ type: 'step' }),
        botProgressKey: state => String(progresses ? Math.floor((state as { count: number }).count / 5) : 0),
        apply(state) { (state as { count: number }).count++; return { state }; },
      },
    };
    const host = { id: progresses ? 'host-progress' : 'host-loop', nickname: 'host' };
    const rooms = new Rooms(new Map([[plugin.info.id, plugin]]), 1000, () => {});
    rooms.create(host, 'room', plugin.info.id, 'test', ''); rooms.addBot(host.id); rooms.ready(host.id, true); rooms.start(host.id);
    for (let i = 0; i < 300; i++) t.mock.timers.tick(100);
    const snapshot = rooms.snapshot(host);
    assert.equal((snapshot.room!.view as { count: number }).count, progresses ? 300 : 256);
    if (progresses) assert.equal(snapshot.notice, null);
    else assert.match(snapshot.notice!, /机器人行动失败/);
    rooms.finishByHost(host.id);
  }
});
