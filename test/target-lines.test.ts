import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import type { GameRoomProps, Json } from '../packages/protocol/index.ts';
import { createBattle } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { createSeat } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { recordTargetLines } from '../plugins/three-kingdoms-duel/engine/target-presentation.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';
import { createBattleTable } from '../plugins/three-kingdoms-duel/battle-table.ts';
import type { BattleView } from '../plugins/three-kingdoms-duel/model.ts';

test('目标事件去重、忽略自己和无效角色，且限制历史长度', () => {
  const battle = createBattle(duel, registry, [{ id: 'a', nickname: '甲' }, { id: 'b', nickname: '乙' }], { cardCounts: { strike: 8 } }, 0);
  recordTargetLines(battle, 'a', ['a', 'b', 'b', 'missing']);
  assert.deepEqual(battle.targetLines, [{ seq: 1, sourceId: 'a', targetIds: ['b'] }]);
  recordTargetLines(battle, 'a', ['a']); recordTargetLines(battle, 'missing', ['b']);
  assert.equal(battle.targetLines?.length, 1);
  for (let i = 0; i < 65; i++) recordTargetLines(battle, 'a', ['b']);
  assert.equal(battle.targetLines?.length, 64);
  assert.equal(battle.targetLines?.[0].seq, 3);
  assert.equal(JSON.parse(JSON.stringify(battle)).targetLineSeq, 66);
});

test('连线从出牌者中心同时指向各目标，重绘不重复播放，恢复时不重播历史', () => {
  const dom = new JSDOM('<main></main><div id="layer"></div>', { url: 'http://localhost/' });
  const win = dom.window;
  const previous = { document: globalThis.document, window: globalThis.window, HTMLButtonElement: globalThis.HTMLButtonElement,
    requestAnimationFrame: globalThis.requestAnimationFrame, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = win.document; globalThis.window = win as unknown as Window & typeof globalThis;
  globalThis.HTMLButtonElement = win.HTMLButtonElement;
  const frames: FrameRequestCallback[] = [];
  globalThis.requestAnimationFrame = ((fn: FrameRequestCallback) => { frames.push(fn); return frames.length; }) as typeof requestAnimationFrame;
  let reduceMotion = false;
  globalThis.matchMedia = (() => ({ matches: reduceMotion })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = win.getComputedStyle.bind(win) as typeof getComputedStyle;
  win.HTMLElement.prototype.getBoundingClientRect = function() {
    const seat = this.closest<HTMLElement>('.duel-seat[data-player-id]');
    const x = seat?.dataset.playerId === 'a' ? 100 : seat?.dataset.playerId === 'b' ? 300 : 100;
    const y = seat?.dataset.playerId === 'c' ? 300 : 100;
    return { x, y, left: x, top: y, right: x + 80, bottom: y + 100, width: 80, height: 100, toJSON() {} } as DOMRect;
  };
  const motions: { frames: Keyframe[]; animation: Animation }[] = [];
  win.HTMLElement.prototype.animate = function(keyframes) {
    const animation = { onfinish: null, oncancel: null, cancel() {} } as unknown as Animation;
    motions.push({ frames: keyframes as Keyframe[], animation }); return animation;
  };
  const mode = { ...duel, setup(players: Parameters<typeof duel.setup>[0]) {
    return players.map(player => createSeat(player, registry.heroes.get('frontier-captain')!, player.id));
  } };
  const battle = createBattle(mode, registry, ['a', 'b', 'c'].map(id => ({ id, nickname: id })), { cardCounts: { strike: 12 } }, 0);
  const view = rules.view(battle as unknown as Json, 'a') as unknown as BattleView;
  view.targetLines = [{ seq: 1, sourceId: 'a', targetIds: ['b'] }];
  const props = { player: { id: 'a', nickname: '甲' }, connected: true, message: '', asset: () => '/asset.png',
    room: { phase: 'playing', matchId: 'one', modeId: 'duel', name: '测试', hostId: 'a' }, game: { modes: [{ id: 'duel', label: '测试' }] },
    controls: { play: async () => true } } as unknown as GameRoomProps;
  try {
    const layer = win.document.querySelector<HTMLElement>('#layer')!;
    const renderer = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, layer);
    const render = () => { const table = renderer.render(props, view); win.document.querySelector('main')!.replaceChildren(table); return table; };
    const flush = () => { while (frames.length) frames.splice(0).forEach(fn => fn(0)); };
    render(); flush(); assert.equal(motions.length, 0);
    view.targetLines.push({ seq: 2, sourceId: 'a', targetIds: ['b', 'c'] });
    render(); render(); flush();
    const lines = [...layer.querySelectorAll<HTMLElement>('.duel-target-line')];
    assert.equal(lines.length, 2); assert.equal(motions.length, 2);
    assert.deepEqual(lines.map(line => [line.style.left, line.style.top, line.style.width]), [['140px', '150px', '200px'], ['140px', '150px', '200px']]);
    assert.match(lines[0].style.transform, /rotate\(0rad\)/);
    assert.match(lines[1].style.transform, /rotate\(1\.5708rad\)/);
    assert.equal(motions[0].frames[0].transform, 'scaleX(0)');
    assert.equal(motions[0].frames.at(-1)?.opacity, 0);
    render(); flush(); assert.equal(motions.length, 2);
    motions.forEach(({ animation }) => animation.onfinish?.call(animation, {} as AnimationPlaybackEvent));
    assert.equal(layer.querySelectorAll('.duel-target-line').length, 0);
    renderer.reset(); render(); flush(); assert.equal(motions.length, 2);
    reduceMotion = true;
    view.targetLines.push({ seq: 3, sourceId: 'a', targetIds: ['b'] });
    render(); flush(); assert.equal(motions.length, 2);
    renderer.reset();
  } finally { Object.assign(globalThis, previous); win.close(); }
});
