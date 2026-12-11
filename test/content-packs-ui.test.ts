import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import type { GameRoomProps } from '../packages/protocol/index.ts';
import { defaultPackOptions, validatePackOptions } from '../plugins/three-kingdoms-duel/content-packs.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { identity } from '../plugins/three-kingdoms-duel/modes/identity.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import { mountRoom } from '../plugins/three-kingdoms-duel/client.ts';

function setup() {
  const dom = new JSDOM('<main></main>', { url: 'http://localhost/' });
  const previous = { document: globalThis.document, Audio: globalThis.Audio, FontFace: globalThis.FontFace };
  globalThis.document = dom.window.document;
  class FakeAudio { volume = 1; loop = false; pause() {} removeAttribute() {} load() {} play() { return Promise.resolve(); } }
  class FakeFont { load() { return Promise.resolve(this); } }
  globalThis.Audio = FakeAudio as unknown as typeof Audio;
  globalThis.FontFace = FakeFont as unknown as typeof FontFace;
  Object.defineProperty(dom.window.document, 'fonts', { value: { add() {}, delete() {} } });
  const settings: Parameters<GameRoomProps['controls']['configure']>[0][] = [];
  const props: GameRoomProps = {
    room: { id: 'r', name: '牌包测试', gameId: 'three-kingdoms-duel', modeId: 'duel', count: 1, capacity: 2,
      locked: false, phase: 'waiting', hostId: 'a', members: [{ id: 'a', nickname: '甲', ready: false, online: true, reconnectBy: null, bot: false }],
      matchId: null, view: null, gameOptions: defaultPackOptions(duel) },
    game: { id: 'three-kingdoms-duel', name: '三国·边烽', version: '1', apiVersion: 5, clientUrl: '', assetBase: '',
      modes: [{ id: 'duel', label: '一对一', minPlayers: 2, maxPlayers: 2 }, { id: 'identity', label: '身份局', minPlayers: 4, maxPlayers: 8 }] },
    player: { id: 'a', nickname: '甲' }, connected: true, message: '', asset: name => '/' + name,
    controls: { configure: value => settings.push(value), ready() {}, start() {}, finish() {}, leave() {},
      async play() { return true; }, addBot() {}, removeBot() {}, fillBots() {} },
  };
  const room = mountRoom(dom.window.document.querySelector('main')!);
  room.update(props);
  const root = dom.window.document.querySelector('main')!.shadowRoot!;
  return { dom, root, props, settings, room, cleanup() { room.dispose(); Object.assign(globalThis, previous); dom.window.close(); } };
}

test('房主可独立多选两类牌包并保存，切换模式保留各自草稿', () => {
  const { dom, root, props, settings, cleanup } = setup();
  try {
    const checkbox = (selector: string) => root.querySelector<HTMLInputElement>(selector)!;
    const change = (input: HTMLInputElement, checked: boolean) => { input.checked = checked; input.dispatchEvent(new dom.window.Event('change')); };
    const form = root.querySelector<HTMLFormElement>('details.room-options form')!;
    assert.ok(form);
    assert.equal(checkbox('[data-card-pack="example"]').checked, true);
    assert.equal(checkbox('[data-hero-pack="example"]').checked, true);
    assert.equal(root.querySelector<HTMLElement>('.pack-notice')!.hidden, true);
    change(checkbox('[data-card-pack="standard"]'), true);
    assert.equal(root.querySelector<HTMLElement>('.pack-notice')!.hidden, false);
    change(checkbox('[data-hero-pack="standard"]'), true);
    const mode = form.querySelector('select')!;
    mode.value = 'identity'; mode.dispatchEvent(new dom.window.Event('change'));
    assert.equal(checkbox('[data-card-pack="standard"]').checked, true);
    assert.equal(checkbox('[data-card-pack="example"]').checked, false);
    assert.equal(checkbox('[data-hero-pack="standard"]').checked, true);
    mode.value = 'duel'; mode.dispatchEvent(new dom.window.Event('change'));
    assert.equal(checkbox('[data-card-pack="standard"]').checked, true);
    assert.equal(checkbox('[data-hero-pack="standard"]').checked, true);
    form.dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
    assert.equal(settings.length, 1);
    const options = settings[0].gameOptions as { cardPackIds: string[]; heroPackIds: string[]; cardCounts: Record<string, number> };
    assert.deepEqual(new Set(options.cardPackIds), new Set(['standard', 'example']));
    assert.deepEqual(new Set(options.heroPackIds), new Set(['standard', 'example']));
    assert.equal(Object.values(options.cardCounts).reduce((sum, n) => sum + n, 0), 138);
    assert.equal(settings[0].modeId, props.room.modeId);

    change(checkbox('[data-card-pack="standard"]'), false);
    change(checkbox('[data-card-pack="example"]'), false);
    form.dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
    assert.equal(settings.length, 1);
    assert.match(form.querySelector('[role="alert"]')!.textContent!, /至少选择/);
  } finally { cleanup(); }
});

test('非房主可以看到牌包配置，但不能修改房间设置', () => {
  const { root, room, props, cleanup } = setup();
  try {
    props.player = { id: 'b', nickname: '乙' };
    props.room.members.push({ id: 'b', nickname: '乙', ready: false, online: true, reconnectBy: null, bot: false });
    room.update(props);
    assert.match(root.querySelector('.room-pack-summary')!.textContent!, /示例手牌包.*示例武将包/);
    assert.equal(root.querySelector('details.room-options'), null);
  } finally { cleanup(); }
});


test('起始牌不足时房间提示并禁用开局，补充牌包后可开局', () => {
  const { root, room, props, cleanup } = setup();
  try {
    props.room.modeId = 'identity'; props.room.capacity = 8; props.room.count = 8;
    props.room.members[0].ready = true;
    for (let index = 1; index < 8; index++) props.room.members.push({ id: 'p' + index, nickname: '玩家' + index, ready: true, online: true, reconnectBy: null, bot: false });
    props.room.gameOptions = validatePackOptions(identity, registry, { cardPackIds: ['example'], heroPackIds: ['example'] });
    room.update(props);
    assert.match(root.querySelector('.room-pack-summary')!.nextElementSibling!.textContent!, /只有 30 张.*不足以/);
    const start = () => [...root.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '开始游戏')!;
    assert.equal(start().disabled, true);
    props.room.gameOptions = validatePackOptions(identity, registry, { cardPackIds: ['standard', 'example'], heroPackIds: ['example'] });
    room.update(props);
    assert.equal(start().disabled, false);
  } finally { cleanup(); }
});
