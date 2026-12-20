import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { appendJudgmentResult, createJudgmentDisplay } from '../plugins/three-kingdoms-duel/judgment-display.ts';
import { judgmentCards } from '../plugins/three-kingdoms-duel/battle-table.ts';
import { JUDGMENT_FACE_HOLD_MS, JUDGMENT_REVEAL_MS } from '../plugins/three-kingdoms-duel/judgment-timing.ts';
import { ZONE_FLIGHT_EASING, ZONE_FLIGHT_MS } from '../plugins/three-kingdoms-duel/zone-flight.ts';
import type { BattleView, JudgmentPresentationView, PublicCard } from '../plugins/three-kingdoms-duel/model.ts';
import type { GameRoomProps } from '../packages/protocol/index.ts';

test('判定动画按入场、翻牌、同时离场的顺序展示', () => {
  const dom = new JSDOM('<div id="layer"></div><div id="table"><div class="duel-center"></div><div class="duel-pile draw"></div><div class="duel-pile discard"></div></div>');
  const win = dom.window;
  const previous = { document: globalThis.document, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = win.document;
  globalThis.matchMedia = (() => ({ matches: false })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = (() => ({ getPropertyValue: () => '' })) as unknown as typeof getComputedStyle;
  const motions: { frames: Keyframe[]; options: number | KeyframeAnimationOptions | undefined; onfinish: (() => void) | null }[] = [];
  win.HTMLElement.prototype.animate = function(frames, options) {
    const motion = { frames: frames as Keyframe[], options, onfinish: null as (() => void) | null };
    motions.push(motion); return motion as unknown as Animation;
  };
  win.HTMLElement.prototype.getBoundingClientRect = function() {
    const x = this.classList.contains('duel-judgment-card') ? 950 : this.classList.contains('draw') ? 20 : this.classList.contains('discard') ? 700 : 300;
    const width = this.classList.contains('duel-judgment-card') ? 25 : 300;
    const height = this.classList.contains('duel-judgment-card') ? 25 : 180;
    return { left: x, top: 200, width, height, right: x + width, bottom: 200 + height, x, y: 200, toJSON() {} } as DOMRect;
  };
  try {
    const layer = win.document.querySelector<HTMLElement>('#layer')!;
    const table = win.document.querySelector<HTMLElement>('#table')!;
    const card = (id: string): PublicCard => ({ id, label: id, definitionId: id, description: '', category: 'tactic' });
    const delayed = card('乐'), revealed = card('杀');
    const departures: string[] = [];
    const display = createJudgmentDisplay(layer, (node, value) => { node.textContent = value.label; }, id => departures.push(id));
    const props = { room: { view: { seats: [{ id: 'a', nickname: '玩家甲', hero: '张飞' }] } } } as unknown as GameRoomProps;
    const view: JudgmentPresentationView = { eventId: 'j1', playerId: 'a', delayed, sourceName: '乐不思蜀', stage: 'enter' };
    display.update(view, table, null, props);
    assert.equal(layer.querySelectorAll('.duel-play-card').length, 1);
    assert.equal(layer.querySelector('.duel-play-card .duel-card-actor')?.textContent, '张飞 · 判定');
    assert.equal(motions.length, 1);
    display.update({ ...view, stage: 'waiting' }, table, null, props);
    display.update({ ...view, stage: 'reveal', revealed, resultText: '判定结果：红桃，不跳过出牌阶段' }, table, null, props);
    assert.equal(layer.querySelectorAll('.duel-play-card').length, 2);
    assert.ok(layer.querySelector('.duel-play-card.back'));
    assert.equal(layer.querySelector('.duel-play-card.back .duel-judgment-source')?.textContent, '乐不思蜀 · 判定');
    assert.deepEqual([...layer.querySelectorAll('.duel-play-card .duel-card-actor')].map(node => node.textContent), ['张飞 · 判定', '张飞 · 判定']);
    assert.equal(layer.querySelector('.duel-judgment-result'), null);
    motions[1].onfinish!(); motions[2].onfinish!();
    assert.equal(layer.querySelector('.duel-play-card.back'), null);
    assert.equal(layer.querySelector('.duel-judgment-source')?.textContent, '乐不思蜀 · 判定');
    assert.deepEqual([...layer.querySelectorAll('.duel-play-card .duel-card-actor')].map(node => node.textContent), ['张飞 · 判定', '张飞 · 判定']);
    assert.equal(layer.querySelector('.duel-judgment-result'), null);
    motions[3].onfinish!();
    assert.equal(layer.querySelector('.duel-judgment-result')?.textContent, '判定结果：红桃，不跳过出牌阶段');
    const before = motions.length;
    display.update({ ...view, stage: 'depart', revealed, destinations: [{ cardId: '乐', to: { kind: 'discard' } }, { cardId: '杀', to: { kind: 'discard' } }] }, table, null, props);
    assert.equal(motions.length, before + 2);
    const fading = layer.querySelector<HTMLElement>('.duel-judgment-result.leaving');
    assert.ok(fading);
    assert.equal(fading.parentElement, layer);
    motions[before].onfinish!(); assert.deepEqual(departures, []);
    motions[before + 1].onfinish!(); assert.deepEqual(departures, ['j1']);
    display.update(null, table, null, props);
    assert.equal(layer.childElementCount, 1);
    assert.equal(fading.isConnected, true);
    fading.remove();
    const prior = motions.length;
    display.update({ eventId: 'j2', playerId: 'a', stage: 'reveal', revealed }, table, null, props, true);
    assert.equal(layer.querySelectorAll('.duel-play-card').length, 1);
    assert.ok(layer.querySelector('.duel-play-card.back'));
    assert.equal(layer.querySelector('.duel-play-card .duel-card-actor')?.textContent, '张飞 · 判定');
    assert.equal(motions.length, prior + 1);
    assert.match(String(motions[prior].frames[1].transform), /translate\(517px, 277px\)/);
    display.reset();
    const ghost = win.document.createElement('span'); ghost.className = 'duel-judgment-card';
    ghost.dataset.cardId = delayed.id; ghost.style.visibility = 'hidden'; ghost.setAttribute('aria-hidden', 'true'); table.append(ghost);
    const index = motions.length;
    const transfer: JudgmentPresentationView = { eventId: 'j3', playerId: 'a', stage: 'depart', delayed, destinations: [{ cardId: delayed.id, to: { kind: 'judgment', playerId: 'b', ruleId: 'standard-shandian' } }] };
    display.update(transfer, table, null, props);
    assert.equal((motions[index].options as KeyframeAnimationOptions).duration, ZONE_FLIGHT_MS);
    assert.equal((motions[index].options as KeyframeAnimationOptions).easing, ZONE_FLIGHT_EASING);
    assert.match(String(motions[index].frames[1].transform), /translate\(962\.5px, 212\.5px\)/);
    motions[index].onfinish!();
    assert.equal(ghost.style.visibility, ''); assert.equal(ghost.hasAttribute('aria-hidden'), false);
    const redrawn = ghost.cloneNode() as HTMLElement; redrawn.style.visibility = 'hidden'; redrawn.setAttribute('aria-hidden', 'true');
    ghost.replaceWith(redrawn);
    display.update(transfer, table, null, props);
    assert.equal(redrawn.style.visibility, ''); assert.equal(redrawn.hasAttribute('aria-hidden'), false);
    display.reset();
    assert.equal(JUDGMENT_REVEAL_MS - 450 - 2 * 140, JUDGMENT_FACE_HOLD_MS);
  } finally {
    globalThis.document = previous.document;
    globalThis.matchMedia = previous.matchMedia;
    globalThis.getComputedStyle = previous.getComputedStyle;
    win.close();
  }
});

test('没有延时锦囊时，判定动画使用牌堆的实际尺寸计算位置', () => {
  const dom = new JSDOM('<div id="layer"></div><div id="table"><div class="duel-center"></div><div class="duel-pile draw"></div></div>');
  const win = dom.window;
  const previous = { document: globalThis.document, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = win.document;
  globalThis.matchMedia = (() => ({ matches: false })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = (() => ({ getPropertyValue: (name: string) => name === '--hand-card-width' ? 'clamp(54px, 15.9dvh, 100px)' : '' })) as unknown as typeof getComputedStyle;
  const motions: Keyframe[][] = [];
  win.HTMLElement.prototype.animate = function(frames) { motions.push(frames as Keyframe[]); return { onfinish: null } as unknown as Animation; };
  win.HTMLElement.prototype.getBoundingClientRect = function() {
    return { x: 300, y: 200, left: 300, top: 200, width: 300, height: 180, right: 600, bottom: 380, toJSON() {} } as DOMRect;
  };
  try {
    const layer = win.document.querySelector<HTMLElement>('#layer')!;
    const table = win.document.querySelector<HTMLElement>('#table')!;
    const draw = table.querySelector<HTMLElement>('.duel-pile.draw')!;
    Object.defineProperties(draw, { offsetWidth: { value: 62 }, offsetHeight: { value: 86 } });
    const display = createJudgmentDisplay(layer, (node, card) => { node.textContent = card.label; }, () => {});
    const card: PublicCard = { id: 'sha', label: '杀', definitionId: 'standard-sha', description: '', category: 'attack' };
    display.update({ eventId: 'j', playerId: 'a', stage: 'reveal', revealed: card }, table, null, {} as GameRoomProps, true);
    assert.match(String(motions[0][1].transform), /translate\(483px, 277px\)/);
    display.reset();
  } finally { Object.assign(globalThis, previous); win.close(); }
});


test('闪电传递时目标判定区提供占位图标，完成后可显示', () => {
  const dom = new JSDOM('');
  const previous = globalThis.document;
  globalThis.document = dom.window.document;
  try {
    const card: PublicCard = { id: 'lightning', label: '闪电', definitionId: 'standard-shandian', description: '', category: 'tactic' };
    const view: JudgmentPresentationView = { eventId: 'j', playerId: 'a', stage: 'depart', delayed: card,
      destinations: [{ cardId: card.id, to: { kind: 'judgment', playerId: 'b', ruleId: 'standard-shandian' } }] };
    const props = { asset: () => '/card.png' } as unknown as GameRoomProps;
    const zone = judgmentCards({ id: 'b', judgmentCards: [] } as never, props, false, view)!;
    const icon = zone.querySelector<HTMLElement>('.duel-judgment-card')!;
    assert.equal(icon.dataset.cardId, card.id); assert.equal(icon.style.visibility, 'hidden');
    assert.equal(judgmentCards({ id: 'a', judgmentCards: [] } as never, props, false, view), null);
    const populated = judgmentCards({ id: 'b', judgmentCards: [card] } as never, props, false, view)!;
    assert.equal(populated.querySelectorAll('.duel-judgment-card').length, 1);
  } finally { globalThis.document = previous; dom.window.close(); }
});


test('判定结果仅给花色及其点数着色', () => {
  const dom = new JSDOM(''); const previous = globalThis.document; globalThis.document = dom.window.document;
  try {
    const node = dom.window.document.createElement('div');
    const card = { id: 'c', label: '杀', definitionId: 'standard-sha', description: '', category: 'attack' as const, suit: 'spade', rank: 5 };
    appendJudgmentResult(node, '判定结果：黑桃5，结算3点雷电伤害', card);
    assert.equal(node.querySelector('.black')?.textContent, '♠5');
    assert.equal(node.textContent, '判定结果：♠5，结算3点雷电伤害');
    appendJudgmentResult(node, '判定结果：红桃，不跳过出牌阶段', { ...card, suit: 'heart', rank: 5 });
    assert.equal(node.querySelector('.red')?.textContent, '♥');
    appendJudgmentResult(node, '判定结果：梅花，不造成雷电伤害', { ...card, suit: 'club' });
    assert.equal(node.querySelector('.black')?.textContent, '♣');
    appendJudgmentResult(node, '判定结果：方块，视为打出闪', { ...card, suit: 'diamond' });
    assert.equal(node.querySelector('.red')?.textContent, '♦');
  } finally { globalThis.document = previous; dom.window.close(); }
});

test('判定标注使用牌桌当前的武将视角，并在状态更新后保持正确', () => {
  const dom = new JSDOM('<div id="layer"></div><div id="table"><div class="duel-center"></div><div class="duel-pile draw"></div></div>');
  const previous = { document: globalThis.document, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = dom.window.document;
  globalThis.matchMedia = (() => ({ matches: true })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = (() => ({ getPropertyValue: () => '' })) as unknown as typeof getComputedStyle;
  try {
    const layer = dom.window.document.querySelector<HTMLElement>('#layer')!;
    const table = dom.window.document.querySelector<HTMLElement>('#table')!;
    const display = createJudgmentDisplay(layer, (node, card) => { node.textContent = card.label; }, () => {});
    const delayed: PublicCard = { id: 'lebu', label: '乐不思蜀', definitionId: 'standard-lebu', description: '', category: 'tactic' };
    const view: JudgmentPresentationView = { eventId: 'j', playerId: 'target', stage: 'waiting', delayed };
    const props = { room: { view: null } } as unknown as GameRoomProps;
    const seats = [{ id: 'target', nickname: '玩家', hero: '张飞' }] as unknown as BattleView['seats'];
    display.update(view, table, null, props, false, false, seats);
    assert.equal(layer.querySelector('.duel-card-actor')?.textContent, '张飞 · 判定');
    const nextSeats = [{ id: 'target', nickname: '玩家', hero: '关羽' }] as unknown as typeof seats;
    display.update(view, table, null, props, false, false, nextSeats);
    assert.equal(layer.querySelector('.duel-card-actor')?.textContent, '关羽 · 判定');
    assert.equal(layer.querySelectorAll('.duel-card-actor').length, 1);
    display.reset();
  } finally {
    globalThis.document = previous.document; globalThis.matchMedia = previous.matchMedia; globalThis.getComputedStyle = previous.getComputedStyle;
    dom.window.close();
  }
});

test('改判时替换展示中的牌并移除原判定结果', () => {
  const dom = new JSDOM('<div id="layer"></div><div id="table"><div class="duel-center"></div><div class="duel-pile draw"></div><div class="duel-pile discard"></div><div class="duel-seat" data-player-id="sima"></div></div>');
  const win = dom.window;
  const previous = { document: globalThis.document, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = win.document;
  globalThis.matchMedia = (() => ({ matches: true })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = (() => ({ getPropertyValue: () => '' })) as unknown as typeof getComputedStyle;
  try {
    const layer=win.document.querySelector<HTMLElement>('#layer')!, table=win.document.querySelector<HTMLElement>('#table')!;
    const display=createJudgmentDisplay(layer,(node,card)=>{node.textContent=card.label;},()=>{});
    const card=(id:string,suit:string):PublicCard=>({id,label:id,definitionId:'standard-sha',description:'',category:'attack',suit,rank:5});
    const original=card('原判定牌','spade'), replacement=card('鬼才手牌','heart');
    const first:JudgmentPresentationView={eventId:'judge',playerId:'target',stage:'reveal',revealed:original,resultText:'判定结果：黑桃，跳过出牌阶段'};
    const props = { room: { view: { seats: [{ id: 'target', nickname: '玩家乙', hero: '夏侯惇' }, { id: 'sima', nickname: '玩家甲', hero: '司马懿' }] } } } as unknown as GameRoomProps;
    display.update(first,table,null,props,true);
    assert.equal(layer.querySelector('.duel-play-card')?.firstChild?.textContent,'原判定牌');
    assert.equal(layer.querySelector('.duel-card-actor')?.textContent, '夏侯惇 · 判定');
    display.update({...first,stage:'resolving'},table,null,props);
    assert.ok(layer.querySelector('.duel-judgment-result.leaving'));
    display.update({...first,revealed:replacement,replacedBy:'sima',resultText:'判定结果：红桃，不跳过出牌阶段'},table,null,props);
    assert.equal(layer.querySelectorAll('.duel-play-card').length,1);
    assert.equal(layer.querySelector('.duel-play-card')?.firstChild?.textContent,'鬼才手牌');
    assert.deepEqual([...layer.querySelectorAll('.duel-card-actor')].map(node => node.textContent), ['夏侯惇 · 判定', '司马懿 · 改判']);
    assert.equal(layer.querySelector('.duel-judgment-result.leaving'),null);
    assert.equal(layer.querySelector('.duel-judgment-result')?.textContent,'判定结果：♥，不跳过出牌阶段');
    display.reset();
  } finally {globalThis.document=previous.document;globalThis.matchMedia=previous.matchMedia;globalThis.getComputedStyle=previous.getComputedStyle;win.close();}
});
