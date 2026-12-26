import assert from 'node:assert/strict';
import test from 'node:test';
import { createBattle, applyAction } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { standardPool } from '../plugins/three-kingdoms-duel/cards/standard-pool.ts';
import { scoreBattle } from '../plugins/three-kingdoms-duel/settlement/scoring.ts';

const entries = [
  { id: 'standard-sha', defaultCount: 3 }, { id: 'standard-shan', defaultCount: 2 },
  { id: 'standard-tao', defaultCount: 3 }, { id: 'standard-qinglong', defaultCount: 1 },
  { id: 'standard-guanshi', defaultCount: 1 }, { id: 'standard-bagua', defaultCount: 1 },
];
const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, firstPlayer: () => 'a', result: () => null,
  pool: { ...standardPool, entries } };
function setup(weaponName: string) {
  const battle = createBattle(mode, registry, ['a', 'b'].map(id => ({ id, nickname: id })),
    { cardCounts: Object.fromEntries(entries.map(entry => [entry.id, entry.defaultCount])) }, 42);
  const give = (id: string, definition: string) => moveCard(battle, battle.deck.find(card => card.definition === definition)!.id, { kind: 'hand', playerId: id });
  const weapon = give('a', weaponName);
  moveCard(battle, weapon.id, { kind: 'equipment', playerId: 'a', slot: 'weapon' });
  const act = (id: string, action: object) => applyAction(battle, mode, registry, id, { turn: battle.turn, ...action });
  const choose = (id: string, selection: string, extra: object = {}) => {
    const choice = waitingChoice(battle)!.choice;
    assert.equal(choice.playerId, id);
    act(id, { type: 'choose', choiceId: choice.id, selection, ...extra });
  };
  return { battle, give, weapon, act, choose };
}

test('青龙偃月刀在杀被闪抵消后追击，奸雄只获取造成伤害的那张杀', () => {
  const { battle, give, act, choose } = setup('standard-qinglong');
  const first = give('a', 'standard-sha'); const second = give('a', 'standard-sha'); const shan = give('b', 'standard-shan');
  battle.seats[1].heroId = 'standard-caocao';
  battle.seats[1].skills.push({ id: 'standard-jianxiong', source: { kind: 'hero', id: 'standard-caocao' } });
  act('a', { type: 'play-card', cardId: first.id, targetId: 'b' });
  choose('b', 'card', { cardId: shan.id });
  assert.equal(waitingChoice(battle)?.choice.kind, 'trigger');
  choose('a', 'accept');
  const followup = waitingChoice(battle)!.choice;
  assert.equal(followup.kind, 'forced-attack'); assert.equal(followup.passLabel, '放弃追击');
  assert.deepEqual(followup.cardIds, [second.id]);
  choose('a', 'card', { cardId: second.id });
  assert.equal(waitingChoice(battle)?.choice.playerId, 'b');
  choose('b', 'pass');
  assert.equal(battle.seats[1].hp, 3);
  assert.equal(waitingChoice(battle)?.choice.kind, 'trigger');
  choose('b', 'accept');
  assert.deepEqual(battle.seats[1].hand.map(card => card.id), [second.id]);
  const defense = scoreBattle(battle, { winnerIds: [], reason: 'draw' }).rows.find(r => r.id === 'b')!.stats;
  assert.deepEqual([defense.dodged, defense.tanked], [1, 1]);
  assert.ok(battle.discard.some(card => card.id === first.id));
  assert.equal(battle.usage.attack, 1); assert.equal(battle.shaUseCount, 1);
  assert.equal(battle.processing.length, 0);
});

