import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import type { GameRoomProps, Json, Player } from '../packages/protocol/index.ts';
import { Rooms } from '../apps/server/src/rooms.ts';
import type { Plugin } from '../apps/server/src/plugins.ts';
import type { Battle, BattleView } from '../plugins/three-kingdoms-duel/model.ts';
import { createBattle } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { enqueueEvents } from '../plugins/three-kingdoms-duel/engine/frames.ts';
import { drain } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { CARD_PRESENTATION_MS } from '../plugins/three-kingdoms-duel/engine/card-presentation.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';
import { createBattleTable } from '../plugins/three-kingdoms-duel/battle-table.ts';

const players = [{ id: 'a', nickname: '甲' }, { id: 'b', nickname: '乙' }];
function fixture(ps: Player[] = players, cardPresentationMs = CARD_PRESENTATION_MS) {
  const battle = createBattle(duel, registry, ps, { cardCounts: { strike: 8, brace: 8 }, cardPresentationMs }, 0, false, true);
  const actor = battle.seats.find(seat => seat.id === battle.activeId)!;
  const target = battle.seats.find(seat => seat.id !== actor.id)!;
  const cards = [...battle.deck, ...battle.seats.flatMap(seat => seat.hand)];
  const attack = cards.find(card => card.definition === 'strike')!;
  const dodge = cards.find(card => card.definition === 'brace')!;
  moveCard(battle, attack.id, { kind: 'hand', playerId: actor.id });
  moveCard(battle, dodge.id, { kind: 'hand', playerId: target.id });
  const view = (id: string) => rules.view(battle as unknown as Json, id) as unknown as BattleView;
  const action = (id: string, value: Record<string, Json>) => rules.apply(battle as unknown as Json, id, { turn: battle.turn, ...value });
  const advance = () => {
    const next = rules.nextAutomatic!(battle as unknown as Json); assert.ok(next);
    rules.advanceAutomatic!(battle as unknown as Json, next.key);
  };
  return { battle, actor, target, attack, dodge, view, action, advance };
}

test('出牌和响应牌各自等待展示，期间不提前询问、结算或接受下一操作', () => {
  const s = fixture();
  s.action(s.actor.id, { type: 'play-card', cardId: s.attack.id, targetId: s.target.id });
  assert.equal(s.view(s.actor.id).cardPresentation?.kind, 'use');
  assert.equal(s.view(s.actor.id).processingCards?.find(card => card.id === s.attack.id)?.groupUse, undefined);
  assert.equal(s.view(s.target.id).choice, null);
  assert.equal(s.view(s.target.id).waiting?.title, '正在展示卡牌');
  assert.ok(s.view(s.actor.id).processingCards?.some(card => card.id === s.attack.id));
  assert.equal(rules.nextAutomatic!(s.battle as unknown as Json)?.delayMs, CARD_PRESENTATION_MS);
  assert.throws(() => s.action(s.actor.id, { type: 'end-turn' }), /正在展示卡牌/);
  assert.throws(() => rules.advanceAutomatic!(s.battle as unknown as Json, 'old-key'), /展示阶段已变化/);

  s.advance();
  const choice = s.view(s.target.id).choice?.own;
  assert.ok(choice);
  assert.ok(choice.cardIds.includes(s.dodge.id));
  s.action(s.target.id, { type: 'choose', choiceId: choice.id, selection: 'card', cardId: s.dodge.id });
  const groups = s.battle.clash!.events.filter(event => event.kind === 'enter');
  assert.deepEqual(groups.map(event => event.group.slot), ['main', 'secondary']);
  assert.equal(groups[0].group.contextId, groups[1].group.contextId);
  assert.deepEqual(groups.map(event => event.group.materialIds), [[s.attack.id], [s.dodge.id]]);
  assert.equal(s.view(s.actor.id).cardPresentation?.kind, 'respond');
  assert.equal(s.view(s.actor.id).choice, null);
  assert.ok(s.view(s.actor.id).processingCards?.some(card => card.id === s.dodge.id));
  assert.equal(s.target.hp, 4);
  assert.throws(() => s.action(s.target.id, { type: 'end-turn' }), /正在展示卡牌/);
  s.advance();
  assert.equal(s.view(s.actor.id).cardPresentation, null);
  assert.equal(s.target.hp, 4);
  assert.ok(s.battle.discard.some(card => card.id === s.dodge.id));
  assert.ok(s.battle.clash!.events.some(event => event.kind === 'move' && event.cardId === s.attack.id && event.to.kind === 'discard'));
  assert.ok(s.battle.clash!.events.some(event => event.kind === 'move' && event.cardId === s.dodge.id && event.to.kind === 'discard'));
});

