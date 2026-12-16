import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import type { GameRoomProps } from '../packages/protocol/index.ts';
import type { BattleView, ClashEvent, ClashGroup, PublicCard } from '../plugins/three-kingdoms-duel/model.ts';
import { createClashDisplay } from '../plugins/three-kingdoms-duel/clash-display.ts';

function card(id: string): PublicCard { return { id, label: id, definitionId: 'standard-sha', description: '', category: 'attack' }; }
function group(id: string, slot: 'main' | 'secondary', cards: PublicCard[], multiTarget = false): ClashGroup {
  return { id, contextId: 'context', slot, playerId: slot === 'main' ? 'a' : 'b', cards, materialIds: cards.map(item => item.id), multiTarget,
    ...(slot === 'secondary' ? { responseKind: 'counter' } : {}) };
}

function setup() {
  const dom = new JSDOM('<main><section class="duel-table"><div class="duel-center"><div class="duel-clash-slots"><div class="duel-clash-slot" data-clash-slot="main"></div><div class="duel-clash-slot" data-clash-slot="secondary"></div></div></div><div class="duel-pile discard"></div><div class="duel-hand"></div><div class="duel-own-equipment"><span class="duel-slot" data-card-id="weapon"></span></div></section></main><div id="layer"></div>');
  const win = dom.window;
  const previous = { document: globalThis.document, window: globalThis.window, requestAnimationFrame: globalThis.requestAnimationFrame, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = win.document; globalThis.window = win as unknown as Window & typeof globalThis;
  globalThis.getComputedStyle = win.getComputedStyle.bind(win) as typeof getComputedStyle;
  const frames: FrameRequestCallback[] = [];
  globalThis.requestAnimationFrame = ((callback: FrameRequestCallback) => { frames.push(callback); return frames.length; }) as typeof requestAnimationFrame;
  const rect = (left: number, top = 100, width = 130, height = 180) => ({ x: left, y: top, left, top, width, height, right: left + width, bottom: top + height, toJSON() {} }) as DOMRect;
  win.HTMLElement.prototype.getBoundingClientRect = function() {
    if (this.classList.contains('duel-pile')) return rect(900, 100, 100, 140);
    if (this.classList.contains('duel-hand')) return rect(600, 600, 150, 100);
    if (this.classList.contains('duel-slot')) return rect(750, 500, 110, 50);
    if (this.classList.contains('duel-play-card')) return rect(0, 0);
    const slot = this.closest<HTMLElement>('[data-clash-slot]');
    if (slot) return rect((slot.dataset.clashSlot === 'main' ? 200 : 400) + (this.dataset.cardId === 'two' ? 30 : 0));
    return rect(0, 0);
  };
  const animations: { label: string; frames: Keyframe[]; onfinish: (() => void) | null; oncancel: (() => void) | null }[] = [];
  win.HTMLElement.prototype.animate = function(keyframes) {
    const animation = { label: this.getAttribute('aria-label') ?? '', frames: keyframes as Keyframe[], onfinish: null, oncancel: null };
    animations.push(animation); return animation as unknown as Animation;
  };
  const props = { player: { id: 'a', nickname: '甲' }, asset: () => '/asset.png' } as unknown as GameRoomProps;
  const seats = [{ id: 'a', nickname: '甲', hero: '曹操' }, { id: 'b', nickname: '乙', hero: '张飞' }] as BattleView['seats'];
  const table = win.document.querySelector<HTMLElement>('.duel-table')!;
  const layer = win.document.querySelector<HTMLElement>('#layer')!;
  const results = { starts: 0, finishes: 0, discards: 0, zones: [] as string[] };
  const display = createClashDisplay(layer, (node, face) => { node.setAttribute('aria-label', face.label); }, {
    origin: () => rect(10, 500), motionStarted: () => { results.starts++; }, motionFinished: () => { results.finishes++; },
    discardFinished: () => { results.discards++; }, zoneFinished: id => { results.zones.push(id); }, hideFlight: () => {},
  });
  const events: ClashEvent[] = [];
  const update = (...next: ClashEvent[]) => { events.push(...next); display.update(events, null, true); display.mount(table, props, seats); };
  const flush = () => { while (frames.length) frames.splice(0).forEach(callback => callback(0)); };
  const finish = (index: number) => { assert.ok(animations[index]?.onfinish); animations[index].onfinish!(); };
  const cards = (slot: string) => [...table.querySelectorAll<HTMLElement>(`[data-clash-slot="${slot}"] [data-card-id]`)].map(node => node.dataset.cardId);
  const cleanup = () => { display.reset(); globalThis.document = previous.document; globalThis.window = previous.window;
    globalThis.requestAnimationFrame = previous.requestAnimationFrame; globalThis.getComputedStyle = previous.getComputedStyle; win.close(); };
  return { animations, results, update, flush, finish, cards, cleanup, table, display, events, props, seats };
}

test('连续响应先离开从槽位，最后一张响应与主牌同时离场', () => {
  const s = setup();
  const main = group('main-event', 'main', [card('trick')]);
  const first = group('first-event', 'secondary', [card('counter-1')]);
  const second = group('second-event', 'secondary', [card('counter-2')]);
  try {
    s.update({ seq: 1, kind: 'enter', group: main }); s.flush(); s.finish(0);
    s.update({ seq: 2, kind: 'enter', group: first }); s.flush(); s.finish(1);
    s.update({ seq: 3, kind: 'move', contextId: 'context', groupId: first.id, cardId: 'counter-1', to: { kind: 'discard' } });
    assert.deepEqual(s.cards('secondary'), ['counter-1']);
    assert.equal(s.animations.length, 2);
    s.update({ seq: 4, kind: 'enter', group: second }); s.flush();
    assert.equal(s.animations[2].label, 'counter-1');
    assert.deepEqual(s.cards('main'), ['trick']);
    s.finish(2); s.flush();
    assert.equal(s.animations[3].label, 'counter-2'); s.finish(3);
    s.update({ seq: 5, kind: 'move', contextId: 'context', groupId: second.id, cardId: 'counter-2', to: { kind: 'discard' } },
      { seq: 6, kind: 'release', contextId: 'context', groupId: second.id },
      { seq: 7, kind: 'move', contextId: 'context', groupId: main.id, cardId: 'trick', to: { kind: 'discard' } },
      { seq: 8, kind: 'end', contextId: 'context' });
    s.flush();
    assert.deepEqual(s.animations.slice(4).map(item => item.label), ['trick', 'counter-2']);
    s.finish(4); s.finish(5);
    assert.deepEqual(s.cards('main'), []); assert.deepEqual(s.cards('secondary'), []);
    assert.equal(s.results.discards, 3);
    assert.equal(s.results.starts, 3); assert.equal(s.results.finishes, 3);
  } finally { s.cleanup(); }
});

test('无懈链结束但锦囊继续结算时，从槽位及时腾出', () => {
  const s = setup();
  const main = group('main-event', 'main', [card('huogong')]);
  const counter = group('counter-event', 'secondary', [card('wuxie')]);
  try {
    s.update({ seq: 1, kind: 'enter', group: main }); s.flush(); s.finish(0);
    s.update({ seq: 2, kind: 'enter', group: counter }); s.flush(); s.finish(1);
    s.update({ seq: 3, kind: 'move', contextId: 'context', groupId: counter.id, cardId: 'wuxie', to: { kind: 'discard' } },
      { seq: 4, kind: 'release', contextId: 'context', groupId: counter.id });
    s.flush(); assert.equal(s.animations[2].label, 'wuxie'); s.finish(2);
    assert.deepEqual(s.cards('main'), ['huogong']); assert.deepEqual(s.cards('secondary'), []);
  } finally { s.cleanup(); }
});

test('同槽位多张实体牌分别飞向其实际去向', () => {
  const s = setup();
  const main = group('main-event', 'main', [card('one'), card('two')]);
  try {
    s.update({ seq: 1, kind: 'enter', group: main }); s.flush();
    assert.deepEqual(s.cards('main'), ['one', 'two']);
    assert.notEqual(s.animations[0].frames[1].transform, s.animations[1].frames[1].transform);
    s.finish(0); s.finish(1);
    s.update({ seq: 2, kind: 'move', contextId: 'context', groupId: main.id, cardId: 'one', to: { kind: 'hand', playerId: 'a' } },
      { seq: 3, kind: 'move', contextId: 'context', groupId: main.id, cardId: 'two', to: { kind: 'discard' } },
      { seq: 4, kind: 'end', contextId: 'context' });
    s.flush();
    assert.ok(String(s.animations[2].frames[1].transform).includes('translate(675px, 650px)'));
    assert.ok(String(s.animations[3].frames[1].transform).includes('translate(950px, 170px)'));
    s.finish(2); s.finish(3);
    assert.deepEqual(s.results.zones, ['one']); assert.equal(s.results.discards, 1);
  } finally { s.cleanup(); }
});

test('群体牌留在主槽位，响应牌离场后下一张进入从槽位', () => {
  const s = setup();
  const main = group('main-event', 'main', [card('nanman')], true);
  const first = { ...group('first-event', 'secondary', [card('sha-1')]), responseKind: 'respond-or-damage' };
  const second = { ...group('second-event', 'secondary', [card('sha-2')]), responseKind: 'respond-or-damage' };
  try {
    s.update({ seq: 1, kind: 'enter', group: main }); s.flush(); s.finish(0);
    s.update({ seq: 2, kind: 'enter', group: first }); s.flush(); s.finish(1);
    s.update({ seq: 3, kind: 'move', contextId: 'context', groupId: first.id, cardId: 'sha-1', to: { kind: 'discard' } });
    s.flush(); assert.equal(s.animations[2].label, 'sha-1');
    s.finish(2); assert.deepEqual(s.cards('main'), ['nanman']); assert.deepEqual(s.cards('secondary'), []);
    s.update({ seq: 4, kind: 'enter', group: second }); s.flush();
    assert.equal(s.animations[3].label, 'sha-2'); s.finish(3);
    assert.deepEqual(s.cards('main'), ['nanman']); assert.deepEqual(s.cards('secondary'), ['sha-2']);
  } finally { s.cleanup(); }
});

test('装备牌从主槽位飞入装备区，不作为弃牌处理', () => {
  const s = setup();
  const main = group('main-event', 'main', [card('weapon')]);
  try {
    s.update({ seq: 1, kind: 'enter', group: main }); s.flush(); s.finish(0);
    s.update({ seq: 2, kind: 'move', contextId: 'context', groupId: main.id, cardId: 'weapon', to: { kind: 'equipment', playerId: 'a', slot: 'weapon' } },
      { seq: 3, kind: 'end', contextId: 'context' });
    s.flush();
    assert.ok(String(s.animations[1].frames[1].transform).includes('translate(805px, 525px)'));
    s.finish(1); assert.deepEqual(s.results.zones, ['weapon']); assert.equal(s.results.discards, 0);
  } finally { s.cleanup(); }
});

test('暂停或重连时取消未完成的动画并释放牌区等待', () => {
  const s = setup();
  const main = group('main-event', 'main', [card('weapon')]);
  try {
    s.update({ seq: 1, kind: 'enter', group: main },
      { seq: 2, kind: 'move', contextId: 'context', groupId: main.id, cardId: 'weapon', to: { kind: 'equipment', playerId: 'a', slot: 'weapon' } });
    s.flush(); assert.equal(s.results.starts, 1); assert.equal(s.results.finishes, 0);
    s.display.update(s.events, null, false);
    assert.equal(s.results.finishes, 1); assert.deepEqual(s.results.zones, ['weapon']);
    s.finish(0);
    assert.equal(s.results.finishes, 1); assert.deepEqual(s.results.zones, ['weapon']);
  } finally { s.cleanup(); }
});
