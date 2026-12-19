import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import type { GameRoomProps, Json } from '../packages/protocol/index.ts';
import type { Battle, BattleView } from '../plugins/three-kingdoms-duel/model.ts';
import { createBattle, applyAction } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { createSeat, moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { standardPool } from '../plugins/three-kingdoms-duel/cards/standard-pool.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';
import { createBattleTable } from '../plugins/three-kingdoms-duel/battle-table.ts';
import { activeAction } from '../plugins/three-kingdoms-duel/bot/active.ts';

const entries = [
  { id: 'standard-jiedao', defaultCount: 1 }, { id: 'standard-zhuge', defaultCount: 1 },
  { id: 'standard-sha', defaultCount: 2 }, { id: 'standard-wuxie', defaultCount: 2 },
];
const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, drawPerTurn: 0, firstPlayer: () => 'a', result: () => null,
  pool: { ...standardPool, entries }, setup(players: Parameters<typeof duel.setup>[0]) {
    return players.map(player => createSeat(player, registry.heroes.get('frontier-captain')!, player.id));
  } };

function setup() {
  let battle = createBattle(mode, registry, ['a', 'b', 'c', 'd'].map(id => ({ id, nickname: id })),
    { cardCounts: Object.fromEntries(entries.map(entry => [entry.id, entry.defaultCount])) }, 0);
  const give = (id: string, definition: string) => moveCard(battle, battle.deck.find(card => card.definition === definition)!.id, { kind: 'hand', playerId: id });
  const trick = give('a', 'standard-jiedao');
  const weapon = give('b', 'standard-zhuge'); moveCard(battle, weapon.id, { kind: 'equipment', playerId: 'b', slot: 'weapon' });
  const act = (id: string, action: object) => applyAction(battle, mode, registry, id, { turn: battle.turn, ...action });
  const view = (id: string) => rules.view(battle as unknown as Json, id) as unknown as BattleView;
  return { get battle() { return battle; }, trick, weapon, give, act, view,
    restore() { battle = JSON.parse(JSON.stringify(battle)) as Battle; } };
}

test('借刀出牌前校验有序目标，包括本人、攻击范围和非法目标组合', () => {
  const s = setup(); const own = s.view('a').seats[0].hand.find(card => card.id === s.trick.id)!;
  assert.deepEqual(own.orderedTargets?.labels, ['被借刀', '出杀目标']);
  assert.deepEqual(own.orderedTargets?.pairs.b, ['a', 'c']);
  assert.ok(!own.orderedTargets?.pairs.c);
  for (const targetIds of [['b'], ['c', 'b'], ['b', 'b'], ['b', 'd'], ['a', 'b']]) {
    assert.throws(() => s.act('a', { type: 'play-card', cardId: s.trick.id, targetIds }), /目标/);
  }
  assert.ok(s.battle.seats[0].hand.some(card => card.id === s.trick.id));
  s.act('a', { type: 'play-card', cardId: s.trick.id, targetIds: ['b', 'a'] });
  assert.ok(s.battle.seats[0].hand.some(card => card.id === s.weapon.id));
  assert.ok(s.battle.log.some(line => line.includes('目标为 b') && line.includes('出杀目标为 a')));
  assert.ok(s.battle.log.some(line => line.includes('b 将武器') && line.includes('交给 a')));
  assert.equal(s.battle.log.filter(line => line.includes('将武器')).length, 1);
  assert.deepEqual(s.battle.targetLines, [
    { seq: 1, sourceId: 'a', targetIds: ['b'] }, { seq: 2, sourceId: 'b', targetIds: ['a'], delayMs: 300 },
  ]);
});

