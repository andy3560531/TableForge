import test from 'node:test';
import assert from 'node:assert/strict';
import type { Json } from '../packages/protocol/index.ts';
import type { Battle, BattleView, RuleEvent } from '../plugins/three-kingdoms-duel/model.ts';
import { scoreBattle } from '../plugins/three-kingdoms-duel/settlement/scoring.ts';
import { credit } from '../plugins/three-kingdoms-duel/settlement/collector.ts';
import { applyAction, createBattle } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { createSeat, moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { enqueueEvents } from '../plugins/three-kingdoms-duel/engine/frames.ts';
import { drain, waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import { standardPool } from '../plugins/three-kingdoms-duel/cards/standard-pool.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';

const players = ['a', 'b', 'c', 'd'].map(id => ({ id, nickname: id }));
const victory = { winnerIds: ['a', 'b'], reason: 'lord' };
function setup() {
  const mode = { ...duel, id: 'identity', openingHand: 0, firstPlayer: () => 'a', result: () => null, pool: standardPool,
    setup(ps: typeof players) { return ps.map((p, i) => createSeat(p, registry.heroes.get('frontier-captain')!, ['主公','忠臣','反贼','内奸'][i])); } };
  const battle = createBattle(mode, registry, players, { cardCounts: Object.fromEntries(standardPool.entries.map(e => [e.id, e.defaultCount])) }, 1);
  const run = (...effects: RuleEvent[]) => { enqueueEvents(battle, effects); drain(battle, mode, registry); };
  const give = (playerId: string, def: string) => moveCard(battle, battle.deck.find(c => c.definition === def)!.id, { kind: 'hand', playerId });
  const act = (id: string, action: object) => applyAction(battle, mode, registry, id, { turn: battle.turn, ...action });
  const respond = (cardId?: string) => {
    const { choice } = waitingChoice(battle)!;
    act(choice.playerId, { type: 'choose', choiceId: choice.id, selection: cardId ? 'card' : 'pass', ...(cardId ? { cardId } : {}) });
  };
  const row = (id: string) => scoreBattle(battle, victory).rows.find(r => r.id === id)!;
  return { battle, run, give, act, respond, row };
}
const hit = (sourceId: string, targetId: string, amount = 1): RuleEvent => ({ type: 'damage', sourceId, targetId, amount, label: '杀' });
const view = (battle: Battle, id: string) => rules.view(battle as unknown as Json, id) as unknown as BattleView;

test('自损、重复治疗与过量伤害不会刷分，按首次伤害瓜分击败分', () => {
  const { battle, run, row, respond } = setup();
  const heal: RuleEvent = { type: 'heal', targetId: 'c', healerId: 'c', amount: 1 };
  run(hit('a','c'), { type: 'lose-hp', targetId: 'c', amount: 1 }, heal);
  assert.equal(row('c').points.healing, 0);
  run(heal, hit('a','c',2), heal, heal, hit('b','c',7));
  while (waitingChoice(battle)) respond();
  assert.equal(row('a').stats.damage, 3);
  assert.equal(row('a').stats.effective, 1);
  assert.equal(row('c').points.healing, 14);
  assert.equal(row('b').stats.effective, 2);
  assert.equal(row('a').points.defeat, 19);
  assert.equal(row('b').points.defeat, 51);
  assert.equal(row('b').stats.kills, 1);
  assert.equal(row('a').stats.assists, 1);
  assert.equal(view(battle,'a').settlement, undefined);
  battle.result = victory;
  const report = view(battle,'a').settlement;
  assert.deepEqual(report, view(JSON.parse(JSON.stringify(battle)), 'c').settlement);
  assert.equal(JSON.stringify(report).includes('card-'), false);
});

test('救援由实际出桃者获得，反复濒死不重复得分，友伤扣分且不提供治疗额度', () => {
  const { battle, run, row, give, respond } = setup();
  for (const source of ['c', 'c', 'a']) {
    const peach = give('a','standard-tao');
    run(hit(source,'b',battle.seats[1].hp));
    while (waitingChoice(battle)) respond(waitingChoice(battle)!.choice.playerId === 'a' ? peach.id : undefined);
    assert.equal(battle.seats[1].hp, 1);
  }
  assert.equal(row('a').stats.healing, 3);
  assert.equal(row('a').stats.rescues, 1);
  assert.equal(row('a').points.healing, 68);
  assert.equal(row('a').deduction, 15);
  assert.equal(row('a').total, 50 + 68 - 15);
  assert.equal(row('c').stats.effective, 4);
});

test('赠牌实际打出后计分，响应防御与无懈保护分离，取消的拆牌不计控制', () => {
  const { battle, give, act, run, respond, row } = setup();
  battle.seats[0].skills.push({ id: 'standard-rende', source: { kind: 'hero', id: 'standard-liubei' } });
  const shan = give('a','standard-shan');
  act('a', { type: 'use-skill', skillId: 'standard-rende', materialIds: [shan.id], targetId: 'b' });
  assert.equal(row('a').points.support, 0);
  run({ type: 'attack', sourceId: 'c', targetId: 'b', label: '杀', amount: 1 });
  respond(shan.id);
  assert.equal(row('a').points.support, 14);
  assert.equal(row('b').points.defense, 14);
  const counter = give('a','standard-wuxie');
  give('b','standard-sha');
  run({ type: 'card-target', sourceId: 'c', targetId: 'b', card: { definitionId: 'standard-guohe', materialIds: [] } });
  respond(counter.id);
  assert.equal(row('a').points.support, 41);
  assert.equal(row('c').points.control, 0);
  run({ type: 'card-target', sourceId: 'c', targetId: 'b', card: { definitionId: 'standard-guohe', materialIds: [] } });
  respond(waitingChoice(battle)!.choice.cardIds[0]);
  assert.equal(row('c').points.control, 14);
});

test('延时锦囊归属原使用者，实际跳过阶段才计分', () => {
  const { battle, give, act, row } = setup();
  const trick = give('a', 'standard-lebu');
  act('a', { type: 'play-card', cardId: trick.id, targetId: 'c' });
  assert.equal(row('a').points.control, 0);
  act('a', { type: 'end-turn' });
  battle.deck[0].suit = 'spade';
  act('b', { type: 'end-turn' });
  assert.equal(row('a').points.control, 41);
  assert.equal(row('a').stats.skips, 1);
});

test('身份局按实体牌去重并限制单一对象刷分，内奸独立，平分并列', () => {
  const { battle, row } = setup();
  for (let i = 0; i < 12; i++) {
    credit(battle, { kind: 'gift', actor: 'a', target: 'b', card: 'same' });
    credit(battle, { kind: 'disarm', actor: 'a', target: 'd', card: 'armor' });
    credit(battle, { kind: 'dodge', actor: 'c', target: 'a', amount: 1 });
  }
  assert.equal(row('a').points.support, 14);
  assert.equal(row('a').points.control, 27);
  assert.equal(row('a').points.defense, 27);
  for (let i = 0; i < 6; i++) {
    credit(battle, { kind: 'assist', actor: 'a', target: 'b' });
    credit(battle, { kind: 'strip', actor: 'a', target: 'd', card: String(i) });
  }
  assert.equal(row('a').points.support, 68);
  assert.equal(row('a').points.control, 41);
  assert.equal(row('d').limits.control, 205);
  assert.equal(row('c').rank, row('d').rank);
  assert.ok(row('a').awards.includes('盖世无双'));
});

test('所有模式含内奸的贡献上限均为 950，胜利额外加 50，只有胜利奖励不能拿 MVP', () => {
  for (const modeId of ['duel', 'identity', 'brawl']) {
    const { battle } = setup();
    battle.modeId = modeId;
    if (modeId === 'duel') battle.seats = battle.seats.slice(0, 2);
    const rows = scoreBattle(battle, { winnerIds: ['a'], reason: 'test' }).rows;
    for (const row of rows) {
      assert.equal(row.limits.outcome, 50);
      assert.equal(Object.values(row.limits).reduce((a, b) => a + b, 0), 1000);
      assert.equal(row.total, row.id === 'a' ? 50 : 0);
      assert.equal(row.awards.length, 0);
    }
  }
});

test('一对一各项封顶时胜方恰得 1000 分，同样的贡献在平局得 950 分', () => {
  const battle = createBattle(duel, registry, players.slice(0,2), { cardCounts: { strike: 8 } }, 0);
  battle.seats[0].maxHp = 6;
  credit(battle, { kind: 'loss', actor: 'b', target: 'a', before: 6, after: 1 });
  credit(battle, { kind: 'heal', actor: 'a', target: 'a', before: 1, after: 6 });
  for (let i = 0; i < 4; i++) {
    battle.journal!.round++;
    credit(battle, { kind: i < 2 ? 'dodge' : 'block', actor: 'b', target: 'a', amount: 2 });
    credit(battle, { kind: 'skip', actor: 'a', target: 'b', phase: 'play', card: String(i) });
  }
  credit(battle, { kind: 'loss', actor: 'a', target: 'b', before: battle.seats[1].maxHp, after: 0 });
  credit(battle, { kind: 'death', actor: 'a', target: 'b' });
  const winner = scoreBattle(battle, { winnerIds: ['a'], reason: 'elimination' }).rows[0];
  assert.deepEqual(winner.points, winner.limits);
  assert.equal(winner.total, 1000);
  assert.equal(scoreBattle(battle, { winnerIds: [], reason: 'draw' }).rows[0].total, 950);
});

test('胜方每人只加 50 分，败方可凭贡献获得第一名和 MVP', () => {
  const { run, row } = setup();
  run(hit('c', 'a', 2));
  assert.equal(row('a').points.outcome, 50);
  assert.equal(row('a').total, 77);
  assert.equal(row('b').total, 50);
  assert.equal(row('c').points.outcome, 0);
  assert.equal(row('c').total, 109);
  assert.equal(row('c').rank, 1);
  assert.ok(row('c').awards.includes('盖世无双'));
  assert.equal(row('d').limits.outcome, 50);
});

test('一对一自然结算按对方体力折算，乱斗同身份仍为敌人，无贡献不拿生存分', () => {
  const battle = createBattle(duel, registry, players.slice(0,2), { cardCounts: { strike: 8 } }, 0);
  enqueueEvents(battle, [hit('a','b',5)]);
  drain(battle, duel, registry);
  const winner = view(battle,'a').settlement!.rows[0];
  assert.equal(winner.points.damage, 435);
  assert.equal(winner.points.outcome, 50);
  assert.equal(winner.total, 560);
  const s = setup();
  s.battle.modeId = 'brawl';
  for (const seat of s.battle.seats) seat.identity = '反贼';
  s.run(hit('a','c'));
  assert.equal(s.row('a').points.outcome, 50);
  assert.equal(s.row('a').points.damage, 54);
  assert.equal(s.row('a').points.survival, 70);
  assert.equal(s.row('b').points.survival, 0);
  const draw = scoreBattle(s.battle, { winnerIds: [], reason: 'draw' });
  assert.ok(draw.rows.every(r => r.points.outcome === 0));
  assert.equal(draw.rows.find(r => r.id === 'a')!.total, s.row('a').total - 50);
});
