import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { JSDOM } from 'jsdom';
import type { GameRoomProps, Json } from '../packages/protocol/index.ts';
import { createBattle } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';
import { createBattleTable } from '../plugins/three-kingdoms-duel/battle-table.ts';
import type { BattleView, PublicCard } from '../plugins/three-kingdoms-duel/model.ts';
import { roomStyle } from '../plugins/three-kingdoms-duel/room-style.ts';

test('回合标记从上一名玩家飞向下一名玩家，刷新牌桌不会重启动画', () => {
  const dom = new JSDOM('<main></main><div id="layer"></div>', { url: 'http://localhost/' }); const win = dom.window;
  const previous = { document: globalThis.document, window: globalThis.window, HTMLButtonElement: globalThis.HTMLButtonElement,
    requestAnimationFrame: globalThis.requestAnimationFrame, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = win.document; globalThis.window = win as unknown as Window & typeof globalThis; globalThis.HTMLButtonElement = win.HTMLButtonElement;
  const frames: FrameRequestCallback[] = [];
  globalThis.requestAnimationFrame = ((fn: FrameRequestCallback) => { frames.push(fn); return frames.length; }) as typeof requestAnimationFrame;
  globalThis.matchMedia = (() => ({ matches: false })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = win.getComputedStyle.bind(win) as typeof getComputedStyle;
  win.HTMLElement.prototype.getBoundingClientRect = function() {
    const x = this.closest('[data-player-id="b"]') ? 500 : 100;
    const width = x === 500 ? 30 : 36, height = x === 500 ? 35 : 42;
    return { x, y: 100, left: x, top: 100, width, height, right: x + width, bottom: 100 + height, toJSON() {} } as DOMRect;
  };
  const motions: { frames: Keyframe[]; animation: Animation }[] = [];
  win.HTMLElement.prototype.animate = function(keyframes) {
    const animation = { onfinish: null, oncancel: null, cancel() {} } as unknown as Animation;
    motions.push({ frames: keyframes as Keyframe[], animation }); return animation;
  };
  const battle = createBattle(duel, registry, [{ id: 'a', nickname: '甲' }, { id: 'b', nickname: '乙' }], { cardCounts: { strike: 8 } }, 0);
  const view = rules.view(battle as unknown as Json, 'a') as unknown as BattleView;
  view.activeId = 'a'; view.turn = 1;
  const props = { player: { id: 'a', nickname: '甲' }, connected: true, message: '', asset: () => '/asset.gif',
    room: { phase: 'playing', matchId: 'one', modeId: 'duel', name: '测试', hostId: 'a' }, game: { modes: [{ id: 'duel', label: '测试' }] },
    controls: { play: async () => true } } as unknown as GameRoomProps;
  try {
    const renderer = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, win.document.querySelector<HTMLElement>('#layer')!);
    const render = () => { const table = renderer.render(props, view); win.document.querySelector('main')!.replaceChildren(table); return table; };
    const flush = () => { while (frames.length) frames.splice(0).forEach(fn => fn(0)); };
    render(); flush();
    view.activeId = 'b'; view.turn = 2;
    const next = render(); flush();
    assert.equal(motions.length, 1);
    assert.equal(motions[0].frames[0].transform, 'translate(100px, 100px)');
    assert.equal(motions[0].frames[1].transform, 'translate(500px, 100px)');
    assert.equal(motions[0].frames[0].width, '36px'); assert.equal(motions[0].frames[0].height, '42px');
    assert.equal(motions[0].frames[1].width, '30px'); assert.equal(motions[0].frames[1].height, '35px');
    assert.equal(win.document.querySelector<HTMLElement>('.duel-turn-flight')?.style.objectFit, 'contain');
    assert.equal(next.querySelector<HTMLElement>('.duel-turn-indicator')?.style.visibility, 'hidden');
    const refreshed = render(); flush();
    assert.equal(motions.length, 1);
    assert.equal(refreshed.querySelector<HTMLElement>('.duel-turn-indicator')?.style.visibility, 'hidden');
    motions[0].animation.onfinish?.call(motions[0].animation, {} as AnimationPlaybackEvent);
    assert.equal(refreshed.querySelector<HTMLElement>('.duel-turn-indicator')?.style.visibility, '');
    assert.equal(win.document.querySelectorAll('.duel-turn-flight').length, 0);
    renderer.reset();
  } finally { Object.assign(globalThis, previous); win.close(); }
});

test('五谷弹框已展开时，其他牌飞行不会隐藏弹框，从槽位层级高于弹框', () => {
  const dom = new JSDOM('<main></main><div id="layer"></div>', { url: 'http://localhost/' }); const win = dom.window;
  const previous = { document: globalThis.document, window: globalThis.window, HTMLButtonElement: globalThis.HTMLButtonElement,
    requestAnimationFrame: globalThis.requestAnimationFrame, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = win.document; globalThis.window = win as unknown as Window & typeof globalThis; globalThis.HTMLButtonElement = win.HTMLButtonElement;
  globalThis.requestAnimationFrame = (() => 0) as typeof requestAnimationFrame;
  globalThis.matchMedia = (() => ({ matches: false })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = win.getComputedStyle.bind(win) as typeof getComputedStyle;
  const battle = createBattle(duel, registry, [{ id: 'a', nickname: '甲' }, { id: 'b', nickname: '乙' }], { cardCounts: { strike: 8 } }, 0);
  const view = rules.view(battle as unknown as Json, 'a') as unknown as BattleView;
  const card: PublicCard = { id: 'harvest', label: '杀', definitionId: 'standard-sha', description: '', category: 'attack' };
  const counter: PublicCard = { id: 'counter', label: '无懈可击', definitionId: 'standard-wuxie', description: '', category: 'tactic' };
  const props = { player: { id: 'a', nickname: '甲' }, connected: true, message: '', asset: () => '/asset.png',
    room: { phase: 'playing', matchId: 'one', modeId: 'duel', name: '测试', hostId: 'a' }, game: { modes: [{ id: 'duel', label: '测试' }] },
    controls: { play: async () => true } } as unknown as GameRoomProps;
  try {
    const renderer = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, win.document.querySelector<HTMLElement>('#layer')!);
    const render = () => { const table = renderer.render(props, view); win.document.querySelector('main')!.replaceChildren(table); return table; };
    view.sharedCards = [card]; render();
    view.sharedTargetId = 'b';
    view.waiting = { title: '等待玩家响应', own: false, kind: 'hidden-response' };
    view.cardFlights = [{ seq: 1, playerId: 'b', card: counter }];
    const table = render();
    assert.equal(table.querySelector<HTMLElement>('.duel-harvest-picker')?.hidden, false);
    assert.ok(table.classList.contains('duel-harvest-active'));
    assert.ok(table.querySelector('.duel-seat[data-player-id="b"]')?.classList.contains('targeted'));
    assert.ok(!table.querySelector('.duel-seat[data-player-id="a"]')?.classList.contains('targeted'));
    assert.equal(table.querySelectorAll('.duel-waiting-icon').length, 2);
    assert.match(roomStyle, /\.duel-harvest-active \.duel-clash-slot\[data-clash-slot="secondary"\] \{ z-index: 10/);
    renderer.reset();
  } finally { Object.assign(globalThis, previous); win.close(); }
});

test('五谷待选牌超过三张时按两排排列', () => {
  const dom = new JSDOM('<main></main><div id="layer"></div>', { url: 'http://localhost/' }); const win = dom.window;
  const previous = { document: globalThis.document, window: globalThis.window, HTMLButtonElement: globalThis.HTMLButtonElement,
    requestAnimationFrame: globalThis.requestAnimationFrame, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = win.document; globalThis.window = win as unknown as Window & typeof globalThis; globalThis.HTMLButtonElement = win.HTMLButtonElement;
  globalThis.requestAnimationFrame = (() => 0) as typeof requestAnimationFrame;
  globalThis.matchMedia = (() => ({ matches: true })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = win.getComputedStyle.bind(win) as typeof getComputedStyle;
  const battle = createBattle(duel, registry, [{ id: 'a', nickname: '甲' }, { id: 'b', nickname: '乙' }], { cardCounts: { strike: 8 } }, 0);
  const view = rules.view(battle as unknown as Json, 'a') as unknown as BattleView;
  const props = { player: { id: 'a', nickname: '甲' }, connected: true, message: '', asset: () => '/asset.png',
    room: { phase: 'playing', matchId: 'one', modeId: 'duel', name: '测试', hostId: 'a' }, game: { modes: [{ id: 'duel', label: '测试' }] },
    controls: { play: async () => true } } as unknown as GameRoomProps;
  try {
    const renderer = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, win.document.querySelector<HTMLElement>('#layer')!);
    for (const count of [3, 4, 5, 8]) {
      view.sharedCards = Array.from({ length: count }, (_, index) => ({ id: `card-${index}`, label: '杀', definitionId: 'standard-sha', description: '', category: 'attack' }));
      const table = renderer.render(props, view); win.document.querySelector('main')!.replaceChildren(table);
      const cards = table.querySelector<HTMLElement>('.duel-harvest-picker .duel-shared-cards')!;
      assert.equal(cards.children.length, count);
      assert.equal(cards.classList.contains('many'), count > 3);
      assert.equal(cards.style.getPropertyValue('--card-columns'), count > 3 ? String(Math.ceil(count / 2)) : '');
    }
    renderer.reset();
  } finally { Object.assign(globalThis, previous); win.close(); }
});

test('五谷每次选牌后立即飞向对应玩家，弹框保留已选牌', async () => {
  const dom = new JSDOM('<main></main><div id="layer"></div>', { url: 'http://localhost/' }); const win = dom.window;
  const previous = { document: globalThis.document, window: globalThis.window, HTMLButtonElement: globalThis.HTMLButtonElement,
    requestAnimationFrame: globalThis.requestAnimationFrame, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = win.document; globalThis.window = win as unknown as Window & typeof globalThis; globalThis.HTMLButtonElement = win.HTMLButtonElement;
  const frames: FrameRequestCallback[] = [];
  globalThis.requestAnimationFrame = ((fn: FrameRequestCallback) => { frames.push(fn); return frames.length; }) as typeof requestAnimationFrame;
  globalThis.matchMedia = (() => ({ matches: false })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = win.getComputedStyle.bind(win) as typeof getComputedStyle;
  const rect = (x: number, y: number, width: number, height: number) => ({ x, y, left: x, top: y, width, height, right: x + width, bottom: y + height, toJSON() {} }) as DOMRect;
  win.HTMLElement.prototype.getBoundingClientRect = function() {
    if (this.classList.contains('duel-hand-count')) return rect(800, 100, 45, 45);
    if (this.classList.contains('duel-hand')) return rect(500, 600, 260, 100);
    if (this.classList.contains('duel-shared-card')) return rect(this.dataset.cardId === 'one' ? 250 : 400, 200, 100, 140);
    return rect(100, 100, 130, 180);
  };
  const motions: Keyframe[][] = [];
  win.HTMLElement.prototype.animate = function(frames) { motions.push(frames as Keyframe[]); return { onfinish: null, oncancel: null } as unknown as Animation; };
  const battle = createBattle(duel, registry, [{ id: 'a', nickname: '甲' }, { id: 'b', nickname: '乙' }], { cardCounts: { strike: 8 } }, 0);
  const view = rules.view(battle as unknown as Json, 'a') as unknown as BattleView;
  view.seats[0].hero = '曹操'; view.seats[1].hero = '张飞';
  const card = (id: string): PublicCard => ({ id, label: '杀', definitionId: 'standard-sha', description: '', category: 'attack' });
  const one = card('one'), two = card('two');
  const props = { player: { id: 'a', nickname: '甲' }, connected: true, message: '', asset: () => '/asset.png',
    room: { phase: 'playing', matchId: 'one', modeId: 'duel', name: '测试', hostId: 'a' }, game: { modes: [{ id: 'duel', label: '测试' }] },
    controls: { play: async () => true } } as unknown as GameRoomProps;
  try {
    const layer = win.document.querySelector<HTMLElement>('#layer')!;
    const renderer = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, layer);
    const render = () => { const table = renderer.render(props, view); win.document.querySelector('main')!.replaceChildren(table); return table; };
    const flush = () => { while (frames.length) frames.splice(0).forEach(fn => fn(0)); };
    view.sharedCards = [one, two]; view.sharedBatches = []; view.zoneFlights = [];
    render(); flush();
    view.sharedCards = [{ ...one, selectedBy: 'a' }, two];
    view.seats[0].hand = [{ ...one, source: registry.cards.get('standard-sha')!.source, canUse: true, target: null, targets: null }];
    view.zoneFlights = [{ seq: 1, card: one, from: { kind: 'processing' }, to: { kind: 'hand', playerId: 'a' }, sharedGroupId: 'harvest' }];
    const selected = render(); flush();
    assert.equal(selected.querySelector('.duel-shared-owner')?.textContent, '曹操');
    assert.equal(selected.querySelectorAll('.duel-shared-card').length, 2);
    assert.notEqual(selected.querySelector<HTMLElement>('.duel-hand [data-card-id=one]')?.style.visibility, 'hidden');
    assert.equal(motions.length, 1);
    view.sharedCards = [{ ...one, selectedBy: 'a' }, { ...two, selectedBy: 'b' }];
    view.zoneFlights.push({ seq: 2, card: two, from: { kind: 'processing' }, to: { kind: 'hand', playerId: 'b' }, sharedGroupId: 'harvest' });
    const second = render(); flush();
    assert.equal(second.querySelectorAll('.duel-shared-card').length, 2);
    assert.deepEqual([...second.querySelectorAll('.duel-shared-owner')].map(node => node.textContent), ['曹操', '张飞']);
    assert.equal(motions.length, 2);
    assert.notEqual(motions[0][1].transform, motions[1][1].transform);
    renderer.reset();
  } finally { Object.assign(globalThis, previous); win.close(); }
});