test('无懈询问前两个目标已经公开，断线序列化后仍保留并可被抵消', () => {
  const s = setup(); const counter = s.give('c', 'standard-wuxie'); s.give('b', 'standard-sha');
  s.act('a', { type: 'play-card', cardId: s.trick.id, targetIds: ['b', 'c'] });
  const choice = waitingChoice(s.battle)!.choice;
  assert.equal(choice.playerId, 'c'); assert.match(choice.text, /出杀目标：烽台校尉/);
  for (const id of ['a', 'b', 'c', 'd']) assert.deepEqual(s.view(id).orderedCardTargets,
    { primaryId: 'b', secondaryId: 'c', labels: ['被借刀', '出杀目标'] });
  assert.ok(s.battle.log.some(line => line.includes('目标为 b') && line.includes('出杀目标为 c')));
  s.restore(); s.act('c', { type: 'choose', choiceId: choice.id, selection: 'card', cardId: counter.id });
  assert.equal(s.battle.seats[1].equipment.weapon?.id, s.weapon.id);
  assert.equal(s.battle.seats[2].hp, 4);
  assert.equal(s.view('a').orderedCardTargets, undefined);
  assert.ok(!s.battle.log.some(line => line.includes('将武器')));
});

test('目标选择后失效时不再请求出杀，直接交出武器', () => {
  const s = setup(); s.give('d', 'standard-wuxie'); s.give('b', 'standard-sha');
  s.act('a', { type: 'play-card', cardId: s.trick.id, targetIds: ['b', 'c'] });
  const choice = waitingChoice(s.battle)!.choice; assert.equal(choice.playerId, 'd');
  s.battle.seats[2].eliminated = true;
  s.act('d', { type: 'choose', choiceId: choice.id, selection: 'pass' });
  assert.ok(s.battle.seats[0].hand.some(card => card.id === s.weapon.id));
  assert.ok(s.battle.log.some(line => line.includes('b 将武器') && line.includes('交给 a')));
});

test('被借刀者可以主动放弃出杀并交出武器', () => {
  const s = setup(); s.give('b', 'standard-sha');
  s.act('a', { type: 'play-card', cardId: s.trick.id, targetIds: ['b', 'c'] });
  const choice = waitingChoice(s.battle)!.choice;
  assert.equal(choice.kind, 'forced-attack'); assert.equal(choice.playerId, 'b');
  assert.match(choice.text, /对 烽台校尉 使用杀，或交出武器/);
  s.act('b', { type: 'choose', choiceId: choice.id, selection: 'pass' });
  assert.ok(s.battle.seats[0].hand.some(card => card.id === s.weapon.id));
  assert.equal(s.battle.seats[2].hp, 4);
  assert.equal(s.battle.log.filter(line => line.includes('b 将武器') && line.includes('交给 a')).length, 1);
});

test('机器人提交合法的有序借刀目标', () => {
  const s = setup();
  const view = s.view('a');
  const action = activeAction(view as unknown as Json, 'a') as Record<string, Json>;
  assert.equal(action.type, 'play-card'); assert.equal(action.cardId, s.trick.id);
  const targetIds = action.targetIds as string[];
  const pairs = view.seats[0].hand.find(card => card.id === s.trick.id)!.orderedTargets!.pairs;
  assert.ok(pairs[targetIds[0]]?.includes(targetIds[1]));
  assert.notEqual(targetIds[1], 'a');
  s.act('a', action);
  assert.ok(s.battle.seats[0].hand.some(card => card.id === s.weapon.id));
});

