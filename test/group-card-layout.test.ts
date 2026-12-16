import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import type { GameRoomProps, Json, Player } from '../packages/protocol/index.ts';
import { standardPool } from '../plugins/three-kingdoms-duel/cards/standard-pool.ts';
import { createBattle } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { createSeat, moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import type { Battle, BattleView } from '../plugins/three-kingdoms-duel/model.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';
import { createBattleTable } from '../plugins/three-kingdoms-duel/battle-table.ts';

const players: Player[] = ['a', 'b', 'c', 'd'].map(id => ({ id, nickname: id }));

function setup(group: 'standard-nanman' | 'standard-wanjian') {
  const response = group === 'standard-nanman' ? 'standard-sha' : 'standard-shan';
  const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, drawPerTurn: 0, firstPlayer: () => 'a', result: () => null,
    setup(ps: Player[]) { return ps.map(player => createSeat(player, registry.heroes.get('frontier-captain')!, player.id)); },
    pool: { ...standardPool, entries: [{ id: group, defaultCount: 1 }, { id: response, defaultCount: 3 }] } };
  const battle = createBattle(mode, registry, players, { cardCounts: { [group]: 1, [response]: 3 } }, 0, false, true);
  const useCard = moveCard(battle, battle.deck.find(card => card.definition === group)!.id, { kind: 'hand', playerId: 'a' });
  const responseCards = ['b', 'c', 'd'].map(playerId =>
    moveCard(battle, battle.deck.find(card => card.definition === response)!.id, { kind: 'hand', playerId }));
  const view = () => rules.view(battle as unknown as Json, 'a') as unknown as BattleView;
  const action = (playerId: string, value: Record<string, Json>) => rules.apply(battle as unknown as Json, playerId, { turn: battle.turn, ...value });
  const advance = () => rules.advanceAutomatic!(battle as unknown as Json, rules.nextAutomatic!(battle as unknown as Json)!.key);
  const respond = (playerId: string, cardId: string) => {
    const choice = (rules.view(battle as unknown as Json, playerId) as unknown as BattleView).choice!.own!;
    action(playerId, { type: 'choose', choiceId: choice.id, selection: 'card', cardId });
  };
  return { battle, useCard, responseCards, view, action, advance, respond };
}

for (const group of ['standard-nanman', 'standard-wanjian'] as const) {
  test(`${group} 逐个响应时始终保留同一张群体牌的布局标记`, () => {
    const s = setup(group);
    s.action('a', { type: 'play-card', cardId: s.useCard.id, targetIds: ['b', 'c', 'd'] });
    const assertCards = (expected: string[]) => {
      const cards = s.view().processingCards!;
      assert.deepEqual(cards.map(card => card.id), expected);
      assert.equal(cards.find(card => card.id === s.useCard.id)?.groupUse, true);
      assert.ok(cards.filter(card => card.id !== s.useCard.id).every(card => !card.groupUse));
    };
    assertCards([s.useCard.id]);
    const restored = JSON.parse(JSON.stringify(s.battle)) as Battle;
    assert.equal((rules.view(restored as unknown as Json, 'a') as unknown as BattleView).processingCards?.[0].groupUse, true);
    s.advance();
    for (const [index, playerId] of ['b', 'c', 'd'].entries()) {
      s.respond(playerId, s.responseCards[index].id);
      assertCards([s.useCard.id, s.responseCards[index].id]);
      s.advance();
      if (playerId !== 'd') assertCards([s.useCard.id]);
    }
    assert.equal(s.view().processingCards?.length, 0);
    assert.ok(s.battle.discard.some(card => card.id === s.useCard.id));
  });
}

test('群体牌布局依据正在结算的逻辑牌，而非实体材料的原始牌名', () => {
  const s = setup('standard-nanman');
  s.action('a', { type: 'play-card', cardId: s.useCard.id, targetIds: ['b', 'c', 'd'] });
  s.useCard.definition = 'standard-tao';
  const card = s.view().processingCards!.find(item => item.id === s.useCard.id)!;
  assert.equal(card.definitionId, 'standard-tao');
  assert.equal(card.groupUse, true);
});

