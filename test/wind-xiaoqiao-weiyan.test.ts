import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, createBattle } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { enqueueEvents } from '../plugins/three-kingdoms-duel/engine/frames.ts';
import { drain, waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { availableSkills, cardOptions, usesLeft } from '../plugins/three-kingdoms-duel/engine/queries.ts';
import { createSeat, moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { standardPool } from '../plugins/three-kingdoms-duel/cards/standard-pool.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import { heroIdsForPacks } from '../plugins/three-kingdoms-duel/content-packs.ts';
import { activeAction } from '../plugins/three-kingdoms-duel/bot/active.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';
import type { BattleView } from '../plugins/three-kingdoms-duel/model.ts';
import type { Json } from '../packages/protocol/index.ts';

const counts = { 'standard-sha': 12, 'standard-tao': 8, 'standard-renwang': 1, 'extra-huogong': 1 };
function setup(hero = 'wind-xiaoqiao') {
  const entries = Object.entries(counts).map(([id, defaultCount]) => ({ id, defaultCount }));
  const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, drawPerTurn: 0, firstPlayer: () => 'a', result: () => null,
    pool: { ...standardPool, entries }, setup(players: Parameters<typeof duel.setup>[0]) {
      return players.map((player, i) => createSeat(player, registry.heroes.get(i === 0 ? hero : 'frontier-captain')!, player.id));
    } };
  const battle = createBattle(mode, registry, ['a', 'b', 'c', 'd'].map(id => ({ id, nickname: id })), { cardCounts: counts }, 1);
  const act = (playerId: string, action: object) => applyAction(battle, mode, registry, playerId, { turn: battle.turn, ...action });
  const give = (playerId: string, definition = 'standard-sha', suit = 'heart') => {
    const card = battle.deck.find(item => item.definition === definition)!;
    card.suit = suit;
    return moveCard(battle, card.id, { kind: 'hand', playerId });
  };
  const answer = (selection: string, extra: object = {}) => {
    const choice = waitingChoice(battle)!.choice;
    act(choice.playerId, { type: 'choose', choiceId: choice.id, selection, ...extra });
  };
  return { battle, mode, act, give, answer };
}

test('风包注册小乔、魏延和对应技能', () => {
  assert.ok(heroIdsForPacks(['wind'], registry).includes('wind-xiaoqiao'));
  assert.ok(heroIdsForPacks(['wind'], registry).includes('wind-weiyan'));
  assert.deepEqual(registry.heroes.get('wind-xiaoqiao')!.defaultSkillIds, ['wind-tianxiang', 'wind-hongyan']);
  assert.deepEqual(registry.heroes.get('wind-weiyan')!.defaultSkillIds, ['wind-kuanggu', 'wind-qimou']);
});

test('红颜不改变实体牌，对手牌、判定、仁王盾及火攻显示生效', () => {
  const s = setup();
  const sha = s.give('a', 'standard-sha', 'spade');
  const armor = s.give('b', 'standard-renwang', 'club');
  moveCard(s.battle, armor.id, { kind: 'equipment', playerId: 'b', slot: 'armor' });
  const view = rules.view(s.battle as unknown as Json, 'a') as unknown as BattleView;
  assert.equal(view.seats[0].hand.find(card => card.id === sha.id)!.suit, 'heart');
  assert.equal(sha.suit, 'spade');
  s.act('a', { type: 'play-card', cardId: sha.id, targetId: 'b' });
  assert.equal(s.battle.seats[1].hp, 3, '红色的杀不被仁王盾抵消');
  assert.equal(s.battle.discard.find(card => card.id === sha.id)!.suit, 'spade');
  const judged = s.battle.deck[0]; judged.suit = 'spade'; judged.rank = 5;
  enqueueEvents(s.battle, [{ type: 'judge', targetId: 'a', ruleId: 'standard-shandian' }]); drain(s.battle, s.mode, registry);
  assert.equal(s.battle.seats[0].hp, 3, '黑桃判定牌视为红桃，闪电不生效');
  assert.equal(s.battle.discard.find(card => card.id === judged.id)?.suit, 'spade');
});

test('红颜参与火攻展示及弃置花色匹配', () => {
  const s = setup(); const fire = s.give('b', 'extra-huogong');
  const shown = s.give('a', 'standard-sha', 'spade');
  const cost = s.give('b', 'standard-sha', 'heart');
  enqueueEvents(s.battle, [{ type: 'reveal-hand', sourceId: 'b', targetId: 'a' }]); drain(s.battle, s.mode, registry);
  s.answer('card', { cardId: shown.id });
  assert.equal(s.battle.revealedHandCard!.card.suit, 'heart');
  assert.ok(waitingChoice(s.battle)!.choice.cardIds.includes(cost.id));
  s.answer('card', { cardId: cost.id });
  assert.equal(s.battle.seats[0].hp, 3, '小乔可以接着选择是否发动天香');
  assert.equal(waitingChoice(s.battle)!.choice.kind, 'select-card-target');
  s.answer('pass');
  assert.equal(s.battle.seats[0].hp, 2);
  assert.ok(s.battle.seats[1].hand.some(card => card.id === fire.id));
});

test('天香弃黑桃手牌转移全部伤害，保留伤害来源但不附带原牌，伤害后按已损失体力摸牌', () => {
  const s = setup(); const cost = s.give('a', 'standard-sha', 'spade');
  s.battle.seats[2].hp = 2;
  enqueueEvents(s.battle, [{ type: 'damage', sourceId: 'b', targetId: 'a', amount: 3, nature: 'fire', label: '测试', originMaterialIds: ['origin'] }]); drain(s.battle, s.mode, registry);
  assert.equal(waitingChoice(s.battle)!.choice.kind, 'select-card-target');
  s.answer('card-target', { cardId: cost.id, playerId: 'c' });
  assert.equal(waitingChoice(s.battle)!.choice.kind, 'select-player');
  s.answer('card', { cardId: 'tianxiang-damage' });
  assert.equal(s.battle.seats[0].hp, 3);
  assert.equal(s.battle.seats[2].hp, 1);
  assert.equal(s.battle.seats[2].hand.length, 3);
  assert.equal(s.battle.impact?.sourceId, 'b');
  assert.equal(s.battle.impact?.nature, undefined, '转移后伤害为普通伤害');
  assert.ok(s.battle.discard.some(card => card.id === cost.id));
});

test('天香无来源伤害可选择失去体力并获得实际弃牌；也可放弃发动', () => {
  const s = setup(); const cost = s.give('a', 'standard-sha', 'heart');
  enqueueEvents(s.battle, [{ type: 'damage', targetId: 'a', amount: 2, label: '闪电', nature: 'thunder' }]); drain(s.battle, s.mode, registry);
  s.answer('card-target', { cardId: cost.id, playerId: 'c' });
  s.answer('card', { cardId: 'tianxiang-lose-hp' });
  assert.equal(s.battle.seats[0].hp, 3);
  assert.equal(s.battle.seats[2].hp, 3);
  assert.ok(s.battle.seats[2].hand.some(card => card.id === cost.id));
  const next = s.give('a', 'standard-sha', 'heart');
  enqueueEvents(s.battle, [{ type: 'damage', targetId: 'a', amount: 1, label: '闪电' }]); drain(s.battle, s.mode, registry);
  s.answer('pass');
  assert.equal(s.battle.seats[0].hp, 2);
  assert.ok(s.battle.seats[0].hand.some(card => card.id === next.id));
});

test('天香造成濒死时，先完成救援再计算摸牌数量', () => {
  const s = setup(); const cost = s.give('a', 'standard-sha', 'heart');
  const peach = s.give('c', 'standard-tao', 'heart');
  s.battle.seats[2].hp = 1;
  enqueueEvents(s.battle, [{ type: 'damage', sourceId: 'b', targetId: 'a', amount: 1, label: '测试' }]); drain(s.battle, s.mode, registry);
  s.answer('card-target', { cardId: cost.id, playerId: 'c' });
  s.answer('card', { cardId: 'tianxiang-damage' });
  while (waitingChoice(s.battle)?.choice.kind === 'rescue' && waitingChoice(s.battle)!.choice.playerId !== 'c') s.answer('pass');
  assert.equal(s.battle.seats[2].hand.length, 1, '救援前尚未摸牌');
  s.answer('card', { cardId: peach.id });
  assert.equal(s.battle.seats[2].hp, 1);
  assert.equal(s.battle.seats[2].hand.length, 3);
});

test('天香造成的伤害不带原伤害牌，不能触发奸雄获得原牌', () => {
  const s = setup(); const cost = s.give('a', 'standard-sha', 'heart');
  s.battle.seats[2] = createSeat({ id: 'c', nickname: 'c' }, registry.heroes.get('standard-caocao')!, 'c');
  const origin = s.give('b', 'standard-sha', 'club');
  moveCard(s.battle, origin.id, { kind: 'processing' });
  enqueueEvents(s.battle, [{ type: 'damage', sourceId: 'b', targetId: 'a', amount: 1, label: '杀', originMaterialIds: [origin.id] }]); drain(s.battle, s.mode, registry);
  s.answer('card-target', { cardId: cost.id, playerId: 'c' });
  s.answer('card', { cardId: 'tianxiang-damage' });
  assert.equal(waitingChoice(s.battle), null);
  assert.ok(s.battle.processing.some(card => card.id === origin.id));
  assert.ok(!s.battle.seats[2].hand.some(card => card.id === origin.id));
});

test('改判后的黑桃对小乔仍按红桃计算', () => {
  const s = setup();
  s.battle.seats[1] = createSeat({ id: 'b', nickname: 'b' }, registry.heroes.get('wind-zhangjiao')!, 'b');
  const replacement = s.give('b', 'standard-sha', 'spade');
  s.battle.deck[0].suit = 'club';
  enqueueEvents(s.battle, [{ type: 'judge', targetId: 'a', ruleId: 'standard-lebu' }]); drain(s.battle, s.mode, registry);
  assert.ok(waitingChoice(s.battle)!.choice.cardIds.includes(replacement.id));
  s.answer('cards', { cardIds: [replacement.id] });
  assert.ok(!s.battle.skipPhases.some(item => item.playerId === 'a' && item.phase === 'play'));
  assert.equal(s.battle.discard.find(card => card.id === replacement.id)?.suit, 'spade');
});

test('狂骨每点伤害独立选择，超出距离则不触发', () => {
  const s = setup('wind-weiyan'); s.battle.seats[0].hp = 2;
  enqueueEvents(s.battle, [{ type: 'damage', sourceId: 'a', targetId: 'b', amount: 2, label: '测试' }]); drain(s.battle, s.mode, registry);
  assert.equal(waitingChoice(s.battle)!.choice.kind, 'select-player');
  s.answer('card', { cardId: 'kuanggu-heal' });
  assert.equal(s.battle.seats[0].hp, 3);
  s.answer('card', { cardId: 'kuanggu-draw' });
  assert.equal(s.battle.seats[0].hand.length, 1);
  enqueueEvents(s.battle, [{ type: 'damage', sourceId: 'a', targetId: 'c', amount: 1, label: '测试' }]); drain(s.battle, s.mode, registry);
  assert.equal(waitingChoice(s.battle), null);
});

test('奇谋提高距离和杀次数，回合结束失效且整局只能发动一次', () => {
  const s = setup('wind-weiyan');
  const sha = registry.cards.get('standard-sha')!;
  assert.equal(cardOptions(s.battle, registry, s.battle.seats[0], sha)!.ids.includes('c'), false);
  s.act('a', { type: 'use-skill', skillId: 'wind-qimou', targetIds: [], materialIds: [] });
  s.answer('card', { cardId: 'qimou-2' });
  assert.equal(s.battle.seats[0].hp, 2);
  assert.equal(cardOptions(s.battle, registry, s.battle.seats[0], sha)!.ids.includes('c'), true);
  s.battle.usage.attack = 2;
  assert.equal(usesLeft(s.battle, registry, { playerId: 'a', definitionId: 'standard-sha', category: 'attack' }, { key: 'attack', limit: 1 }), true);
  s.battle.usage.attack = 3;
  assert.equal(usesLeft(s.battle, registry, { playerId: 'a', definitionId: 'standard-sha', category: 'attack' }, { key: 'attack', limit: 1 }), false);
  assert.equal(availableSkills(s.battle, registry, s.battle.seats[0]).some(skill => skill.owner.instance.id === 'wind-qimou'), false);
  s.act('a', { type: 'end-turn' });
  assert.equal(cardOptions(s.battle, registry, s.battle.seats[0], sha)!.ids.includes('c'), false);
  assert.equal(availableSkills(s.battle, registry, s.battle.seats[0]).some(skill => skill.owner.instance.id === 'wind-qimou'), false);
});

test('机器人能够完成天香、狂骨和奇谋的选择', () => {
  const botAct = (s: ReturnType<typeof setup>) => {
    const choice = waitingChoice(s.battle)?.choice;
    const playerId = choice?.playerId ?? s.battle.activeId;
    const view = rules.view(s.battle as unknown as Json, playerId);
    const action = activeAction(view, playerId) as Record<string, Json>;
    assert.ok(action);
    s.act(playerId, action);
    return action;
  };
  const qiao = setup(); qiao.give('a', 'standard-sha', 'heart');
  enqueueEvents(qiao.battle, [{ type: 'damage', sourceId: 'b', targetId: 'a', amount: 1, label: '测试' }]); drain(qiao.battle, qiao.mode, registry);
  assert.equal(botAct(qiao).selection, 'card-target');
  assert.equal(botAct(qiao).cardId, 'tianxiang-lose-hp');
  assert.equal(qiao.battle.seats[0].hp, 3);

  const yan = setup('wind-weiyan'); yan.battle.seats[0].hp = 3;
  enqueueEvents(yan.battle, [{ type: 'damage', sourceId: 'a', targetId: 'b', amount: 1, label: '测试' }]); drain(yan.battle, yan.mode, registry);
  assert.equal(botAct(yan).cardId, 'kuanggu-heal');
  assert.equal(yan.battle.seats[0].hp, 4);
  yan.give('a', 'standard-sha', 'heart');
  yan.battle.usage.attack = 1;
  assert.equal(botAct(yan).skillId, 'wind-qimou');
  assert.equal(botAct(yan).cardId, 'qimou-1');
  assert.equal(yan.battle.seats[0].hp, 3);
});
