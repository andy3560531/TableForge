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

import { enqueueEvents } from '../plugins/three-kingdoms-duel/engine/frames.ts';
import { drain } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import type { SkillDefinition } from '../plugins/three-kingdoms-duel/model.ts';

test('闪电的无来源雷电伤害可被属性技能识别，伤害渠道仍是闪电实体牌', () => {
  let observedSource: string | undefined = 'unset';
  let observedOrigin: readonly string[] | undefined;
  const resistance: SkillDefinition = { id: 'thunder-test', label: '雷电测试', hooks: [{
    on: 'damage', timing: 'before', scope: 'target',
    when(event) {
      if (event.type !== 'damage' || event.nature !== 'thunder') return false;
      observedSource = event.sourceId; observedOrigin = event.originMaterialIds;
      return true;
    },
    run: () => ({ amountDelta: -1 }),
  }] };
  const local = { ...registry, skills: new Map([...registry.skills, [resistance.id, resistance]]) };
  const battle = createBattle(mode, local, ['a', 'b', 'c'].map(id => ({ id, nickname: id })),
    { cardCounts: Object.fromEntries(entries.map(entry => [entry.id, entry.defaultCount])) }, 0);
  const target = battle.seats.find(seat => seat.id === 'b')!;
  target.skills.push({ id: resistance.id, source: { kind: 'effect', id: 'test' } });
  const lightning = battle.deck.find(card => card.poolEntryId === 'lightning')!;
  moveCard(battle, lightning.id, { kind: 'judgment', playerId: target.id, ruleId: 'standard-shandian' });
  top(battle, 'spade');
  enqueueEvents(battle, [{ type: 'judge', targetId: target.id, ruleId: 'standard-shandian', delayedCardId: lightning.id }]);
  drain(battle, mode, local);
  assert.equal(target.hp, 2); assert.equal(observedSource, undefined); assert.deepEqual(observedOrigin, [lightning.id]);
  assert.equal(battle.impact?.nature, 'thunder'); assert.equal(battle.impact?.sourceId, null);
  assert.equal(battle.history.find(entry => entry.type === 'hp-lost' && entry.ids?.includes(target.id))?.nature, 'thunder');
  assert.ok(battle.log.some(line => line.includes('受到 2 点雷电伤害')));
});

test('普通伤害默认 normal，其他属性能穿过响应与伤害结算', () => {
  for (const nature of ['normal', 'fire', 'thunder'] as const) {
    let observed = '';
    const probe: SkillDefinition = { id: 'nature-test', label: '属性测试', hooks: [{
      on: 'damage', timing: 'before', scope: 'target', when(event) { if (event.type === 'damage') observed = event.nature ?? ''; return false; }, run: () => ({}),
    }] };
    const local = { ...registry, skills: new Map([...registry.skills, [probe.id, probe]]) };
    const battle = createBattle(mode, local, ['a', 'b', 'c'].map(id => ({ id, nickname: id })),
      { cardCounts: Object.fromEntries(entries.map(entry => [entry.id, entry.defaultCount])) }, 0);
    battle.seats[1].skills.push({ id: probe.id, source: { kind: 'effect', id: 'test' } });
    enqueueEvents(battle, [{ type: 'respond-or-damage', sourceId: 'a', targetId: 'b', amount: 1,
      label: '属性测试', window: 'sha', ...(nature === 'normal' ? {} : { nature }) }]);
    drain(battle, mode, local);
    assert.equal(observed, nature); assert.equal(battle.seats[1].hp, 3);
    assert.equal(battle.history.find(entry => entry.type === 'hp-lost' && entry.ids?.includes('b'))?.nature, nature);
    assert.equal(battle.impact?.nature, nature === 'normal' ? undefined : nature);
  }
});