test('交锋区对使用牌和响应牌分别记录真实出牌者，离开处理区后清除', () => {
  const s = fixture();
  s.actor.heroId = 'standard-caocao'; s.target.heroId = 'standard-zhangfei';
  s.action(s.actor.id, { type: 'play-card', cardId: s.attack.id, targetId: s.target.id });
  assert.equal(s.view(s.target.id).processingCards?.find(card => card.id === s.attack.id)?.playedBy, s.actor.id);
  // 即使飞行动画事件已经滚出缓存，重新连接后的展示仍保留出牌者。
  const restored = JSON.parse(JSON.stringify(s.battle)) as Battle;
  restored.cardFlights = [];
  assert.equal((rules.view(restored as unknown as Json, s.target.id) as BattleView).processingCards?.find(card => card.id === s.attack.id)?.playedBy, s.actor.id);
  s.advance();
  const choice = s.view(s.target.id).choice!.own!;
  s.action(s.target.id, { type: 'choose', choiceId: choice.id, selection: 'card', cardId: s.dodge.id });
  const cards = s.view(s.actor.id).processingCards!;
  assert.equal(cards.find(card => card.id === s.attack.id)?.playedBy, s.actor.id);
  assert.equal(cards.find(card => card.id === s.dodge.id)?.playedBy, s.target.id);
  s.advance();
  assert.equal(s.battle.processingCardPlayers, undefined);
  moveCard(s.battle, s.attack.id, { kind: 'processing' });
  assert.equal(s.view(s.actor.id).processingCards?.find(card => card.id === s.attack.id)?.playedBy, undefined);
});

