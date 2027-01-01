import test from 'node:test';
import assert from 'node:assert/strict';
import type { Json } from '../packages/protocol/index.ts';
import type { BattleView, ModeDefinition, RuleEvent } from '../plugins/three-kingdoms-duel/model.ts';
import { attitude } from '../plugins/three-kingdoms-duel/bot/relations.ts';
import { identityLean, observe } from '../plugins/three-kingdoms-duel/identity-evidence.ts';
import { defaultPackOptions } from '../plugins/three-kingdoms-duel/content-packs.ts';
import { applyAction, createBattle } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { enqueueEvents } from '../plugins/three-kingdoms-duel/engine/frames.ts';
import { drain, waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { createSeat, moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { identity } from '../plugins/three-kingdoms-duel/modes/identity.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';

function game() {
  const players = ['a', 'b', 'c', 'd'].map(id => ({ id, nickname: id }));
  const mode: ModeDefinition = {
    ...identity, chooseHeroes: false, initialize: undefined, openingHand: 0, firstTurnDraw: 0, drawPerTurn: 0,
    setup: ps => ps.map((player, i) => createSeat(player,
      registry.heroes.get(i === 0 ? 'standard-sunquan' : 'frontier-captain')!, ['主公', '忠臣', '反贼', '内奸'][i])),
  };
  const { cardPackIds, cardCounts } = defaultPackOptions(mode);
  const battle = createBattle(mode, registry, players, { cardPackIds, cardCounts }, 17);
  const view = (id = 'a') => rules.view(battle as unknown as Json, id) as unknown as BattleView;
  const bot = (id = 'a') => rules.botAction!(view(id) as unknown as Json, id) as Record<string, Json>;
  const act = (id: string, action: Json) => applyAction(battle, mode, registry, id, action);
  const run = (event: RuleEvent) => { enqueueEvents(battle, [event]); drain(battle, mode, registry); };
  function give(id: string, definition: string, color?: 'red' | 'black') {
    const card = battle.deck.find(c => c.definition === definition && (!color ||
      (c.suit === 'heart' || c.suit === 'diamond' ? 'red' : 'black') === color))!;
    return moveCard(battle, card.id, { kind: 'hand', playerId: id });
  }
  return { battle, view, bot, act, run, give };
}

function benefitGame(trick: string, hp: number, responders: string[]) {
  const state = game();
  const { battle, give, act, view } = state;
  battle.seats[0].hp = hp;
  battle.seats[1].hp = 3;
  const counters = responders.map(id => give(id, 'standard-wuxie').id);
  act('a', { type: 'play-card', turn: battle.turn, cardId: give('a', trick).id,
    targetIds: trick === 'standard-wuzhong' ? ['a'] : ['a','b','c','d'] });
  const playCounter = (i: number) => act(responders[i], { type: 'choose', turn: battle.turn,
    choiceId: waitingChoice(battle)!.choice.id, selection: 'card', cardId: counters[i] });
  const score = (id: string) => view().seats.find(s => s.id === id)!.identityTendency;
  return { ...state, counters, playCounter, score };
}

for (const [trick, hp, denied, restored] of [
  ['standard-wugu', 4, -15, 15], ['standard-wuzhong', 4, -25, 25],
  ['standard-taoyuan', 3, -25, 25], ['standard-taoyuan', 1, -40, 25],
] as const) {
  test(`反贼无懈主公收益，主忠机器人按公开分调整判断 ${trick} HP=${hp}`, () => {
    const { bot, act, counters, score, view, battle } = benefitGame(trick, hp, ['c']);
    const before = attitude(view('b'), 'b', 'c');
    assert.equal(bot('c').cardId, counters[0]);
    act('c', bot('c'));
    assert.equal(score('c'), denied);
    assert.equal(identityLean(score('c')!).role, denied <= -25 ? '反贼' : '未知');
    assert.ok(attitude(view('b'), 'b', 'c') < before);
    assert.equal(battle.journal?.events.filter(e => e.kind === 'counter').length, 1);
    assert.equal(battle.seats[0].hp, hp);
    assert.equal(battle.seats[0].hand.length, 0);
  });

  test(`忠臣反无懈恢复收益，只在整条链结束时计一次 ${trick} HP=${hp}`, () => {
    const { bot, act, counters, score, battle, view } = benefitGame(trick, hp, ['b', 'c']);
    assert.equal(bot('b').selection, 'pass');
    act('b', bot('b'));
    act('c', bot('c'));
    assert.equal(score('c'), 0);
    assert.equal(bot('b').cardId, counters[0]);
    act('b', bot('b'));
    assert.equal(score('b'), restored);
    assert.equal(score('c'), 0);
    assert.equal(battle.journal?.events.some(e => e.kind === 'counter') ?? false, false);
    if (trick === 'standard-wugu') assert.equal(view().sharedTargetId, 'a');
    if (trick === 'standard-wuzhong') assert.equal(battle.seats[0].hand.length, 2);
    if (trick === 'standard-taoyuan') assert.equal(battle.seats[0].hp, hp + 1);
  });
}

test('满血主公不受桃园影响，机器人跳过，强行无懈也不计分', () => {
  const { bot, playCounter, score } = benefitGame('standard-taoyuan', 4, ['c']);
  assert.equal(bot('c').selection, 'pass');
  playCounter(0);
  assert.equal(score('c'), 0);
});

test('主公发起五谷，无懈其他人的份额不扣分', () => {
  const { act, bot, view, playCounter, score } = benefitGame('standard-wugu', 4, ['c']);
  act('c', { type: 'choose', turn: view().turn, choiceId: view('c').choice!.own!.id, selection: 'pass' });
  act('a', bot());
  assert.equal(view('c').choice?.own?.context?.targetId, 'b');
  playCounter(0);
  assert.equal(score('c'), 0);
});

test('别人发起的五谷也按主公收益判断，牌池为空时机器人不无懈也不计分', () => {
  for (const empty of [false, true]) {
    const { battle, give, bot, act, view, run } = game();
    const counter = give('c', 'standard-wuxie');
    if (empty) battle.deck = [];
    run({ type: 'use-card', sourceId: 'b', card: { definitionId: 'standard-wugu', materialIds: [] },
      targetIds: ['a','b','c','d'] });
    assert.equal(view('c').choice?.own?.context?.targetId, 'a');
    assert.equal(bot('c').selection, empty ? 'pass' : 'card');
    act('c', { type: 'choose', turn: battle.turn, choiceId: waitingChoice(battle)!.choice.id,
      selection: 'card', cardId: counter.id });
    assert.equal(view().seats[2].identityTendency, empty ? 0 : -15);
  }
});

test('连续无懈自己不能刷忠，三人无懈只计最后一人并影响主公出杀', () => {
  const pair = benefitGame('standard-wuzhong', 4, ['c','c']);
  pair.playCounter(0);
  pair.playCounter(1);
  assert.equal(pair.score('c'), 0);
  const { playCounter, score, give, bot } = benefitGame('standard-wuzhong', 4, ['b','c','d']);
  for (const i of [0,1,2]) playCounter(i);
  assert.deepEqual(['b','c','d'].map(score), [0,0,-25]);
  give('a', 'standard-sha');
  assert.deepEqual(bot().targetIds, ['d']);
});

test('孙权先用能穿过仁王盾的杀，次数用完后再制衡多余的杀', () => {
  const { battle, bot, act, give } = game();
  observe(battle.identityEvidence, 'd', 'a', 'rescue');
  moveCard(battle, give('b', 'standard-renwang').id, { kind: 'equipment', playerId: 'b', slot: 'armor' });
  const black = [give('a', 'standard-sha', 'black').id, give('a', 'standard-sha', 'black').id];
  const red = give('a', 'standard-sha', 'red');
  const attack = bot();
  assert.equal(attack.cardId, red.id);
  assert.deepEqual(attack.targetIds, ['b']);
  act('a', attack);
  act('b', bot('b'));
  assert.equal(battle.seats[1].hp, 3);
  const reuse = bot();
  assert.equal(reuse.skillId, 'standard-zhiheng');
  assert.deepEqual(reuse.materialIds, black);
  act('a', reuse);
  assert.equal(battle.seats[0].hand.length, 2);
});

test('孙权有连弩可连续出杀，只有友方目标时不为避免弃杀而误伤', () => {
  const { battle, bot, act, give } = game();
  moveCard(battle, give('a', 'standard-zhuge').id, { kind: 'equipment', playerId: 'a', slot: 'weapon' });
  for (let i = 0; i < 3; i++) give('a', 'standard-sha');
  observe(battle.identityEvidence, 'd', 'a', 'rescue');
  for (let i = 0; i < 2; i++) {
    assert.equal(bot().type, 'play-card');
    act('a', bot());
    act('b', bot('b'));
  }
  give('a', 'standard-sha');
  observe(battle.identityEvidence, 'b', 'a', 'heal');
  assert.equal(bot().skillId, 'standard-zhiheng');
});

test('仅有无效攻击可制衡，装备青釭剑后可无视防具', () => {
  const { battle, give, bot } = game();
  observe(battle.identityEvidence, 'd', 'a', 'rescue');
  moveCard(battle, give('b', 'standard-renwang').id, { kind: 'equipment', playerId: 'b', slot: 'armor' });
  give('a', 'standard-sha', 'black');
  give('a', 'standard-sha', 'black');
  assert.equal(bot().skillId, 'standard-zhiheng');
  moveCard(battle, give('a', 'standard-qinggang').id, { kind: 'equipment', playerId: 'a', slot: 'weapon' });
  observe(battle.identityEvidence, 'b', 'a', 'slash');
  assert.equal(bot().type, 'play-card');
  assert.deepEqual(bot().targetIds, ['b']);
});

test('主公帮疑似忠臣拆乐或兵时双方都不无懈，优先拆负面判定而非闪电或手牌', () => {
  for (const [trick, delayed] of [['standard-guohe','standard-lebu'], ['standard-shunshou','extra-bingliang']]) {
    const { battle, view, give, act, bot } = game();
    observe(battle.identityEvidence, 'b', 'a', 'rescue');
    for (const ruleId of ['standard-shandian', delayed]) {
      moveCard(battle, give('b', ruleId).id, { kind: 'judgment', playerId: 'b', ruleId });
    }
    const removal = give('a', trick);
    const own = give('a','standard-wuxie');
    const ally = give('b','standard-wuxie');
    assert.equal(bot().cardId, removal.id);
    act('a', bot());
    for (const id of ['a','b']) {
      assert.equal(view(id).choice?.own?.context?.sourceId, 'a');
      assert.equal(bot(id).selection, 'pass');
      act(id, bot(id));
    }
    assert.equal(view().choice?.kind, 'zone-card');
    act('a', bot());
    assert.deepEqual(battle.seats[1].judgments.map(j => j.ruleId), ['standard-shandian']);
    assert.ok(battle.seats[0].hand.some(c => c.id === own.id));
    assert.ok(battle.seats[1].hand.some(c => c.id === ally.id));
  }
});

test('敌人无懈拆判定时主公反无懈，恢复原计划', () => {
  const { battle, give, act, bot, view } = game();
  observe(battle.identityEvidence, 'b', 'a', 'heal');
  moveCard(battle, give('b','standard-lebu').id, { kind: 'judgment', playerId: 'b', ruleId: 'standard-lebu' });
  const trick = give('a','standard-guohe');
  const own = give('a','standard-wuxie');
  const enemy = give('c','standard-wuxie');
  act('a', { type: 'play-card', turn: battle.turn, cardId: trick.id, targetId: 'b' });
  assert.equal(bot().selection, 'pass');
  act('a', bot());
  assert.equal(bot('c').cardId, enemy.id);
  act('c', bot('c'));
  assert.equal(view().choice?.own?.context?.counter?.negated, true);
  assert.equal(bot().cardId, own.id);
  act('a', bot());
  assert.equal(waitingChoice(battle)?.choice.kind, 'zone-card');
});

test('自己使用群攻时，仍会无懈保护濒危队友', () => {
  const { battle, give, act, bot } = game();
  observe(battle.identityEvidence, 'b', 'a', 'rescue');
  battle.seats[1].hp = 1;
  const card = give('a', 'standard-wanjian');
  const counter = give('a', 'standard-wuxie');
  act('a', { type: 'play-card', turn: battle.turn, cardId: card.id, targetIds: ['b','c','d'] });
  assert.equal(bot().cardId, counter.id);
  act('a', bot());
  assert.equal(battle.seats[1].hp, 1);
});

test('忠反双方对同一公开标记作相反判断，真实身份和文字日志不改变分数', () => {
  const { battle, view, bot, give } = game();
  give('a', 'standard-sha');
  for (const id of ['b','d']) observe(battle.identityEvidence, id, 'a', id === 'b' ? 'heal' : 'slash');
  assert.ok(attitude(view(), 'a', 'b') > 0);
  assert.ok(attitude(view('c'), 'c', 'b') < 0);
  assert.ok(attitude(view('b'), 'b', 'd') < 0);
  assert.ok(attitude(view('c'), 'c', 'd') > 0);
  assert.deepEqual(bot().targetIds, ['d']);
  const before = attitude(view(), 'a', 'b');
  battle.seats[1].identity = '反贼';
  battle.log.push('b 使用杀，目标为 a。');
  battle.logPlayers!.push([{ playerId: 'b', start: 0, length: 1 }, { playerId: 'a', start: 10, length: 1 }]);
  assert.equal(attitude(view(), 'a', 'b'), before);
  assert.deepEqual(bot().targetIds, ['d']);
});

test('阵亡公开身份改变主公实际目标，内奸亮明后旧推测归零', () => {
  for (const revealed of ['反贼', '内奸']) {
    const { battle, give, view, bot, run } = game();
    if (revealed === '内奸') [battle.seats[2].identity, battle.seats[3].identity] = ['内奸', '反贼'];
    give('a', 'standard-sha');
    observe(battle.identityEvidence, 'c', 'a', 'rescue');
    observe(battle.identityEvidence, 'b', 'c', 'slash');
    observe(battle.identityEvidence, 'b', 'c', 'damage');
    assert.deepEqual(bot().targetIds, ['b']);
    battle.seats[2].hp = 0;
    run({ type: 'death', targetId: 'c' });
    assert.equal(view().seats[1].identityTendency, revealed === '反贼' ? 25 : 0);
    assert.deepEqual(bot().targetIds, [revealed === '反贼' ? 'd' : 'b']);
  }
});
