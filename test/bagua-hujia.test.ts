import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, createBattle } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { drain, waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { advanceJudgmentStage, pendingJudgmentStage } from '../plugins/three-kingdoms-duel/engine/judgment-presentation.ts';
import { moveCard, createSeat } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';
import type { Json } from '../packages/protocol/index.ts';
import type { Battle, BattleView, ModeDefinition } from '../plugins/three-kingdoms-duel/model.ts';

const entries = [
  { id: 'sha', definitionId: 'standard-sha', defaultCount: 2 },
  { id: 'shan', definitionId: 'standard-shan', defaultCount: 1 },
  { id: 'bagua', definitionId: 'standard-bagua', defaultCount: 1 },
  { id: 'qinggang', definitionId: 'standard-qinggang', defaultCount: 1 },
  { id: 'qinglong', definitionId: 'standard-qinglong', defaultCount: 1 },
  { id: 'red', definitionId: 'standard-tao', suit: 'heart', rank: 3, defaultCount: 1 },
  { id: 'black', definitionId: 'standard-tao', suit: 'spade', rank: 3, defaultCount: 1 },
];
const mode: ModeDefinition = { ...duel, firstPlayer: () => 'a', openingHand: 0, firstTurnDraw: 0, result: () => null,
  pool: { ...duel.pool, entries },
  setup(players, rules) { return players.map((player, index) => createSeat(player,
    rules.heroes.get(index === 0 ? 'standard-zhangfei' : 'standard-caocao')!, index === 1 ? '主公' : '反贼')); },
};
function fixture({ color = 'red', helperHand = false, nextHand = false, presentation = false, weapon = '', includeShan = true } = {}) {
  let battle = createBattle(mode, registry, ['a', 'b', 'c', 'd'].map(id => ({ id, nickname: id })),
    { cardCounts: { ...Object.fromEntries(entries.map(entry => [entry.id, entry.defaultCount])), shan: includeShan ? 1 : 0 } }, 0, presentation);
  const give = (playerId: string, poolId: string) => moveCard(battle, battle.deck.find(card => card.poolEntryId === poolId)!.id, { kind: 'hand', playerId });
  const slash = give('a', 'sha');
  const armor = give('c', 'bagua'); moveCard(battle, armor.id, { kind: 'equipment', playerId: 'c', slot: 'armor' });
  if (weapon) { const card = give('a', weapon); moveCard(battle, card.id, { kind: 'equipment', playerId: 'a', slot: 'weapon' }); }
  if (helperHand) give('c', 'shan');
  if (nextHand) give('d', 'shan');
  const index = battle.deck.findIndex(card => card.poolEntryId === color);
  assert.ok(index >= 0); battle.deck.unshift(battle.deck.splice(index, 1)[0]);
  const act = (id: string, action: object) => applyAction(battle, mode, registry, id, { turn: battle.turn, ...action });
  const choose = (id: string, selection: string, extra: object = {}) => {
    const choice = waitingChoice(battle)!.choice; assert.equal(choice.playerId, id);
    act(id, { type: 'choose', choiceId: choice.id, selection, ...extra });
  };
  const start = () => { act('a', { type: 'play-card', cardId: slash.id, targetId: 'b' }); choose('b', 'pass'); choose('b', 'accept'); };
  const reload = () => { battle = JSON.parse(JSON.stringify(battle)) as Battle; };
  const tick = () => { const pending = pendingJudgmentStage(battle); assert.ok(pending); advanceJudgmentStage(battle, pending.key); drain(battle, mode, registry); };
  return { get battle() { return battle; }, give, act, choose, start, reload, tick };
}

test('护驾请求和响应判定的私密决策标记为非公开响应', () => {
  const assist = fixture();
  const slash = assist.battle.seats[0].hand.find(card => card.definition === 'standard-sha')!;
  assist.act('a', { type: 'play-card', cardId: slash.id, targetId: 'b' });
  assist.choose('b', 'pass');
  const request = waitingChoice(assist.battle)!.choice;
  assert.equal(request.kind, 'trigger'); assert.match(request.text, /请求其他角色代为响应/);
  for (const viewer of ['a', 'b', 'c']) {
    const waiting = (rules.view(assist.battle as unknown as Json, viewer) as unknown as BattleView).waiting;
    assert.equal(waiting?.kind, 'hidden-response'); assert.equal(waiting?.playerId, undefined);
  }

  const armor = fixture();
  const bagua = armor.battle.seats[2].equipment.armor!;
  moveCard(armor.battle, bagua.id, { kind: 'equipment', playerId: 'b', slot: 'armor' });
  const otherSlash = armor.battle.seats[0].hand.find(card => card.definition === 'standard-sha')!;
  armor.act('a', { type: 'play-card', cardId: otherSlash.id, targetId: 'b' });
  const decision = waitingChoice(armor.battle)!.choice;
  assert.equal(decision.kind, 'trigger'); assert.match(decision.text, /八卦阵/);
  assert.equal((rules.view(armor.battle as unknown as Json, 'a') as unknown as BattleView).waiting?.kind, 'hidden-response');
});

test('护驾协助者使用八卦阵红色判定，经过展示和序列化后提供闪', () => {
  const f = fixture({ presentation: true, includeShan: false }); f.start();
  let choice = waitingChoice(f.battle)!.choice;
  assert.equal(choice.playerId, 'c'); assert.equal(choice.kind, 'trigger'); assert.match(choice.text, /八卦阵/);
  f.choose('c', 'accept');
  assert.equal(f.battle.judgmentPresentation?.playerId, 'c');
  assert.equal(f.battle.judgmentPresentation?.stage, 'reveal');
  assert.equal(f.battle.judgmentPresentation?.resultText, '判定结果：红桃，视为打出闪');
  assert.equal(f.battle.seats[1].hp, 4); assert.equal(waitingChoice(f.battle), null);
  f.reload(); f.tick();
  assert.equal(f.battle.judgmentPresentation?.stage, 'depart');
  f.tick();
  assert.equal(f.battle.seats[1].hp, 4); assert.equal(waitingChoice(f.battle), null);
  const response = f.battle.history.find(item => item.type === 'responded' && item.ids?.[0] === 'c');
  assert.deepEqual(response?.cardIds, []); assert.equal(response?.skillCause?.skillId, 'standard-bagua');
  assert.ok(f.battle.discard.some(card => card.poolEntryId === 'red'));
  assert.equal(f.battle.processing.length, 0);
});

test('协助者八卦黑色判定后仍可打出手牌闪', () => {
  const f = fixture({ color: 'black', helperHand: true }); f.start(); f.choose('c', 'accept');
  const choice = waitingChoice(f.battle)!.choice;
  assert.equal(choice.playerId, 'c'); assert.equal(choice.kind, 'respond'); assert.equal(choice.cardIds.length, 1);
  f.choose('c', 'card', { cardId: choice.cardIds[0] });
  assert.equal(f.battle.seats[1].hp, 4); assert.equal(waitingChoice(f.battle), null);
  assert.ok(f.battle.discard.some(card => card.poolEntryId === 'black'));
  assert.ok(f.battle.discard.some(card => card.poolEntryId === 'shan'));
});

test('八卦失败或放弃后没有闪，继续询问下一名魏角色', () => {
  for (const action of ['accept', 'pass'] as const) {
    const f = fixture({ color: 'black', nextHand: true }); f.start(); f.choose('c', action);
    const choice = waitingChoice(f.battle)!.choice;
    assert.equal(choice.playerId, 'd'); assert.equal(choice.kind, 'respond');
    f.choose('d', 'card', { cardId: choice.cardIds[0] });
    assert.equal(f.battle.seats[1].hp, 4); assert.equal(waitingChoice(f.battle), null);
    assert.equal(f.battle.discard.some(card => card.poolEntryId === 'black'), action === 'accept');
  }
});

test('青釭剑无视主公的防具，但不禁止协助者使用自己的八卦阵', () => {
  const f = fixture({ weapon: 'qinggang', includeShan: false }); f.start();
  assert.equal(waitingChoice(f.battle)!.choice.playerId, 'c');
  f.choose('c', 'accept');
  assert.equal(f.battle.seats[1].hp, 4); assert.equal(waitingChoice(f.battle), null);
});

test('护驾八卦判定成功抵消杀后，攻击者可以用青龙偃月刀追击', () => {
  const f = fixture({ weapon: 'qinglong', includeShan: false }); const nextSlash = f.give('a', 'sha');
  f.start(); f.choose('c', 'accept');
  const choice = waitingChoice(f.battle)!.choice;
  assert.equal(choice.kind, 'trigger'); assert.equal(choice.playerId, 'a');
  f.choose('a', 'accept');
  assert.equal(waitingChoice(f.battle)!.choice.cardIds.includes(nextSlash.id), true);
  f.choose('a', 'pass');
  assert.equal(f.battle.seats[1].hp, 4);
});

test('护驾八卦判定成功也可替主公响应万箭齐发', () => {
  const arrowMode: ModeDefinition = { ...mode, pool: { ...mode.pool, entries: [...entries, { id: 'wanjian', definitionId: 'standard-wanjian', defaultCount: 1 }] } };
  const battle = createBattle(arrowMode, registry, ['a', 'b', 'c', 'd'].map(id => ({ id, nickname: id })),
    { cardCounts: { ...Object.fromEntries(entries.map(entry => [entry.id, entry.defaultCount])), shan: 0, wanjian: 1 } }, 0);
  const take = (playerId: string, id: string) => moveCard(battle, battle.deck.find(card => card.poolEntryId === id)!.id, { kind: 'hand', playerId });
  const arrows = take('a', 'wanjian'); const armor = take('c', 'bagua');
  moveCard(battle, armor.id, { kind: 'equipment', playerId: 'c', slot: 'armor' });
  const index = battle.deck.findIndex(card => card.poolEntryId === 'red'); battle.deck.unshift(battle.deck.splice(index, 1)[0]);
  const choose = (id: string, selection: string) => { const choice = waitingChoice(battle)!.choice; assert.equal(choice.playerId, id);
    applyAction(battle, arrowMode, registry, id, { type: 'choose', turn: 1, choiceId: choice.id, selection }); };
  applyAction(battle, arrowMode, registry, 'a', { type: 'play-card', turn: 1, cardId: arrows.id, targetIds: ['b', 'c', 'd'] });
  choose('b', 'pass'); choose('b', 'accept'); choose('c', 'accept');
  assert.equal(battle.seats[1].hp, 4);
  assert.ok(battle.history.some(item => item.type === 'responded' && item.ids?.[0] === 'c' && item.cardIds?.length === 0));
  // 之后继续结算协助者自己成为万箭齐发目标的效果。
  assert.equal(waitingChoice(battle)?.choice.playerId, 'c');
});
