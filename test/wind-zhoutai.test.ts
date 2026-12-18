import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createBattle, applyAction } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { drain, waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { enqueueEvents } from '../plugins/three-kingdoms-duel/engine/frames.ts';
import { createSeat, moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { cardOptions } from '../plugins/three-kingdoms-duel/engine/queries.ts';
import { standardPool } from '../plugins/three-kingdoms-duel/cards/standard-pool.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { brawl } from '../plugins/three-kingdoms-duel/modes/brawl.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import { heroIdsForPacks } from '../plugins/three-kingdoms-duel/content-packs.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';
import { chooseChoice } from '../plugins/three-kingdoms-duel/bot/choice.ts';
import { createBattleTable } from '../plugins/three-kingdoms-duel/battle-table.ts';
import type { BattleView, Effect, ModeDefinition } from '../plugins/three-kingdoms-duel/model.ts';
import type { GameRoomProps, Json } from '../packages/protocol/index.ts';

const entries = [{ id: 'standard-sha', defaultCount: 12 }, { id: 'standard-shan', defaultCount: 3 }, { id: 'standard-tao', defaultCount: 3 }];
function setup() {
  const mode: ModeDefinition = { ...duel, openingHand: 0, firstTurnDraw: 0, drawPerTurn: 0,
    firstPlayer: () => 'a', result: () => null, pool: { ...standardPool, entries },
    setup(players) { return players.map((player, index) => createSeat(player, registry.heroes.get(index ? 'frontier-captain' : 'wind-zhoutai')!, player.id)); } };
  const battle = createBattle(mode, registry, ['a', 'b', 'c', 'd'].map(id => ({ id, nickname: id })),
    { cardCounts: Object.fromEntries(entries.map(entry => [entry.id, entry.defaultCount])) }, 1);
  const give = (id: string, definition: string) => moveCard(battle, battle.deck.find(card => card.definition === definition)!.id, { kind: 'hand', playerId: id });
  const answer = (selection: string, cardId?: string) => {
    const choice = waitingChoice(battle)!.choice;
    applyAction(battle, mode, registry, choice.playerId, { type: 'choose', turn: battle.turn, choiceId: choice.id, selection, ...(cardId ? { cardId } : {}) });
  };
  const effect = (event: Effect) => { enqueueEvents(battle, [event]); drain(battle, mode, registry); };
  const view = (playerId = 'b') => rules.view(battle as unknown as Json, playerId) as unknown as BattleView;
  const wounds = () => battle.publicPiles?.['a:buqu']?.cards ?? [];
  return { battle, mode, give, answer, effect, view, wounds };
}

test('周泰和旧版不屈加入风包', () => {
  const hero = registry.heroes.get('wind-zhoutai')!;
  assert.ok(heroIdsForPacks(['wind'], registry).includes(hero.id));
  assert.equal(hero.maxHp, 4); assert.equal(hero.faction, 'wu'); assert.equal(hero.gender, 'male');
  assert.deepEqual(hero.defaultSkillIds, ['wind-buqu']);
});

test('体力减至零后可发动不屈，公开实体创牌，仍能行动并成为目标', () => {
  const s = setup(); s.battle.seats[0].hp = 1; s.battle.deck[0].rank = 5;
  s.effect({ type: 'damage', sourceId: 'b', targetId: 'a', amount: 1, label: '杀' });
  assert.equal(waitingChoice(s.battle)?.choice.kind, 'trigger');
  s.answer('accept');
  assert.equal(s.battle.seats[0].hp, 0); assert.equal(s.battle.seats[0].eliminated, false);
  assert.equal(s.wounds().length, 1); assert.equal(s.wounds()[0].rank, 5);
  const view = s.view();
  assert.equal(view.seats[0].dying, false); assert.equal(view.seats[0].publicPiles?.[0].cards[0].rank, 5);
  const sha = registry.cards.get('standard-sha')!;
  assert.ok(cardOptions(s.battle, registry, s.battle.seats[1], sha)?.ids.includes('a'));
  assert.equal(waitingChoice(s.battle), null);
});

test('失去多点体力时按降至零及以下的点数置创，恢复逐张选择移去', () => {
  const s = setup(); s.battle.seats[0].hp = 2;
  s.battle.deck.slice(0, 3).forEach((card, index) => { card.rank = index + 3; });
  s.effect({ type: 'lose-hp', targetId: 'a', amount: 4 }); s.answer('accept');
  assert.equal(s.battle.seats[0].hp, -2); assert.deepEqual(s.wounds().map(card => card.rank), [3, 4, 5]);
  s.effect({ type: 'heal', targetId: 'a', amount: 2 });
  for (let i = 0; i < 2; i++) {
    const choice = waitingChoice(s.battle)!.choice;
    assert.equal(choice.kind, 'zone-card');
    assert.ok(s.view('a').zoneCards?.every(option => option.zone === 'public' && option.card));
    s.answer('card', choice.cardIds[0]);
  }
  assert.equal(s.battle.seats[0].hp, 0); assert.equal(s.wounds().length, 1);
  assert.equal(s.view().seats[0].dying, false);
});

test('重复创导致濒死；桃后移去重复点数可在零体力结束救援', () => {
  const s = setup(); const tao = s.give('a', 'standard-tao');
  s.battle.seats[0].hp = 1; s.battle.deck[0].rank = 7;
  s.effect({ type: 'lose-hp', targetId: 'a', amount: 1 }); s.answer('accept');
  s.battle.deck[0].rank = 7;
  s.effect({ type: 'lose-hp', targetId: 'a', amount: 1 }); s.answer('accept');
  assert.equal(waitingChoice(s.battle)?.choice.kind, 'rescue');
  assert.equal(s.view().seats[0].dying, true);
  s.answer('card', tao.id);
  const choice = waitingChoice(s.battle)!.choice;
  assert.equal(choice.kind, 'zone-card');
  const ownView = s.view('a');
  const bot = chooseChoice(ownView, 'a', ownView.choice!.own!) as { cardId: string };
  assert.ok(choice.cardIds.includes(bot.cardId));
  s.answer('card', bot.cardId);
  assert.equal(s.battle.seats[0].hp, 0); assert.equal(s.battle.seats[0].eliminated, false);
  assert.equal(s.wounds().length, 1); assert.equal(s.view().seats[0].dying, false);
  assert.equal(waitingChoice(s.battle), null);
});

test('机器人优先移去重复点数的创', () => {
  const s = setup(); const tao = s.give('a', 'standard-tao');
  s.battle.seats[0].hp = 1;
  [2, 2, 9].forEach((rank, index) => { s.battle.deck[index].rank = rank; });
  s.effect({ type: 'lose-hp', targetId: 'a', amount: 3 }); s.answer('accept');
  assert.equal(waitingChoice(s.battle)?.choice.kind, 'rescue'); s.answer('card', tao.id);
  const view = s.view('a');
  const bot = chooseChoice(view, 'a', view.choice!.own!) as { cardId: string };
  assert.equal(view.zoneCards?.find(item => item.optionId === bot.cardId)?.card?.rank, 2);
  s.answer('card', bot.cardId);
  assert.deepEqual(s.wounds().map(card => card.rank), [2, 9]);
  assert.equal(s.battle.seats[0].hp, -1); assert.equal(s.view().seats[0].dying, false);
});

test('牌桌显示创的数量并可打开牌面弹窗', () => {
  const s = setup(); s.battle.seats[0].hp = 1; s.battle.deck[0].rank = 8;
  s.effect({ type: 'lose-hp', targetId: 'a', amount: 1 }); s.answer('accept');
  const dom = new JSDOM('<main></main><div id="layer"></div>', { url: 'http://localhost/' }); const win = dom.window;
  const old = { document: globalThis.document, window: globalThis.window, HTMLButtonElement: globalThis.HTMLButtonElement,
    requestAnimationFrame: globalThis.requestAnimationFrame, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = win.document; globalThis.window = win as unknown as Window & typeof globalThis; globalThis.HTMLButtonElement = win.HTMLButtonElement;
  globalThis.requestAnimationFrame = (() => 0) as typeof requestAnimationFrame;
  globalThis.matchMedia = (() => ({ matches: true })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = win.getComputedStyle.bind(win) as typeof getComputedStyle;
  const props = { player: { id: 'b', nickname: 'b' }, connected: true, message: '', asset: () => '/asset.png',
    room: { phase: 'playing', matchId: 'one', modeId: 'duel', name: '测试', hostId: 'a' }, game: { modes: [{ id: 'duel', label: '测试' }] },
    controls: { play: async () => true } } as unknown as GameRoomProps;
  try {
    const renderer = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, win.document.querySelector<HTMLElement>('#layer')!);
    const table = renderer.render(props, s.view('b')); win.document.querySelector('main')!.append(table);
    const badge = table.querySelector<HTMLButtonElement>('.duel-seat[data-player-id="a"] .duel-seat-public-pile')!;
    const dialog = table.querySelector<HTMLDialogElement>('.duel-seat[data-player-id="a"] dialog')!;
    let opened = false; dialog.showModal = () => { opened = true; };
    assert.equal(badge.textContent, '创 1'); badge.click(); assert.equal(opened, true);
    assert.equal(dialog.querySelectorAll('.duel-table-card').length, 1);
    assert.ok(!table.querySelector('.duel-seat[data-player-id="a"]')!.classList.contains('dying'));
    renderer.reset();
  } finally { Object.assign(globalThis, old); win.close(); }
});

test('拒绝不屈会进入濒死，即使已有点数不同的创；死亡时创进入弃牌堆', () => {
  const s = setup(); s.battle.seats[0].hp = 1; s.battle.deck[0].rank = 2;
  s.effect({ type: 'lose-hp', targetId: 'a', amount: 1 }); s.answer('accept');
  const woundId = s.wounds()[0].id;
  s.effect({ type: 'lose-hp', targetId: 'a', amount: 1 }); s.answer('pass');
  while (waitingChoice(s.battle)?.choice.kind === 'rescue') s.answer('pass');
  assert.equal(s.battle.seats[0].eliminated, true);
  assert.ok(s.battle.discard.some(card => card.id === woundId)); assert.equal(s.wounds().length, 0);
});

test('技能被缠怨屏蔽或失去时清除创，并按实际情况进入濒死', () => {
  const s = setup(); s.battle.seats[0].hp = 1; s.battle.deck[0].rank = 4;
  s.effect({ type: 'lose-hp', targetId: 'a', amount: 1 }); s.answer('accept');
  s.effect({ type: 'add-skill', targetId: 'a', skill: { id: 'wind-chanyuan', source: { kind: 'effect', id: 'test' } } });
  s.effect({ type: 'heal', targetId: 'a', amount: 1 });
  assert.equal(s.battle.seats[0].hp, 1); assert.equal(s.wounds().length, 0);
  const t = setup(); t.battle.seats[0].hp = 1; t.effect({ type: 'lose-hp', targetId: 'a', amount: 1 }); t.answer('accept');
  t.effect({ type: 'remove-skill', targetId: 'a', skill: t.battle.seats[0].skills.find(skill => skill.id === 'wind-buqu')! });
  assert.equal(t.wounds().length, 0); assert.equal(waitingChoice(t.battle)?.choice.kind, 'rescue');
});

test('零体力但未濒死的乱斗最后生还者可以获胜', () => {
  const s = setup(); s.battle.seats[0].hp = 1; s.effect({ type: 'lose-hp', targetId: 'a', amount: 1 }); s.answer('accept');
  s.battle.seats.slice(1).forEach(seat => { seat.eliminated = true; });
  assert.deepEqual(brawl.result(s.battle)?.winnerIds, ['a']);
});
