import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import type { GameRoomProps, Json } from '../packages/protocol/index.ts';
import type { BattleView } from '../plugins/three-kingdoms-duel/model.ts';
import { createBattle } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';
import { createBattleTable } from '../plugins/three-kingdoms-duel/battle-table.ts';

test('牌桌更新时保留局部滑动位置，新选择重新显示操作按钮', () => {
  const dom = new JSDOM('<main></main><div id="layer"></div>', { url: 'http://localhost/' });
  const win = dom.window;
  const previous = { document: globalThis.document, window: globalThis.window, HTMLButtonElement: globalThis.HTMLButtonElement,
    requestAnimationFrame: globalThis.requestAnimationFrame, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = win.document; globalThis.window = win as unknown as Window & typeof globalThis; globalThis.HTMLButtonElement = win.HTMLButtonElement;
  const frames: FrameRequestCallback[] = [];
  globalThis.requestAnimationFrame = ((callback: FrameRequestCallback) => { frames.push(callback); return frames.length; }) as typeof requestAnimationFrame;
  globalThis.matchMedia = (() => ({ matches: true })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = win.getComputedStyle.bind(win) as typeof getComputedStyle;
  const players = [{ id: 'a', nickname: '甲' }, { id: 'b', nickname: '乙' }];
  const battle = createBattle(duel, registry, players, { cardCounts: { strike: 8 } }, 0);
  const view = rules.view(battle as unknown as Json, 'a') as unknown as BattleView;
  const props = { player: players[0], connected: true, message: '', asset: () => '/asset.png',
    room: { phase: 'playing', matchId: 'one', modeId: 'duel', name: '测试', hostId: 'a' },
    game: { name: '三国', modes: [{ id: 'duel', label: '一对一' }] }, controls: { play: async () => true } } as unknown as GameRoomProps;
  try {
    const renderer = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, win.document.querySelector<HTMLElement>('#layer')!);
    const flush = () => { while (frames.length) frames.splice(0).forEach(callback => callback(0)); };
    const render = () => { const table = renderer.render(props, view); win.document.querySelector('main')!.replaceChildren(table); flush(); return table; };
    let table = render();
    const stage = table.querySelector<HTMLElement>('.duel-stage')!;
    const toolbar = table.querySelector<HTMLElement>('.duel-toolbar')!;
    const hand = table.querySelector<HTMLElement>('.duel-hand')!;
    stage.scrollTop = 40; toolbar.scrollLeft = 80; hand.scrollLeft = 50;
    for (const node of [stage, toolbar, hand]) node.dispatchEvent(new win.Event('scroll'));
    table = render();
    assert.equal(table.querySelector<HTMLElement>('.duel-stage')!.scrollTop, 40);
    assert.equal(table.querySelector<HTMLElement>('.duel-toolbar')!.scrollLeft, 80);
    assert.equal(table.querySelector<HTMLElement>('.duel-hand')!.scrollLeft, 50);
    view.choice = { kind: 'select-players', own: { id: 'next', text: '选择目标', cardIds: [], playerIds: ['a'], min: 1, max: 1, canPass: false } };
    view.waiting = { title: '请选择目标', own: true };
    table = render();
    assert.equal(table.querySelector<HTMLElement>('.duel-toolbar')!.scrollLeft, 0);
    assert.equal(table.querySelector<HTMLElement>('.duel-stage')!.scrollTop, 40);
    props.room.matchId = 'two';
    table = render();
    assert.equal(table.querySelector<HTMLElement>('.duel-stage')!.scrollTop, 0);
    assert.equal(table.querySelector<HTMLElement>('.duel-hand')!.scrollLeft, 0);
    renderer.reset();
  } finally { Object.assign(globalThis, previous); win.close(); }
});
