import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, createBattle } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { moveCard, createSeat } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import type { Battle, ModeDefinition } from '../plugins/three-kingdoms-duel/model.ts';

const entries = [
  { id: 'lebu', definitionId: 'standard-lebu', defaultCount: 2 },
  { id: 'lightning', definitionId: 'standard-shandian', suit: 'heart', rank: 4, defaultCount: 1 },
  { id: 'heart', definitionId: 'standard-sha', suit: 'heart', rank: 3, defaultCount: 1 },
  { id: 'spade', definitionId: 'standard-sha', suit: 'spade', rank: 5, defaultCount: 1 },
  { id: 'spade10', definitionId: 'standard-sha', suit: 'spade', rank: 10, defaultCount: 1 },
];
const mode: ModeDefinition = { ...duel, id: 'delay-test', openingHand: 0, drawPerTurn: 0,
  pool: { ...duel.pool, entries }, setup(players, rules) {
    return players.map(player => createSeat(player, rules.heroes.get('frontier-captain')!, player.id));
  }, result: () => null };
function make() {
  return createBattle(mode, registry, ['a', 'b', 'c'].map(id => ({ id, nickname: id })),
    { cardCounts: Object.fromEntries(entries.map(entry => [entry.id, entry.defaultCount])) }, 0);
}
function take(battle: Battle, playerId: string, id: string) {
  const card = battle.deck.find(item => item.poolEntryId === id)!;
  return moveCard(battle, card.id, { kind: 'hand', playerId });
}
function top(battle: Battle, id: string) {
  const index = battle.deck.findIndex(card => card.poolEntryId === id);
  assert.ok(index >= 0);
  battle.deck.unshift(battle.deck.splice(index, 1)[0]);
}
function end(battle: Battle) { applyAction(battle, mode, registry, battle.activeId, { type: 'end-turn', turn: battle.turn }); }

test('lebu prohibits duplicate judgments and only skips play on a non-heart judgment', () => {
  for (const [suit, skipped] of [['heart', false], ['spade', true]] as const) {
    const battle = make();
    const actor = battle.activeId;
    const next = battle.seats[(battle.seats.findIndex(seat => seat.id === actor) + 1) % battle.seats.length];
    const first = take(battle, actor, 'lebu');
    const second = take(battle, actor, 'lebu');
    applyAction(battle, mode, registry, actor, { type: 'play-card', turn: battle.turn, cardId: first.id, targetId: next.id });
    assert.throws(() => applyAction(battle, mode, registry, actor, { type: 'play-card', turn: battle.turn, cardId: second.id, targetId: next.id }), /目标无效/);
    top(battle, suit);
    end(battle);
    assert.equal(next.judgments.length, 0);
    assert.ok(battle.log.some(line => line.includes(`乐不思蜀${skipped ? '生效' : '未生效'}。`)));
    assert.equal(battle.history.some(entry => entry.type === 'phase-skipped' && entry.ids?.includes(next.id) && entry.ids.includes('play')), skipped);
  }
});

test('lightning deals sourceless damage on spade 2–9 and otherwise passes to the next player', () => {
  for (const [suit, strikes] of [['spade', true], ['spade10', false]] as const) {
    const battle = make();
    const actor = battle.seats.find(seat => seat.id === battle.activeId)!;
    const lightning = take(battle, actor.id, 'lightning');
    applyAction(battle, mode, registry, actor.id, { type: 'play-card', turn: battle.turn, cardId: lightning.id, targetId: actor.id });
    top(battle, suit);
    while (battle.activeId !== actor.id || battle.turn === 1) end(battle);
    assert.ok(battle.log.includes(`${actor.nickname} 正在进行「♥4」闪电判定。`));
    assert.ok(battle.log.includes(`判定「♥4」闪电判定翻出「♠${suit === 'spade' ? 5 : 10}」杀。`));
    assert.ok(battle.log.includes(`「♥4」闪电${strikes ? '生效' : '未生效'}。`));
    assert.equal(actor.hp, strikes ? 1 : 4);
    if (strikes) assert.equal(battle.impact?.sourceId, null);
    else assert.ok(battle.seats.some(seat => seat.id !== actor.id && seat.judgments.some(entry => entry.card.id === lightning.id)));
  }
});
