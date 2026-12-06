import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultPool } from '../plugins/three-kingdoms-duel/cards/pool.ts';
import { applyAction, createBattle, heroOptions } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { enqueueEvents } from '../plugins/three-kingdoms-duel/engine/frames.ts';
import { drain } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { createSeat, moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { cardOptions } from '../plugins/three-kingdoms-duel/engine/queries.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { identity } from '../plugins/three-kingdoms-duel/modes/identity.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import { standardPool } from '../plugins/three-kingdoms-duel/cards/standard-pool.ts';

const players = ['a', 'b', 'c', 'd'].map(id => ({ id, nickname: id }));
const rules = { ...registry, heroes: new Map(['h1', 'h2', 'h3', 'h4'].map(id => [id, { id, label: id, maxHp: 4 }])) };
// The mode uses the default hero during initial setup, then replaces it when selected.
rules.heroes.set('frontier-captain', { id: 'frontier-captain', label: '烽台校尉', maxHp: 4 });

test('positive damage emits one gender-specific sound per target, but health loss does not', () => {
  const female = { ...registry.heroes.get('frontier-captain')!, id: 'female-test', gender: 'female' as const };
  const local = { ...registry, heroes: new Map([...registry.heroes, [female.id, female]]) };
  const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, firstPlayer: () => 'a', result: () => null };
  const battle = createBattle(mode, local, players.slice(0, 2), { cardCounts: { strike: 8 } }, 0);
  battle.seats[1].heroId = female.id;
  enqueueEvents(battle, [
    { type: 'damage', sourceId: 'a', targetId: 'b', amount: 2, label: '杀' },
    { type: 'lose-hp', targetId: 'a', amount: 1 },
    { type: 'damage', sourceId: 'b', targetId: 'a', amount: 1, label: '杀' },
  ]);
  drain(battle, mode, local);
  assert.deepEqual(battle.damageSounds, [
    { seq: 1, amount: 2, gender: 'female' },
    { seq: 2, amount: 1, gender: 'male' },
  ]);
});

test('identity setup is deterministic, private, and waits for validated hero selections', () => {
  const make = () => createBattle(identity, rules, players, defaultPool(identity.pool), 23);
  const battle = make();
  assert.deepEqual(battle.seats.map(s => s.identity), make().seats.map(s => s.identity));
  assert.equal(battle.seats.find(s => s.id === battle.activeId)?.identity, '主公');
  assert.equal(battle.seats.every(s => s.hand.length === 0), true);
  const lord = battle.seats.find(s => s.identity === '主公')!;
  const other = battle.seats.find(s => s.id !== lord.id)!;
  assert.equal(identity.identityVisible!(other, lord.id, battle), false);
  assert.throws(() => applyAction(battle, identity, rules, other.id, { turn: 1, type: 'choose-hero', heroId: 'h1' }), /等待/);
  assert.throws(() => applyAction(battle, identity, rules, lord.id, { turn: 1, type: 'choose-hero', heroId: 'invalid' }), /不可选择/);
  for (const id of [...battle.heroSelection!.pendingIds]) {
    const hero = heroOptions(battle, rules)[0];
    applyAction(battle, identity, rules, id, { turn: 1, type: 'choose-hero', heroId: hero.id });
  }
  assert.equal(battle.heroSelection, null);
  assert.equal(new Set(battle.seats.map(s => s.heroId)).size, 4);
  assert.ok(battle.seats.every(s => s.hand.length === (s.id === lord.id ? 6 : 4)));
  assert.equal(battle.phase, 'play');
});

test('death reveals identity and awards three cards for defeating a rebel', () => {
  const battle = createBattle(identity, rules, players, defaultPool(identity.pool), 4);
  for (const id of [...battle.heroSelection!.pendingIds]) {
    applyAction(battle, identity, rules, id, { turn: 1, type: 'choose-hero', heroId: heroOptions(battle, rules)[0].id });
  }
  const rebel = battle.seats.find(s => s.identity === '反贼')!;
  const lord = battle.seats.find(s => s.identity === '主公')!;
  const before = lord.hand.length;
  rebel.hp = 0;
  enqueueEvents(battle, [{ type: 'death', targetId: rebel.id, sourceId: lord.id }]);
  drain(battle, identity, rules);
  assert.equal(rebel.eliminated, true);
  assert.equal(lord.hand.length, before + 3);
  assert.equal(identity.identityVisible!(rebel, lord.id, battle), true);
  assert.equal(battle.result, null);
});

