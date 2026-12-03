import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, createBattle } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { createSeat, moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import type { ModeDefinition } from '../plugins/three-kingdoms-duel/model.ts';

const entries = [
  { id: 'sha', definitionId: 'standard-sha', defaultCount: 4 },
  { id: 'red', definitionId: 'standard-tao', suit: 'heart', rank: 3, defaultCount: 1 },
  { id: 'black', definitionId: 'standard-tao', suit: 'spade', rank: 3, defaultCount: 1 },
  { id: 'standard-bagua', defaultCount: 1 }, { id: 'standard-qinggang', defaultCount: 1 },
  { id: 'riveted-shield', defaultCount: 1 },
  { id: 'standard-wanjian', defaultCount: 1 },
];
const mode: ModeDefinition = { ...duel, openingHand: 0, pool: { ...duel.pool, entries },
  setup(players, rules) { return players.map(player => createSeat(player, rules.heroes.get('frontier-captain')!, player.id)); } };

test('bagua judgment blocks on red, allows attack on black, and qinggang disables armor', () => {
  for (const [topId, weapon, expectedHp, choice] of [
    ['red', false, 4, true], ['black', false, 3, true], ['red', true, 3, false],
  ] as const) {
    const battle = createBattle(mode, registry, ['a', 'b'].map(id => ({ id, nickname: id })),
      { cardCounts: Object.fromEntries(entries.map(entry => [entry.id, entry.defaultCount])) }, 0);
    const actor = battle.seats.find(seat => seat.id === battle.activeId)!;
    const target = battle.seats.find(seat => seat.id !== actor.id)!;
    const armor = battle.deck.find(card => card.definition === 'standard-bagua')!;
    moveCard(battle, armor.id, { kind: 'equipment', playerId: target.id, slot: 'armor' });
    if (weapon) {
      const sword = battle.deck.find(card => card.definition === 'standard-qinggang')!;
      moveCard(battle, sword.id, { kind: 'equipment', playerId: actor.id, slot: 'weapon' });
    }
    const slash = battle.deck.find(card => card.definition === 'standard-sha')!;
    moveCard(battle, slash.id, { kind: 'hand', playerId: actor.id });
    const index = battle.deck.findIndex(card => card.poolEntryId === topId);
    battle.deck.unshift(battle.deck.splice(index, 1)[0]);
    applyAction(battle, mode, registry, actor.id, { type: 'play-card', turn: battle.turn, cardId: slash.id, targetId: target.id });
    assert.equal(!!waitingChoice(battle), choice);
    if (choice) {
      const prompt = waitingChoice(battle)!.choice;
      applyAction(battle, mode, registry, target.id, { type: 'choose', turn: battle.turn, choiceId: prompt.id, selection: 'accept' });
    }
    assert.equal(target.hp, expectedHp);
  }
});

test('bagua can provide a dodge against arrows without a physical shan', () => {
  const battle = createBattle(mode, registry, ['a', 'b'].map(id => ({ id, nickname: id })),
    { cardCounts: Object.fromEntries(entries.map(entry => [entry.id, entry.defaultCount])) }, 0);
  const actor = battle.seats.find(seat => seat.id === battle.activeId)!;
  const target = battle.seats.find(seat => seat.id !== actor.id)!;
  const armor = battle.deck.find(card => card.definition === 'standard-bagua')!;
  const arrows = battle.deck.find(card => card.definition === 'standard-wanjian')!;
  moveCard(battle, armor.id, { kind: 'equipment', playerId: target.id, slot: 'armor' });
  moveCard(battle, arrows.id, { kind: 'hand', playerId: actor.id });
  const index = battle.deck.findIndex(card => card.poolEntryId === 'red');
  battle.deck.unshift(battle.deck.splice(index, 1)[0]);
  applyAction(battle, mode, registry, actor.id, { type: 'play-card', turn: battle.turn, cardId: arrows.id, targetIds: [target.id] });
  const prompt = waitingChoice(battle)!.choice;
  applyAction(battle, mode, registry, target.id, { type: 'choose', turn: battle.turn, choiceId: prompt.id, selection: 'accept' });
  assert.equal(target.hp, 4);
});

test('qinggang suppresses defensive armor damage hooks for this attack only', () => {
  const battle = createBattle(mode, registry, ['a', 'b'].map(id => ({ id, nickname: id })),
    { cardCounts: Object.fromEntries(entries.map(entry => [entry.id, entry.defaultCount])) }, 0);
  const actor = battle.seats.find(seat => seat.id === battle.activeId)!;
  const target = battle.seats.find(seat => seat.id !== actor.id)!;
  const sword = battle.deck.find(card => card.definition === 'standard-qinggang')!;
  const shield = battle.deck.find(card => card.definition === 'riveted-shield')!;
  const slash = battle.deck.find(card => card.definition === 'standard-sha')!;
  moveCard(battle, sword.id, { kind: 'equipment', playerId: actor.id, slot: 'weapon' });
  moveCard(battle, shield.id, { kind: 'equipment', playerId: target.id, slot: 'armor' });
  moveCard(battle, slash.id, { kind: 'hand', playerId: actor.id });
  applyAction(battle, mode, registry, actor.id, { type: 'play-card', turn: battle.turn, cardId: slash.id, targetId: target.id });
  assert.equal(target.hp, 3);
  assert.equal(target.equipment.armor?.id, shield.id);
});
