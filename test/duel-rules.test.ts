import assert from 'node:assert/strict';
import test from 'node:test';
import { validatePool } from '../plugins/three-kingdoms-duel/cards/pool.ts';
import { applyAction, createBattle } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { createSeat, moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { frontierCaptain } from '../plugins/three-kingdoms-duel/heroes/frontier-captain.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import type { ActionInput, Battle, CardDefinition, ModeDefinition, Registry, SkillDefinition } from '../plugins/three-kingdoms-duel/model.ts';

const players = ['a', 'b', 'c'].map(id => ({ id, nickname: id }));

const training: ModeDefinition = {
  ...duel,
  id: 'training',
  setup(seats, rules) {
    const hero = rules.heroes.get(frontierCaptain.id)!;
    return seats.map(player => createSeat(player, hero, player.id));
  },
  openingHand: 0,
};

function give(battle: Battle, playerId: string, definition: string) {
  const card = battle.deck.find(card => card.definition === definition)!;
  return moveCard(battle, card.id, { kind: 'hand', playerId });
}

function action(battle: Battle, mode: ModeDefinition, rules: Registry, playerId: string, data: ActionInput) {
  applyAction(battle, mode, rules, playerId, { turn: battle.turn, ...data });
}

function pick(battle: Battle, mode: ModeDefinition, rules: Registry, cardId?: string) {
  const { choice } = waitingChoice(battle)!;
  action(battle, mode, rules, choice.playerId, {
    type: 'choose', choiceId: choice.id, selection: cardId ? 'card' : 'pass', ...(cardId ? { cardId } : {}),
  });
}

test('changing skill ownership leaves the hero unchanged and participates in the damage lifecycle', () => {
  const guard: SkillDefinition = {
    id: 'guard', label: '护阵',
    hooks: [{ on: 'damage', timing: 'before', scope: 'target', run: () => ({ amountDelta: -1 }) }],
  };
  const rules = { ...registry, skills: new Map([...registry.skills, [guard.id, guard]]) };
  const battle = createBattle(training, rules, players.slice(0, 2), { cardCounts: { strike: 6 } }, 0);
  const [a, b] = battle.seats;
  assert.equal(a.heroId, frontierCaptain.id);
  assert.equal(b.heroId, frontierCaptain.id);
  b.skills.push({ id: guard.id, source: { kind: 'mode', id: training.id } });
  const aCard = give(battle, a.id, 'strike');
  action(battle, training, rules, a.id, { type: 'play-card', cardId: aCard.id, targetId: b.id });
  assert.equal(b.hp, 4);
  assert.ok(battle.history.some(entry => entry.type === 'skill-triggered' && entry.ids?.includes(guard.id)));
  action(battle, training, rules, a.id, { type: 'end-turn' });
  const bCard = give(battle, b.id, 'strike');
  action(battle, training, rules, b.id, { type: 'play-card', cardId: bCard.id, targetId: a.id });
  assert.equal(a.hp, 3);
});

test('multiple targets use one material, resolve in seat order, and retain independent serialized choices', () => {
  const multi: SkillDefinition = {
    id: 'multi', label: '并击',
    modifiers: {
      targets(rule, query, owner) {
        return query.playerId === owner.ownerId && query.category === 'attack' ? { ...rule, max: 2 } : { ...rule };
      },
    },
    hooks: [{
      on: 'damage', timing: 'before', scope: 'source', optional: true,
      run: () => ({ amountDelta: 1 }),
    }],
  };
  const rules = { ...registry, skills: new Map([...registry.skills, [multi.id, multi]]) };
  let battle = createBattle(training, rules, players, validatePool(duel.pool, registry), 0);
  const source = battle.seats.find(seat => seat.id === battle.activeId)!;
  const opponents = [...battle.seats.slice(battle.seats.indexOf(source) + 1), ...battle.seats.slice(0, battle.seats.indexOf(source))];
  const [first, second] = opponents;
  source.skills.push({ id: multi.id, source: { kind: 'mode', id: training.id } });
  const card = give(battle, source.id, 'strike');
  const brace = give(battle, first.id, 'brace');
  const armor = give(battle, second.id, 'riveted-shield');
  moveCard(battle, armor.id, { kind: 'equipment', playerId: second.id, slot: 'armor' });
  const play = { type: 'play-card', cardId: card.id, targetIds: [second.id, first.id] };
  assert.throws(() => action(battle, training, rules, source.id, { ...play, targetIds: [first.id, first.id] }), /目标无效/);
  action(battle, training, rules, source.id, play);
  assert.deepEqual(battle.processing.map(card => card.id), [card.id]);
  const firstChoice = waitingChoice(battle)!.choice;
  assert.equal(firstChoice.playerId, first.id);
  pick(battle, training, rules, brace.id);
  const secondChoice = waitingChoice(battle)!.choice;
  assert.equal(secondChoice.playerId, second.id);
  assert.notEqual(secondChoice.id, firstChoice.id);
  assert.throws(() => action(battle, training, rules, second.id, {
    type: 'choose', choiceId: firstChoice.id, selection: 'pass',
  }), /选择已变化/);
  battle = JSON.parse(JSON.stringify(battle)) as Battle;
  pick(battle, training, rules);
  const trigger = waitingChoice(battle)!.choice;
  assert.equal(trigger.kind, 'trigger');
  assert.equal(trigger.playerId, source.id);
  action(battle, training, rules, source.id, { type: 'choose', choiceId: trigger.id, selection: 'accept' });
  assert.equal(waitingChoice(battle), null);
  assert.equal(battle.seats.find(seat => seat.id === first.id)!.hp, 4);
  assert.equal(battle.seats.find(seat => seat.id === second.id)!.hp, 3);
  assert.deepEqual(battle.processing, []);
  assert.equal(battle.discard.filter(entry => entry.id === card.id).length, 1);
  assert.equal(battle.usage.attack, 1);
  const allCards = [...battle.deck, ...battle.discard, ...battle.processing, ...battle.seats.flatMap(seat =>
    [...seat.hand, ...Object.values(seat.equipment).filter(card => card !== null), ...seat.judgments.map(entry => entry.card)],
  )];
  assert.equal(allCards.length, 30);
  assert.equal(new Set(allCards.map(card => card.id)).size, 30);
});

test('active skills can convert a physical card, and identical seeds and commands replay deterministically', () => {
  const conversion: SkillDefinition = {
    id: 'convert', label: '变阵', stackable: true,
    active: {
      asCard: 'strike', targets: { relation: 'opponent', min: 1, max: 1 }, materials: { count: 1 },
      canUse: ref => ref.instance.source.kind === 'effect',
    },
  };
  const rules = { ...registry, skills: new Map([...registry.skills, [conversion.id, conversion]]) };
  function run() {
    const battle = createBattle(training, rules, players.slice(0, 2), { cardCounts: { strike: 5, scouting: 2 } }, 0);
    const [a, b] = battle.seats;
    a.skills.push(
      { id: conversion.id, source: { kind: 'mode', id: training.id }, expiresAfterTurn: 1 },
      { id: conversion.id, source: { kind: 'effect', id: 'test' }, expiresAfterTurn: 1 },
    );
    const card = give(battle, a.id, 'scouting');
    assert.throws(() => action(battle, training, rules, a.id, {
      type: 'use-skill', skillId: conversion.id, targetId: a.id, materialIds: [card.id],
    }), /目标无效/);
    action(battle, training, rules, a.id, {
      type: 'use-skill', skillId: conversion.id, targetId: b.id, materialIds: [card.id],
    });
    assert.equal(b.hp, 3);
    assert.equal(battle.discard[0].definition, 'scouting');
    assert.equal(battle.discard[0].packId, 'frontier-standard');
    assert.equal(battle.usage.attack, 1);
    action(battle, training, rules, a.id, { type: 'end-turn' });
    assert.deepEqual(a.skills, []);
    return battle;
  }
  assert.deepEqual(run(), run());
});

test('lethal damage pauses for rescue and successful rescue retains the player', () => {
  const aid: CardDefinition = {
    id: 'aid', label: '救援牌', description: '', source: { packId: 'test', packName: '测试' },
    category: 'response', window: 'rescue', amount: 1,
  };
  const rules = { ...registry, cards: new Map([...registry.cards, [aid.id, aid]]) };
  const mode = { ...training, pool: { ...training.pool, entries: [...training.pool.entries, { id: aid.id, defaultCount: 1 }] } };
  const battle = createBattle(mode, rules, players.slice(0, 2), { cardCounts: { strike: 6, aid: 1 } }, 0);
  const [a, b] = battle.seats;
  b.hp = 1;
  const card = give(battle, a.id, 'strike');
  const next = give(battle, a.id, 'strike');
  const rescue = give(battle, a.id, aid.id);
  action(battle, mode, rules, a.id, { type: 'play-card', cardId: card.id, targetId: b.id });
  assert.equal(b.hp, 0);
  assert.equal(b.eliminated, false);
  assert.equal(waitingChoice(battle)?.choice.kind, 'rescue');
  assert.equal(waitingChoice(battle)?.choice.playerId, b.id);
  pick(battle, mode, rules);
  assert.equal(waitingChoice(battle)?.choice.playerId, a.id);
  pick(battle, mode, rules, rescue.id);
  assert.equal(b.hp, 1);
  assert.equal(battle.result, null);
  action(battle, mode, rules, a.id, { type: 'end-turn' });
  action(battle, mode, rules, b.id, { type: 'end-turn' });
  action(battle, mode, rules, a.id, { type: 'play-card', cardId: next.id, targetId: b.id });
  pick(battle, mode, rules);
  pick(battle, mode, rules);
  assert.equal(b.eliminated, true);
  assert.deepEqual(battle.result, { winnerIds: [a.id], reason: 'elimination' });
  assert.deepEqual(battle.frames, []);
  assert.deepEqual(battle.processing, []);
});

test('mandatory discard and delayed judgment use the same phase scheduler', () => {
  const mode: ModeDefinition = { ...training, discard: { kind: 'hand-limit', limit: () => 1 } };
  const rules: Registry = {
    ...registry,
    judgments: new Map([['skip-draw', {
      id: 'skip-draw', resolve: (_, targetId) => [{ type: 'skip-phase', targetId, phase: 'draw' }],
    }]]),
  };
  const battle = createBattle(mode, rules, players.slice(0, 2), { cardCounts: { strike: 8 } }, 0);
  const [a, b] = battle.seats;
  give(battle, a.id, 'strike');
  const discard = give(battle, a.id, 'strike');
  const delayed = give(battle, b.id, 'strike');
  moveCard(battle, delayed.id, { kind: 'judgment', playerId: b.id, ruleId: 'skip-draw' });
  action(battle, mode, rules, a.id, { type: 'end-turn' });
  assert.equal(battle.phase, 'discard');
  assert.equal(waitingChoice(battle)?.choice.kind, 'discard');
  assert.throws(() => pick(battle, mode, rules), /所选操作无效/);
  pick(battle, mode, rules, discard.id);
  assert.equal(battle.activeId, b.id);
  assert.equal(battle.phase, 'play');
  assert.equal(b.hand.length, 0);
  assert.equal(b.judgments.length, 0);
  assert.equal(battle.discard.some(card => card.id === delayed.id), true);
  assert.ok(battle.history.some(entry => entry.type === 'phase-skipped' && entry.ids?.includes('draw')));
});

test('one definition can come from separately selectable pool entries and retain suit and provenance', () => {
  const mode: ModeDefinition = {
    ...training,
    pool: {
      ...training.pool,
      entries: [
        { id: 'strike', defaultCount: 4 },
        { id: 'expansion-strike', definitionId: 'strike', defaultCount: 4, suit: 'heart', rank: 3,
          source: { packId: 'expansion', packName: '扩展牌包' } },
      ],
    },
  };
  const pool = validatePool(mode.pool, registry, { cardCounts: { 'expansion-strike': 4 } });
  const battle = createBattle(mode, registry, players.slice(0, 2), pool, 0);
  assert.equal(battle.deck.length, 4);
  for (const card of battle.deck) {
    assert.equal(card.definition, 'strike');
    assert.equal(card.packId, 'expansion');
    assert.equal(card.poolEntryId, 'expansion-strike');
    assert.equal(card.suit, 'heart');
    assert.equal(card.rank, 3);
  }
});
