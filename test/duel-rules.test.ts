import assert from 'node:assert/strict';
import test from 'node:test';
import { validatePool } from '../plugins/three-kingdoms-duel/cards/pool.ts';
import { applyAction, createBattle } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { createSeat, moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { cardOptions, seatDistance } from '../plugins/three-kingdoms-duel/engine/queries.ts';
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

test('turn lifecycle events surround phase events on each turn', () => {
  const battle = createBattle(training, registry, players.slice(0, 2), { cardCounts: { strike: 8 } }, 0);
  const first = battle.activeId;
  action(battle, training, registry, first, { type: 'end-turn' });
  const events = battle.history.filter(entry => entry.turn === 1 && ['turn-start', 'phase', 'turn-end'].includes(entry.type));
  assert.equal(events[0].type, 'turn-start');
  assert.equal(events.at(-1)?.type, 'turn-end');
  assert.equal(events.filter(entry => entry.type === 'phase').length, training.phases.length);
  assert.ok(battle.history.some(entry => entry.turn === 2 && entry.type === 'turn-start'));
});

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
  assert.ok(battle.log.includes('b 将 b 的伤害由 1 调整为 0。'));
  const adjustment = battle.history.find(entry => entry.type === 'skill-adjustment' && entry.skillCause?.skillId === guard.id);
  assert.deepEqual(adjustment?.skillAdjustment, { eventType: 'damage', targetId: 'b', amountBefore: 1, amountAfter: 0 });
  action(battle, training, rules, a.id, { type: 'end-turn' });
  const bCard = give(battle, b.id, 'strike');
  action(battle, training, rules, b.id, { type: 'play-card', cardId: bCard.id, targetId: a.id });
  assert.equal(a.hp, 3);
});

