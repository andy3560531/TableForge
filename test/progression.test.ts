import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openGuests } from '../apps/server/src/storage.ts';
import { Rooms } from '../apps/server/src/rooms.ts';
import { policy, Progression, botItems } from '../apps/server/src/progression.ts';
import type { Round } from '../apps/server/src/progression.ts';
import { checkLoadout, pendingHonors, progress } from '@tableforge/protocol';
import type { GameInfo, Json } from '@tableforge/protocol';
import rules from '../plugins/three-kingdoms-duel/server.ts';
import type { Battle, BattleView } from '../plugins/three-kingdoms-duel/model.ts';
import { ensureDeckCards, refillDeck } from '../plugins/three-kingdoms-duel/engine/zones.ts';

const people = ['a', 'b', 'c', 'd'].map((id) => ({ id, nickname: id }));
const now = new Date(2026, 3, 4, 9).getTime();
function award(store: Progression, n: number, opts: Partial<Round> = {}, total = 500, at = now + n * 180000) {
  return store
    .settle(
      {
        id: 'test-' + n,
        players: people.map((p) => p.id),
        active: new Set(['a']),
        tier: 'fair',
        debug: false,
        start: at - 60000,
        consumed: {},
        ...opts,
      },
      {
        result: { winnerIds: ['b'] },
        settlement: {
          debug: false,
          rows: [
            { id: 'a', total, awards: ['妙手回春', '妙手回春'] },
            { id: 'b', total: 50, awards: [] },
          ],
        },
      },
      at,
    )
    .get('a')!;
}
const create = () => new Progression(new DatabaseSync(':memory:'));
const standard = policy({ tier: 'standard', banned: [], bots: true });

test('游客绑定保留原账号，不可抢注同名，跨重启保留奖励、流水和库存', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'growth-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'accounts.db');
  const guests = openGuests(path);
  for (const p of people) guests.create({ ...p, passwordHash: null }, p.id);
  const e = guests.progression;
  e.bind('a', 'General', 'hash');
  assert.throws(() => e.bind('b', 'general', 'other'), /使用/);
  assert.throws(() => e.bind('a', 'different', 'other'), /绑定/);
  for (let i = 0; i < 5; i++) award(e, i);
  const before = e.profile('a');
  e.buy('a', 'standard-wuzhong', 'order-0001');
  e.buy('a', 'standard-wuzhong', 'order-0001');
  assert.throws(() => e.buy('b', 'standard-wuzhong', 'order-0001'), /金币不足/);
  const restored = openGuests(path);
  assert.equal(restored.progression.loginId('general'), 'a');
  assert.equal(restored.find('a')?.passwordHash, 'hash');
  const after = restored.progression.profile('a');
  assert.equal(after.coins, before.coins - 250);
  assert.equal(after.stock['standard-wuzhong'], 1);
  assert.equal(after.logs.length, before.logs.length + 1);
});

test('正常结算、阶段领奖、升级奖励和勋章去重', () => {
  const e = create();
  const reward = award(e, 1);
  assert.equal(reward.coins, 120);
  assert.equal(reward.xp, 245);
  assert.deepEqual(award(e, 1), reward);
  assert.equal(e.profile('b').coins, 0);
  assert.equal(e.profile('a').counts.healing, 1);
  e.claim('a', 'healing/1');
  assert.equal(e.profile('a').coins, 230);
  assert.equal(progress(e.profile('a').xp).level, 2);
  assert.throws(() => e.claim('a', 'healing/1'));
  assert.throws(() => e.claim('a', 'healing/10'));
  assert.throws(() => e.decorate('a', '将', ['healing']));
  for (let i = 2; i <= 10; i++) award(e, i);
  const p = e.profile('a');
  assert.equal(p.games, 10);
  assert.equal(p.wins, 0);
  const ten = pendingHonors(p).find((r) => r.count === 10)!;
  assert.equal(ten.coins, 100);
  assert.equal(ten.xp, 100);
  e.claim('a', 'all');
  e.decorate('a', '谋', ['healing']);
  assert.equal(e.profile('a').xp, p.xp + 150);
  assert.deepEqual(e.profile('a').medals, ['healing']);
  assert.throws(() => e.claim('a', 'all'));
  assert.equal(progress(267300).level, 100);
});

