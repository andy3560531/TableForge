import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import type { GameRoomProps, Json } from '../packages/protocol/index.ts';
import type { BattleView } from '../plugins/three-kingdoms-duel/model.ts';
import { createBattle } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';

test('武将详情分栏、语音试听和对局更新保持状态', async () => {
  const dom = new JSDOM('<main></main><div id="layer"></div>', { url: 'http://localhost/' });
  const win = dom.window;
  const previous = { document: globalThis.document, window: globalThis.window, Image: globalThis.Image, Audio: globalThis.Audio,
    HTMLButtonElement: globalThis.HTMLButtonElement, requestAnimationFrame: globalThis.requestAnimationFrame,
    matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle, fetch: globalThis.fetch };
  globalThis.document = win.document;
  globalThis.window = win as unknown as Window & typeof globalThis;
  globalThis.Image = win.Image;
  globalThis.HTMLButtonElement = win.HTMLButtonElement;
  globalThis.requestAnimationFrame = (() => 0) as typeof requestAnimationFrame;
  globalThis.matchMedia = (() => ({ matches: true })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = win.getComputedStyle.bind(win) as typeof getComputedStyle;
  const played: { url: string; volume: number; paused: boolean; onended: (() => void) | null; onerror: (() => void) | null }[] = [];
  class TestAudio {
    url: string;
    volume = 1;
    paused = false;
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(url: string) { this.url = url; played.push(this); }
    pause() { this.paused = true; }
    play() { return Promise.resolve(); }
  }
  globalThis.Audio = TestAudio as unknown as typeof Audio;
  const requests: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    requests.push(`${init?.method ?? 'GET'} ${path}`);
    if (init?.method === 'HEAD') {
      const exists = /skill\.standard-kurou\.audio\.[12]\.mp3|hero\.standard-huanggai\.audio\.death\.mp3|effect\.damage-male\.mp3|card\.standard-sha\.audio\.male\.mp3/.test(path);
      return new Response('', { status: exists ? 200 : 404, headers: { 'content-type': exists ? 'audio/mpeg' : 'text/plain' } });
    }
    const text = path.includes('hero.standard-huanggai.bio') ? '# 生平\n黄盖的生平内容。'
      : path.includes('skill.ku-rou.faq') ? '## 问答\n苦肉的问题和解答。' : '';
    return new Response(text, { status: text ? 200 : 404, headers: { 'content-type': 'text/plain' } });
  }) as typeof fetch;
  const players = [{ id: 'a', nickname: '甲' }, { id: 'b', nickname: '乙' }];
  const battle = createBattle(duel, registry, players, { cardCounts: { strike: 8 } }, 0);
  const view = rules.view(battle as unknown as Json, 'a') as unknown as BattleView;
  Object.assign(view.seats[0], { hero: '黄盖', heroId: 'standard-huanggai' });
  Object.assign(view.seats[1], { hero: '甄姬', heroId: 'standard-zhenji' });
  const props = { player: players[0], connected: true, message: '', asset: (name: string) => `/assets/${name}`,
    room: { phase: 'playing', matchId: 'one', modeId: 'duel', name: '测试', hostId: 'a' },
    game: { name: '三国', modes: [{ id: 'duel', label: '一对一' }] }, controls: { play: async () => true } } as unknown as GameRoomProps;
  try {
    const { createBattleTable } = await import('../plugins/three-kingdoms-duel/battle-table.ts');
    const renderer = createBattleTable({ get: () => ({ bgm: 20, effects: 35 }), set: () => {} }, win.document.querySelector<HTMLElement>('#layer')!);
    const render = () => { const table = renderer.render(props, view); win.document.querySelector('main')!.replaceChildren(table); return table; };
    const settle = () => new Promise(resolve => setImmediate(resolve));
    let table = render();
    table.querySelector<HTMLButtonElement>('.duel-south .duel-hero-detail-trigger')!.click();
    let overlay = table.querySelector<HTMLElement>('.duel-hero-detail-overlay')!;
    const tabs = [...overlay.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    assert.deepEqual(tabs.map(tab => tab.textContent), ['基本信息', '生平简介', 'FAQ', '武将语音']);
    assert.equal(tabs[0].getAttribute('aria-selected'), 'true');
    const panel = (name: string) => overlay.querySelector<HTMLElement>(`#duel-hero-panel-${name}`)!;
    assert.equal(panel('basic').hidden, false);
    assert.match(panel('basic').textContent!, /黄盖.*苦肉.*武将简介/);
    assert.match(panel('basic').querySelector('.duel-hero-detail-description')!.textContent!, /赤壁之战/);
    assert.ok(panel('basic').querySelector('[aria-label="武将体力上限 4"]'));
    assert.ok(panel('basic').querySelector('[aria-label="势力：吴"]'));
    for (const name of ['bio', 'faq', 'voice']) assert.equal(panel(name).hidden, true);
    assert.equal(requests.length, 0);

    tabs[1].click(); await settle();
    assert.equal(panel('basic').hidden, true);
    assert.equal(panel('bio').hidden, false);
    assert.match(panel('bio').textContent!, /黄盖的生平内容/);
    assert.equal(panel('faq').hidden, true);
    tabs[2].click(); await settle();
    assert.equal(panel('bio').hidden, true);
    assert.match(panel('faq').textContent!, /苦肉的问题和解答/);
    assert.doesNotMatch(panel('faq').textContent!, /黄盖的生平内容/);

    tabs[3].click(); await settle();
    assert.equal(panel('faq').hidden, true);
    assert.equal(panel('voice').hidden, false);
    assert.match(panel('voice').textContent!, /技能语音.*苦肉 · 语音 1.*苦肉 · 语音 2/);
    assert.match(panel('voice').textContent!, /阵亡语音.*阵亡/);
    assert.match(panel('voice').textContent!, /受伤语音（通用）.*出牌语音（通用）/);
    assert.doesNotMatch(panel('voice').textContent!, /闪/);
    const play = panel('voice').querySelector<HTMLButtonElement>('[aria-label="播放苦肉 · 语音 1"]')!;
    play.click();
    assert.equal(played[0].url, '/assets/three-kingdoms-duel.skill.standard-kurou.audio.1.mp3');
    assert.equal(played[0].volume, .35);
    assert.equal(play.textContent, '停止');
    assert.equal(panel('voice').querySelector('.duel-hero-detail-voice-status')!.textContent, '');
    const content = overlay.querySelector<HTMLElement>('.duel-hero-detail-content')!;
    content.scrollTop = 85;
    const voiceRequests = requests.filter(request => request.startsWith('HEAD')).length;
    table = render();
    assert.equal(table.querySelector('.duel-hero-detail-overlay'), overlay);
    assert.equal(panel('voice').hidden, false);
    assert.equal(content.scrollTop, 85);
    assert.equal(played[0].paused, false);
    assert.equal(requests.filter(request => request.startsWith('HEAD')).length, voiceRequests);
    tabs[0].click();
    assert.equal(played[0].paused, true);
    assert.equal(panel('basic').hidden, false);
    assert.equal(play.getAttribute('aria-label'), '播放苦肉 · 语音 1');
    assert.equal(panel('voice').querySelector('.duel-hero-detail-voice-status')!.textContent, '');

    const story = panel('basic').querySelector<HTMLButtonElement>('.duel-hero-story-trigger')!;
    story.hidden = false; story.click();
    assert.ok(overlay.querySelector('.duel-hero-story-overlay'));
    table.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(overlay.querySelector('.duel-hero-story-overlay'), null);
    assert.equal(overlay.hidden, false);
    tabs[3].click();
    const death = panel('voice').querySelector<HTMLButtonElement>('[aria-label="播放阵亡"]')!;
    death.click();
    assert.equal(played[1].url, '/assets/three-kingdoms-duel.hero.standard-huanggai.audio.death.mp3');
    assert.equal(played[1].volume, .35);
    death.click();
    assert.equal(played[1].paused, true);
    play.click();
    assert.equal(played[2].paused, false);
    assert.equal(play.getAttribute('aria-label'), '停止播放苦肉 · 语音 1');
    table.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(overlay.hidden, true);
    assert.equal(played[2].paused, true);
    table.querySelector<HTMLButtonElement>('.duel-south .duel-hero-detail-trigger')!.click();
    overlay = table.querySelector<HTMLElement>('.duel-hero-detail-overlay')!;
    assert.equal(overlay.querySelector<HTMLButtonElement>('[role="tab"]')!.getAttribute('aria-selected'), 'true');
    overlay.querySelector<HTMLButtonElement>('.duel-hero-detail-close')!.click();
    table.querySelector<HTMLButtonElement>('.duel-stage .duel-hero-detail-trigger')!.click();
    overlay.querySelector<HTMLButtonElement>('#duel-hero-tab-voice')!.click();
    await settle();
    assert.match(overlay.textContent!, /暂无可播放的语音/);
    assert.ok(requests.some(request => request.includes('effect.damage-female.mp3')));
    assert.ok(requests.some(request => request.includes('card.standard-sha.audio.female.mp3')));
    renderer.reset();
  } finally { Object.assign(globalThis, previous); win.close(); }
});
