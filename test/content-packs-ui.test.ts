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
      async play() { return true; }, addBot() {}, removeBot() {}, removePlayer() {}, fillBots() {} },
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
    assert.equal(checkbox('[data-card-pack="extra"]').checked, true);
    change(checkbox('[data-card-pack="extra"]'), false);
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
    assert.match(root.querySelector('.waiting-settings-list')!.textContent!, /机器人与弃牌展示等待.*1000 毫秒/);
    assert.equal(root.querySelector('details.room-options'), null);
  } finally { cleanup(); }
});

test('房主可在房间设置调整展示等待时间，未保存时保留输入并阻止无效值', () => {
  const { dom, root, props, settings, room, cleanup } = setup();
  try {
    const input = () => root.querySelector<HTMLInputElement>('[data-card-presentation-ms]')!;
    const form = () => root.querySelector<HTMLFormElement>('details.room-options form')!;
    const set = (value: string) => { input().value = value; input().dispatchEvent(new dom.window.Event('input')); };
    assert.equal(input().value, '1000');
    assert.match(form().textContent!, /机器人与弃牌展示等待/);
    assert.match(form().textContent!, /弃牌阶段展示弃牌/);
    set('1200');
    props.room.members[0].ready = true;
    room.update(props);
    assert.equal(input().value, '1200');
    const mode = form().querySelector('select')!;
    mode.value = 'identity'; mode.dispatchEvent(new dom.window.Event('change'));
    assert.equal(input().value, '1000');
    mode.value = 'duel'; mode.dispatchEvent(new dom.window.Event('change'));
    assert.equal(input().value, '1200');
    set('10001');
    form().dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
    assert.equal(settings.length, 0);
    assert.match([...form().querySelectorAll<HTMLElement>('[role="alert"]')].find(node => !node.hidden)!.textContent!, /0–10000/);
    set('0');
    form().dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
    assert.equal((settings[0].gameOptions as { cardPresentationMs: number }).cardPresentationMs, 0);
  } finally { cleanup(); }
});

test('等待房间展示实际席位与配置，并保留准备和机器人操作', () => {
  const { root, room, props, cleanup } = setup();
  try {
    const calls: string[] = [];
    props.controls.ready = ready => calls.push(`ready:${ready}`);
    props.controls.addBot = () => calls.push('add');
    props.controls.removeBot = id => calls.push(`remove:${id}`);
    props.game.botSupported = true;
    props.room.members.push({ id: 'bot', nickname: '机器人 1', ready: true, online: true, reconnectBy: null, bot: true });
    props.room.count = 2;
    room.update(props);
    assert.equal(root.querySelectorAll('.waiting-seat').length, 2);
    assert.match(root.querySelector('.waiting-panel-heading')!.textContent!, /2 \/ 2/);
    assert.match(root.querySelector('.waiting-settings-list')!.textContent!, /示例手牌包/);
    const ready = root.querySelector<HTMLButtonElement>('.waiting-center button')!;
    ready.click();
    assert.deepEqual(calls, ['ready:true']);
    root.querySelector<HTMLButtonElement>('.waiting-remove')!.click();
    assert.deepEqual(calls, ['ready:true', 'remove:bot']);
    assert.equal([...root.querySelectorAll<HTMLButtonElement>('.lobby-room-actions button')].find(node => node.textContent?.includes('添加机器人'))!.disabled, true);
    props.room.members.pop(); props.room.count = 1;
    room.update(props);
    assert.equal(root.querySelectorAll('.waiting-seat-open').length, 1);
    [...root.querySelectorAll<HTMLButtonElement>('.lobby-room-actions button')].find(node => node.textContent?.includes('添加机器人'))!.click();
    assert.deepEqual(calls, ['ready:true', 'remove:bot', 'add']);
  } finally { cleanup(); }
});

test('房主可以移除已准备和未准备的人类玩家，非房主不可移除', () => {
  const { root, room, props, cleanup } = setup();
  try {
    const removed: string[] = [];
    props.controls.removePlayer = id => removed.push(id);
    props.room.members.push({ id: 'b', nickname: '乙', ready: true, online: true, reconnectBy: null, bot: false });
    props.room.count = 2;
    room.update(props);
    root.querySelector<HTMLButtonElement>('.waiting-remove')!.click();
    props.room.members[1].ready = false;
    room.update(props);
    root.querySelector<HTMLButtonElement>('.waiting-remove')!.click();
    assert.deepEqual(removed, ['b', 'b']);
    props.player = { id: 'b', nickname: '乙' };
    room.update(props);
    assert.equal(root.querySelector('.waiting-remove'), null);
  } finally { cleanup(); }
});