test('交锋区同时展示不同武将打出的牌时，每张牌底部分别显示对应武将', () => {
  const s = fixture();
  s.actor.heroId = 'standard-caocao'; s.target.heroId = 'standard-zhangfei';
  s.action(s.actor.id, { type: 'play-card', cardId: s.attack.id, targetId: s.target.id });
  s.advance();
  const choice = s.view(s.target.id).choice!.own!;
  s.action(s.target.id, { type: 'choose', choiceId: choice.id, selection: 'card', cardId: s.dodge.id });
  const dom = new JSDOM('<main></main><div id="layer"></div>', { url: 'http://localhost/' });
  const win = dom.window;
  const previous = { document: globalThis.document, window: globalThis.window, HTMLButtonElement: globalThis.HTMLButtonElement,
    requestAnimationFrame: globalThis.requestAnimationFrame, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = win.document; globalThis.window = win as unknown as Window & typeof globalThis;
  globalThis.HTMLButtonElement = win.HTMLButtonElement;
  globalThis.requestAnimationFrame = (() => 0) as typeof requestAnimationFrame;
  globalThis.matchMedia = (() => ({ matches: true })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = win.getComputedStyle.bind(win) as typeof getComputedStyle;
  const props = { player: { id: s.actor.id, nickname: s.actor.nickname }, connected: true, message: '', asset: () => '/asset.png',
    room: { phase: 'playing', matchId: 'one', modeId: 'duel', name: '测试', hostId: s.actor.id },
    game: { modes: [{ id: 'duel', label: '测试' }] }, controls: { play: async () => true } } as unknown as GameRoomProps;
  try {
    const renderer = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, win.document.querySelector<HTMLElement>('#layer')!);
    const table = renderer.render(props, s.view(s.actor.id)); win.document.querySelector('main')!.append(table);
    const caption = (id: string) => table.querySelector<HTMLElement>(`.duel-center [data-card-id="${id}"]`)!.parentElement!.querySelector('.duel-card-actor');
    assert.equal(caption(s.attack.id)?.textContent, '曹操 · 出牌');
    assert.equal(caption(s.dodge.id)?.textContent, '张飞 · 出牌');
    renderer.reset();
  } finally {
    globalThis.document = previous.document; globalThis.window = previous.window; globalThis.HTMLButtonElement = previous.HTMLButtonElement;
    globalThis.requestAnimationFrame = previous.requestAnimationFrame; globalThis.matchMedia = previous.matchMedia; globalThis.getComputedStyle = previous.getComputedStyle;
    win.close();
  }
});

test('火攻展示手牌后先展示，再询问使用者是否弃牌', () => {
  const s = fixture(players, 1200);
  s.target.hand.find(card => card.id === s.dodge.id)!.suit = 'heart';
  s.actor.hand.find(card => card.id === s.attack.id)!.suit = 'heart';
  enqueueEvents(s.battle, [{ type: 'reveal-hand', sourceId: s.actor.id, targetId: s.target.id }]);
  drain(s.battle, duel, registry);
  const show = s.view(s.target.id).choice!.own!;
  s.action(s.target.id, { type: 'choose', choiceId: show.id, selection: 'card', cardId: s.dodge.id });
  assert.equal(s.view(s.actor.id).cardPresentation?.kind, 'reveal');
  assert.equal(rules.nextAutomatic!(s.battle as unknown as Json)?.delayMs, 1200);
  assert.equal(s.view(s.actor.id).revealedHandCard?.card.id, s.dodge.id);
  assert.equal(s.view(s.actor.id).choice, null);
  assert.equal(s.target.hand.some(card => card.id === s.dodge.id), true);
  s.advance();
  const payment = s.view(s.actor.id).choice!.own!;
  assert.ok(payment.cardIds.includes(s.attack.id));
  s.action(s.actor.id, { type: 'choose', choiceId: payment.id, selection: 'pass' });
  assert.equal(s.target.hp, 4);
});

test('丈八蛇矛两张实体牌同时展示，只等待一次', () => {
  const s = fixture();
  const cards = [...s.battle.deck, ...s.battle.seats.flatMap(seat => seat.hand)];
  const weapon = cards.find(card => card.id !== s.attack.id && card.id !== s.dodge.id && card.definition === 'strike')!;
  weapon.definition = 'standard-zhangba';
  moveCard(s.battle, weapon.id, { kind: 'equipment', playerId: s.actor.id, slot: 'weapon' });
  const materials = cards.filter(card => card.definition === 'brace' && card.id !== s.dodge.id).slice(0, 2);
  for (const card of materials) moveCard(s.battle, card.id, { kind: 'hand', playerId: s.actor.id });
  s.action(s.actor.id, { type: 'use-skill', skillId: 'standard-zhangba', materialIds: materials.map(card => card.id), targetIds: [s.target.id] });
  const flights = s.view(s.actor.id).cardFlights!.filter(flight => materials.some(card => card.id === flight.card.id));
  assert.equal(flights.length, 2);
  assert.ok(flights.every(flight => flight.materialGroup?.count === 2));
  assert.ok(materials.every(material => s.view(s.target.id).processingCards?.find(card => card.id === material.id)?.playedBy === s.actor.id));
  assert.equal(rules.nextAutomatic!(s.battle as unknown as Json)?.delayMs, CARD_PRESENTATION_MS);
  s.advance();
  assert.equal(s.view(s.actor.id).cardPresentation, null);
  assert.ok(s.view(s.target.id).choice?.own);
});

test('判定期间打出无懈时使用房间等待时间，判定本身的计时不变', () => {
  const battle = createBattle(duel, registry, players, { cardCounts: { strike: 8, brace: 8 }, cardPresentationMs: 1200 }, 0, true, true);
  const target = battle.seats.find(seat => seat.id !== battle.activeId)!;
  const delayed = battle.deck[0]; delayed.definition = 'standard-lebu';
  moveCard(battle, delayed.id, { kind: 'judgment', playerId: target.id, ruleId: 'standard-lebu' });
  const counter = battle.deck[0]; counter.definition = 'standard-wuxie';
  moveCard(battle, counter.id, { kind: 'hand', playerId: target.id });
  battle.responseWindows = ['counter'];
  enqueueEvents(battle, [{ type: 'judge', targetId: target.id, ruleId: 'standard-lebu', delayedCardId: delayed.id }]);
  drain(battle, duel, registry);
  assert.equal(battle.judgmentPresentation?.stage, 'enter');
  const enter = rules.nextAutomatic!(battle as unknown as Json)!;
  assert.equal(enter.delayMs, 200);
  rules.advanceAutomatic!(battle as unknown as Json, enter.key);
  const before = rules.view(battle as unknown as Json, target.id) as BattleView;
  assert.ok(before.choice?.own);
  rules.apply(battle as unknown as Json, target.id, { type: 'choose', turn: battle.turn,
    choiceId: before.choice.own.id, selection: 'card', cardId: counter.id });
  assert.equal(battle.judgmentPresentation?.stage, 'waiting');
  assert.equal(battle.cardPresentation?.kind, 'respond');
  const showCounter = rules.nextAutomatic!(battle as unknown as Json)!;
  assert.equal(showCounter.delayMs, 1200);
  rules.advanceAutomatic!(battle as unknown as Json, showCounter.key);
  assert.equal(battle.cardPresentation, null);
  assert.equal(battle.judgmentPresentation?.stage, 'depart');
  assert.equal(rules.nextAutomatic!(battle as unknown as Json)?.delayMs, 650);
});

test('房间设置的等待时间控制出牌和机器人响应，计时结束后才推进', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const host = players[0];
  let battle: Battle;
  let attackId = '';
  const plugin: Plugin = {
    directory: '', info: { id: 'three-kingdoms-duel', version: '0.15.26', apiVersion: 5, name: '测试', clientUrl: '', assetBase: '',
      modes: [{ id: 'duel', label: '测试', minPlayers: 2, maxPlayers: 2 }] },
    rules: { ...rules, botTiming: undefined, create(ps, _mode, options) {
      const setup = fixture(ps, (options as { cardPresentationMs: number }).cardPresentationMs);
      battle = setup.battle; attackId = setup.attack.id;
      assert.equal(setup.actor.id, host.id);
      return battle as unknown as Json;
    } },
  };
  const rooms = new Rooms(new Map([[plugin.info.id, plugin]]), 5000, () => {});
  rooms.create(host, '测试', plugin.info.id, 'duel', '');
  rooms.configure(host.id, 'duel', '测试', undefined, { cardCounts: { strike: 8, brace: 8 }, cardPresentationMs: 1200 });
  assert.equal((rooms.snapshot(host).room!.gameOptions as { cardPresentationMs: number }).cardPresentationMs, 1200);
  rooms.addBot(host.id); rooms.ready(host.id, true); rooms.start(host.id);
  const view = () => rooms.snapshot(host).room!.view as BattleView;
  const botId = rooms.snapshot(host).room!.members.find(member => member.bot)!.id;
  try {
    rooms.action(host.id, rooms.snapshot(host).room!.matchId!, { type: 'play-card', turn: view().turn, cardId: attackId, targetId: botId });
    assert.equal(view().cardPresentation?.kind, 'use');
    t.mock.timers.tick(1199);
    assert.equal(view().cardPresentation?.kind, 'use');
    assert.equal(view().choice, null);
    t.mock.timers.tick(1);
    assert.equal(view().cardPresentation, null);
    assert.equal(view().choice?.kind, 'waiting');
    t.mock.timers.tick(100);
    assert.equal(view().cardPresentation?.kind, 'respond');
    assert.equal(view().seats.find(seat => seat.id === botId)!.hp, 4);
    t.mock.timers.tick(1199);
    assert.equal(view().cardPresentation?.kind, 'respond');
    t.mock.timers.tick(1);
    assert.equal(view().cardPresentation, null);
    assert.equal(view().seats.find(seat => seat.id === botId)!.hp, 4);
    assert.equal(rooms.snapshot(host).notice, null);
  } finally { rooms.finishByHost(host.id); }
});

