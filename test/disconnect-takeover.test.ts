import assert from 'node:assert/strict';
import test from 'node:test';
import type { Json, Player } from '../packages/protocol/index.ts';
import { Rooms } from '../apps/server/src/rooms.ts';
import type { Plugin } from '../apps/server/src/plugins.ts';
import { createBattle } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import type { BattleView } from '../plugins/three-kingdoms-duel/model.ts';
import duelRules from '../plugins/three-kingdoms-duel/server.ts';

type State = { turn: string; actions: string[] };
const host: Player = { id: 'host', nickname: '房主' };
const guest: Player = { id: 'guest', nickname: '玩家' };
const third: Player = { id: 'third', nickname: '第三人' };

function fixture(options: { players?: Player[]; bot?: boolean; timing?: boolean } = {}) {
  const seen: { id: string; viewer: string }[] = [];
  const plugin: Plugin = {
    directory: '', info: { id: 'takeover-test', version: '1.0.0', apiVersion: 5, name: '测试', clientUrl: '', assetBase: '',
      modes: [{ id: 'test', label: '测试', minPlayers: 2, maxPlayers: 3 }] },
    rules: {
      create: () => ({ turn: guest.id, actions: [] }),
      view: (state, viewer) => ({ ...(state as State), viewer }),
      apply(state, id) {
        const battle = state as State;
        if (battle.turn !== id) throw new Error('不是该玩家的回合');
        battle.actions.push(id);
        battle.turn = id === guest.id ? host.id : guest.id;
        return { state: battle as unknown as Json };
      },
      ...(options.bot === false ? {} : {
        botAction(view: Json, id: string) {
          const battle = view as State & { viewer: string };
          seen.push({ id, viewer: battle.viewer });
          return battle.turn === id ? { type: 'move' } : null;
        },
        ...(options.timing === false ? {} : { botTiming(state: Json, id: string) {
          return (state as State).turn === id ? { key: `turn:${id}`, delayMs: 500 } : null;
        } }),
      }),
    },
  };
  const rooms = new Rooms(new Map([[plugin.info.id, plugin]]), 30_000, () => {});
  rooms.create(host, '测试', plugin.info.id, 'test', '');
  const roomId = rooms.snapshot(host).room!.id;
  const players = options.players ?? [host, guest];
  for (const player of players.slice(1)) rooms.join(player, roomId, '');
  for (const player of players) rooms.ready(player.id, true);
  rooms.start(host.id);
  const room = () => rooms.snapshot(host).room!;
  return { rooms, room, seen };
}

test('断线满 30 秒后按原玩家视角托管，重连立即取回控制并取消待执行的机器人操作', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const { rooms, room, seen } = fixture();
  const matchId = room().matchId!;
  rooms.disconnect(guest.id);
  assert.equal(room().phase, 'paused');
  t.mock.timers.tick(29_999);
  assert.equal(room().members.find(member => member.id === guest.id)!.botTakeover, false);
  assert.equal(seen.length, 0);
  t.mock.timers.tick(1);
  const managed = room();
  const seat = managed.members.find(member => member.id === guest.id)!;
  assert.equal(managed.phase, 'playing');
  assert.deepEqual([seat.online, seat.bot, seat.botTakeover], [false, false, true]);
  assert.equal(managed.matchId, matchId);
  assert.throws(() => rooms.action(guest.id, matchId, { type: 'move' }), /尚未恢复连接/);
  t.mock.timers.tick(499);
  assert.deepEqual((room().view as State).actions, []);
  t.mock.timers.tick(1);
  assert.deepEqual((room().view as State).actions, [guest.id]);
  assert.deepEqual(seen, [{ id: guest.id, viewer: guest.id }]);
  t.mock.timers.tick(60_000);
  rooms.action(host.id, matchId, { type: 'move' });
  rooms.reconnect(guest.id);
  assert.deepEqual([room().members[1].online, room().members[1].botTakeover], [true, false]);
  t.mock.timers.tick(1_000);
  assert.deepEqual((room().view as State).actions, [guest.id, host.id]);
  rooms.action(guest.id, matchId, { type: 'move' });
  assert.deepEqual((room().view as State).actions, [guest.id, host.id, guest.id]);
  rooms.finishByHost(host.id);
});

