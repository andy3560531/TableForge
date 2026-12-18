import test from 'node:test';
import assert from 'node:assert/strict';
import { createBattle, applyAction } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { createSeat, moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { standardPool } from '../plugins/three-kingdoms-duel/cards/standard-pool.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import { heroIdsForPacks } from '../plugins/three-kingdoms-duel/content-packs.ts';
import { enqueueEvents } from '../plugins/three-kingdoms-duel/engine/frames.ts';
import { drain } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';
import type { BattleView } from '../plugins/three-kingdoms-duel/model.ts';
import type { Json } from '../packages/protocol/index.ts';

const entries = [{ id: 'standard-sha', defaultCount: 2 }, { id: 'standard-shan', defaultCount: 2 }, { id: 'standard-tao', defaultCount: 2 }];
const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, drawPerTurn: 0, firstPlayer: () => 'a', result: () => null,
  pool: { ...standardPool, entries }, setup(players: Parameters<typeof duel.setup>[0]) {
    return players.map((player, index) => createSeat(player, registry.heroes.get(index ? 'frontier-captain' : 'wind-huangzhong')!, player.id));
  } };
function setup() {
  const battle = createBattle(mode, registry, ['a', 'b', 'c', 'd'].map(id => ({ id, nickname: id })),
    { cardCounts: Object.fromEntries(entries.map(entry => [entry.id, entry.defaultCount])) }, 1);
  const give = (id: string, definition: string) => moveCard(battle, battle.deck.find(card => card.definition === definition)!.id, { kind: 'hand', playerId: id });
  const act = (id: string, action: object) => applyAction(battle, mode, registry, id, { turn: battle.turn, ...action });
  const answer = (selection: string, cardId?: string) => { const choice = waitingChoice(battle)!.choice; act(choice.playerId, { type: 'choose', choiceId: choice.id, selection, ...(cardId ? { cardId } : {}) }); };
  return { battle, give, act, answer };
}

test('风包黄忠已注册，烈弓按点数扩大射程并可令杀无法响应、伤害增加', () => {
  assert.ok(heroIdsForPacks(['wind'], registry).includes('wind-huangzhong'));
  const s = setup(); const sha = s.give('a', 'standard-sha'); sha.rank = 2;
  s.give('a', 'standard-tao'); s.give('c', 'standard-shan');
  s.act('a', { type: 'play-card', cardId: sha.id, targetId: 'c' });
  assert.equal(waitingChoice(s.battle)!.choice.kind, 'trigger'); s.answer('accept');
  assert.equal(s.battle.seats[2].hp, 2);
  assert.equal(s.battle.seats[2].hand.length, 1);
});

test('烈弓可放弃，手牌条件不满足时伤害增加但目标仍可响应', () => {
  for (const accept of [true, false]) {
    const s = setup(); const sha = s.give('a', 'standard-sha'); const shan = s.give('b', 'standard-shan');
    s.act('a', { type: 'play-card', cardId: sha.id, targetId: 'b' }); s.answer(accept ? 'accept' : 'pass');
    assert.equal(waitingChoice(s.battle)!.choice.playerId, 'b'); s.answer('card', shan.id);
    assert.equal(s.battle.seats[1].hp, 4);
  }
});

test('据守摸三张并翻面，下一回合翻回正面且跳过所有阶段', () => {
  const local = { ...duel, openingHand: 0, firstTurnDraw: 0, drawPerTurn: 0, firstPlayer: () => 'a', result: () => null,
    pool: { ...standardPool, entries: [{ id: 'standard-sha', defaultCount: 10 }] },
    setup(players: Parameters<typeof duel.setup>[0]) {
      return players.map((player, index) => createSeat(player, registry.heroes.get(index ? 'frontier-captain' : 'wind-caoren')!, player.id));
    } };
  const battle = createBattle(local, registry, ['a', 'b'].map(id => ({ id, nickname: id })), { cardCounts: { 'standard-sha': 10 } }, 0);
  const act = (id: string, action: object) => applyAction(battle, local, registry, id, { turn: battle.turn, ...action });
  act('a', { type: 'end-turn' });
  const choice = waitingChoice(battle)!.choice; assert.equal(choice.kind, 'trigger');
  act('a', { type: 'choose', choiceId: choice.id, selection: 'accept' });
  assert.equal(battle.seats[0].hand.length, 3); assert.equal(battle.seats[0].faceDown, true); assert.equal(battle.activeId, 'b');
  act('b', { type: 'end-turn' });
  assert.equal(battle.seats[0].faceDown, false); assert.equal(battle.activeId, 'b');
  assert.ok(battle.history.some(item => item.type === 'turn-skipped' && item.ids?.[0] === 'a'));
  assert.ok(!battle.history.some(item => item.turn === 3 && item.type === 'turn-start'));
});