test('a skill adjustment does not turn the modified card effect into a skill-created effect', () => {
  const amplify: SkillDefinition = { id: 'amplify', label: '增伤', hooks: [
    { on: 'attack', timing: 'before', scope: 'source', run: () => ({ amountDelta: 1 }) },
  ] };
  const rules = { ...registry, skills: new Map([...registry.skills, [amplify.id, amplify]]) };
  const battle = createBattle(training, rules, players.slice(0, 2), { cardCounts: { strike: 6 } }, 0);
  const actor = battle.seats.find(seat => seat.id === battle.activeId)!;
  const target = battle.seats.find(seat => seat.id !== actor.id)!;
  actor.skills.push({ id: amplify.id, source: { kind: 'effect', id: 'test' } });
  const card = give(battle, actor.id, 'strike');
  action(battle, training, rules, actor.id, { type: 'play-card', cardId: card.id, targetId: target.id });
  assert.equal(target.hp, 2);
  assert.equal(battle.history.find(entry => entry.type === 'skill-adjustment')?.skillCause?.skillId, amplify.id);
  assert.equal(battle.history.find(entry => entry.type === 'hp-lost' && entry.ids?.includes(target.id))?.skillCause, undefined);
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
    assert.equal(battle.discard[0].packId, 'example');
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
  assert.deepEqual(battle.targetLines?.at(-1) && [battle.targetLines.at(-1)!.sourceId, battle.targetLines.at(-1)!.targetIds], [a.id, [b.id]]);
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

test('a standard peach can be played for healing and used to rescue another player', () => {
  const mode: ModeDefinition = { ...training, pool: { ...training.pool, entries: [
    { id: 'standard-sha', defaultCount: 6 }, { id: 'standard-tao', defaultCount: 2 },
  ] } };
  const battle = createBattle(mode, registry, players.slice(0, 2), { cardCounts: { 'standard-sha': 6, 'standard-tao': 2 } }, 0);
  const source = battle.seats.find(seat => seat.id === battle.activeId)!;
  const target = battle.seats.find(seat => seat.id !== source.id)!;
  source.hp = 3;
  const heal = give(battle, source.id, 'standard-tao');
  action(battle, mode, registry, source.id, { type: 'play-card', cardId: heal.id, targetId: source.id });
  assert.equal(source.hp, 4);
  assert.deepEqual(battle.recoverySounds, [{ seq: 1 }]);
  const rescue = give(battle, source.id, 'standard-tao');
  const attack = give(battle, source.id, 'standard-sha');
  target.hp = 1;
  action(battle, mode, registry, source.id, { type: 'play-card', cardId: attack.id, targetId: target.id });
  assert.equal(waitingChoice(battle)?.choice.playerId, target.id);
  pick(battle, mode, registry);
  assert.equal(waitingChoice(battle)?.choice.playerId, source.id);
  pick(battle, mode, registry, rescue.id);
  assert.equal(target.hp, 1);
  assert.equal(target.eliminated, false);
  assert.deepEqual(battle.recoverySounds, [{ seq: 1 }, { seq: 2 }]);
});

test('damage can reduce health below zero and one rescuer can use several peaches', () => {
  const bonus: SkillDefinition = { id: 'lethal-bonus', label: '重击', hooks: [
    { on: 'attack', timing: 'before', scope: 'source', run: () => ({ amountDelta: 2 }) },
  ] };
  const rules = { ...registry, skills: new Map([...registry.skills, [bonus.id, bonus]]) };
  const mode: ModeDefinition = { ...training, pool: { ...training.pool, entries: [
    { id: 'standard-sha', defaultCount: 6 }, { id: 'standard-tao', defaultCount: 3 },
  ] } };
  const battle = createBattle(mode, rules, players.slice(0, 2), { cardCounts: { 'standard-sha': 6, 'standard-tao': 3 } }, 0);
  const source = battle.seats.find(seat => seat.id === battle.activeId)!;
  const target = battle.seats.find(seat => seat.id !== source.id)!;
  source.skills.push({ id: bonus.id, source: { kind: 'mode', id: mode.id } });
  const peaches = Array.from({ length: 3 }, () => give(battle, source.id, 'standard-tao'));
  const attack = give(battle, source.id, 'standard-sha');
  target.hp = 1;
  action(battle, mode, rules, source.id, { type: 'play-card', cardId: attack.id, targetId: target.id });
  assert.equal(target.hp, -2);
  assert.ok(battle.log.includes(`${target.nickname} 进入濒死状态，需要回复 3 点体力才能解除濒死。`));
  pick(battle, mode, rules);
  for (const [index, peach] of peaches.entries()) {
    assert.equal(waitingChoice(battle)?.choice.playerId, source.id);
    pick(battle, mode, rules, peach.id);
    assert.equal(battle.log.filter(line => line === `${target.nickname} 回复 1 点体力。`).length, index + 1);
    if (index < 2) assert.ok(battle.log.includes(`${target.nickname} 仍处于濒死状态，需要回复 ${2 - index} 点体力才能解除濒死。`));
  }
  assert.equal(battle.log.filter(line => line.includes('仍处于濒死状态')).length, 2);
  assert.equal(target.hp, 1);
  assert.equal(target.eliminated, false);
});

test('standard attack range follows living seats and can be changed by skills', () => {
  const four = [...players, { id: 'd', nickname: 'd' }];
  const mode: ModeDefinition = { ...training, pool: { ...training.pool, entries: [{ id: 'standard-sha', defaultCount: 8 }] } };
  const battle = createBattle(mode, registry, four, { cardCounts: { 'standard-sha': 8 } }, 0);
  const actor = battle.seats.find(seat => seat.id === battle.activeId)!;
  const opposite = battle.seats[(battle.seats.indexOf(actor) + 2) % 4];
  const sha = registry.cards.get('standard-sha')!;
  assert.equal(seatDistance(battle, actor.id, opposite.id), 2);
  assert.equal(cardOptions(battle, registry, actor, sha)!.ids.includes(opposite.id), false);
  const reach: SkillDefinition = { id: 'reach', label: '长兵', modifiers: {
    targets(rule, query, owner) {
      return query.playerId === owner.ownerId ? { ...rule, maxDistance: 2 } : { ...rule };
    },
  } };
  const rules = { ...registry, skills: new Map([...registry.skills, [reach.id, reach]]) };
  actor.skills.push({ id: reach.id, source: { kind: 'mode', id: mode.id } });
  assert.equal(cardOptions(battle, rules, actor, sha)!.ids.includes(opposite.id), true);
  battle.seats[(battle.seats.indexOf(actor) + 1) % 4].eliminated = true;
  assert.equal(seatDistance(battle, actor.id, opposite.id), 1);
});

test('fangtian grants range and extra targets only for the last physical hand card', () => {
  const four = [...players, { id: 'd', nickname: 'd' }];
  const mode: ModeDefinition = { ...training, pool: { ...training.pool, entries: [
    { id: 'standard-sha', defaultCount: 8 }, { id: 'standard-fangtian', defaultCount: 1 },
  ] } };
  const battle = createBattle(mode, registry, four, { cardCounts: { 'standard-sha': 8, 'standard-fangtian': 1 } }, 0);
  const actor = battle.seats.find(seat => seat.id === battle.activeId)!;
  const weapon = give(battle, actor.id, 'standard-fangtian');
  moveCard(battle, weapon.id, { kind: 'equipment', playerId: actor.id, slot: 'weapon' });
  const card = give(battle, actor.id, 'standard-sha');
  const definition = registry.cards.get(card.definition)!;
  assert.equal(cardOptions(battle, registry, actor, definition, card.id)!.max, 3);
  assert.equal(cardOptions(battle, registry, actor, definition)!.max, 1);
  give(battle, actor.id, 'standard-sha');
  assert.equal(cardOptions(battle, registry, actor, definition, card.id)!.max, 1);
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

test('mandatory discard requires the exact number of distinct eligible cards', () => {
  const mode: ModeDefinition = { ...training, discard: { kind: 'hand-limit', limit: () => 1 } };
  const battle = createBattle(mode, registry, players.slice(0, 2), { cardCounts: { strike: 8 } }, 0);
  const actor = battle.seats.find(seat => seat.id === battle.activeId)!;
  const cards = [give(battle, actor.id, 'strike'), give(battle, actor.id, 'strike'), give(battle, actor.id, 'strike')];
  action(battle, mode, registry, actor.id, { type: 'end-turn' });
  const choice = waitingChoice(battle)!.choice;
  assert.equal(choice.count, 2);
  const choose = (cardIds: string[]) => action(battle, mode, registry, actor.id, { type: 'choose', choiceId: choice.id, selection: 'cards', cardIds });
  assert.throws(() => choose([cards[0].id]), /所选操作无效/);
  assert.throws(() => choose([cards[0].id, cards[0].id]), /所选操作无效/);
  choose([cards[0].id, cards[1].id]);
  assert.equal(actor.hand.length, 1);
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


test('坐骑按进攻与防御方向修正杀及顺手牵羊的距离', () => {
  const four = [...players, { id: 'd', nickname: 'd' }];
  const mode: ModeDefinition = { ...training, pool: { ...training.pool, entries: [
    { id: 'standard-sha', defaultCount: 8 }, { id: 'standard-chitu', defaultCount: 1 }, { id: 'standard-jueying', defaultCount: 1 },
  ] } };
  const battle = createBattle(mode, registry, four, { cardCounts: { 'standard-sha': 8, 'standard-chitu': 1, 'standard-jueying': 1 } }, 0);
  const actor = battle.seats.find(seat => seat.id === battle.activeId)!;
  const opposite = battle.seats[(battle.seats.indexOf(actor) + 2) % 4];
  const sha = registry.cards.get('standard-sha')!;
  const shunshou = registry.cards.get('standard-shunshou')!;
  opposite.hand.push({ id: 'test-target-card', definition: 'standard-sha', packId: 'standard' });
  const mount = (id: string) => ({ id, definition: `standard-${id}`, packId: 'standard' });
  assert.equal(cardOptions(battle, registry, actor, sha)!.ids.includes(opposite.id), false);
  actor.equipment.accessory2 = mount('chitu');
  assert.equal(cardOptions(battle, registry, actor, sha)!.ids.includes(opposite.id), true);
  assert.equal(cardOptions(battle, registry, actor, shunshou)!.ids.includes(opposite.id), true);
  opposite.equipment.accessory1 = mount('jueying');
  assert.equal(cardOptions(battle, registry, actor, sha)!.ids.includes(opposite.id), false);
  actor.equipment.accessory2 = null;
  const neighbor = battle.seats[(battle.seats.indexOf(actor) + 1) % 4];
  neighbor.equipment.accessory1 = mount('dilu');
  assert.equal(cardOptions(battle, registry, actor, sha)!.ids.includes(neighbor.id), false);
});