test('identity victory includes eliminated allies and requires traitor to be sole survivor', () => {
  const battle = createBattle(identity, rules, players, defaultPool(identity.pool), 6);
  const lord = battle.seats.find(s => s.identity === '主公')!;
  const loyal = battle.seats.find(s => s.identity === '忠臣')!;
  const rebel = battle.seats.find(s => s.identity === '反贼')!;
  const traitor = battle.seats.find(s => s.identity === '内奸')!;
  loyal.eliminated = true;
  rebel.eliminated = true;
  traitor.eliminated = true;
  assert.deepEqual(new Set(identity.result(battle)!.winnerIds), new Set([lord.id, loyal.id]));
  lord.eliminated = true;
  traitor.eliminated = false;
  assert.deepEqual(identity.result(battle), { winnerIds: [traitor.id], reason: 'traitor' });
  loyal.eliminated = false;
  assert.deepEqual(identity.result(battle), { winnerIds: [rebel.id], reason: 'rebels' });
});

test('standard Huang Gai can use kurou repeatedly and Zhang Fei can use more attacks', () => {
  const training = { ...duel, setup(ps: typeof players, r: typeof registry) {
    return ps.map((p, index) => createSeat(p, r.heroes.get(index ? 'standard-zhangfei' : 'standard-huanggai')!, ''));
  }, firstPlayer: () => 'a', openingHand: 0, firstTurnDraw: 0 };
  const battle = createBattle(training, registry, players.slice(0, 2), { cardCounts: { strike: 8 } }, 7);
  const huang = battle.seats[0];
  for (let i = 0; i < 2; i++) applyAction(battle, training, registry, huang.id, { type: 'use-skill', turn: 1, skillId: 'standard-kurou', targetIds: [], materialIds: [] });
  assert.equal(battle.log.filter(line => line === 'a 发动「苦肉」。').length, 2);
  assert.equal(battle.log.filter(line => line === 'a 失去 1 点体力。').length, 2);
  assert.equal(battle.log.filter(line => line === 'a 摸了 2 张牌。').length, 2);
  assert.equal(battle.history.filter(entry => entry.type === 'drew' && entry.skillCause?.skillId === 'standard-kurou').length, 2);
  assert.deepEqual(battle.skillVoices?.map(voice => voice.skillId), ['standard-kurou', 'standard-kurou']);
  assert.equal(huang.hp, 2);
  assert.equal(huang.hand.length, 4);
  const zhang = battle.seats[1];
  battle.usage.attack = 1;
  assert.equal(cardOptions(battle, registry, zhang, registry.cards.get('standard-sha')!)?.allowed, true);
  assert.equal(cardOptions(battle, registry, huang, registry.cards.get('standard-sha')!)?.allowed, false);
});

test('extra sha plays one skill voice, preferring paoxiao over crossbow', () => {
  for (const hero of ['standard-zhangfei', 'standard-caocao']) {
    const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, firstPlayer: () => 'a', result: () => null,
      pool: { ...standardPool, entries: [{ id: 'standard-sha', defaultCount: 2 }, { id: 'standard-zhuge', defaultCount: 1 }] },
      setup(ps: typeof players, r: typeof registry) { return ps.map((p, index) => createSeat(p, r.heroes.get(index ? 'frontier-captain' : hero)!, '')); } };
    const battle = createBattle(mode, registry, players.slice(0, 2), { cardCounts: { 'standard-sha': 2, 'standard-zhuge': 1 } }, 0);
    const weapon = battle.deck.find(card => card.definition === 'standard-zhuge')!;
    moveCard(battle, weapon.id, { kind: 'equipment', playerId: 'a', slot: 'weapon' });
    for (let i = 0; i < 2; i++) {
      const sha = battle.deck.find(card => card.definition === 'standard-sha')!;
      moveCard(battle, sha.id, { kind: 'hand', playerId: 'a' });
      applyAction(battle, mode, registry, 'a', { type: 'play-card', turn: 1, cardId: sha.id, targetId: 'b' });
      assert.deepEqual(battle.skillVoices?.map(voice => voice.skillId) ?? [], i === 0 ? [] : [hero === 'standard-zhangfei' ? 'standard-paoxiao' : 'standard-zhuge']);
    }
  }
});