test('贯石斧弃置手牌及装备后，奸雄只能获取原杀', () => {
  const { battle, give, weapon, act, choose } = setup('standard-guanshi');
  const sha = give('a', 'standard-sha'); const cost = give('a', 'standard-tao');
  const armor = give('a', 'standard-bagua');
  moveCard(battle, armor.id, { kind: 'equipment', playerId: 'a', slot: 'armor' });
  const shan = give('b', 'standard-shan');
  battle.seats[1].heroId = 'standard-caocao';
  battle.seats[1].skills.push({ id: 'standard-jianxiong', source: { kind: 'hero', id: 'standard-caocao' } });
  act('a', { type: 'play-card', cardId: sha.id, targetId: 'b' });
  choose('b', 'card', { cardId: shan.id });
  assert.equal(waitingChoice(battle)?.choice.kind, 'trigger'); choose('a', 'accept');
  const payment = waitingChoice(battle)!.choice;
  assert.equal(payment.kind, 'discard'); assert.equal(payment.count, 2);
  assert.deepEqual(payment.cardIds.sort(), [cost.id, armor.id].sort());
  assert.ok(!payment.cardIds.includes(weapon.id));
  assert.throws(() => act('a', { type: 'choose', choiceId: payment.id, selection: 'cards', cardIds: [cost.id, weapon.id] }));
  choose('a', 'cards', { cardIds: [cost.id, armor.id] });
  assert.equal(battle.log.filter(line => line.includes('发动「贯石斧」')).length, 1);
  assert.equal(battle.seats[1].hp, 3); assert.equal(waitingChoice(battle)?.choice.kind, 'trigger');
  choose('b', 'accept');
  assert.deepEqual(battle.seats[1].hand.map(card => card.id), [sha.id]);
  const defense = scoreBattle(battle, { winnerIds: [], reason: 'draw' }).rows.find(r => r.id === 'b')!.stats;
  assert.deepEqual([defense.dodged, defense.tanked], [0, 1]);
  assert.ok([cost.id, armor.id, shan.id].every(id => battle.discard.some(card => card.id === id)));
  assert.equal(battle.seats[0].equipment.weapon?.id, weapon.id); assert.equal(battle.processing.length, 0);
});

test('贯石斧可以放弃，牌数不足时不提示发动', () => {
  for (const canPay of [true, false]) {
    const { battle, give, act, choose } = setup('standard-guanshi');
    const sha = give('a', 'standard-sha'); const shan = give('b', 'standard-shan');
    if (canPay) { give('a', 'standard-tao'); give('a', 'standard-tao'); }
    act('a', { type: 'play-card', cardId: sha.id, targetId: 'b' });
    choose('b', 'card', { cardId: shan.id });
    if (canPay) { assert.equal(waitingChoice(battle)?.choice.kind, 'trigger'); choose('a', 'pass'); }
    assert.ok(!battle.log.some(line => line.includes('发动「贯石斧」')));
    assert.equal(waitingChoice(battle), null);
    assert.equal(battle.seats[1].hp, 4);
  }
});

test('八卦阵判定视为闪时也可以发动贯石斧', () => {
  const { battle, give, act, choose } = setup('standard-guanshi');
  const sha = give('a', 'standard-sha'); const one = give('a', 'standard-tao'); const two = give('a', 'standard-tao');
  const armor = give('b', 'standard-bagua'); moveCard(battle, armor.id, { kind: 'equipment', playerId: 'b', slot: 'armor' });
  battle.deck[0].suit = 'heart'; battle.deck[0].rank = 2;
  act('a', { type: 'play-card', cardId: sha.id, targetId: 'b' });
  assert.equal(waitingChoice(battle)?.choice.playerId, 'b'); choose('b', 'accept');
  assert.equal(waitingChoice(battle)?.choice.playerId, 'a'); assert.equal(waitingChoice(battle)?.choice.kind, 'trigger');
  choose('a', 'accept'); choose('a', 'cards', { cardIds: [one.id, two.id] });
  assert.equal(battle.seats[1].hp, 3);
});

test('标准牌池与 noname 标准包实体牌数量一致', () => {
  assert.equal(standardPool.entries.reduce((total, entry) => total + entry.defaultCount, 0), 108);
  assert.ok(standardPool.entries.some(entry => entry.definitionId === 'standard-qinglong' && entry.suit === 'spade' && entry.rank === 5));
  assert.ok(standardPool.entries.some(entry => entry.definitionId === 'standard-guanshi' && entry.suit === 'diamond' && entry.rank === 5));
});

