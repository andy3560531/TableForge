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
import rules from '../plugins/three-kingdoms-duel/server.ts';

function setup(botStarts = false, delayMs = 1200) {
  const host: Player = { id: 'host', nickname: '玩家' };
  let attackId = '';
  let botActions = 0;
  const plugin: Plugin = {
    directory: '', info: { id: 'three-kingdoms-duel', version: '0.15.32', apiVersion: 5, name: '测试', clientUrl: '', assetBase: '',
      modes: [{ id: 'duel', label: '测试', minPlayers: 2, maxPlayers: 2 }] },
    rules: { ...rules, create(players, _mode, options) {
      const battle = createBattle(duel, registry, players, { cardCounts: { strike: 8, brace: 8 }, cardPresentationMs: (options as { cardPresentationMs: number }).cardPresentationMs }, 0, false, false);
      const attacker = botStarts ? players[1].id : host.id;
      const defender = botStarts ? host.id : players[1].id;
      battle.activeId = attacker;
      const frame = battle.frames.findLast(item => item.kind === 'play');
      if (!frame || frame.kind !== 'play') throw new Error('没有出牌阶段');
      frame.playerId = attacker;
      const cards = [...battle.deck, ...battle.seats.flatMap(seat => seat.hand)];
      const attack = cards.find(card => card.definition === 'strike')!;
      const dodge = cards.find(card => card.definition === 'brace')!;
      moveCard(battle, attack.id, { kind: 'hand', playerId: attacker });
      moveCard(battle, dodge.id, { kind: 'hand', playerId: defender });
      attackId = attack.id;
      return battle as unknown as Json;
    }, botAction(view, id) {
      botActions++;
      const battle = view as unknown as BattleView;
      if (botStarts && battle.activeId === id && !battle.choice && battle.seats.find(seat => seat.id === id)?.hand.some(card => card.id === attackId)) {
        return { type: 'play-card', turn: battle.turn, cardId: attackId, targetId: host.id };
      }
      return rules.botAction!(view, id);
    } },
  };
  const rooms = new Rooms(new Map([[plugin.info.id, plugin]]), 5000, () => {});
  rooms.create(host, '测试', plugin.info.id, 'duel', '');
  rooms.configure(host.id, 'duel', '测试', undefined, { cardCounts: { strike: 8, brace: 8 }, cardPresentationMs: delayMs });
  rooms.addBot(host.id); rooms.ready(host.id, true); rooms.start(host.id);
  const snapshot = () => rooms.snapshot(host).room!;
  return { host, rooms, snapshot, attackId: () => attackId, botActions: () => botActions };
}

test('玩家出牌后机器人响应按房间设置等待，计时结束前不行动', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = setup(false, 1200);
  try {
    const bot = s.snapshot().members.find(member => member.bot)!;
    s.rooms.action(s.host.id, s.snapshot().matchId!, { type: 'play-card', turn: 1, cardId: s.attackId(), targetId: bot.id });
    let view = s.snapshot().view as BattleView;
    assert.equal(view.cardPresentation, null);
    assert.equal(view.choice?.kind, 'waiting');
    t.mock.timers.tick(1199);
    assert.equal((s.snapshot().view as BattleView).choice?.kind, 'waiting');
    t.mock.timers.tick(1);
    view = s.snapshot().view as BattleView;
    assert.equal(view.choice, null);
    assert.equal(view.seats.find(seat => seat.id === bot.id)!.hp, 4);
  } finally { s.rooms.finishByHost(s.host.id); }
});

test('机器人主动出牌前按房间设置等待，出牌后真人立即获得响应选择', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = setup(true, 1200);
  try {
    t.mock.timers.tick(1199);
    assert.equal(s.botActions(), 0);
    assert.equal((s.snapshot().view as BattleView).choice, null);
    t.mock.timers.tick(1);
    const view = s.snapshot().view as BattleView;
    assert.equal(s.botActions(), 1);
    assert.equal(view.cardPresentation, null);
    assert.ok(view.choice?.own);
    const choice = view.choice.own;
    s.rooms.action(s.host.id, s.snapshot().matchId!, { type: 'choose', turn: 1, choiceId: choice.id, selection: 'card', cardId: choice.cardIds[0] });
    assert.equal((s.snapshot().view as BattleView).choice, null);
    t.mock.timers.tick(1199);
    assert.equal(s.botActions(), 1);
    t.mock.timers.tick(1);
    assert.equal(s.botActions(), 2);
  } finally { s.rooms.finishByHost(s.host.id); }
});

test('不同房间的机器人主动行动计时相互独立，零毫秒可立即行动', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fast = setup(true, 0), slow = setup(true, 1000);
  try {
    t.mock.timers.tick(0);
    assert.equal(fast.botActions(), 1);
    assert.ok((fast.snapshot().view as BattleView).choice?.own);
    assert.equal(slow.botActions(), 0);
    t.mock.timers.tick(999);
    assert.equal(slow.botActions(), 0);
    t.mock.timers.tick(1);
    assert.equal(slow.botActions(), 1);
    assert.ok((slow.snapshot().view as BattleView).choice?.own);
  } finally { for (const s of [fast, slow]) s.rooms.finishByHost(s.host.id); }
});

test('不同房间的机器人响应计时相互独立，零毫秒可立即响应', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fast = setup(false, 0), slow = setup(false, 1000);
  try {
    for (const s of [fast, slow]) {
      const bot = s.snapshot().members.find(member => member.bot)!;
      s.rooms.action(s.host.id, s.snapshot().matchId!, { type: 'play-card', turn: 1, cardId: s.attackId(), targetId: bot.id });
    }
    t.mock.timers.tick(0);
    assert.equal((fast.snapshot().view as BattleView).choice, null);
    assert.equal((slow.snapshot().view as BattleView).choice?.kind, 'waiting');
    t.mock.timers.tick(999);
    assert.equal((slow.snapshot().view as BattleView).choice?.kind, 'waiting');
    t.mock.timers.tick(1);
    assert.equal((slow.snapshot().view as BattleView).choice, null);
  } finally { for (const s of [fast, slow]) s.rooms.finishByHost(s.host.id); }
});

test('断线暂停时取消机器人等待，重连后重新计时', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = setup(false, 1200);
  try {
    const bot = s.snapshot().members.find(member => member.bot)!;
    s.rooms.action(s.host.id, s.snapshot().matchId!, { type: 'play-card', turn: 1, cardId: s.attackId(), targetId: bot.id });
    t.mock.timers.tick(500);
    s.rooms.disconnect(s.host.id);
    t.mock.timers.tick(1000);
    assert.equal((s.snapshot().view as BattleView).choice?.kind, 'waiting');
    s.rooms.reconnect(s.host.id);
    t.mock.timers.tick(1199);
    assert.equal((s.snapshot().view as BattleView).choice?.kind, 'waiting');
    t.mock.timers.tick(1);
    assert.equal((s.snapshot().view as BattleView).choice, null);
  } finally { s.rooms.finishByHost(s.host.id); }
});
