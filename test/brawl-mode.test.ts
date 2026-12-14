import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import type { Json } from '../packages/protocol/index.ts';
import { Rooms } from '../apps/server/src/rooms.ts';
import type { Plugin } from '../apps/server/src/plugins.ts';
import { defaultPool } from '../plugins/three-kingdoms-duel/cards/pool.ts';
import { applyAction, createBattle, heroOptions } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { enqueueEvents } from '../plugins/three-kingdoms-duel/engine/frames.ts';
import { drain, waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { brawl } from '../plugins/three-kingdoms-duel/modes/brawl.ts';
import { getMode } from '../plugins/three-kingdoms-duel/modes/index.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';
import type { BattleView } from '../plugins/three-kingdoms-duel/model.ts';

const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i}`, nickname: `玩家${i}` }));
const simpleRegistry = { ...registry, heroes: new Map(Array.from({ length: 8 }, (_, i) => {
  const id = `test-hero-${i}`;
  return [id, { id, label: id, maxHp: 4 }] as const;
})) };

test('乱斗支持 2 至 8 人，公开反贼身份且按座次选将', () => {
  assert.equal(getMode('brawl'), brawl);
  assert.throws(() => brawl.setup(players.slice(0, 1), registry), /2 至 8/);
  assert.throws(() => brawl.setup([...players, { id: 'p8', nickname: '玩家8' }], registry), /2 至 8/);
  assert.throws(() => brawl.setup([players[0], players[0]], registry), /不同玩家/);
  for (const count of [2, 4, 8]) {
    const state = rules.create(players.slice(0, count), 'brawl', rules.configureRoom!('brawl'));
    for (const player of players.slice(0, count)) {
      const view = rules.view(state, player.id) as BattleView;
      assert.equal(view.seats.length, count);
      assert.ok(view.seats.every(seat => seat.identity === '反贼'));
      assert.ok(view.heroSelection);
      assert.equal(view.log.filter(line => line.includes('身份是反贼')).length, count);
      assert.deepEqual(view.result, null);
    }
  }
  const firstPlayers = new Set(Array.from({ length: 16 }, (_, seed) =>
    createBattle(brawl, simpleRegistry, players.slice(0, 4), defaultPool(brawl.pool), seed).activeId));
  assert.ok(firstPlayers.size > 1);
});

test('乱斗胜利仅属于最后的存活者，无人存活时平局', () => {
  const battle = createBattle(brawl, simpleRegistry, players.slice(0, 4), defaultPool(brawl.pool), 17);
  assert.equal(battle.seats.every(seat => seat.identity === '反贼' && seat.maxHp === 4), true);
  assert.equal(brawl.result(battle), null);
  for (const id of [...battle.heroSelection!.pendingIds]) {
    applyAction(battle, brawl, simpleRegistry, id, { type: 'choose-hero', turn: 1, heroId: heroOptions(battle, simpleRegistry)[0].id });
  }
  const winner = battle.seats[0];
  for (const target of battle.seats.slice(1)) {
    const before = winner.hand.length;
    target.hp = 0;
    enqueueEvents(battle, [{ type: 'death', targetId: target.id, sourceId: winner.id }]);
    drain(battle, brawl, simpleRegistry);
    assert.equal(target.eliminated, true);
    if (battle.seats.filter(seat => !seat.eliminated).length > 1) {
      assert.equal(battle.result, null);
      assert.equal(winner.hand.length, before + 3);
    }
  }
  assert.deepEqual(battle.result, { winnerIds: [winner.id], reason: 'elimination' });
  winner.hp = 0;
  assert.equal(brawl.result(battle), null);
  winner.eliminated = true;
  assert.deepEqual(brawl.result(battle), { winnerIds: [], reason: 'elimination' });
});

test('乱斗沿用牌包选择和选将权限，不提供主公身份', () => {
  const options = rules.configureRoom!('brawl', { cardPackIds: ['standard', 'extra'], heroPackIds: ['standard'] });
  let state = rules.create(players.slice(0, 4), 'brawl', options);
  const initial = rules.view(state, players[0].id) as BattleView;
  const chooser = initial.heroSelection!.playerId;
  const other = players.find(player => player.id !== chooser)!;
  assert.deepEqual((rules.view(state, other.id) as BattleView).heroSelection!.options, []);
  const chosen = (rules.view(state, chooser) as BattleView).heroSelection!.options[0];
  assert.throws(() => rules.apply(state, other.id, { type: 'choose-hero', turn: 1, heroId: chosen.id } as Json), /等待/);
  state = rules.apply(state, chooser, { type: 'choose-hero', turn: 1, heroId: chosen.id } as Json).state;
  assert.ok((rules.view(state, chooser) as BattleView).seats.every(seat => seat.identity === '反贼'));
  assert.equal(brawl.heroMaxHp, undefined);
  assert.equal(brawl.firstPlayer, undefined);
});

test('最后一人仍在濒死时等待救援，救援失败后判定平局', () => {
  const battle = createBattle(brawl, simpleRegistry, players.slice(0, 2), defaultPool(brawl.pool), 9);
  for (const id of [...battle.heroSelection!.pendingIds]) {
    applyAction(battle, brawl, simpleRegistry, id, { type: 'choose-hero', turn: 1, heroId: heroOptions(battle, simpleRegistry)[0].id });
  }
  const [last, other] = battle.seats;
  last.hp = 0; other.hp = 0;
  enqueueEvents(battle, [{ type: 'death', targetId: other.id }, { type: 'dying', targetId: last.id }]);
  drain(battle, brawl, simpleRegistry);
  assert.equal(other.eliminated, true);
  assert.equal(battle.result, null);
  const choice = waitingChoice(battle)!.choice;
  assert.equal(choice.kind, 'rescue');
  assert.equal(choice.playerId, last.id);
  applyAction(battle, brawl, simpleRegistry, last.id, { type: 'choose', turn: battle.turn, choiceId: choice.id, selection: 'pass' });
  assert.deepEqual(battle.result, { winnerIds: [], reason: 'elimination' });
});

test('乱斗房间可由玩家和机器人开局并完成选将', { timeout: 10000 }, async () => {
  const manifest = JSON.parse(await readFile('plugins/three-kingdoms-duel/manifest.json', 'utf8')) as Plugin['info'];
  const mode = manifest.modes.find(item => item.id === 'brawl');
  assert.deepEqual([mode?.minPlayers, mode?.maxPlayers], [2, 8]);
  const plugin: Plugin = { directory: '', info: { ...manifest, clientUrl: '', assetBase: '' }, rules };
  const rooms = new Rooms(new Map([[manifest.id, plugin]]), 5000, () => {});
  const host = players[0];
  rooms.create(host, '乱斗测试', manifest.id, 'brawl', '');
  try {
    rooms.configure(host.id, 'brawl', '乱斗测试', undefined, { cardPackIds: ['standard'], heroPackIds: ['example'] });
    rooms.fillBots(host.id);
    rooms.ready(host.id, true);
    rooms.start(host.id);
    let chose = false;
    for (let attempt = 0; attempt < 150; attempt++) {
      const room = rooms.snapshot(host).room!;
      const view = room.view as unknown as BattleView;
      assert.ok(view.seats.every(seat => seat.identity === '反贼'));
      if (!view.heroSelection) {
        assert.equal(chose, true);
        assert.equal(room.phase, 'playing');
        assert.equal(room.members.filter(member => member.bot).length, 1);
        return;
      }
      if (view.heroSelection.playerId === host.id && !chose) {
        rooms.action(host.id, room.matchId!, { type: 'choose-hero', turn: view.turn, heroId: view.heroSelection.options[0].id });
        chose = true;
      }
      await delay(30);
    }
    assert.fail('乱斗房间未能完成选将');
  } finally { rooms.finishByHost(host.id); }
});