test('调试、挂机、异常速刷和自定义局不能获得奖励，限制娱乐局和人机荣誉', () => {
  const e = create();
  for (const opts of [
    { debug: true },
    { active: new Set<string>() },
    { tier: 'custom' as const },
    { start: now + 180000 },
  ]) {
    const r = award(create(), 1, opts);
    assert.ok(r.reason);
    assert.equal(r.coins, 0);
  }
  for (let n = 1; n <= 3; n++) award(e, n, {}, 500, now + 1000 * n);
  assert.ok(award(e, 4, {}, 500, now + 4000).reason);
  for (let n = 5; n <= 9; n++) award(e, n, { tier: 'standard' });
  assert.equal(e.profile('a').counts.healing, 6);
  assert.equal(e.profile('a').games, 3);
  award(e, 10, { tier: 'party' });
  assert.equal(e.profile('a').counts.healing, 6);
  const solo = create();
  for (let n = 1; n <= 30; n++) award(solo, n, { players: ['a'] }, 1000);
  const p = solo.profile('a');
  assert.equal(p.counts.healing, 3);
  assert.equal(p.xp, 1000 + 100 + 100 + 150);
  assert.equal(award(solo, 31, { players: ['a'] }, 1000).coins, 0);
  assert.equal(award(solo, 32, { players: ['a'] }, 1000, now + 86400000).xp, 181);
});

test('携带规则由服务端决定，机器人同样满足点数和分类限制', () => {
  const rule = policy({ ...standard, points: 99, limit: 99 });
  assert.equal(checkLoadout(rule, ['standard-wuzhong', 'standard-shan']), 5);
  for (const group of [
    ['standard-wuzhong', 'standard-tao'],
    ['standard-sha', 'standard-sha'],
    ['pick'],
    ['unknown'],
    ['standard-sha', 'standard-shan', 'extra-jiu'],
  ])
    assert.throws(() => checkLoadout(rule, group));
  assert.throws(() => checkLoadout(policy({ tier: 'party', banned: [] }), ['standard-nanman', 'standard-wanjian']));
  assert.throws(() => policy({ tier: 'toString', banned: [] }));
  for (let i = 0; i < 100; i++) assert.ok(checkLoadout(rule, botItems(rule, 3)) <= 3);
});

function playDraft(items: Record<string, string[]>, draft = false) {
  let state = rules.create(people, 'identity', { debugMode: false }, { items, draft });
  const view = (id: string) => rules.view(state, id) as unknown as BattleView;
  const act = (id: string, action: Record<string, Json>) => {
    state = rules.apply(structuredClone(state), id, { turn: 1, ...action }).state;
  };
  const pick = () => {
    const id = view('a').heroSelection!.playerId;
    act(id, { type: 'choose-hero', heroId: view(id).heroSelection!.options[0].id });
  };
  return { view, act, pick, battle: () => state as unknown as Battle, used: () => rules.consumedItems!(state) };
}

test('选将道具按实际使用扣除，候选按座位保密且刷新视图不重抽', () => {
  const g = playDraft({ a: ['expand'], b: ['pick'], c: ['refresh'], d: [] }, true);
  for (let i = 0; i < 4; i++) {
    const id = g.view('a').heroSelection!.playerId;
    const offer = g.view(id).heroSelection!;
    assert.deepEqual(g.view(id).heroSelection, offer);
    assert.equal(g.view(id === 'a' ? 'b' : 'a').heroSelection!.options.length, 0);
    if (id === 'a') assert.equal(offer.options.length, 6);
    if (id === 'b') assert.ok(offer.options.length > 6);
    if (id === 'c') {
      assert.equal(offer.options.length, 4);
      const old = offer.options[0].id;
      g.act(id, { type: 'refresh-heroes' });
      assert.throws(() => g.act(id, { type: 'refresh-heroes' }));
      assert.throws(() => g.act(id, { type: 'choose-hero', heroId: old }));
    }
    g.pick();
  }
  assert.deepEqual(g.used(), { a: ['expand'], b: ['pick'], c: ['refresh'] });
});

