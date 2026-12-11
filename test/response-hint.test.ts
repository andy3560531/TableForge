import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { renderResponseHint } from '../plugins/three-kingdoms-duel/response-hint.ts';
import { createResponseHintFlight } from '../plugins/three-kingdoms-duel/response-hint-flight.ts';

test('响应提示保留文字并按花色给点数着色', () => {
  const dom = new JSDOM(''); const previous = globalThis.document; globalThis.document = dom.window.document;
  try {
    const node = dom.window.document.createElement('div');
    const text = '是否响应「♥10」杀与「♠A」闪？';
    renderResponseHint(node, text);
    assert.equal(node.textContent, text);
    assert.equal(node.querySelector('.red')?.textContent, '♥10');
    assert.equal(node.querySelector('.black')?.textContent, '♠A');
    renderResponseHint(node, '请选择♦3或♣K');
    assert.equal(node.querySelector('.red')?.textContent, '♦3');
    assert.equal(node.querySelector('.black')?.textContent, '♣K');
    renderResponseHint(node, '普通提示'); assert.equal(node.textContent, '普通提示');
  } finally { globalThis.document = previous; dom.window.close(); }
});


test('响应提示持续停留并在响应结束后飞回', () => {
  const dom = new JSDOM('<div id="layer"></div><div id="table"><div class="duel-center"></div><span class="hint"></span></div>');
  const previous = { document: globalThis.document, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = dom.window.document;
  globalThis.matchMedia = (() => ({ matches: false })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = (() => ({ getPropertyValue: () => '' })) as unknown as typeof getComputedStyle;
  const motions: { onfinish: (() => void) | null; oncancel: (() => void) | null }[] = [];
  dom.window.HTMLElement.prototype.animate = function() { const motion = { onfinish: null, oncancel: null }; motions.push(motion); return motion as unknown as Animation; };
  try {
    const layer = dom.window.document.querySelector<HTMLElement>('#layer')!;
    const table = dom.window.document.querySelector<HTMLElement>('#table')!;
    const hint = dom.window.document.querySelector<HTMLElement>('.hint')!;
    const flight = createResponseHintFlight(layer);
    const prompt = { id: 'choice-1', text: '是否响应「♥10」杀？' };
    flight.update(prompt, table, hint);
    assert.equal(hint.style.visibility, 'hidden');
    assert.equal(layer.querySelector('.duel-response-face.red')?.textContent, '♥10');
    assert.equal(motions.length, 1);
    flight.update(prompt, table, hint);
    assert.equal(motions.length, 1);
    assert.ok(layer.querySelector('.duel-response-flight'));
    flight.update(null, table, hint);
    assert.equal(motions.length, 2);
    assert.ok(layer.querySelector('.duel-response-flight'));
    assert.equal(hint.style.visibility, 'hidden');
    motions[1].onfinish!();
    assert.equal(layer.querySelector('.duel-response-flight'), null);
    assert.equal(hint.style.visibility, '');
    flight.reset();
  } finally {
    globalThis.document = previous.document; globalThis.matchMedia = previous.matchMedia; globalThis.getComputedStyle = previous.getComputedStyle;
    dom.window.close();
  }
});


test('响应提示从原始文字的位置可见地飞出', () => {
  const dom = new JSDOM('<div id="layer"></div><div id="table"><div class="duel-center"></div><span class="hint">请选择♥10</span></div>');
  const previous = { document: globalThis.document, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = dom.window.document;
  globalThis.matchMedia = (() => ({ matches: false })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = (() => ({ getPropertyValue: () => '' })) as unknown as typeof getComputedStyle;
  const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} });
  const createRange = dom.window.document.createRange.bind(dom.window.document);
  dom.window.document.createRange = () => { const range = createRange(); range.getBoundingClientRect = () => rect(10, 100, 80, 20); return range; };
  let frames: Keyframe[] = [];
  dom.window.HTMLElement.prototype.animate = function(keyframes) { frames = keyframes as Keyframe[]; return {} as Animation; };
  try {
    const layer = dom.window.document.querySelector<HTMLElement>('#layer')!;
    const table = dom.window.document.querySelector<HTMLElement>('#table')!;
    const hint = dom.window.document.querySelector<HTMLElement>('.hint')!;
    hint.getBoundingClientRect = () => rect(0, 100, 400, 20);
    table.querySelector<HTMLElement>('.duel-center')!.getBoundingClientRect = () => rect(200, 0, 100, 50);
    createResponseHintFlight(layer).update({ id: 'choice', text: '请选择♥10' }, table, hint);
    assert.equal(frames[0].transform, 'translate(-50%, -50%) translate(-150px, 0px) scale(.75)');
    assert.equal(frames[0].opacity, 1);
    assert.equal(layer.querySelector<HTMLElement>('.duel-response-flight')!.style.left, '200px');
    assert.equal(layer.querySelector<HTMLElement>('.duel-response-flight')!.style.top, '110px');
  } finally {
    globalThis.document = previous.document; globalThis.matchMedia = previous.matchMedia; globalThis.getComputedStyle = previous.getComputedStyle;
    dom.window.close();
  }
});