test('paoxiao triggers before the second sha waits for its target to respond', () => {
  const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, firstPlayer: () => 'a', result: () => null,
    pool: { ...standardPool, entries: [{ id: 'standard-sha', defaultCount: 2 }, { id: 'standard-shan', defaultCount: 1 }] },
    setup(ps: typeof players, r: typeof registry) { return ps.map((p, index) => createSeat(p, r.heroes.get(index ? 'frontier-captain' : 'standard-zhangfei')!, '')); } };
  const battle = createBattle(mode, registry, players.slice(0, 2), { cardCounts: { 'standard-sha': 2, 'standard-shan': 1 } }, 0);
  const shan = battle.deck.find(card => card.definition === 'standard-shan')!;
  moveCard(battle, shan.id, { kind: 'hand', playerId: 'b' });
  for (let i = 0; i < 2; i++) {
    const sha = battle.deck.find(card => card.definition === 'standard-sha')!;
    moveCard(battle, sha.id, { kind: 'hand', playerId: 'a' });
    applyAction(battle, mode, registry, 'a', { type: 'play-card', turn: 1, cardId: sha.id, targetId: 'b' });
    const choice = waitingChoice(battle)!.choice;
    assert.equal(choice.playerId, 'b');
    assert.deepEqual(battle.skillVoices?.map(voice => voice.skillId) ?? [], i === 0 ? [] : ['standard-paoxiao']);
    applyAction(battle, mode, registry, 'b', { type: 'choose', turn: 1, choiceId: choice.id, selection: 'pass' });
  }
});

test('jianxiong optionally gains the damage card only while it is in processing', () => {
  const mode = { ...duel, pool: { ...duel.pool, entries: [...duel.pool.entries, { id: 'standard-shan', defaultCount: 2 }] }, setup(ps: typeof players, r: typeof registry) {
    return ps.map((p, index) => createSeat(p, r.heroes.get(index ? 'standard-caocao' : 'frontier-captain')!, ''));
  }, firstPlayer: () => 'a', openingHand: 0, firstTurnDraw: 0 };
  function attack() {
    const battle = createBattle(mode, registry, players.slice(0, 2), { cardCounts: { strike: 8 } }, 0);
    const card = battle.deck[0];
    card.suit = 'heart';
    card.rank = 9;
    moveCard(battle, card.id, { kind: 'hand', playerId: 'a' });
    applyAction(battle, mode, registry, 'a', { type: 'play-card', turn: 1, cardId: card.id, targetId: 'b' });
    assert.equal(waitingChoice(battle)?.choice.kind, 'trigger');
    return { battle, card };
  }
  for (const scenario of ['accept', 'pass', 'moved'] as const) {
    const { battle, card } = attack();
    const choice = waitingChoice(battle)!.choice;
    if (scenario === 'moved') moveCard(battle, card.id, { kind: 'discard' });
    applyAction(battle, mode, registry, 'b', { type: 'choose', turn: 1, choiceId: choice.id, selection: scenario === 'pass' ? 'pass' : 'accept' });
    assert.equal(battle.log.includes('b 发动「奸雄」。'), scenario === 'accept');
    assert.equal(battle.skillVoices?.some(voice => voice.skillId === 'standard-jianxiong') ?? false, scenario === 'accept');
    assert.equal(battle.log.includes('b 获得了「♥9」杀。'), scenario === 'accept');
    const movement = battle.history.find(entry => entry.type === 'card-moved' && entry.cardIds?.includes(card.id));
    assert.equal(!!movement, scenario === 'accept');
    if (movement) {
      assert.equal(movement.skillCause?.skillId, 'standard-jianxiong');
      assert.equal(movement.skillCause?.ownerId, 'b');
      assert.deepEqual(movement.cardMove?.from, { kind: 'processing' });
      assert.deepEqual(movement.cardMove?.to, { kind: 'hand', playerId: 'b' });
      assert.equal(movement.cardMove?.cardViewers, 'public');
      assert.notEqual(movement.cardMove?.card, card);
      assert.equal(movement.cardMove?.card.rank, 9);
      assert.ok(battle.history.some(entry => entry.type === 'damage' && entry.eventId === movement.parentId));
    }
    assert.equal(battle.seats[1].hand.some(c => c.id === card.id), scenario === 'accept');
    assert.equal(battle.discard.some(c => c.id === card.id), scenario !== 'accept');
  }
  const battle = createBattle(mode, registry, players.slice(0, 2), { cardCounts: { strike: 8 } }, 0);
  enqueueEvents(battle, [{ type: 'damage', sourceId: 'a', targetId: 'b', amount: 1, label: '技能' }]);
  drain(battle, mode, registry);
  assert.equal(waitingChoice(battle), null);
});