function zhangjiaoGame() {
  const local = { ...duel, openingHand: 0, firstTurnDraw: 0, drawPerTurn: 0, firstPlayer: () => 'b', result: () => null,
    pool: { ...standardPool, entries: [{ id: 'standard-sha', defaultCount: 3 }, { id: 'standard-shan', defaultCount: 3 }, { id: 'standard-zhuge', defaultCount: 1 }] },
    setup(players: Parameters<typeof duel.setup>[0]) { return players.map((player, index) => createSeat(player,
      registry.heroes.get(index === 0 ? 'wind-zhangjiao' : index === 1 ? 'standard-huatuo' : 'frontier-captain')!, index === 0 ? '主公' : '反贼')); } };
  const battle = createBattle(local, registry, ['a', 'b', 'c'].map(id => ({ id, nickname: id })),
    { cardCounts: { 'standard-sha': 3, 'standard-shan': 3, 'standard-zhuge': 1 } }, 0);
  const give = (id: string, definition: string) => moveCard(battle, battle.deck.find(card => card.definition === definition)!.id, { kind: 'hand', playerId: id });
  const act = (id: string, action: object) => applyAction(battle, local, registry, id, { turn: battle.turn, ...action });
  return { battle, local, give, act };
}

test('雷击在张角打出闪后选择其他角色，黑桃造成雷电伤害', () => {
  const s = zhangjiaoGame(); const sha = s.give('b', 'standard-sha'); const shan = s.give('a', 'standard-shan'); shan.suit = 'heart';
  s.battle.deck[0].suit = 'spade';
  s.act('b', { type: 'play-card', cardId: sha.id, targetId: 'a' });
  let choice = waitingChoice(s.battle)!.choice; s.act('a', { type: 'choose', choiceId: choice.id, selection: 'card', cardId: shan.id });
  choice = waitingChoice(s.battle)!.choice; assert.equal(choice.kind, 'select-players'); assert.ok(!choice.playerIds?.includes('a'));
  s.act('a', { type: 'choose', choiceId: choice.id, selection: 'players', playerIds: ['b'] });
  assert.equal(s.battle.seats[1].hp, 1);
  assert.equal(s.battle.history.findLast(item => item.type === 'hp-lost')?.nature, 'thunder');
});

test('鬼道可用黑色装备改判并取得原判定牌', () => {
  const s = zhangjiaoGame(); const weapon = s.give('a', 'standard-zhuge'); weapon.suit = 'club';
  moveCard(s.battle, weapon.id, { kind: 'equipment', playerId: 'a', slot: 'weapon' });
  const old = s.battle.deck[0]; old.suit = 'heart';
  enqueueEvents(s.battle, [{ type: 'judge', targetId: 'b', ruleId: 'standard-tieji', context: { targetId: 'c' } }]); drain(s.battle, s.local, registry);
  const choice = waitingChoice(s.battle)!.choice; assert.equal(choice.kind, 'discard'); assert.ok(choice.cardIds.includes(weapon.id));
  s.act('a', { type: 'choose', choiceId: choice.id, selection: 'cards', cardIds: [weapon.id] });
  assert.equal(s.battle.seats[0].equipment.weapon, null);
  assert.ok(s.battle.seats[0].hand.some(card => card.id === old.id));
  assert.ok(s.battle.discard.some(card => card.id === weapon.id));
});

test('黄天授予其他群势力角色出牌阶段一次交牌能力', () => {
  const s = zhangjiaoGame(); const shan = s.give('b', 'standard-shan'); s.give('b', 'standard-shan');
  const view = rules.view(s.battle as unknown as Json, 'b') as unknown as BattleView;
  assert.ok(view.skills.some(skill => skill.id === 'wind-huangtian'));
  s.act('b', { type: 'use-skill', skillId: 'wind-huangtian', materialIds: [shan.id], targetIds: ['a'] });
  assert.ok(s.battle.seats[0].hand.some(card => card.id === shan.id));
  assert.throws(() => s.act('b', { type: 'use-skill', skillId: 'wind-huangtian', materialIds: [s.battle.seats[1].hand[0].id], targetIds: ['a'] }));
});