test('30 秒前重连不会触发托管，再次断线重新计时', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const { rooms, room, seen } = fixture();
  rooms.disconnect(guest.id);
  t.mock.timers.tick(29_999);
  rooms.reconnect(guest.id);
  assert.equal(room().phase, 'playing');
  rooms.disconnect(guest.id);
  t.mock.timers.tick(29_999);
  assert.equal(room().phase, 'paused');
  assert.equal(seen.length, 0);
  t.mock.timers.tick(1);
  assert.equal(room().members[1].botTakeover, true);
  rooms.reconnect(guest.id);
  t.mock.timers.tick(500);
  assert.equal(seen.length, 0);
  rooms.finishByHost(host.id);
});

test('多人断线分别计时，全部等待结束前不会恢复自动阶段或机器人操作', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const { rooms, room, seen } = fixture({ players: [host, guest, third] });
  rooms.disconnect(guest.id);
  t.mock.timers.tick(10_000);
  rooms.disconnect(third.id);
  t.mock.timers.tick(20_000);
  assert.equal(room().members.find(member => member.id === guest.id)!.botTakeover, true);
  assert.equal(room().members.find(member => member.id === third.id)!.botTakeover, false);
  assert.equal(room().phase, 'paused');
  t.mock.timers.tick(9_999);
  assert.equal(seen.length, 0);
  t.mock.timers.tick(1);
  assert.equal(room().phase, 'playing');
  t.mock.timers.tick(500);
  assert.deepEqual((room().view as State).actions, [guest.id]);
  rooms.reconnect(guest.id);
  assert.equal(room().members.find(member => member.id === third.id)!.botTakeover, true);
  rooms.finishByHost(host.id);
  assert.equal(room().members.find(member => member.id === third.id)!.botTakeover, false);
  assert.throws(() => rooms.start(host.id), /尚未就绪/);
  rooms.reconnect(third.id);
});

test('没有自定义机器人计时也能托管，房主重连后仍保有房主身份', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const { rooms, room, seen } = fixture({ timing: false });
  rooms.action(guest.id, room().matchId!, { type: 'move' });
  rooms.disconnect(host.id);
  t.mock.timers.tick(30_000);
  assert.equal(room().hostId, host.id);
  assert.equal(room().members[0].botTakeover, true);
  t.mock.timers.tick(100);
  assert.deepEqual((room().view as State).actions, [guest.id, host.id]);
  assert.deepEqual(seen, [{ id: host.id, viewer: host.id }]);
  rooms.reconnect(host.id);
  assert.equal(room().hostId, host.id);
  rooms.finishByHost(host.id);
});

test('游戏不支持机器人时保留座位并暂停，等待房间的离线玩家也可恢复', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const { rooms, room } = fixture({ bot: false });
  const matchId = room().matchId;
  rooms.disconnect(guest.id);
  t.mock.timers.tick(90_000);
  assert.equal(room().phase, 'paused');
  assert.equal(room().matchId, matchId);
  assert.equal(room().members[1].botTakeover, false);
  rooms.reconnect(guest.id);
  assert.equal(room().phase, 'playing');
  rooms.finishByHost(host.id);
  rooms.disconnect(guest.id);
  t.mock.timers.tick(90_000);
  assert.equal(room().members.length, 2);
  rooms.reconnect(guest.id);
  assert.equal(room().members[1].online, true);
});

test('断线暂停的服务端自动阶段在托管开始后重新计时并继续推进', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const plugin: Plugin = {
    directory: '', info: { id: 'automatic-takeover', version: '1.0.0', apiVersion: 5, name: '测试', clientUrl: '', assetBase: '',
      modes: [{ id: 'test', label: '测试', minPlayers: 1, maxPlayers: 1 }] },
    rules: {
      create: () => ({ stage: 0 }), view: state => state, apply: state => ({ state }),
      botAction: () => null, botTiming: () => null,
      nextAutomatic: state => (state as { stage: number }).stage === 0 ? { key: 'stage', delayMs: 800 } : null,
      advanceAutomatic(state) { (state as { stage: number }).stage++; return { state }; },
    },
  };
  const rooms = new Rooms(new Map([[plugin.info.id, plugin]]), 30_000, () => {});
  rooms.create(host, '测试', plugin.info.id, 'test', '');
  rooms.ready(host.id, true); rooms.start(host.id);
  const room = () => rooms.snapshot(host).room!;
  t.mock.timers.tick(400);
  rooms.disconnect(host.id);
  t.mock.timers.tick(30_000);
  assert.equal(room().phase, 'playing');
  t.mock.timers.tick(799);
  assert.equal((room().view as { stage: number }).stage, 0);
  t.mock.timers.tick(1);
  assert.equal((room().view as { stage: number }).stage, 1);
  rooms.reconnect(host.id);
  rooms.finishByHost(host.id);
});

