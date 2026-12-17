import assert from 'node:assert/strict';
import test from 'node:test';
import type { Json } from '@tableforge/protocol';
import { passiveAction } from '../plugins/three-kingdoms-duel/bot/passive.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';
import type { BattleView } from '../plugins/three-kingdoms-duel/model.ts';
import { createBattle, applyAction } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';

test('the full game log and server timestamps remain available to players', () => {
  let state = rules.create([{ id: 'a', nickname: 'a' }, { id: 'b', nickname: 'b' }], 'duel', rules.configureRoom!('duel'));
  for (let i = 0; i < 12; i++) {
    const pending = rules.nextAutomatic!(state);
    if (pending) rules.advanceAutomatic!(state, pending.key);
    const view = rules.view(state, 'a') as unknown as BattleView;
    state = rules.apply(state, view.activeId, { type: 'end-turn', turn: view.turn }).state;
  }
  for (const playerId of ['a', 'b']) {
    const view = rules.view(state, playerId) as unknown as BattleView;
    assert.ok(view.log.length > 8);
    assert.ok(view.logCatalog?.cards.includes('杀'));
    assert.ok(view.logCatalog?.skills.includes('苦肉'));
    assert.match(view.log[0], /获得先手/);
    assert.equal(view.logTimes?.length, view.log.length);
    assert.ok(view.logTimes?.every(time => /^\d{2}:\d{2}:\d{2}\.\d{3}$/.test(time)));
  }
});

test('普通模式的结算记录时间保持精确到秒', () => {
  const options = rules.configureRoom!('duel', { debugMode: false });
  const state = rules.create([{ id: 'a', nickname: 'a' }, { id: 'b', nickname: 'b' }], 'duel', options);
  const visible = rules.view(state, 'a') as unknown as BattleView;
  assert.ok(visible.logTimes?.length);
  assert.ok(visible.logTimes?.every(time => /^\d{2}:\d{2}:\d{2}$/.test(time)));
});

test('judgment cards are visible to every player and disappear when removed', () => {
  const battle = createBattle(duel, registry, [{ id: 'a', nickname: 'a' }, { id: 'b', nickname: 'b' }],
    { cardCounts: { strike: 8 } }, 0);
  const card = battle.deck[0];
  moveCard(battle, card.id, { kind: 'judgment', playerId: 'b', ruleId: 'test' });
  for (const viewer of ['a', 'b']) {
    const view = rules.view(battle as unknown as Json, viewer) as unknown as BattleView;
    assert.equal(view.seats.find(seat => seat.id === 'b')?.judgmentCards?.[0].id, card.id);
  }
  moveCard(battle, card.id, { kind: 'discard' });
  const view = rules.view(battle as unknown as Json, 'a') as unknown as BattleView;
  assert.deepEqual(view.seats.find(seat => seat.id === 'b')?.judgmentCards, []);
});

test('response views identify the other player being rescued or affected by a counter', () => {
  const battle = createBattle(duel, registry, [{ id: 'a', nickname: 'a' }, { id: 'b', nickname: 'b' }],
    { cardCounts: { strike: 8 } }, 0);
  for (const kind of ['rescue', 'counter'] as const) {
    const resume = kind === 'rescue' ? { kind, targetId: 'b' } as const : { kind, targetId: 'b', counterId: 'event' } as const;
    battle.frames.push({ kind: 'choice', choice: { id: 'choice', eventId: 'event', playerId: 'a', kind: kind === 'rescue' ? 'rescue' : 'respond', text: '', cardIds: [], canPass: true }, selection: null, resume });
    const own = rules.view(battle as unknown as Json, 'a') as unknown as BattleView;
    const other = rules.view(battle as unknown as Json, 'b') as unknown as BattleView;
    assert.equal(own.choice?.own?.targetId, 'b');
    assert.equal(other.choice?.own, null);
    battle.frames.pop();
  }
});

test('passive bot selects required options and passes optional responses', () => {
  const base = { turn: 3, result: null, heroSelection: null, activeId: 'bot', phase: 'play', seats: [{ id: 'bot', eliminated: false }] };
  const view = (choice: unknown) => ({ ...base, choice } as unknown as Json);
  assert.deepEqual(passiveAction(view(null), 'bot'), { type: 'end-turn', turn: 3 });
  assert.equal(passiveAction(view(null), 'other'), null);
  assert.deepEqual(passiveAction(view({ kind: 'respond', own: { id: 'x', canPass: true, cardIds: ['shan'] } }), 'bot'),
    { type: 'choose', turn: 3, choiceId: 'x', selection: 'pass' });
  assert.deepEqual(passiveAction(view({ kind: 'discard', own: { id: 'x', canPass: false, cardIds: ['c1', 'c2'] } }), 'bot'),
    { type: 'choose', turn: 3, choiceId: 'x', selection: 'cards', cardIds: ['c1'] });
  for (const kind of ['zone-card', 'shared-card', 'select-player']) {
    assert.deepEqual(passiveAction(view({ kind, own: { id: 'x', canPass: false, cardIds: ['t'], options: [{ id: 't', label: '选项' }] } }), 'bot'),
      { type: 'choose', turn: 3, choiceId: 'x', selection: 'card', cardId: 't' });
  }
  assert.throws(() => passiveAction(view({ kind: 'discard', own: { id: 'x', canPass: false, cardIds: [] } }), 'bot'), /无法完成/);
});

test('passive bots select heroes, end turns and discard down to the limit', () => {
  const players = ['a', 'b', 'c', 'd'].map(id => ({ id, nickname: id }));
  let state = rules.create(players, 'identity', rules.configureRoom!('identity'));
  let reachedTurn = 0;
  for (let step = 0; step < 100; step++) {
    const pending = rules.nextAutomatic!(state);
    if (pending) { rules.advanceAutomatic!(state, pending.key); continue; }
    let moved = false;
    for (const player of players) {
      const visible = rules.view(state, player.id);
      const action = passiveAction(visible, player.id);
      if (!action) continue;
      state = rules.apply(state, player.id, action).state;
      moved = true;
      break;
    }
    assert.ok(moved, 'a bot should be able to progress');
    const visible = rules.view(state, 'a') as unknown as BattleView;
    reachedTurn = visible.turn;
    if (reachedTurn >= 10) break;
  }
  assert.ok(reachedTurn >= 10);
});

test('passive bot is hit even when it holds an optional response card', () => {
  const battle = createBattle(duel, registry, [{ id: 'a', nickname: 'a' }, { id: 'b', nickname: 'b' }],
    { cardCounts: { strike: 8, brace: 8 } }, 0);
  const human = battle.seats.find(seat => seat.id === battle.activeId)!;
  const bot = battle.seats.find(seat => seat.id !== human.id)!;
  const locate = (definition: string) => [ ...battle.deck, ...battle.seats.flatMap(seat => seat.hand) ].find(card => card.definition === definition)!;
  const strike = locate('strike');
  const brace = locate('brace');
  moveCard(battle, strike.id, { kind: 'hand', playerId: human.id });
  moveCard(battle, brace.id, { kind: 'hand', playerId: bot.id });
  applyAction(battle, duel, registry, human.id, { type: 'play-card', turn: battle.turn, cardId: strike.id, targetId: bot.id });
  const before = bot.hp;
  const action = passiveAction(rules.view(battle as unknown as Json, bot.id), bot.id)!;
  assert.equal((action as { selection: string }).selection, 'pass');
  applyAction(battle, duel, registry, bot.id, action);
  assert.equal(bot.hp, before - 1);
  assert.ok(bot.hand.some(card => card.id === brace.id));
});