test('房间设置以模态窗口打开，房间状态更新时保持打开并可关闭', () => {
  const { dom, root, room, props, cleanup } = setup();
  const prototype = dom.window.HTMLDialogElement.prototype;
  const show = prototype.showModal;
  const close = prototype.close;
  prototype.showModal = function () { this.open = true; };
  prototype.close = function () { this.open = false; };
  try {
    root.querySelector<HTMLButtonElement>('.waiting-edit')!.click();
    assert.equal(root.querySelector<HTMLDialogElement>('.waiting-options-dialog')!.open, true);
    props.room.members[0].ready = true;
    room.update(props);
    assert.equal(root.querySelector<HTMLDialogElement>('.waiting-options-dialog')!.open, true);
    root.querySelector<HTMLButtonElement>('.waiting-settings-close-top')!.click();
    assert.equal(root.querySelector<HTMLDialogElement>('.waiting-options-dialog')!.open, false);
  } finally { prototype.showModal = show; prototype.close = close; cleanup(); }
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

test('武将包左侧切换，右侧按年份展示武将，可独立选择与保存多个年份', () => {
  const heroes = registry.heroes as Map<string, NonNullable<ReturnType<typeof registry.heroes.get>>>;
  const originalCao = heroes.get('standard-caocao')!;
  const originalDiao = heroes.get('standard-diaochan')!;
  const { releaseYear: _year, ...unknownDiao } = originalDiao;
  heroes.set(originalCao.id, { ...originalCao, releaseYear: 2013 });
  heroes.set(originalDiao.id, unknownDiao);
  const { dom, root, props, settings, room, cleanup } = setup();
  try {
    const checkbox = (selector: string) => root.querySelector<HTMLInputElement>(selector)!;
    const change = (input: HTMLInputElement, checked: boolean) => { input.checked = checked; input.dispatchEvent(new dom.window.Event('change')); };
    const view = (pack: string) => root.querySelector<HTMLButtonElement>(`[data-hero-pack-view="${pack}"]`)!.click();
    const year = (value: string) => checkbox(`[data-hero-pack-year="standard"][data-year="${value}"]`);
    const form = root.querySelector<HTMLFormElement>('details.room-options form')!;
    view('standard');
    assert.match(root.querySelector('.pack-hero-detail')!.textContent!, /2008 年/);
    assert.match(root.querySelector('.pack-hero-detail')!.textContent!, /2013 年/);
    assert.match(root.querySelector('.pack-hero-detail')!.textContent!, /未标注年份/);
    assert.match(root.querySelector('.pack-hero-detail')!.textContent!, /曹操/);
    assert.match(root.querySelector('.pack-hero-detail')!.textContent!, /貂蝉/);
    assert.equal(year('2008').checked, false);
    change(year('2008'), true);
    change(year('2013'), true);
    assert.equal(checkbox('[data-hero-pack="standard"]').indeterminate, true);
    assert.equal(year('unknown').checked, false);
    assert.match(root.querySelector('.pack-hero-status')!.textContent!, /2 \/ 3/);

    const mode = form.querySelector('select')!;
    mode.value = 'identity'; mode.dispatchEvent(new dom.window.Event('change'));
    mode.value = 'duel'; mode.dispatchEvent(new dom.window.Event('change'));
    assert.equal(year('2008').checked, true);
    assert.equal(year('2013').checked, true);
    assert.equal(year('unknown').checked, false);
    form.dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
    const saved = settings[0].gameOptions as { heroPackIds: string[]; heroPackYears: Record<string, (number | null)[]> };
    assert.deepEqual(new Set(saved.heroPackIds), new Set(['example', 'standard']));
    assert.deepEqual(saved.heroPackYears, { standard: [2008, 2013] });
    props.room.gameOptions = validatePackOptions(duel, registry, settings[0].gameOptions);
    room.update(props);
    assert.match(root.querySelector('.room-pack-summary')!.textContent!, /标准武将包（2008 年、2013 年）/);
    assert.equal(year('unknown').checked, false);

    change(year('2008'), false);
    change(year('unknown'), true);
    // 保存后界面重新渲染，提交应使用新表单。
    root.querySelector<HTMLFormElement>('details.room-options form')!.dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
    assert.deepEqual((settings.at(-1)!.gameOptions as { heroPackYears: unknown }).heroPackYears, { standard: [2013, null] });
    root.querySelector<HTMLButtonElement>('.pack-hero-select-all')!.click();
    assert.equal(checkbox('[data-hero-pack="standard"]').checked, true);
    assert.equal(checkbox('[data-hero-pack="standard"]').indeterminate, false);
    assert.match(root.querySelector('.pack-hero-status')!.textContent!, /后续新增年份/);
    root.querySelector<HTMLFormElement>('details.room-options form')!.dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
    assert.equal((settings.at(-1)!.gameOptions as { heroPackYears?: unknown }).heroPackYears, undefined);
    change(checkbox('[data-hero-pack="standard"]'), false);
    assert.equal(year('2013').checked, false);
    assert.equal(year('unknown').checked, false);
    view('example');
    assert.match(root.querySelector('.pack-hero-detail')!.textContent!, /未标注年份/);
    assert.match(root.querySelector('.pack-hero-detail')!.textContent!, /烽台校尉/);
  } finally {
    cleanup(); heroes.set(originalCao.id, originalCao); heroes.set(originalDiao.id, originalDiao);
  }
});

test('取消全部武将后不能保存，可从未选武将包的年份重新选择', () => {
  const { dom, root, settings, cleanup } = setup();
  try {
    const pack = root.querySelector<HTMLInputElement>('[data-hero-pack="example"]')!;
    pack.checked = false; pack.dispatchEvent(new dom.window.Event('change'));
    const form = root.querySelector<HTMLFormElement>('details.room-options form')!;
    form.dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
    assert.equal(settings.length, 0);
    assert.match(root.querySelector('[role="alert"]')!.textContent!, /至少选择/);
    const year = root.querySelector<HTMLInputElement>('[data-hero-pack-year="example"][data-year="unknown"]')!;
    year.checked = true; year.dispatchEvent(new dom.window.Event('change'));
    form.dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
    assert.deepEqual((settings[0].gameOptions as { heroPackYears: unknown }).heroPackYears, { example: [null] });
    assert.equal(pack.checked, true);
  } finally { cleanup(); }
});
