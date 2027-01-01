import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import type { GameRoomProps, Json } from '../packages/protocol/index.ts';
import { mountRoom } from '../plugins/three-kingdoms-duel/client.ts';
import { defaultPackOptions } from '../plugins/three-kingdoms-duel/content-packs.ts';
import { createBattle } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import type { BattleView } from '../plugins/three-kingdoms-duel/model.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';

test('阵亡语音在对局和最终结算中各播放一次，刷新与重连不重播历史', async () => {
  const dom = new JSDOM('<main id="first"></main><main id="reconnect"></main>', { url: 'http://localhost/' });
  const win = dom.window;
  const previous = { document: globalThis.document, window: globalThis.window, Audio: globalThis.Audio, Image: globalThis.Image,
    FontFace: globalThis.FontFace, localStorage: globalThis.localStorage, HTMLButtonElement: globalThis.HTMLButtonElement,
    requestAnimationFrame: globalThis.requestAnimationFrame, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = win.document; globalThis.window = win as unknown as Window & typeof globalThis;
  globalThis.Image = win.Image; globalThis.HTMLButtonElement = win.HTMLButtonElement;
  globalThis.requestAnimationFrame = ((callback: FrameRequestCallback) => { queueMicrotask(() => callback(0)); return 1; }) as typeof requestAnimationFrame;
  globalThis.matchMedia = (() => ({ matches: true })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = win.getComputedStyle.bind(win) as typeof getComputedStyle;
  const played: TestAudio[] = [];
  class TestAudio {
    src: string;
    volume = 1;
    loop = false;
    currentTime = 0;
    paused = false;
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(src = '') { this.src = src; }
    pause() { this.paused = true; }
    removeAttribute() { this.src = ''; }
    load() {}
    play() { played.push(this); return Promise.resolve(); }
  }
  class TestFont { load() { return Promise.resolve(this); } }
  globalThis.Audio = TestAudio as unknown as typeof Audio;
  globalThis.FontFace = TestFont as unknown as typeof FontFace;
  globalThis.localStorage = { getItem: () => '{"bgm":20,"effects":37}', setItem() {} } as unknown as Storage;
  Object.defineProperty(win.document, 'fonts', { value: { add() {}, delete() {}, ready: Promise.resolve() } });
  const players = [{ id: 'a', nickname: '甲' }, { id: 'b', nickname: '乙' }];
  const battle = createBattle(duel, registry, players, { cardCounts: { strike: 8 } }, 0);
  const view = rules.view(battle as unknown as Json, 'a') as unknown as BattleView;
  const member = (id: string, nickname: string) => ({ id, nickname, ready: true, online: true, reconnectBy: null, bot: false });
  const props = { player: players[0], connected: true, message: '', asset: (name: string) => `/assets/${name}`,
    room: { id: 'r', phase: 'playing', matchId: 'one', modeId: 'duel', name: '测试', gameId: 'three-kingdoms-duel',
      hostId: 'a', members: players.map(player => member(player.id, player.nickname)), count: 2, capacity: 2,
      locked: false, view, lastResult: null, gameOptions: defaultPackOptions(duel) },
    game: { id: 'three-kingdoms-duel', name: '三国', version: '1', apiVersion: 5, clientUrl: '', assetBase: '',
      modes: [{ id: 'duel', label: '一对一', minPlayers: 2, maxPlayers: 2 }] },
    controls: { configure() {}, ready() {}, start() {}, finish() {}, leave() {}, async play() { return true; },
      addBot() {}, removeBot() {}, removePlayer() {}, fillBots() {} } } as unknown as GameRoomProps;
  const instances: ReturnType<typeof mountRoom>[] = [];
  async function open(selector: string) {
    const host = win.document.querySelector<HTMLElement>(selector)!;
    const instance = mountRoom(host); instances.push(instance);
    const pending = instance.update(props);
    for (const link of host.shadowRoot!.querySelectorAll('link')) link.dispatchEvent(new win.Event('load'));
    await pending;
    return { instance, root: host.shadowRoot! };
  }
  const deaths = () => played.filter(sound => sound.src.includes('.audio.death.mp3'));
  try {
    const first = await open('#first');
    assert.equal(deaths().length, 0);
    view.deathVoices = [{ seq: 1, playerId: 'a', heroId: 'standard-huanggai' }];
    await first.instance.update(props);
    assert.deepEqual(deaths().map(sound => sound.src), ['/assets/three-kingdoms-duel.hero.standard-huanggai.audio.death.mp3']);
    assert.equal(deaths()[0].volume, .37);
    props.connected = false; await first.instance.update(props);
    view.deathVoices = [...view.deathVoices, { seq: 2, playerId: 'b', heroId: 'standard-zhenji' }];
    await first.instance.update(props);
    assert.equal(deaths().length, 1, '断线期间不播放');
    props.connected = true; await first.instance.update(props);
    assert.equal(deaths().length, 1, '恢复连接时不补播断线期间的语音');
    const fullscreen = first.root.querySelector<HTMLButtonElement>('.duel-table-tools .duel-fullscreen')!;
    assert.equal(fullscreen.title, '进入全屏');
    const slider = first.root.querySelector<HTMLInputElement>('input[aria-label="游戏音效音量"]')!;
    slider.value = '64'; slider.dispatchEvent(new win.Event('input'));
    assert.equal(deaths()[0].volume, .64);
    view.deathVoices = [...view.deathVoices, { seq: 3, playerId: 'a', heroId: 'standard-guanyu' }];
    await first.instance.update(props);
    assert.equal(deaths().length, 2);
    assert.equal(first.root.querySelector('.duel-fullscreen'), fullscreen);
    assert.equal(deaths()[1].volume, .64);

    const reconnect = await open('#reconnect');
    assert.equal(deaths().length, 2, '重新进入牌桌不播放已有事件');
    view.deathVoices = [...view.deathVoices, { seq: 4, playerId: 'b', heroId: 'standard-zhangfei' }];
    props.room.phase = 'waiting'; props.room.matchId = null; props.room.view = null; props.room.lastResult = view as unknown as Json;
    await first.instance.update(props);
    await reconnect.instance.update(props);
    assert.equal(first.root.querySelector('.duel-fullscreen'), null);
    assert.equal(deaths().filter(sound => sound.src.includes('standard-zhangfei')).length, 2, '两名玩家均收到最后阵亡事件');
    assert.equal(deaths().find(sound => sound.src.includes('standard-zhangfei'))!.volume, .64);
    await first.instance.update(props);
    assert.equal(deaths().length, 4, '最终结果刷新不重复播放');
    // 同一份终局快照在准备状态变化时会反复下发。
    win.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    win.HTMLDialogElement.prototype.close = function () { this.open = false; };
    battle.result = { winnerIds: ['b'], reason: 'elimination' };
    props.room.lastResult = rules.view(battle as unknown as Json, 'a');
    await first.instance.update(props);
    const report = first.root.querySelector<HTMLDialogElement>('dialog.score-panel')!;
    assert.equal(report.open, true);
    assert.match(report.querySelector('.score-rules')!.textContent!, /满分 1000 分。个人贡献最高 950 分，获胜加 50 分/);
    assert.match(report.querySelector('.score-profile')!.textContent!, /甲/);
    report.querySelector<HTMLButtonElement>('button.score-row')!.click();
    assert.match(report.querySelector('.score-profile')!.textContent!, /乙/);
    assert.equal(report.querySelector('.score-profile b')!.textContent, '50 / 1000');
    report.querySelector<HTMLButtonElement>('.score-actions button')!.click();
    props.room.members[0].ready = true;
    await first.instance.update(props);
    assert.equal(report.open, false);
    first.root.querySelector<HTMLButtonElement>('.score-reopen')!.click();
    assert.equal(report.open, true);
    props.room.lastResult = null;
    await first.instance.update(props);
    assert.equal(first.root.querySelector('.score-panel'), null);
  } finally {
    for (const instance of instances) instance.dispose();
    Object.assign(globalThis, previous); win.close();
  }
});
