import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import type { GameRoomProps, Json } from '../packages/protocol/index.ts';
import type { BattleView } from '../plugins/three-kingdoms-duel/model.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';
import { createBattleTable } from '../plugins/three-kingdoms-duel/battle-table.ts';

const players = ['a', 'b', 'c', 'd'].map(id => ({ id, nickname: id }));

test('各玩家未选将时显示待选状态，选定后对所有人显示实际武将', () => {
  let state = rules.create(players, 'identity', rules.configureRoom!('identity'));
  const view = (id: string) => rules.view(state, id) as BattleView;
  for (const player of players) {
    const seats = view(player.id).seats;
    assert.ok(seats.every(seat => seat.heroPending && seat.hero === '待选武将' && !seat.heroId));
  }
  const chooser = view('a').heroSelection!.playerId;
  const hero = view(chooser).heroSelection!.options[0];
  state = rules.apply(state, chooser, { type: 'choose-hero', turn: 1, heroId: hero.id } as Json).state;
  state = JSON.parse(JSON.stringify(state)) as Json;
  for (const player of players) {
    const seats = view(player.id).seats;
    const selected = seats.find(seat => seat.id === chooser)!;
    assert.equal(selected.heroPending, undefined); assert.equal(selected.heroId, hero.id); assert.equal(selected.hero, hero.label);
    assert.ok(seats.filter(seat => seat.id !== chooser).every(seat => seat.heroPending && !seat.heroId));
  }
  while (view('a').heroSelection) {
    const playerId = view('a').heroSelection!.playerId;
    const chosen = view(playerId).heroSelection!.options[0];
    state = rules.apply(state, playerId, { type: 'choose-hero', turn: 1, heroId: chosen.id } as Json).state;
  }
  assert.ok(view('a').seats.every(seat => !seat.heroPending && !!seat.heroId));
});

test('选将时牌桌使用素材包背面，不显示临时武将名、体力和详情', () => {
  let state = rules.create(players, 'identity', rules.configureRoom!('identity'));
  const view = () => rules.view(state, 'a') as BattleView;
  const dom = new JSDOM('<main></main><div id="layer"></div>', { url: 'http://localhost/' }); const win = dom.window;
  const old = { document: globalThis.document, window: globalThis.window, HTMLButtonElement: globalThis.HTMLButtonElement,
    requestAnimationFrame: globalThis.requestAnimationFrame, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = win.document; globalThis.window = win as unknown as Window & typeof globalThis; globalThis.HTMLButtonElement = win.HTMLButtonElement;
  globalThis.requestAnimationFrame = (() => 0) as typeof requestAnimationFrame;
  globalThis.matchMedia = (() => ({ matches: true })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = win.getComputedStyle.bind(win) as typeof getComputedStyle;
  const props = { player: players[0], connected: true, message: '', asset: (name: string) => `/assets/${name}`,
    room: { phase: 'playing', matchId: 'one', modeId: 'identity', name: '测试', hostId: 'a' }, game: { modes: [{ id: 'identity', label: '身份局' }] },
    controls: { play: async () => true } } as unknown as GameRoomProps;
  try {
    const renderer = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, win.document.querySelector<HTMLElement>('#layer')!);
    const render = () => { const table = renderer.render(props, view()); win.document.querySelector('main')!.replaceChildren(table); return table; };
    const initial = render();
    for (const player of players) {
      const panel = initial.querySelector<HTMLElement>(`.duel-seat[data-player-id="${player.id}"]`)!;
      assert.ok(panel.classList.contains('awaiting-hero'));
      assert.equal(panel.querySelector<HTMLImageElement>('.duel-portrait')?.getAttribute('src'), '/assets/hero_back.png');
      assert.equal(panel.querySelector('.duel-hero, .duel-health, .duel-hero-detail-trigger, .duel-seat-frame, .duel-turn-indicator'), null);
      assert.equal(panel.querySelector('.duel-nickname-text')?.textContent, player.nickname);
    }
    const chooser = view().heroSelection!.playerId;
    const hero = (rules.view(state, chooser) as BattleView).heroSelection!.options[0];
    state = rules.apply(state, chooser, { type: 'choose-hero', turn: 1, heroId: hero.id } as Json).state;
    const after = render();
    const selected = after.querySelector<HTMLElement>(`.duel-seat[data-player-id="${chooser}"]`)!;
    assert.ok(!selected.classList.contains('awaiting-hero'));
    assert.equal(selected.querySelector('.duel-hero')?.textContent, hero.label);
    assert.ok(selected.querySelector('.duel-health')); assert.ok(selected.querySelector('.duel-hero-detail-trigger'));
    assert.equal(after.querySelectorAll('.duel-seat[data-player-id].awaiting-hero').length, players.length - 1);
    assert.equal(after.querySelector('.duel-seat[data-player-id] .duel-turn-indicator'), null);
    renderer.reset();
  } finally { Object.assign(globalThis, old); win.close(); }
});