import type { Json, GameRoomProps } from '../packages/protocol/index.ts';
import type { BattleView } from '../plugins/three-kingdoms-duel/model.ts';
import { createSeat } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';
import { createBattleTable } from '../plugins/three-kingdoms-duel/battle-table.ts';
import { JSDOM } from 'jsdom';

test('借刀杀人中的青龙偃月刀可以追击，不消耗出牌次数', () => {
  const multiMode = { ...mode, pool: { ...mode.pool, entries: [...entries, { id: 'standard-jiedao', defaultCount: 1 }] },
    setup(players: Parameters<typeof duel.setup>[0], rules: typeof registry) {
      return players.map(player => createSeat(player, rules.heroes.get('frontier-captain')!, player.id));
    } };
  const counts = Object.fromEntries(multiMode.pool.entries.map(entry => [entry.id, entry.defaultCount]));
  const battle = createBattle(multiMode, registry, ['a', 'b', 'c'].map(id => ({ id, nickname: id })), { cardCounts: counts }, 0);
  const give = (id: string, def: string) => moveCard(battle, battle.deck.find(card => card.definition === def)!.id, { kind: 'hand', playerId: id });
  const trick = give('a', 'standard-jiedao');
  const weapon = give('b', 'standard-qinglong'); moveCard(battle, weapon.id, { kind: 'equipment', playerId: 'b', slot: 'weapon' });
  const one = give('b', 'standard-sha'); const two = give('b', 'standard-sha'); const shan = give('c', 'standard-shan');
  const act = (id: string, action: object) => applyAction(battle, multiMode, registry, id, { turn: 1, ...action });
  const choose = (id: string, selection: string, extra: object = {}) => {
    const choice = waitingChoice(battle)!.choice; assert.equal(choice.playerId, id);
    act(id, { type: 'choose', choiceId: choice.id, selection, ...extra });
  };
  act('a', { type: 'play-card', cardId: trick.id, targetIds: ['b', 'c'] });
  choose('b', 'card', { cardId: one.id });
  choose('c', 'card', { cardId: shan.id });
  assert.equal(waitingChoice(battle)?.choice.kind, 'trigger'); choose('b', 'accept');
  choose('b', 'card', { cardId: two.id });
  choose('c', 'pass');
  assert.equal(battle.seats[2].hp, 3);
  assert.equal(battle.usage.attack, undefined);
  assert.equal(battle.seats[1].equipment.weapon?.id, weapon.id);
});