test('hujia asks living Wei characters in seat order after the lord elects to request aid', () => {
  const five = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id, nickname: id }));
  const mode = { ...duel, pool: { ...duel.pool, entries: [...duel.pool.entries, { id: 'standard-shan', defaultCount: 2 }] }, setup(ps: typeof players, r: typeof registry) {
    return ps.map((p, index) => createSeat(p, r.heroes.get(index === 1 || index >= 3 ? 'standard-caocao' : 'standard-zhangfei')!, index === 1 ? '主公' : '反贼'));
  }, firstPlayer: () => 'a', openingHand: 0, firstTurnDraw: 0, result: () => null };
  const battle = createBattle(mode, registry, five, { cardCounts: { strike: 5, 'standard-shan': 2 } }, 0);
  const strike = battle.deck.find(c => c.definition === 'strike')!;
  moveCard(battle, strike.id, { kind: 'hand', playerId: 'a' });
  for (const id of ['d', 'e']) {
    const shan = battle.deck.find(c => c.definition === 'standard-shan')!;
    moveCard(battle, shan.id, { kind: 'hand', playerId: id });
  }
  const answer = (selection: string, cardId?: string) => {
    const choice = waitingChoice(battle)!.choice;
    applyAction(battle, mode, registry, choice.playerId, { type: 'choose', turn: 1, choiceId: choice.id, selection, ...(cardId ? { cardId } : {}) });
  };
  applyAction(battle, mode, registry, 'a', { type: 'play-card', turn: 1, cardId: strike.id, targetId: 'b' });
  assert.equal(waitingChoice(battle)!.choice.playerId, 'b');
  answer('pass');
  assert.equal(waitingChoice(battle)!.choice.kind, 'trigger');
  answer('accept');
  assert.ok(battle.log.includes('b 发动「护驾」。'));
  assert.ok(battle.skillVoices?.some(voice => voice.skillId === 'standard-hujia'));
  assert.equal(waitingChoice(battle)!.choice.playerId, 'd');
  answer('pass');
  const help = waitingChoice(battle)!.choice;
  assert.equal(help.playerId, 'e');
  answer('card', help.cardIds[0]);
  const assisted = battle.history.find(entry => entry.type === 'responded' && entry.ids?.[0] === 'e');
  assert.equal(assisted?.skillCause?.skillId, 'standard-hujia');
  assert.equal(assisted?.skillCause?.ownerId, 'b');
  assert.equal(battle.seats[1].hp, 4);
  assert.equal(waitingChoice(battle), null);
});

test('hujia is not available to a non-lord Cao Cao', () => {
  const mode = { ...duel, pool: { ...duel.pool, entries: [...duel.pool.entries, { id: 'standard-shan', defaultCount: 1 }] },
    setup(ps: typeof players, r: typeof registry) {
      return ps.map((p, index) => createSeat(p, r.heroes.get(index ? 'standard-caocao' : 'standard-zhangfei')!, '反贼'));
    }, firstPlayer: () => 'a', openingHand: 0, firstTurnDraw: 0, result: () => null };
  const battle = createBattle(mode, registry, players, { cardCounts: { strike: 5, 'standard-shan': 1 } }, 0);
  enqueueEvents(battle, [{ type: 'attack', sourceId: 'a', targetId: 'b', amount: 1, label: '杀' }]);
  drain(battle, mode, registry);
  const choice = waitingChoice(battle)!.choice;
  applyAction(battle, mode, registry, 'b', { type: 'choose', turn: 1, choiceId: choice.id, selection: 'pass' });
  assert.equal(waitingChoice(battle), null);
  assert.equal(battle.seats[1].hp, 3);
});
