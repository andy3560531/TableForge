import assert from 'node:assert/strict';
import test from 'node:test';
import type { Json } from '@tableforge/protocol';
import { validatePool } from '../plugins/three-kingdoms-duel/cards/pool.ts';
import { createBattle } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { refillDeck } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import type { Battle, BattleView, Seat } from '../plugins/three-kingdoms-duel/model.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';

function game() {
  const battle = createBattle(duel, registry, [{ id: 'a', nickname: '甲' }, { id: 'b', nickname: '乙' }], validatePool(duel.pool, registry), 0);
  const [a, b] = battle.seats;
  const state = battle as unknown as Json;
  const give = (seat: Seat, ...definitions: string[]) => {
    seat.hand = definitions.map((definition, i) => ({ id: seat.id + '-' + i, definition, packId: 'frontier-standard' }));
  };
  const action = (seat: Seat, data: Record<string, Json>) => rules.apply(state, seat.id, { turn: battle.turn, ...data });
  const use = (seat: Seat, from: string, to = seat.id) => action(seat, { type: 'play-card', cardId: from, targetId: to });
  const view = (seat: Seat) => rules.view(state, seat.id) as BattleView;
  return { a, b, battle, give, action, use, view };
}

test('attack waits for the defender and hides the defender’s hand', () => {
  const { a, b, battle, give, action, use, view } = game();
  give(a, 'strike');
  give(b, 'brace', 'scouting');
  use(a, 'a-0', b.id);
  assert.equal(b.hp, 4);
  assert.deepEqual(view(a).pendingAttack, { sourceId: a.id, targetId: b.id, label: '杀', damage: 1 });
  assert.deepEqual(view(a).seats[1].hand, []);
  assert.deepEqual(view(b).seats[1].hand.map(card => card.canUse), [true, false]);
  assert.throws(() => action(a, { type: 'end-turn' }), /等待被攻击者/);
  const choiceId = view(b).choice?.own?.id;
  assert.ok(choiceId);
  assert.equal(view(a).choice?.own, null);
  assert.throws(() => action(b, { type: 'choose', choiceId, selection: 'card', cardId: 'b-1' }), /响应牌/);
  action(b, { type: 'choose', choiceId, selection: 'card', cardId: 'b-0' });
  assert.equal(view(b).pendingAttack, null);
  assert.equal(b.hp, 4);
  assert.equal(b.hand.length, 1);
  assert.equal(battle.impact?.amount, 0);
  assert.throws(() => action(b, { type: 'pass-response' }), /没轮到你/);
});

test('weapon bonus applies before a response and a disposable shield', () => {
  const { a, b, battle, give, action, use, view } = game();
  action(a, { type: 'end-turn' });
  give(b, 'riveted-shield', 'brace');
  use(b, 'b-0');
  action(b, { type: 'end-turn' });
  give(a, 'frontier-blade', 'frontier-blade', 'strike');
  use(a, 'a-0');
  use(a, 'a-1');
  assert.equal(a.equipment.weapon?.id, 'a-1');
  assert.ok(battle.discard.some(card => card.id === 'a-0'));
  use(a, 'a-2', b.id);
  assert.equal(view(b).pendingAttack?.damage, 2);
  action(b, { type: 'choose', choiceId: view(b).choice?.own?.id ?? '', selection: 'pass' });
  assert.equal(b.hp, 3);
  assert.equal(b.equipment.armor, null);
  assert.ok(battle.discard.some(card => card.id === 'b-0'));
});

test('healing obeys the health limit and scouting draws based on current health', () => {
  const { a, b, battle, give, use } = game();
  give(a, 'field-dressing', 'scouting');
  assert.throws(() => use(a, 'a-0'), /无法使用/);
  a.hp = 1;
  assert.throws(() => use(a, 'a-0', b.id), /目标无效/);
  use(a, 'a-0');
  assert.equal(a.hp, 2);
  const before = battle.deck.length;
  use(a, 'a-1');
  assert.equal(a.hand.length, 2);
  assert.equal(battle.deck.length, before - 2);
});

test('discard view exposes cards in discard order and clears after refill', () => {
  const { a, battle, view } = game();
  battle.discard.push({ id: 'first', definition: 'strike', packId: 'frontier-standard' }, { id: 'second', definition: 'brace', packId: 'frontier-standard' });
  assert.deepEqual(view(a).discardCards?.map(card => card.id), ['first', 'second']);
  assert.equal(view(a).discardTop?.id, 'second');
  battle.deck.length = 0;
  refillDeck(battle);
  assert.deepEqual(view(a).discardCards, []);
  assert.equal(view(a).discardTop, null);
});