test('借刀界面按顺序点击并标注角色，支持选择自己为出杀目标', async () => {
  const s = setup(); const view = s.view('a');
  const dom = new JSDOM('<main></main><div id="layer"></div>', { url: 'http://localhost/' }); const win = dom.window;
  const old = { document: globalThis.document, window: globalThis.window, HTMLButtonElement: globalThis.HTMLButtonElement,
    requestAnimationFrame: globalThis.requestAnimationFrame, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = win.document; globalThis.window = win as unknown as Window & typeof globalThis; globalThis.HTMLButtonElement = win.HTMLButtonElement;
  globalThis.requestAnimationFrame = (() => 0) as typeof requestAnimationFrame;
  globalThis.matchMedia = (() => ({ matches: true })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = win.getComputedStyle.bind(win) as typeof getComputedStyle;
  const actions: Json[] = [];
  const props = { player: { id: 'a', nickname: 'a' }, connected: true, message: '', asset: () => '/asset.png',
    room: { phase: 'playing', matchId: 'one', modeId: 'duel', name: '测试', hostId: 'a' }, game: { modes: [{ id: 'duel', label: '测试' }] },
    controls: { play: async (action: Json) => { actions.push(action); return true; } } } as unknown as GameRoomProps;
  try {
    const renderer = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, win.document.querySelector<HTMLElement>('#layer')!);
    const table = renderer.render(props, view); win.document.querySelector('main')!.append(table);
    table.querySelector<HTMLButtonElement>(`.duel-hand [data-card-id="${s.trick.id}"]`)!.click();
    const first = table.querySelector<HTMLButtonElement>('.duel-seat[data-player-id="b"] .duel-target')!;
    const second = table.querySelector<HTMLButtonElement>('.duel-seat[data-player-id="c"] .duel-target')!;
    const own = table.querySelector<HTMLElement>('.duel-seat[data-player-id="a"]')!;
    const self = own.querySelector<HTMLButtonElement>('.duel-target-overlay')!;
    assert.equal(self.textContent, '');
    assert.equal(first.disabled, false); assert.equal(second.disabled, true); assert.equal(self.disabled, true);
    first.click(); assert.equal(first.dataset.targetLabel, '被借刀'); assert.equal(second.disabled, false); assert.equal(self.disabled, false);
    second.click(); assert.equal(second.dataset.targetLabel, '出杀目标');
    first.click(); assert.equal(second.getAttribute('aria-pressed'), 'false');
    first.click(); self.click();
    assert.equal(self.dataset.targetLabel, '出杀目标');
    assert.equal(self.getAttribute('aria-pressed'), 'true');
    assert.ok(own.classList.contains('targeted'));
    self.click(); assert.equal(self.getAttribute('aria-pressed'), 'false');
    assert.ok(!own.classList.contains('targeted'));
    self.click();
    const confirm = [...table.querySelectorAll<HTMLButtonElement>('.duel-toolbar button')].find(button => button.textContent === '确认出牌')!;
    assert.equal(confirm.disabled, false);
    assert.equal(table.dispatchEvent(new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })), false);
    await Promise.resolve();
    assert.deepEqual(actions[0], { type: 'play-card', turn: 1, cardId: s.trick.id, targetIds: ['b', 'a'] });
    renderer.reset();
  } finally { Object.assign(globalThis, old); win.close(); }
});

test('无懈询问期间牌桌持续标注被借刀者和出杀目标', () => {
  const s = setup(); s.give('d', 'standard-wuxie'); s.give('b', 'standard-sha');
  s.act('a', { type: 'play-card', cardId: s.trick.id, targetIds: ['b', 'c'] });
  const view = s.view('a');
  const dom = new JSDOM('<main></main><div id="layer"></div>', { url: 'http://localhost/' }); const win = dom.window;
  const old = { document: globalThis.document, window: globalThis.window, HTMLButtonElement: globalThis.HTMLButtonElement,
    requestAnimationFrame: globalThis.requestAnimationFrame, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = win.document; globalThis.window = win as unknown as Window & typeof globalThis; globalThis.HTMLButtonElement = win.HTMLButtonElement;
  globalThis.requestAnimationFrame = (() => 0) as typeof requestAnimationFrame;
  globalThis.matchMedia = (() => ({ matches: true })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = win.getComputedStyle.bind(win) as typeof getComputedStyle;
  const props = { player: { id: 'a', nickname: 'a' }, connected: true, message: '', asset: () => '/asset.png',
    room: { phase: 'playing', matchId: 'one', modeId: 'duel', name: '测试', hostId: 'a' }, game: { modes: [{ id: 'duel', label: '测试' }] },
    controls: { play: async () => true } } as unknown as GameRoomProps;
  try {
    const renderer = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, win.document.querySelector<HTMLElement>('#layer')!);
    const table = renderer.render(props, view); win.document.querySelector('main')!.append(table);
    assert.equal(table.querySelector('.duel-seat[data-player-id="b"] .duel-card-target-role')?.textContent, '被借刀');
    assert.equal(table.querySelector('.duel-seat[data-player-id="c"] .duel-card-target-role')?.textContent, '出杀目标');
    assert.ok(table.querySelector('.duel-hint')?.textContent?.includes('出杀目标：烽台校尉'));
    renderer.reset();
  } finally { Object.assign(globalThis, old); win.close(); }
});
