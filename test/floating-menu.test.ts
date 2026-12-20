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

test('浮动菜单整合房间信息、音量和结算记录，状态更新后保留打开状态', async () => {
  const dom = new JSDOM('<main></main><div id="layer"></div>', { url: 'http://localhost/' });
  const win = dom.window;
  const previous = { document: globalThis.document, window: globalThis.window, HTMLButtonElement: globalThis.HTMLButtonElement,
    requestAnimationFrame: globalThis.requestAnimationFrame, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = win.document; globalThis.window = win as unknown as Window & typeof globalThis; globalThis.HTMLButtonElement = win.HTMLButtonElement;
  globalThis.requestAnimationFrame = (() => 0) as typeof requestAnimationFrame;
  globalThis.matchMedia = (() => ({ matches: true })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = win.getComputedStyle.bind(win) as typeof getComputedStyle;
  const players = [{ id: 'a', nickname: '甲' }, { id: 'b', nickname: '乙' }];
  const battle = createBattle(duel, registry, players, { cardCounts: { strike: 8 } }, 0);
  const view = rules.view(battle as unknown as Json, 'a') as unknown as BattleView;
  const settings = { bgm: 50, effects: 50 };
  let finished = 0, left = 0;
  const props = { player: players[0], connected: true, message: '', asset: () => '/asset.png',
    room: { phase: 'playing', matchId: 'one', modeId: 'duel', name: '我的房间', hostId: 'a' },
    game: { name: '三国', modes: [{ id: 'duel', label: '一对一' }] },
    controls: { play: async () => true, finish: () => { finished++; }, leave: () => { left++; } } } as unknown as GameRoomProps;
  try {
    const renderer = createBattleTable({ get: () => settings, set: (name, value) => { settings[name] = value; } }, win.document.querySelector<HTMLElement>('#layer')!);
    const render = () => { const table = renderer.render(props, view); win.document.querySelector('main')!.replaceChildren(table); return table; };
    let table = render();
    assert.equal(table.querySelector('.duel-topbar'), null);
    assert.equal(table.querySelectorAll('.duel-menu').length, 1);
    let menu = table.querySelector<HTMLDetailsElement>('.duel-menu')!;
    const summary = menu.querySelector<HTMLElement>('summary')!;
    assert.equal(summary.getAttribute('aria-label'), '房间菜单');
    assert.equal(menu.open, false);
    summary.click(); await Promise.resolve();
    assert.equal(menu.open, true);
    assert.match(menu.textContent!, /我的房间/);
    assert.match(menu.textContent!, /一对一.*第 1 回合/);
    const bgm = menu.querySelector<HTMLInputElement>('input[aria-label="背景音乐音量"]')!;
    bgm.value = '35'; bgm.dispatchEvent(new win.Event('input', { bubbles: true }));
    assert.equal(settings.bgm, 35);

    table = render();
    menu = table.querySelector<HTMLDetailsElement>('.duel-menu')!;
    assert.equal(menu.open, true);
    const logButton = menu.querySelector<HTMLButtonElement>('.duel-log-button')!;
    assert.equal(logButton.textContent, '结算记录');
    const log = table.querySelector<HTMLElement>('.duel-log-dialog')!;
    assert.equal(log.hidden, true);
    logButton.click();
    assert.equal(menu.open, false);
    assert.equal(log.hidden, false);
    assert.notEqual(log.getAttribute('aria-modal'), 'true');
    assert.equal(log.querySelector<HTMLInputElement>('.duel-log-hero-toggle input')!.checked, true);
    table = render();
    assert.equal(table.querySelector<HTMLElement>('.duel-log-dialog')!.hidden, false);
    menu = table.querySelector<HTMLDetailsElement>('.duel-menu')!;
    assert.equal(menu.open, false);

    menu.querySelector<HTMLElement>('summary')!.click(); await Promise.resolve();
    table.querySelector<HTMLElement>('.duel-stage')!.dispatchEvent(new win.MouseEvent('pointerdown', { bubbles: true }));
    assert.equal(menu.open, false);
    menu.querySelector<HTMLElement>('summary')!.click(); await Promise.resolve();
    menu.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(menu.open, false);
    const buttons = [...menu.querySelectorAll<HTMLButtonElement>('button')];
    buttons.find(button => button.textContent === '结束本局')!.click();
    buttons.find(button => button.textContent === '解散房间')!.click();
    assert.equal(finished, 1); assert.equal(left, 1);
    renderer.reset();
  } finally { Object.assign(globalThis, previous); win.close(); }
});