test('客户端可以为贯石斧同时选择手牌和装备', async () => {
  const { battle, give, act, choose } = setup('standard-guanshi');
  const sha = give('a', 'standard-sha'); const cost = give('a', 'standard-tao');
  const armor = give('a', 'standard-bagua'); moveCard(battle, armor.id, { kind: 'equipment', playerId: 'a', slot: 'armor' });
  const shan = give('b', 'standard-shan');
  act('a', { type: 'play-card', cardId: sha.id, targetId: 'b' }); choose('b', 'card', { cardId: shan.id }); choose('a', 'accept');
  const view = rules.view(battle as unknown as Json, 'a') as unknown as BattleView;
  const dom = new JSDOM('<main></main><div id="layer"></div>', { url: 'http://localhost/' }); const win = dom.window;
  const previous = { document: globalThis.document, window: globalThis.window, HTMLButtonElement: globalThis.HTMLButtonElement,
    requestAnimationFrame: globalThis.requestAnimationFrame, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = win.document; globalThis.window = win as unknown as Window & typeof globalThis; globalThis.HTMLButtonElement = win.HTMLButtonElement;
  globalThis.requestAnimationFrame = (() => 0) as typeof requestAnimationFrame;
  globalThis.matchMedia = (() => ({ matches: true })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = win.getComputedStyle.bind(win) as typeof getComputedStyle;
  const actions: Json[] = [];
  const props = { player: { id: 'a', nickname: 'a' }, connected: true, message: '', asset: () => '/asset.png',
    room: { phase: 'playing', matchId: 'one', modeId: 'duel', name: '测试', hostId: 'a' },
    game: { modes: [{ id: 'duel', label: '测试' }] },
    controls: { play: async (action: Json) => { actions.push(action); return true; } } } as unknown as GameRoomProps;
  try {
    const table = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, win.document.querySelector<HTMLElement>('#layer')!).render(props, view);
    win.document.querySelector('main')!.append(table);
    const hand = table.querySelector<HTMLButtonElement>(`.duel-hand [data-card-id="${cost.id}"]`)!;
    const equipped = table.querySelector<HTMLElement>(`.duel-own-equipment [data-card-id="${armor.id}"]`)!;
    const weapon = table.querySelector<HTMLElement>('.duel-own-equipment [data-equipment-slot="weapon"]')!;
    assert.equal(equipped.getAttribute('role'), 'button'); assert.notEqual(weapon.getAttribute('role'), 'button');
    const rightClick = (target: Element) => target.dispatchEvent(new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }));
    hand.click();
    assert.equal(rightClick(hand), true); assert.equal(actions.length, 0); // 尚未选够两张
    equipped.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    assert.equal(hand.getAttribute('aria-pressed'), 'true'); assert.equal(equipped.getAttribute('aria-pressed'), 'true');
    const confirm = [...table.querySelectorAll<HTMLButtonElement>('.duel-toolbar button')].find(button => button.textContent === '确认弃牌')!;
    assert.equal(confirm.disabled, false);
    const dialog = table.querySelector<HTMLElement>('.duel-log-dialog')!;
    assert.equal(rightClick(dialog), true); assert.equal(actions.length, 0);
    assert.equal(rightClick(hand), false); await Promise.resolve();
    assert.deepEqual(actions[0], { type: 'choose', turn: 1, choiceId: view.choice!.own!.id, selection: 'cards', cardIds: [cost.id, armor.id] });
  } finally {
    globalThis.document = previous.document; globalThis.window = previous.window; globalThis.HTMLButtonElement = previous.HTMLButtonElement;
    globalThis.requestAnimationFrame = previous.requestAnimationFrame; globalThis.matchMedia = previous.matchMedia; globalThis.getComputedStyle = previous.getComputedStyle;
    win.close();
  }
});

test('青龙偃月刀连续追击时每次保持独立杀牌且不增加次数', () => {
  const { battle, give, act, choose } = setup('standard-qinglong');
  const attacks = [give('a', 'standard-sha'), give('a', 'standard-sha'), give('a', 'standard-sha')];
  const dodges = [give('b', 'standard-shan'), give('b', 'standard-shan')];
  act('a', { type: 'play-card', cardId: attacks[0].id, targetId: 'b' });
  for (let i = 0; i < 2; i++) {
    choose('b', 'card', { cardId: dodges[i].id });
    assert.equal(waitingChoice(battle)?.choice.kind, 'trigger'); choose('a', 'accept');
    choose('a', 'card', { cardId: attacks[i + 1].id });
  }
  choose('b', 'pass');
  assert.equal(battle.seats[1].hp, 3); assert.equal(battle.usage.attack, 1); assert.equal(battle.shaUseCount, 1);
  assert.ok([...attacks, ...dodges].every(card => battle.discard.some(item => item.id === card.id)));
  assert.equal(battle.processing.length, 0);
});

test('贯石斧选牌阶段可取消，取消后不弃牌也不造成伤害', () => {
  const { battle, give, act, choose } = setup('standard-guanshi');
  const sha = give('a', 'standard-sha'); const one = give('a', 'standard-tao'); const two = give('a', 'standard-tao'); const shan = give('b', 'standard-shan');
  act('a', { type: 'play-card', cardId: sha.id, targetId: 'b' });
  choose('b', 'card', { cardId: shan.id }); choose('a', 'accept');
  assert.equal(waitingChoice(battle)?.choice.kind, 'discard'); choose('a', 'pass');
  assert.ok(!battle.log.some(line => line.includes('发动「贯石斧」')));
  assert.equal(battle.seats[1].hp, 4);
  assert.ok([one.id, two.id].every(id => battle.seats[0].hand.some(card => card.id === id)));
  assert.equal(battle.processing.length, 0);
});