test('托管期间对局结束后，离线玩家重连仍能回到原房间查看结果', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const plugin: Plugin = {
    directory: '', info: { id: 'finish-takeover', version: '1.0.0', apiVersion: 5, name: '测试', clientUrl: '', assetBase: '',
      modes: [{ id: 'test', label: '测试', minPlayers: 2, maxPlayers: 2 }] },
    rules: {
      create: () => ({ winner: null }), view: state => state,
      apply: (_state, id) => ({ state: { winner: id }, finished: true }),
      botAction: () => ({ type: 'finish' }), botTiming: (_state, id) => id === guest.id ? { key: 'finish', delayMs: 100 } : null,
    },
  };
  const rooms = new Rooms(new Map([[plugin.info.id, plugin]]), 30_000, () => {});
  rooms.create(host, '测试', plugin.info.id, 'test', '');
  const roomId = rooms.snapshot(host).room!.id;
  rooms.join(guest, roomId, '');
  rooms.ready(host.id, true); rooms.ready(guest.id, true); rooms.start(host.id);
  rooms.disconnect(guest.id);
  t.mock.timers.tick(30_000);
  t.mock.timers.tick(100);
  assert.equal(rooms.snapshot(host).room!.phase, 'waiting');
  rooms.reconnect(guest.id);
  const returned = rooms.snapshot(guest).room!;
  assert.equal(returned.id, roomId);
  assert.deepEqual(returned.lastResult, { winner: guest.id });
  assert.equal(returned.members.find(member => member.id === guest.id)!.botTakeover, false);
});

test('三国游戏在响应杀时由托管玩家按已有机器人逻辑出闪', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  let attackId = '';
  const plugin: Plugin = {
    directory: '', info: { id: 'three-kingdoms-duel', version: '1.0.0', apiVersion: 5, name: '测试', clientUrl: '', assetBase: '',
      modes: [{ id: 'duel', label: '测试', minPlayers: 2, maxPlayers: 2 }] },
    rules: { ...duelRules, create(players) {
      const battle = createBattle(duel, registry, players, { cardCounts: { strike: 8, brace: 8 }, cardPresentationMs: 1_200 }, 0, false, false);
      battle.activeId = host.id;
      const play = battle.frames.findLast(frame => frame.kind === 'play');
      if (!play || play.kind !== 'play') throw new Error('没有出牌阶段');
      play.playerId = host.id;
      const cards = [...battle.deck, ...battle.seats.flatMap(seat => seat.hand)];
      const attack = cards.find(card => card.definition === 'strike')!;
      const dodge = cards.find(card => card.definition === 'brace')!;
      moveCard(battle, attack.id, { kind: 'hand', playerId: host.id });
      moveCard(battle, dodge.id, { kind: 'hand', playerId: guest.id });
      attackId = attack.id;
      return battle as unknown as Json;
    } },
  };
  const rooms = new Rooms(new Map([[plugin.info.id, plugin]]), 30_000, () => {});
  rooms.create(host, '测试', plugin.info.id, 'duel', '');
  rooms.join(guest, rooms.snapshot(host).room!.id, '');
  rooms.ready(host.id, true); rooms.ready(guest.id, true); rooms.start(host.id);
  const room = () => rooms.snapshot(host).room!;
  rooms.action(host.id, room().matchId!, { type: 'play-card', turn: 1, cardId: attackId, targetId: guest.id });
  assert.equal((room().view as BattleView).choice?.kind, 'waiting');
  rooms.disconnect(guest.id);
  t.mock.timers.tick(30_000);
  assert.equal(room().phase, 'playing');
  t.mock.timers.tick(1_200);
  const view = room().view as BattleView;
  assert.equal(view.choice, null);
  assert.equal(view.seats.find(seat => seat.id === guest.id)!.hp, 4);
  rooms.reconnect(guest.id);
  rooms.finishByHost(host.id);
});
