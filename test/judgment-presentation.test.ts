import test from 'node:test';
import assert from 'node:assert/strict';
import { createBattle, applyAction } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { drain, waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { advanceJudgmentStage, pendingJudgmentStage, startJudgmentPresentation, departJudgmentPresentation } from '../plugins/three-kingdoms-duel/engine/judgment-presentation.ts';
import { enqueueEvents } from '../plugins/three-kingdoms-duel/engine/frames.ts';
import { createSeat, moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import type { Battle, ModeDefinition } from '../plugins/three-kingdoms-duel/model.ts';

const entries = [
  { id: 'lebu', definitionId: 'standard-lebu', defaultCount: 1 },
  { id: 'lightning', definitionId: 'standard-shandian', defaultCount: 1 },
  { id: 'counter', definitionId: 'standard-wuxie', defaultCount: 2 },
  { id: 'spade', definitionId: 'standard-sha', suit: 'spade' as const, rank: 5, defaultCount: 1 },
  { id: 'heart', definitionId: 'standard-sha', suit: 'heart' as const, rank: 3, defaultCount: 1 },
];
const mode: ModeDefinition = { ...duel, id: 'presentation-test', openingHand: 0, firstTurnDraw: 0,
  pool: { ...duel.pool, entries }, result: () => null,
  setup(players, rules) { return players.map(p => createSeat(p, rules.heroes.get('frontier-captain')!, '')); },
};
function make(kind: 'lebu' | 'lightning', counterCount = 0) {
  const battle = createBattle(mode, registry, [{ id: 'a', nickname: '甲' }, { id: 'b', nickname: '乙' }],
    { cardCounts: Object.fromEntries(entries.map(e => [e.id, e.defaultCount])) }, 0, true);
  const delayed = battle.deck.find(card => card.poolEntryId === kind)!;
  moveCard(battle, delayed.id, { kind: 'judgment', playerId: 'b', ruleId: delayed.definition });
  const counters = battle.deck.filter(card => card.poolEntryId === 'counter').slice(0, counterCount);
  counters.forEach((card, i) => moveCard(battle, card.id, { kind: 'hand', playerId: i ? 'b' : 'a' }));
  const top = battle.deck.findIndex(card => card.poolEntryId === 'spade');
  battle.deck.unshift(battle.deck.splice(top, 1)[0]);
  enqueueEvents(battle, [{ type: 'judge', targetId: 'b', ruleId: delayed.definition, delayedCardId: delayed.id }]);
  drain(battle, mode, registry);
  return { battle, delayed, counters };
}
function tick(battle: Battle) {
  const next = pendingJudgmentStage(battle); assert.ok(next);
  advanceJudgmentStage(battle, next.key); drain(battle, mode, registry);
}
function answer(battle: Battle, selection: string | null) {
  const choice = waitingChoice(battle)!.choice;
  applyAction(battle, mode, registry, choice.playerId, { type: 'choose', turn: battle.turn, choiceId: choice.id,
    selection: selection ? 'card' : 'pass', ...(selection ? { cardId: selection } : {}) });
}

test('延时锦囊先入场，再翻判定牌并保持展示，最后按实际去向离场', () => {
  const { battle, delayed } = make('lebu');
  assert.equal(battle.judgmentPresentation?.stage, 'enter');
  assert.equal(pendingJudgmentStage(battle)?.delayMs, 200);
  assert.ok(battle.seats[1].judgments.some(j => j.card.id === delayed.id));
  assert.throws(() => applyAction(battle, mode, registry, battle.activeId, { type: 'end-turn', turn: battle.turn }), /展示判定/);
  tick(battle);
  assert.equal(battle.judgmentPresentation?.stage, 'reveal');
  const shown = battle.judgmentPresentation?.revealed!;
  assert.equal(shown.suit, 'spade');
  assert.equal(battle.judgmentPresentation?.resultText, '判定结果：黑桃，跳过出牌阶段');
  assert.equal(battle.skipPhases.length, 0);
  assert.ok(battle.processing.some(card => card.id === delayed.id));
  assert.equal(pendingJudgmentStage(battle)!.delayMs, 1330);
  tick(battle);
  assert.equal(battle.judgmentPresentation?.stage, 'depart');
  assert.ok(battle.skipPhases.some(entry => entry.playerId === 'b' && entry.phase === 'play'));
  assert.deepEqual(battle.judgmentPresentation?.destinations?.map(item => item.to?.kind), ['discard', 'discard']);
  tick(battle); assert.equal(battle.judgmentPresentation, null);
});

test('无懈生效先展示离场，完成后才移动延时锦囊，且不翻判定牌', () => {
  const { battle, delayed, counters } = make('lebu', 1);
  tick(battle); assert.equal(battle.judgmentPresentation?.stage, 'waiting');
  assert.equal(waitingChoice(battle)?.choice.playerId, 'a');
  answer(battle, counters[0].id);
  assert.equal(battle.judgmentPresentation?.stage, 'depart');
  assert.equal(battle.judgmentPresentation?.revealed, undefined);
  assert.equal(battle.judgmentPresentation?.destinations?.[0].to?.kind, 'discard');
  assert.ok(battle.seats[1].judgments.some(j => j.card.id === delayed.id));
  tick(battle);
  assert.ok(battle.discard.some(card => card.id === delayed.id));
  assert.equal(battle.skipPhases.length, 0);
});

test('闪电被无懈后按规则传递，并非总是弃置', () => {
  const { battle, delayed, counters } = make('lightning', 1);
  tick(battle); answer(battle, counters[0].id);
  assert.equal(battle.judgmentPresentation?.stage, 'depart');
  assert.deepEqual(battle.judgmentPresentation?.destinations?.[0].to, { kind: 'judgment', playerId: 'a', ruleId: 'standard-shandian' });
  tick(battle); assert.ok(battle.seats[0].judgments.some(j => j.card.id === delayed.id));
});


test('两张无懈互相抵消后继续翻牌，保留判定牌与实体材料', () => {
  const { battle, delayed, counters } = make('lebu', 2);
  tick(battle);
  assert.equal(waitingChoice(battle)?.choice.playerId, 'a');
  answer(battle, counters[0].id);
  assert.equal(waitingChoice(battle)?.choice.playerId, 'b');
  answer(battle, counters[1].id);
  assert.equal(battle.judgmentPresentation?.stage, 'reveal');
  assert.equal(battle.judgmentPresentation?.delayed?.id, delayed.id);
  assert.ok(battle.judgmentPresentation?.revealed);
  tick(battle);
  assert.equal(battle.judgmentPresentation?.stage, 'depart');
  assert.deepEqual(battle.judgmentPresentation?.destinations?.map(item => item.to?.kind), ['discard', 'discard']);
  tick(battle);
});


test('闪电未命中时判定牌弃置、闪电传给下一位玩家', () => {
  const { battle, delayed } = make('lightning');
  const heart = battle.deck.findIndex(card => card.poolEntryId === 'heart');
  battle.deck.unshift(battle.deck.splice(heart, 1)[0]);
  tick(battle); assert.equal(battle.judgmentPresentation?.stage, 'reveal');
  tick(battle);
  const destinations = battle.judgmentPresentation?.destinations;
  assert.deepEqual(destinations?.find(item => item.cardId === delayed.id)?.to, { kind: 'judgment', playerId: 'a', ruleId: 'standard-shandian' });
  assert.equal(destinations?.find(item => item.cardId !== delayed.id)?.to?.kind, 'discard');
  tick(battle);
});

test('曹操受到闪电伤害后，奸雄可以取得闪电而非判定牌', () => {
  const { battle, delayed } = make('lightning');
  const target = battle.seats.find(seat => seat.id === 'b')!;
  target.heroId = 'standard-caocao';
  target.skills = [{ id: 'standard-jianxiong', source: { kind: 'hero', id: 'standard-caocao' } }];
  tick(battle); assert.equal(battle.judgmentPresentation?.stage, 'reveal');
  const judgedId = battle.judgmentPresentation!.revealed!.id;
  tick(battle);
  assert.equal(target.hp, 1);
  assert.equal(battle.judgmentPresentation?.stage, 'resolving');
  const choice = waitingChoice(battle)!.choice;
  assert.equal(choice.kind, 'trigger');
  applyAction(battle, mode, registry, target.id, { type: 'choose', turn: battle.turn, choiceId: choice.id, selection: 'accept' });
  assert.ok(target.hand.some(card => card.id === delayed.id));
  assert.equal(battle.judgmentPresentation?.stage, 'depart');
  assert.deepEqual(battle.judgmentPresentation?.destinations?.find(item => item.cardId === delayed.id)?.to, { kind: 'hand', playerId: target.id });
  assert.equal(battle.judgmentPresentation?.destinations?.find(item => item.cardId === judgedId)?.to?.kind, 'discard');
  tick(battle);
});


test('八卦阵这类非延时锦囊判定也会先翻牌展示再继续响应', () => {
  const armorEntries = [...entries, { id: 'armor', definitionId: 'standard-bagua', defaultCount: 1 }];
  const armorMode: ModeDefinition = { ...mode, pool: { ...mode.pool, entries: armorEntries } };
  const battle = createBattle(armorMode, registry, [{ id: 'a', nickname: '甲' }, { id: 'b', nickname: '乙' }],
    { cardCounts: Object.fromEntries(armorEntries.map(e => [e.id, e.defaultCount])) }, 0, true);
  const attacker = battle.seats.find(seat => seat.id === battle.activeId)!;
  const target = battle.seats.find(seat => seat.id !== attacker.id)!;
  const armor = battle.deck.find(card => card.poolEntryId === 'armor')!;
  moveCard(battle, armor.id, { kind: 'equipment', playerId: target.id, slot: 'armor' });
  const slash = battle.deck.find(card => card.poolEntryId === 'spade')!;
  moveCard(battle, slash.id, { kind: 'hand', playerId: attacker.id });
  const red = battle.deck.findIndex(card => card.poolEntryId === 'heart');
  battle.deck.unshift(battle.deck.splice(red, 1)[0]);
  applyAction(battle, armorMode, registry, attacker.id, { type: 'play-card', turn: battle.turn, cardId: slash.id, targetId: target.id });
  const choice = waitingChoice(battle)!.choice;
  applyAction(battle, armorMode, registry, target.id, { type: 'choose', turn: battle.turn, choiceId: choice.id, selection: 'accept' });
  assert.equal(battle.judgmentPresentation?.stage, 'reveal');
  assert.equal(battle.judgmentPresentation?.delayed, undefined);
  assert.equal(battle.judgmentPresentation?.revealed?.suit, 'heart');
  assert.equal(target.hp, 4);
  tick(battle);
  assert.equal(battle.judgmentPresentation?.stage, 'depart');
  assert.equal(battle.judgmentPresentation?.destinations?.length, 1);
  tick(battle);
  assert.equal(target.hp, 4);
});


test('嵌套判定完成后恢复外层判定演示', () => {
  const { battle } = make('lebu');
  const outer = battle.judgmentPresentation!;
  advanceJudgmentStage(battle, pendingJudgmentStage(battle)!.key);
  startJudgmentPresentation(battle, 'nested-judge', 'a');
  assert.equal(battle.judgmentPresentation?.eventId, 'nested-judge');
  assert.equal(battle.judgmentPresentationStack?.[0].eventId, outer.eventId);
  departJudgmentPresentation(battle, 'nested-judge', []);
  advanceJudgmentStage(battle, pendingJudgmentStage(battle)!.key);
  assert.equal(battle.judgmentPresentation?.eventId, outer.eventId);
  assert.equal(battle.judgmentPresentation?.stage, 'waiting');
  assert.equal(battle.judgmentPresentationStack, undefined);
});


test('闪电导致对局结束时先完成判定离场再公布最终结束状态', () => {
  const { battle } = make('lightning');
  const target = battle.seats.find(seat => seat.id === 'b')!;
  target.hp = 3;
  const ending: ModeDefinition = { ...mode, result: state => state.seats.find(seat => seat.id === 'b')?.eliminated
    ? { winnerIds: ['a'], reason: 'elimination' } : null };
  tick(battle);
  advanceJudgmentStage(battle, pendingJudgmentStage(battle)!.key);
  drain(battle, ending, registry);
  assert.deepEqual(battle.result?.winnerIds, ['a']);
  assert.ok(!battle.log.some(line => line.includes('获胜')));
  assert.equal(battle.judgmentPresentation?.stage, 'depart');
  assert.ok(pendingJudgmentStage(battle));
  advanceJudgmentStage(battle, pendingJudgmentStage(battle)!.key);
  drain(battle, ending, registry);
  assert.equal(battle.judgmentPresentation, null);
  assert.equal(battle.judgmentPresentationStack, undefined);
  assert.ok(battle.log.some(line => line.includes('获胜')));
});


test('不同判定规则使用各自的结果说明', () => {
  const card = (suit: string, rank: number) => ({ id: 'c', definition: 'standard-sha', packId: 'standard', suit, rank });
  const lebu = registry.judgments.get('standard-lebu')!;
  assert.equal(lebu.describeResult!(card('heart', 2)), '判定结果：红桃，不跳过出牌阶段');
  assert.equal(lebu.describeResult!(card('club', 2)), '判定结果：梅花，跳过出牌阶段');
  const lightning = registry.judgments.get('standard-shandian')!;
  assert.equal(lightning.describeResult!(card('spade', 5)), '判定结果：黑桃5，结算3点雷电伤害');
  assert.equal(lightning.describeResult!(card('spade', 10)), '判定结果：黑桃10，不造成雷电伤害');
  const bagua = registry.judgments.get('standard-bagua')!;
  assert.equal(bagua.describeResult!(card('diamond', 1)), '判定结果：方块，视为打出闪');
  assert.equal(bagua.describeResult!(card('spade', 1)), '判定结果：黑桃，不能视为打出闪');
});
