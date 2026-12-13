import test from 'node:test';
import assert from 'node:assert/strict';
import type { Json } from '../packages/protocol/index.ts';
import type { Battle, BattleView, RuleEvent } from '../plugins/three-kingdoms-duel/model.ts';
import { applyAction, createBattle } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { enqueueEvents } from '../plugins/three-kingdoms-duel/engine/frames.ts';
import { drain, waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { createSeat, moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { standardPool } from '../plugins/three-kingdoms-duel/cards/standard-pool.ts';
import { heroPacks } from '../plugins/three-kingdoms-duel/content-packs.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';

const players = ['a', 'b', 'c', 'd'].map(id => ({ id, nickname: id }));
function setup(heroes: string[]) {
  const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, drawPerTurn: 0, firstPlayer: () => 'a', result: () => null, pool: standardPool,
    setup(ps: typeof players) { return ps.map((player, index) => createSeat(player, registry.heroes.get(heroes[index] ?? 'frontier-captain')!, '反贼')); } };
  const cardCounts = Object.fromEntries(standardPool.entries.map(entry => [entry.id, entry.defaultCount]));
  let battle = createBattle(mode, registry, players, { cardCounts }, 31);
  const act = (id: string, action: object) => applyAction(battle, mode, registry, id, { turn: battle.turn, ...action });
  const answer = (selection: string, extra: object = {}) => {
    const choice = waitingChoice(battle)!.choice;
    act(choice.playerId, { type: 'choose', choiceId: choice.id, selection, ...extra });
  };
  const give = (id: string, definition: string, suit?: 'heart' | 'diamond' | 'spade' | 'club') => {
    const card = battle.deck.find(item => item.definition === definition); assert.ok(card, definition);
    if (suit) card.suit = suit;
    return moveCard(battle, card.id, { kind: 'hand', playerId: id });
  };
  const run = (...events: RuleEvent[]) => { enqueueEvents(battle, events); drain(battle, mode, registry); };
  const view = (id: string) => rules.view(battle as unknown as Json, id) as unknown as BattleView;
  const restore = () => { battle = JSON.parse(JSON.stringify(battle)) as Battle; };
  return { get battle() { return battle; }, act, answer, give, run, view, restore };
}

test('陆逊、孙尚香及 2008 年标准武将的发行年份可从定义和视图读取', () => {
  const luxun = registry.heroes.get('standard-luxun')!, sun = registry.heroes.get('standard-sunshangxiang')!;
  assert.deepEqual([luxun.faction, luxun.gender, luxun.maxHp, luxun.releaseYear], ['wu', 'male', 3, 2008]);
  assert.deepEqual([sun.faction, sun.gender, sun.maxHp, sun.releaseYear], ['wu', 'female', 3, 2008]);
  assert.deepEqual(luxun.defaultSkillIds, ['standard-qianxun', 'standard-lianying']);
  assert.deepEqual(sun.defaultSkillIds, ['standard-xiaoji', 'standard-jieyin']);
  assert.deepEqual(registry.skills.get('standard-qianxun')!.types, ['锁定技']);
  assert.equal(heroPacks.find(pack => pack.id === 'standard')!.heroIds.length, 25);
  assert.ok(heroPacks.find(pack => pack.id === 'standard')!.heroIds.every(id => registry.heroes.get(id)!.releaseYear === 2008));
  assert.equal(registry.heroes.get('frontier-captain')!.releaseYear, undefined);
  const s = setup(['standard-luxun', 'frontier-captain']);
  assert.equal(s.view('a').seats[0].heroReleaseYear, 2008);
  assert.equal(s.view('a').seats[1].heroReleaseYear, undefined);
  s.battle.heroSelection = { pendingIds: ['a'], chosenIds: [] };
  const options = s.view('a').heroSelection!.options;
  assert.equal(options.find(option => option.id === 'standard-sunshangxiang')!.releaseYear, 2008);
  assert.equal(options.find(option => option.id === 'frontier-captain')!.releaseYear, undefined);
});

test('谦逊禁止实体与转化的顺手牵羊和乐不思蜀，但不影响过河拆桥', () => {
  const s = setup(['frontier-captain', 'standard-luxun', 'standard-daqiao']);
  s.give('b', 'standard-sha'); s.give('c', 'standard-shan');
  const shun = s.give('a', 'standard-shunshou'), lebu = s.give('a', 'standard-lebu'), guohe = s.give('a', 'standard-guohe');
  const cards = s.view('a').seats[0].hand;
  assert.ok(!cards.find(card => card.id === shun.id)!.targets!.ids.includes('b'));
  assert.ok(!cards.find(card => card.id === lebu.id)!.targets!.ids.includes('b'));
  assert.ok(cards.find(card => card.id === guohe.id)!.targets!.ids.includes('b'));
  assert.throws(() => s.act('a', { type: 'play-card', cardId: lebu.id, targetId: 'b' }), /目标无效/);
  const diamond = s.give('c', 'standard-sha', 'diamond');
  s.battle.activeId = 'c'; s.battle.frames = [{ kind: 'play', playerId: 'c' }];
  const guose = s.view('c').skills.find(skill => skill.id === 'standard-guose')!;
  assert.ok(guose.materialIds.includes(diamond.id));
  assert.ok(!guose.targets.ids.includes('b'));
});

test('连营在使用最后手牌后触发，恢复对局后仍能继续结算出牌', () => {
  const s = setup(['standard-luxun']); const sha = s.give('a', 'standard-sha');
  s.act('a', { type: 'play-card', cardId: sha.id, targetId: 'b' });
  assert.match(waitingChoice(s.battle)!.choice.text, /连营/);
  assert.equal(s.battle.seats[0].hand.length, 0);
  s.restore(); s.answer('accept');
  assert.equal(s.battle.seats[0].hand.length, 1);
  assert.equal(waitingChoice(s.battle)!.choice.playerId, 'b'); s.answer('pass');
  assert.equal(s.battle.seats[1].hp, 3);
  assert.ok(s.battle.discard.some(card => card.id === sha.id));
});

test('连营仅在失去手牌且手牌用尽时触发，包括打出和同时失去多张牌', () => {
  const s = setup(['frontier-captain', 'standard-luxun']);
  const sha = s.give('a', 'standard-sha'), shan = s.give('b', 'standard-shan');
  s.act('a', { type: 'play-card', cardId: sha.id, targetId: 'b' }); s.answer('card', { cardId: shan.id });
  assert.match(waitingChoice(s.battle)!.choice.text, /连营/); s.answer('accept');
  assert.equal(s.battle.seats[1].hp, 3); assert.equal(s.battle.seats[1].hand.length, 1);
  const extra = s.give('b', 'standard-sha'); const first = s.battle.seats[1].hand[0];
  s.run({ type: 'move', cardId: first.id, to: { kind: 'hand', playerId: 'a' } });
  assert.equal(waitingChoice(s.battle), null);
  s.run({ type: 'move', cardId: extra.id, to: { kind: 'discard' } });
  assert.match(waitingChoice(s.battle)!.choice.text, /连营/); s.answer('pass');
  const weapon = s.give('b', 'standard-qinggang'); moveCard(s.battle, weapon.id, { kind: 'equipment', playerId: 'b', slot: 'weapon' });
  s.run({ type: 'move', cardId: weapon.id, to: { kind: 'discard' } });
  assert.equal(waitingChoice(s.battle), null);
  const one = s.give('b', 'standard-sha'), two = s.give('b', 'standard-shan');
  s.run({ type: 'move', cardId: one.id, to: { kind: 'discard' } }, { type: 'move', cardId: two.id, to: { kind: 'discard' } });
  assert.match(waitingChoice(s.battle)!.choice.text, /连营/); s.answer('accept');
  assert.equal(s.battle.seats[1].hand.length, 1); assert.equal(waitingChoice(s.battle), null);
});

test('枭姬按同时失去的装备数量分别询问，放弃一次不影响后一次', () => {
  const s = setup(['standard-sunshangxiang']);
  const weapon = s.give('a', 'standard-qinggang'), armor = s.give('a', 'standard-bagua');
  moveCard(s.battle, weapon.id, { kind: 'equipment', playerId: 'a', slot: 'weapon' });
  moveCard(s.battle, armor.id, { kind: 'equipment', playerId: 'a', slot: 'armor' });
  s.run({ type: 'move', cardId: weapon.id, to: { kind: 'discard' } }, { type: 'move', cardId: armor.id, to: { kind: 'hand', playerId: 'b' } });
  assert.equal(s.battle.seats[0].equipment.weapon, null); assert.equal(s.battle.seats[0].equipment.armor, null);
  assert.match(waitingChoice(s.battle)!.choice.text, /枭姬/); s.restore(); s.answer('pass');
  assert.match(waitingChoice(s.battle)!.choice.text, /枭姬/); s.answer('accept');
  assert.equal(s.battle.seats[0].hand.length, 2); assert.equal(waitingChoice(s.battle), null);
  assert.ok(s.battle.seats[1].hand.some(card => card.id === armor.id));
});

test('替换装备后才触发枭姬；装备作为技能材料也属于失去装备', () => {
  const s = setup(['standard-sunshangxiang']);
  const old = s.give('a', 'standard-qinggang'), replacement = s.give('a', 'standard-qinglong');
  moveCard(s.battle, old.id, { kind: 'equipment', playerId: 'a', slot: 'weapon' });
  s.act('a', { type: 'play-card', cardId: replacement.id, targetId: 'a' });
  assert.equal(s.battle.seats[0].equipment.weapon!.id, replacement.id);
  assert.match(waitingChoice(s.battle)!.choice.text, /枭姬/); s.answer('accept');
  assert.equal(s.battle.seats[0].hand.length, 2);
  replacement.suit = 'heart';
  s.battle.seats[0].skills.push({ id: 'standard-wusheng', source: { kind: 'effect', id: 'test' } });
  s.act('a', { type: 'use-skill', skillId: 'standard-wusheng', materialIds: [replacement.id], targetId: 'b' });
  assert.match(waitingChoice(s.battle)!.choice.text, /枭姬/); s.answer('pass');
  assert.equal(waitingChoice(s.battle)!.choice.playerId, 'b'); s.answer('pass');
  assert.equal(s.battle.seats[1].hp, 3);
});

test('结姻只弃两张手牌、选择其他受伤男性，各回复一点且每阶段限一次', () => {
  const s = setup(['standard-sunshangxiang', 'standard-luxun', 'standard-daqiao']);
  s.battle.seats[0].hp = 2; s.battle.seats[1].hp = 2; s.battle.seats[2].hp = 2;
  const first = s.give('a', 'standard-sha'), second = s.give('a', 'standard-shan');
  const weapon = s.give('a', 'standard-qinggang'); moveCard(s.battle, weapon.id, { kind: 'equipment', playerId: 'a', slot: 'weapon' });
  const skill = s.view('a').skills.find(item => item.id === 'standard-jieyin')!;
  assert.deepEqual(skill.targets.ids, ['b']); assert.equal(skill.materialCount, 2); assert.ok(!skill.materialIds.includes(weapon.id));
  assert.throws(() => s.act('a', { type: 'use-skill', skillId: 'standard-jieyin', materialIds: [first.id, second.id], targetId: 'c' }));
  assert.throws(() => s.act('a', { type: 'use-skill', skillId: 'standard-jieyin', materialIds: [first.id, weapon.id], targetId: 'b' }));
  s.act('a', { type: 'use-skill', skillId: 'standard-jieyin', materialIds: [first.id, second.id], targetId: 'b' });
  assert.deepEqual(s.battle.seats.slice(0, 3).map(seat => seat.hp), [3, 3, 2]);
  assert.ok([first.id, second.id].every(id => s.battle.discard.some(card => card.id === id)));
  assert.ok(!s.view('a').skills.some(item => item.id === 'standard-jieyin'));
});