test('不同房间的展示时间互不影响，零毫秒会立即进入后续流程', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const attacks = new Map<string, string>();
  const plugin: Plugin = {
    directory: '', info: { id: 'three-kingdoms-duel', version: '0.15.26', apiVersion: 5, name: '测试', clientUrl: '', assetBase: '',
      modes: [{ id: 'duel', label: '测试', minPlayers: 2, maxPlayers: 2 }] },
    rules: { ...rules, botTiming: undefined, botAction: () => null, create(ps, _mode, options) {
      const setup = fixture(ps, (options as { cardPresentationMs: number }).cardPresentationMs);
      assert.equal(setup.actor.id, ps[0].id);
      attacks.set(ps[0].id, setup.attack.id);
      return setup.battle as unknown as Json;
    } },
  };
  const rooms = new Rooms(new Map([[plugin.info.id, plugin]]), 5000, () => {});
  const [first, second] = players;
  for (const host of players) { rooms.create(host, '测试', plugin.info.id, 'duel', ''); rooms.addBot(host.id); }
  rooms.configure(first.id, 'duel', '测试', undefined, { cardCounts: { strike: 8, brace: 8 }, cardPresentationMs: 0 });
  assert.equal((rooms.snapshot(second).room!.gameOptions as { cardPresentationMs: number }).cardPresentationMs, 1000);
  try {
    for (const host of players) {
      rooms.ready(host.id, true); rooms.start(host.id);
      const room = rooms.snapshot(host).room!;
      const botId = room.members.find(member => member.bot)!.id;
      rooms.action(host.id, room.matchId!, { type: 'play-card', turn: 1, cardId: attacks.get(host.id)!, targetId: botId });
    }
    const view = (host: Player) => rooms.snapshot(host).room!.view as BattleView;
    t.mock.timers.tick(0);
    assert.equal(view(first).cardPresentation, null);
    assert.equal(view(second).cardPresentation?.kind, 'use');
    t.mock.timers.tick(999);
    assert.equal(view(second).cardPresentation?.kind, 'use');
    t.mock.timers.tick(1);
    assert.equal(view(second).cardPresentation, null);
  } finally { for (const host of players) rooms.finishByHost(host.id); }
});