test('换手气发生在额外发牌前，放弃不消耗，额外实体牌不参与两种洗牌', () => {
  const g = playDraft({ a: ['redraw', 'standard-wuzhong'], b: ['redraw'] });
  for (let i = 0; i < 4; i++) g.pick();
  const old = g.battle().seats[0].hand.map((c) => c.id);
  assert.equal(old.length, 4);
  assert.equal(g.view('a').openingChoice, 'choose');
  assert.equal(g.view('d').openingChoice, 'waiting');
  assert.equal('supplies' in g.view('d'), false);
  assert.deepEqual(g.used(), {});
  assert.throws(() => g.act('b', { type: 'opening-choice', redraw: true }));
  g.act('a', { type: 'opening-choice', redraw: true });
  assert.ok(g.battle().seats[0].hand.every((c) => !old.includes(c.id)));
  g.act('b', { type: 'opening-choice', redraw: false });
  assert.deepEqual(g.used(), { a: ['redraw', 'standard-wuzhong'] });
  assert.throws(() => g.act('a', { type: 'opening-choice', redraw: true }));
  const b = g.battle();
  const card = b.seats[0].hand.find((c) => c.extra)!;
  assert.equal(card.definition, 'standard-wuzhong');
  assert.ok(!g.view('b').seats[0].hand.some((c) => c.id === card.id));
  for (const recycle of [refillDeck, (b: Battle) => ensureDeckCards(b, 2)]) {
    const copy = structuredClone(b);
    copy.discard = [card, copy.deck[0]];
    copy.deck = [];
    recycle(copy);
    assert.equal(copy.deck.length, 1);
    assert.ok(!copy.deck[0].extra);
  }
});

test('房间隐藏其他人的携带详情，准备后锁定，实际发牌扣除，异常停止返还', () => {
  const e = create();
  for (let n = 1; n <= 4; n++) award(e, n);
  e.buy('a', 'standard-wuzhong', 'buy-00001');
  const id = 'three-kingdoms-duel';
  const info = { id, modes: [{ id: 'identity', minPlayers: 4, maxPlayers: 8 }] } as GameInfo;
  const rooms = new Rooms(new Map([[id, { info, rules, directory: '' }]]), 3000, () => {});
  rooms.progression = e;
  rooms.create(people[0], 'room', id, 'identity', '');
  const snapshot = (i: number) => rooms.snapshot(people[i]).room!;
  for (const player of people.slice(1)) rooms.join(player, snapshot(0).id, '');
  assert.throws(() => rooms.equip('a', ['standard-wuzhong']));
  assert.throws(() => rooms.setPolicy('b', standard));
  rooms.setPolicy('a', standard);
  assert.throws(() => rooms.equip('b', ['standard-shan']));
  rooms.equip('a', ['standard-wuzhong']);
  assert.deepEqual(snapshot(1).loadout, []);
  assert.equal(snapshot(1).carried!.a, 1);
  for (const player of people) rooms.ready(player.id, true);
  assert.throws(() => rooms.equip('a', []));
  rooms.start('a');
  assert.throws(() => rooms.shop('a'));
  assert.equal(e.profile('a').stock['standard-wuzhong'], 1);
  for (let i = 0; i < 4; i++) {
    const chooser = (snapshot(0).view as unknown as BattleView).heroSelection!.playerId;
    const room = snapshot(people.findIndex((p) => p.id === chooser));
    const offer = (room.view as unknown as BattleView).heroSelection!;
    rooms.action(chooser, room.matchId!, { type: 'choose-hero', heroId: offer.options[0].id, turn: 1 });
  }
  assert.equal(e.profile('a').stock['standard-wuzhong'], undefined);
  rooms.closeGame(id, '维护');
  assert.equal(e.profile('a').stock['standard-wuzhong'], 1);
});

