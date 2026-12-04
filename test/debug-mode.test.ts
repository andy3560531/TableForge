import assert from 'node:assert/strict';
import test from 'node:test';
import type { Json } from '@tableforge/protocol';
import rules from '../plugins/three-kingdoms-duel/server.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { defaultPool } from '../plugins/three-kingdoms-duel/cards/pool.ts';
import { createBattle, applyAction } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import type { BattleView } from '../plugins/three-kingdoms-duel/model.ts';

const players = ['a', 'b'].map(id => ({ id, nickname: id }));
const view = (state: unknown, id: string) => rules.view(state as Json, id) as BattleView;
const open = { type: 'use-skill', turn: 1, skillId: 'debug-take-card', targetIds: [], materialIds: [] };

test('debug mode defaults on, can be disabled and cannot be used by another player', () => {
  const options = rules.configureRoom!('duel') as {cardCounts: Record<string, number>};
  assert.equal((options as {debugMode?: boolean}).debugMode, true);
  assert.equal((rules.configureRoom!('duel', { cardCounts: options.cardCounts, debugMode: false }) as {debugMode?: boolean}).debugMode, false);
  assert.throws(() => rules.configureRoom!('duel', { cardCounts: options.cardCounts, debugMode: 'yes' }), /格式/);
  const battle = createBattle(duel, registry, players, { ...defaultPool(duel.pool), debugMode: false }, 0);
  assert.throws(() => applyAction(battle, duel, registry, battle.activeId, open), /未开启/);
  assert.equal(view(battle, battle.activeId).skills.some(s => s.id === 'debug-take-card'), false);
  const debug = createBattle(duel, registry, players, { ...defaultPool(duel.pool), debugMode: true }, 0);
  const other = players.find(p => p.id !== debug.activeId)!.id;
  assert.throws(() => applyAction(debug, duel, registry, other, open), /没轮到/);
  assert.equal(view(debug, other).debugCards, undefined);
});

test('debug choice takes cards from both piles repeatedly and supports cancel', () => {
  const battle = createBattle(duel, registry, players, { ...defaultPool(duel.pool), debugMode: true }, 0);
  const actor = battle.activeId, other = players.find(p => p.id !== actor)!.id;
  const discard = battle.deck[0]; moveCard(battle, discard.id, { kind: 'discard' });
  const act = (action: object) => applyAction(battle, duel, registry, actor, action as Json);
  assert.ok(view(battle, actor).skills.some(s => s.id === 'debug-take-card'));
  act(open);
  const first = view(battle, actor), choice = first.choice!.own!;
  assert.equal(first.debugCards?.find(c => c.card.id === discard.id)?.zone, 'discard');
  assert.equal(view(battle, other).debugCards, undefined);
  assert.throws(() => applyAction(battle, duel, registry, other, { type: 'choose', turn: 1, choiceId: choice.id, selection: 'card', cardId: discard.id }), /等待/);
  act({ type: 'choose', turn: 1, choiceId: choice.id, selection: 'card', cardId: discard.id });
  assert.ok(battle.seats.find(s => s.id === actor)!.hand.some(c => c.id === discard.id));
  act(open);
  const second = view(battle, actor), deckCard = second.debugCards!.find(c => c.zone === 'deck')!.card;
  act({ type: 'choose', turn: 1, choiceId: second.choice!.own!.id, selection: 'card', cardId: deckCard.id });
  assert.ok(battle.seats.find(s => s.id === actor)!.hand.some(c => c.id === deckCard.id));
  act(open);
  const third = view(battle, actor).choice!.own!;
  act({ type: 'choose', turn: 1, choiceId: third.id, selection: 'pass' });
  assert.ok(view(battle, actor).skills.some(s => s.id === 'debug-take-card'));
});