import test from 'node:test';
import assert from 'node:assert/strict';
import type { Json } from '../packages/protocol/index.ts';
import type { BattleView, ModeDefinition, RuleEvent } from '../plugins/three-kingdoms-duel/model.ts';
import { createBattle, applyAction } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { enqueueEvents } from '../plugins/three-kingdoms-duel/engine/frames.ts';
import { drain, waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { createSeat, moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { cardPoolForPacks, validatePackOptions } from '../plugins/three-kingdoms-duel/content-packs.ts';
import { brawl } from '../plugins/three-kingdoms-duel/modes/brawl.ts';
import { identity } from '../plugins/three-kingdoms-duel/modes/identity.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import { activeAction } from '../plugins/three-kingdoms-duel/bot/active.ts';
import { attitude } from '../plugins/three-kingdoms-duel/bot/relations.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';

const players = ['a', 'b', 'c', 'd'].map(id => ({ id, nickname: id }));
function fixture() {
  const base: ModeDefinition = { ...brawl, chooseHeroes: false, openingHand: 0, firstTurnDraw: 0, drawPerTurn: 0,
    firstPlayer: () => 'a', result: () => null,
    setup: ps => ps.map(p => createSeat(p, registry.heroes.get('frontier-captain')!, '反贼')) };
  const mode = { ...base, pool: cardPoolForPacks(base, ['standard', 'extra']) };
  const counts = Object.fromEntries(mode.pool.entries.map(entry => [entry.id, entry.defaultCount]));
  const battle = createBattle(mode, registry, players, { cardCounts: counts, cardPackIds: ['standard', 'extra'] }, 17);
  const view = (id: string) => rules.view(battle as unknown as Json, id) as unknown as BattleView;
  const give = (id: string, definition: string) => {
    const card = battle.deck.find(item => item.definition === definition); assert.ok(card, definition);
    return moveCard(battle, card.id, { kind: 'hand', playerId: id });
  };
  const act = (id: string, action: Json) => applyAction(battle, mode, registry, id, action);
  const bot = (id: string) => activeAction(view(id) as unknown as Json, id) as Record<string, Json>;
  const run = (...events: RuleEvent[]) => { enqueueEvents(battle, events); drain(battle, mode, registry); };
  return { battle, mode, view, give, act, bot, run };
}

test('敌友和血量相同，出杀优先空手目标，有斩杀机会时优先残血', () => {
  const s = fixture();
  s.give('a', 'standard-sha');
  s.give('b', 'standard-shan');
  assert.deepEqual(s.bot('a').targetIds, ['d']);
  s.battle.seats[1].hp = 1;
  assert.deepEqual(s.bot('a').targetIds, ['b']);
});

test('乱斗机器人主动出杀，目标有闪时会正常响应', () => {
  const s = fixture();
  const sha = s.give('a', 'standard-sha'); const shan = s.give('b', 'standard-shan');
  s.give('d', 'standard-sha');
  const play = s.bot('a');
  assert.equal(play.type, 'play-card'); assert.equal(play.cardId, sha.id);
  assert.deepEqual(play.targetIds, ['b']);
  s.act('a', play);
  const response = s.bot('b');
  assert.equal(response.selection, 'card'); assert.equal(response.cardId, shan.id);
  s.act('b', response);
  assert.equal(s.battle.seats[1].hp, 4);
});

test('机器人可通过龙胆转换牌来响应攻击', () => {
  const s = fixture();
  const sha = s.give('a', 'standard-sha'); const material = s.give('b', 'standard-sha');
  s.battle.seats[1].skills = [{ id: 'standard-longdan', source: { kind: 'hero', id: 'standard-zhaoyun' } }];
  s.act('a', { type: 'play-card', turn: s.battle.turn, cardId: sha.id, targetIds: ['b'] });
  const response = s.bot('b');
  assert.equal(response.selection, 'conversion'); assert.equal(response.skillId, 'standard-longdan');
  assert.deepEqual(response.materialIds, [material.id]);
  s.act('b', response);
  assert.equal(s.battle.seats[1].hp, 4);
});

test('机器人可用奇袭将黑色实体牌当过河拆桥使用并完成后续选牌', () => {
  const s = fixture();
  const black = s.battle.deck.find(card => card.definition === 'standard-wuxie' && (card.suit === 'spade' || card.suit === 'club'))!;
  moveCard(s.battle, black.id, { kind: 'hand', playerId: 'a' });
  s.give('b', 'standard-shan');
  s.battle.seats[0].skills = [{ id: 'standard-qixi', source: { kind: 'hero', id: 'standard-ganning' } }];
  const action = s.bot('a');
  assert.equal(action.type, 'use-skill'); assert.equal(action.skillId, 'standard-qixi');
  assert.deepEqual(action.materialIds, [black.id]); assert.deepEqual(action.targetIds, ['b']);
  s.act('a', action);
  assert.equal(waitingChoice(s.battle)?.choice.kind, 'zone-card');
  s.act('a', s.bot('a'));
  assert.equal(s.battle.seats[1].hand.length, 0);
});

test('鬼才根据已公开判定牌与目标关系选择是否改判', () => {
  const s = fixture();
  s.battle.seats[0].skills = [{ id: 'standard-guicai', source: { kind: 'hero', id: 'standard-simayi' } }];
  const replacement = s.battle.deck.find(card => card.suit !== 'heart')!;
  moveCard(s.battle, replacement.id, { kind: 'hand', playerId: 'a' });
  const heart = s.battle.deck.findIndex(card => card.suit === 'heart');
  s.battle.deck.unshift(s.battle.deck.splice(heart, 1)[0]);
  s.run({ type: 'judge', targetId: 'b', ruleId: 'standard-lebu' });
  const context = s.view('a').choice?.own?.context;
  assert.equal(context?.judgment?.ruleId, 'standard-lebu');
  assert.equal(context?.judgment?.card.suit, 'heart');
  const action = s.bot('a');
  assert.equal(action.selection, 'card'); assert.equal(action.cardId, replacement.id);
  s.act('a', action);
  assert.ok(s.battle.skipPhases.some(phase => phase.playerId === 'b' && phase.phase === 'play'));
});

test('无懈根据效果、目标和无懈链的当前状态判断', () => {
  const s = fixture();
  const guohe = s.give('a', 'standard-guohe'); const wuxie = s.give('b', 'standard-wuxie');
  s.give('b', 'standard-shan');
  s.act('a', { type: 'play-card', turn: s.battle.turn, cardId: guohe.id, targetIds: ['b'] });
  assert.equal(waitingChoice(s.battle)?.choice.playerId, 'b');
  assert.equal(s.view('c').choice?.own, null);
  assert.deepEqual(s.view('b').choice?.own?.context?.counter, { definitionId: 'standard-guohe', negated: false });
  const answer = s.bot('b'); assert.equal(answer.cardId, wuxie.id); s.act('b', answer);
  assert.equal(s.battle.seats[1].hand.length, 1);
});

test('无懈链改变状态后机器人会反向判断并恢复对敌人的锦囊效果', () => {
  const s = fixture();
  const guohe = s.give('a', 'standard-guohe');
  const attackCounter = s.give('a', 'standard-wuxie');
  const defenseCounter = s.give('b', 'standard-wuxie');
  s.give('b', 'standard-shan');
  s.act('a', { type: 'play-card', turn: s.battle.turn, cardId: guohe.id, targetIds: ['b'] });
  assert.equal(s.bot('a').selection, 'pass'); s.act('a', s.bot('a'));
  assert.equal(s.bot('b').cardId, defenseCounter.id); s.act('b', s.bot('b'));
  assert.equal(waitingChoice(s.battle)?.choice.playerId, 'a');
  assert.equal(s.view('a').choice?.own?.context?.counter?.negated, true);
  const restore = s.bot('a'); assert.equal(restore.cardId, attackCounter.id); s.act('a', restore);
  assert.equal(waitingChoice(s.battle)?.choice.kind, 'zone-card');
  s.act('a', s.bot('a'));
  assert.equal(s.battle.seats[1].hand.length, 0);
});

test('乱斗不救对手；身份局对主公的救援与公开身份相符', () => {
  const s = fixture();
  const tao = s.give('a', 'standard-tao');
  s.battle.seats[1].hp = 1;
  s.run({ type: 'damage', sourceId: 'c', targetId: 'b', amount: 1, label: '测试伤害' });
  while (waitingChoice(s.battle)!.choice.playerId !== 'a') {
    const choice = waitingChoice(s.battle)!.choice;
    s.act(choice.playerId, { type: 'choose', turn: s.battle.turn, choiceId: choice.id, selection: 'pass' });
  }
  assert.equal(s.bot('a').selection, 'pass');
  const visible = s.view('a');
  visible.modeId = 'identity';
  visible.seats.find(seat => seat.id === 'a')!.identity = '忠臣';
  visible.seats.find(seat => seat.id === 'b')!.identity = '主公';
  const rescue = activeAction(visible as unknown as Json, 'a') as Record<string, Json>;
  assert.equal(rescue.cardId, tao.id);
});

test('身份局根据公开行动推测身份，底层未公开身份不影响视角', () => {
  const mode = identity;
  const battle = createBattle(mode, registry, players, validatePackOptions(mode, registry, { cardPackIds: ['standard'], heroPackIds: ['standard'] }), 8);
  const lord = battle.seats.find(seat => seat.identity === '主公')!;
  const other = battle.seats.find(seat => seat.id !== lord.id)!;
  const view = () => rules.view(battle as unknown as Json, lord.id) as unknown as BattleView;
  const before = attitude(view(), lord.id, other.id);
  const hidden = other.identity; other.identity = hidden === '反贼' ? '忠臣' : '反贼';
  assert.equal(attitude(view(), lord.id, other.id), before);
  other.identity = hidden;
  battle.log.push(`${other.nickname} 使用杀，目标为 ${lord.nickname}。`);
  (battle.logPlayers ??= []).push([{ playerId: other.id, start: 0, length: 1 }, { playerId: lord.id, start: 12, length: 1 }]);
  assert.ok(attitude(view(), lord.id, other.id) < before);
});

test('身份局和乱斗机器人在标准与军争牌池中能持续完成合法行动', { timeout: 30000 }, () => {
  for (const mode of [identity, brawl]) for (const seed of [3, 11, 29, 71]) {
    const options = validatePackOptions(mode, registry, { cardPackIds: ['standard', 'extra'], heroPackIds: ['standard'], debugMode: false });
    const battle = createBattle(mode, registry, players, options, seed);
    let plays = 0;
    for (let step = 0; step < 1200 && !battle.result; step++) {
      let actionTaken = false;
      for (const player of players) {
        const view = rules.view(battle as unknown as Json, player.id);
        const action = activeAction(view, player.id);
        if (!action) continue;
        if ((action as Record<string, Json>).type === 'play-card' || (action as Record<string, Json>).type === 'use-skill') plays++;
        try { applyAction(battle, mode, registry, player.id, action); }
        catch (error) { throw new Error(`${mode.id} seed ${seed} step ${step} action ${JSON.stringify(action)}: ${String(error)}`); }
        actionTaken = true; break;
      }
      assert.ok(actionTaken, `${mode.id} seed ${seed} stuck at turn ${battle.turn}`);
    }
    assert.ok(plays > 0, `${mode.id} seed ${seed} 没有主动行动`);
    assert.ok(battle.result, `${mode.id} seed ${seed} 没有结束`);
  }
});

test('不同武将组合的主动机器人能持续合法推进对局', { timeout: 30000 }, () => {
  const heroIds = [...registry.heroes.keys()].filter(id => id.startsWith('standard-'));
  for (const mode of [identity, brawl]) for (let seed = 0; seed < 18; seed++) {
    const options = validatePackOptions(mode, registry, { cardPackIds: ['standard', 'extra'], heroPackIds: ['standard'] });
    const battle = createBattle(mode, registry, players, options, seed + 200);
    while (battle.heroSelection) {
      const chooser = battle.heroSelection.pendingIds[0];
      const choices = (rules.view(battle as unknown as Json, chooser) as unknown as BattleView).heroSelection!.options;
      const preferred = heroIds[(seed * 4 + players.findIndex(player => player.id === chooser)) % heroIds.length];
      applyAction(battle, mode, registry, chooser, { type: 'choose-hero', turn: battle.turn, heroId: choices.find(hero => hero.id === preferred)?.id ?? choices[0].id });
    }
    for (let step = 0; step < 350 && !battle.result; step++) {
      let moved = false;
      for (const player of players) {
        const action = activeAction(rules.view(battle as unknown as Json, player.id), player.id);
        if (!action) continue;
        try { applyAction(battle, mode, registry, player.id, action); }
        catch (error) { throw new Error(`${mode.id} seed ${seed} step ${step} action ${JSON.stringify(action)}: ${String(error)}`); }
        moved = true; break;
      }
      assert.ok(moved, `${mode.id} seed ${seed} stuck`);
    }
    assert.ok(battle.result || battle.turn >= 10, `${mode.id} seed ${seed} did not progress beyond turn ${battle.turn}`);
  }
});