test('两名玩家走完实际对局后按结算视图入账，重复查看不增加收益', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const e = create();
  const id = 'three-kingdoms-duel';
  const info = { id, modes: [{ id: 'duel', minPlayers: 2, maxPlayers: 2 }] } as GameInfo;
  const instant = {
    ...rules,
    create(...args: Parameters<typeof rules.create>) {
      const initial = rules.create(...args) as unknown as Battle;
      initial.judgmentPresentationEnabled = false;
      initial.discardPresentationEnabled = false;
      initial.cardPresentationEnabled = false;
      return initial as unknown as Json;
    },
  };
  const rooms = new Rooms(new Map([[id, { info, rules: instant, directory: '' }]]), 3000, () => {});
  rooms.progression = e;
  rooms.create(people[0], 'room', id, 'duel', '');
  const snapshot = (i: number) => rooms.snapshot(people[i]).room!;
  rooms.join(people[1], snapshot(0).id, '');
  rooms.configure('a', 'duel', 'test', undefined, { cardCounts: { strike: 24 }, debugMode: false });
  rooms.ready('a', true);
  rooms.ready('b', true);
  rooms.start('a');
  t.mock.timers.tick(30000);
  for (let i = 0; i < 100 && snapshot(0).matchId; i++) {
    let played = false;
    for (const idx of [0, 1]) {
      const current = snapshot(idx);
      const action = rules.botAction!(current.view, people[idx].id);
      if (!action) continue;
      rooms.action(people[idx].id, current.matchId!, action);
      played = true;
      break;
    }
    assert.ok(played);
  }
  assert.equal(snapshot(0).matchId, null);
  for (const i of [0, 1]) {
    const room = snapshot(i);
    assert.ok(room.lastResult);
    assert.ok(room.receipt!.coins > 0);
    assert.equal(e.profile(people[i].id).coins, room.receipt!.coins);
    assert.equal(e.profile(people[i].id).games, 1);
    assert.deepEqual(snapshot(i).receipt, room.receipt);
  }
});

test('普通结束不返还已用道具，进程中断后一次性返还，库存不可透支', () => {
  const db = new DatabaseSync(':memory:');
  const e = new Progression(db);
  award(e, 1);
  e.buy('a', 'standard-sha', 'request01');
  e.buy('a', 'standard-sha', 'request02');
  assert.throws(() => e.deliver('multi', { a: ['standard-sha'], b: ['standard-sha'] }));
  assert.equal(e.profile('a').stock['standard-sha'], 2);
  e.deliver('ended', { a: ['standard-sha'] });
  e.deliver('ended', { a: ['standard-sha'] });
  e.stop('ended');
  e.deliver('crash', { a: ['standard-sha'] });
  assert.throws(() => e.deliver('failed', { a: ['standard-sha'] }));
  assert.equal(e.profile('a').stock['standard-sha'], undefined);
  for (let i = 0; i < 2; i++) assert.equal(new Progression(db).profile('a').stock['standard-sha'], 1);
});

test('非法房间配置不能夹带免费道具，轻度娱乐和真人系数相乘', () => {
  assert.throws(() => rules.configureRoom!('identity', { items: { a: ['standard-wuzhong'] } }));
  assert.throws(() => rules.configureRoom!('identity', { supplies: { draft: true } }));
  const light = policy({ tier: 'light', limit: 8, points: 100, banned: ['standard-shan'] });
  assert.throws(() => checkLoadout(light, ['standard-wuzhong']));
  assert.throws(() => checkLoadout(light, ['standard-shan']));
  const e = create();
  const receipt = award(e, 1, { players: ['a', 'b'], tier: 'light' });
  assert.equal(receipt.coins, Math.floor(70 * 0.75 * 0.9) + 50);
  assert.equal(receipt.xp, Math.floor(145 * 0.75) + 100);
  assert.equal(e.profile('a').games, 0);
});