test('可选多目标的锦囊在实际选择多个角色时也固定原牌', () => {
  const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, firstPlayer: () => 'a', result: () => null,
    setup(ps: Player[]) { return ps.map(player => createSeat(player, registry.heroes.get('frontier-captain')!, player.id)); },
    pool: { ...standardPool, entries: [{ id: 'extra-tiesuo', defaultCount: 1 }] } };
  const battle = createBattle(mode, registry, players, { cardCounts: { 'extra-tiesuo': 1 } }, 0, false, true);
  const card = moveCard(battle, battle.deck[0].id, { kind: 'hand', playerId: 'a' });
  rules.apply(battle as unknown as Json, 'a', { type: 'play-card', turn: 1, cardId: card.id, targetIds: ['b', 'c'] });
  const view = rules.view(battle as unknown as Json, 'a') as unknown as BattleView;
  assert.equal(view.processingCards?.find(item => item.id === card.id)?.groupUse, true);
});

test('群体牌及连续响应分别位于固定的主槽位和从槽位', () => {
  const s = setup('standard-nanman');
  const dom = new JSDOM('<main></main><div id="layer"></div>', { url: 'http://localhost/' });
  const win = dom.window;
  const previous = { document: globalThis.document, window: globalThis.window, HTMLButtonElement: globalThis.HTMLButtonElement,
    requestAnimationFrame: globalThis.requestAnimationFrame, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = win.document; globalThis.window = win as unknown as Window & typeof globalThis;
  globalThis.HTMLButtonElement = win.HTMLButtonElement;
  globalThis.requestAnimationFrame = (() => 0) as typeof requestAnimationFrame;
  globalThis.matchMedia = (() => ({ matches: true })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = win.getComputedStyle.bind(win) as typeof getComputedStyle;
  const props = { player: players[0], connected: true, message: '', asset: () => '/asset.png',
    room: { phase: 'playing', matchId: 'one', modeId: 'duel', name: '测试', hostId: 'a' },
    game: { modes: [{ id: 'duel', label: '测试' }] }, controls: { play: async () => true } } as unknown as GameRoomProps;
  try {
    const renderer = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, win.document.querySelector<HTMLElement>('#layer')!);
    const render = (ids: string[]) => {
      const table = renderer.render(props, s.view()); win.document.querySelector('main')!.replaceChildren(table);
      const main = table.querySelector<HTMLElement>('.duel-center [data-clash-slot="main"]');
      const secondary = table.querySelector<HTMLElement>('.duel-center [data-clash-slot="secondary"]');
      assert.ok(main); assert.ok(secondary);
      assert.deepEqual([...main.querySelectorAll<HTMLElement>('.duel-table-card')].map(card => card.dataset.cardId), ids.slice(0, 1));
      assert.deepEqual([...secondary.querySelectorAll<HTMLElement>('.duel-table-card')].map(card => card.dataset.cardId), ids.slice(1));
    };
    s.action('a', { type: 'play-card', cardId: s.useCard.id, targetIds: ['b', 'c', 'd'] });
    render([s.useCard.id]);
    s.advance(); s.respond('b', s.responseCards[0].id);
    render([s.useCard.id, s.responseCards[0].id]);
    s.advance();
    render([s.useCard.id]);
    s.respond('c', s.responseCards[1].id);
    render([s.useCard.id, s.responseCards[1].id]);
    renderer.reset();
  } finally {
    globalThis.document = previous.document; globalThis.window = previous.window; globalThis.HTMLButtonElement = previous.HTMLButtonElement;
    globalThis.requestAnimationFrame = previous.requestAnimationFrame; globalThis.matchMedia = previous.matchMedia; globalThis.getComputedStyle = previous.getComputedStyle;
    win.close();
  }
});
