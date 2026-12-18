import test from 'node:test';
import assert from 'node:assert/strict';
import { createBattle, applyAction } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { createSeat, moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { standardPool } from '../plugins/three-kingdoms-duel/cards/standard-pool.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import { heroIdsForPacks } from '../plugins/three-kingdoms-duel/content-packs.ts';
import { activeAction } from '../plugins/three-kingdoms-duel/bot/active.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';
import type { ModeDefinition } from '../plugins/three-kingdoms-duel/model.ts';
import type { Json } from '../packages/protocol/index.ts';

const counts = { 'standard-sha': 12, 'standard-shan': 3, 'standard-tao': 3, 'standard-zhuge': 2, 'standard-renwang': 1 };
function setup(thirdHero = 'frontier-captain') {
  const entries = Object.entries(counts).map(([id, defaultCount]) => ({ id, defaultCount }));
  const mode: ModeDefinition = { ...duel, openingHand: 0, firstTurnDraw: 2, drawPerTurn: 0,
    firstPlayer: () => 'a', result: () => null, discard: { kind: 'hand-limit', limit: seat => Math.max(0, seat.hp) },
    pool: { ...standardPool, entries }, setup(players) {
      return players.map((player, index) => createSeat(player, registry.heroes.get(index === 0 ? 'wind-xiahouyuan' : index === 2 ? thirdHero : 'frontier-captain')!, player.id));
    } };
  const battle = createBattle(mode, registry, ['a', 'b', 'c', 'd'].map(id => ({ id, nickname: id })), { cardCounts: counts }, 1);
  const act = (id: string, action: object) => applyAction(battle, mode, registry, id, { turn: battle.turn, ...action });
  const give = (id: string, definition: keyof typeof counts) => moveCard(battle, battle.deck.find(card => card.definition === definition)!.id, { kind: 'hand', playerId: id });
  const answer = (selection: string, data: object = {}) => {
    const choice = waitingChoice(battle)!.choice;
    act(choice.playerId, { type: 'choose', choiceId: choice.id, selection, ...data });
  };
  const passResponse = () => { if (waitingChoice(battle)?.choice.kind === 'respond') answer('pass'); };
  return { battle, mode, act, give, answer, passResponse };
}

test('风包注册夏侯渊及新版神速', () => {
  const hero = registry.heroes.get('wind-xiahouyuan')!;
  assert.ok(heroIdsForPacks(['wind'], registry).includes(hero.id));
  assert.equal(hero.faction, 'wei'); assert.equal(hero.gender, 'male'); assert.equal(hero.maxHp, 4);
  assert.deepEqual(hero.defaultSkillIds, ['wind-shensu']);
  assert.equal(registry.skills.get('wind-shensu')?.hooks?.length, 3);
});

test('神速一跳过判定和摸牌，对远距离角色使用无实体杀，且不占出杀次数', () => {
  const s = setup();
  const choice = waitingChoice(s.battle)!.choice;
  assert.equal(choice.kind, 'select-players');
  assert.ok(choice.playerIds?.includes('c'), '可选择距离为二的角色');
  s.answer('players', { playerIds: ['c'] }); s.passResponse();
  assert.equal(s.battle.seats[2].hp, 3);
  assert.equal(s.battle.seats[0].hand.length, 0, '摸牌阶段被跳过');
  assert.equal(s.battle.phase, 'play');
  assert.ok(s.battle.history.some(entry => entry.type === 'phase-skipped' && entry.ids?.includes('draw')));
  const played = s.battle.history.findLast(entry => entry.type === 'played')!;
  assert.deepEqual(played.cardIds, []);
  assert.deepEqual(played.ids, ['a', 'c']);
  assert.equal(s.battle.usage.attack ?? 0, 0);
  assert.equal(s.battle.shaUseCount ?? 0, 0);
});

test('神速二弃置已装备的装备，跳过出牌；虚拟杀可被闪响应', () => {
  const s = setup();
  const weapon = s.give('a', 'standard-zhuge');
  const other = s.give('a', 'standard-sha');
  moveCard(s.battle, weapon.id, { kind: 'equipment', playerId: 'a', slot: 'weapon' });
  const shan = s.give('c', 'standard-shan');
  s.answer('pass');
  const choice = waitingChoice(s.battle)!.choice;
  assert.equal(choice.kind, 'select-card-target');
  assert.ok(choice.cardIds.includes(weapon.id)); assert.ok(!choice.cardIds.includes(other.id));
  assert.ok(choice.cardTargets?.[weapon.id].includes('c'));
  s.answer('card-target', { cardId: weapon.id, playerId: 'c' });
  assert.equal(s.battle.seats[0].equipment.weapon, null);
  assert.ok(s.battle.discard.some(card => card.id === weapon.id));
  assert.equal(waitingChoice(s.battle)!.choice.playerId, 'c');
  s.answer('card', { cardId: shan.id });
  assert.equal(s.battle.seats[2].hp, 4);
  assert.equal(waitingChoice(s.battle)!.choice.kind, 'select-players', '出牌阶段跳过后进入弃牌阶段');
  assert.deepEqual(s.battle.history.findLast(entry => entry.type === 'played')?.cardIds, []);
});

test('神速二可以弃手里的装备，其虚拟杀不能让奸雄获得弃置的装备', () => {
  const s = setup();
  s.battle.seats[2] = createSeat({ id: 'c', nickname: 'c' }, registry.heroes.get('standard-caocao')!, 'c');
  const equipment = s.give('a', 'standard-renwang');
  s.answer('pass');
  const choice = waitingChoice(s.battle)!.choice;
  assert.ok(choice.cardTargets?.[equipment.id].includes('c'));
  s.answer('card-target', { cardId: equipment.id, playerId: 'c' }); s.passResponse();
  assert.equal(s.battle.seats[2].hp, 3);
  assert.ok(s.battle.discard.some(card => card.id === equipment.id));
  assert.ok(!s.battle.seats[2].hand.some(card => card.id === equipment.id));
  assert.notEqual(waitingChoice(s.battle)?.choice.kind, 'trigger');
});

test('神速三跳过弃牌并翻面，下一次轮到自己时跳过回合', () => {
  const s = setup(); s.answer('pass');
  if (waitingChoice(s.battle)?.choice.kind === 'select-card-target') s.answer('pass');
  for (let i = 0; i < 5; i++) s.give('a', 'standard-sha');
  const before = s.battle.seats[0].hand.length;
  s.act('a', { type: 'end-turn' });
  assert.equal(waitingChoice(s.battle)!.choice.kind, 'select-players');
  s.answer('players', { playerIds: ['c'] }); s.passResponse();
  assert.equal(s.battle.seats[0].hand.length, before);
  assert.equal(s.battle.seats[0].faceDown, true);
  assert.equal(s.battle.activeId, 'b');
  for (const id of ['b', 'c', 'd']) s.act(id, { type: 'end-turn' });
  assert.equal(!!s.battle.seats[0].faceDown, false);
  assert.equal(s.battle.activeId, 'b');
  assert.ok(s.battle.history.some(entry => entry.type === 'turn-skipped' && entry.ids?.[0] === 'a'));
});

test('神速三个时机可以在同一回合分别发动', () => {
  const s = setup(); const weapon = s.give('a', 'standard-zhuge');
  s.answer('players', { playerIds: ['c'] }); s.passResponse();
  assert.equal(waitingChoice(s.battle)!.choice.kind, 'select-card-target');
  s.answer('card-target', { cardId: weapon.id, playerId: 'd' }); s.passResponse();
  assert.equal(waitingChoice(s.battle)!.choice.kind, 'select-players');
  s.answer('players', { playerIds: ['b'] }); s.passResponse();
  assert.deepEqual(s.battle.seats.slice(1).map(seat => seat.hp), [3, 3, 3]);
  assert.equal(s.battle.seats[0].faceDown, true);
  assert.ok(s.battle.discard.some(card => card.id === weapon.id));
  assert.equal(s.battle.history.filter(entry => entry.type === 'played' && entry.cardIds?.length === 0).length, 3);
  assert.equal(s.battle.usage.attack ?? 0, 0);
});

test('神速三在本回合已使用过杀之后仍可发动，不增加杀的次数', () => {
  const s = setup(); const sha = s.give('a', 'standard-sha');
  s.answer('pass');
  if (waitingChoice(s.battle)?.choice.kind === 'select-card-target') s.answer('pass');
  s.act('a', { type: 'play-card', cardId: sha.id, targetId: 'b' }); s.passResponse();
  assert.equal(s.battle.usage.attack, 1);
  assert.equal(s.battle.shaUseCount, 1);
  s.act('a', { type: 'end-turn' });
  assert.ok(waitingChoice(s.battle)!.choice.playerIds?.includes('c'));
  s.answer('players', { playerIds: ['c'] }); s.passResponse();
  assert.equal(s.battle.seats[2].hp, 3);
  assert.equal(s.battle.shaUseCount, 1);
});

test('神速不会绕过空城等杀的目标限制，三个时机均可放弃', () => {
  const s = setup('standard-zhugeliang');
  assert.ok(!waitingChoice(s.battle)!.choice.playerIds?.includes('c'));
  const weapon = s.give('a', 'standard-zhuge');
  s.answer('pass');
  assert.equal(s.battle.seats[0].hand.length, 3, '判定与摸牌正常结算');
  assert.ok(!waitingChoice(s.battle)!.choice.cardTargets?.[weapon.id].includes('c'));
  s.answer('pass');
  assert.equal(s.battle.phase, 'play');
  s.act('a', { type: 'end-turn' });
  assert.ok(!waitingChoice(s.battle)!.choice.playerIds?.includes('c'));
  s.answer('pass');
  assert.equal(!!s.battle.seats[0].faceDown, false);
  assert.equal(s.battle.activeId, 'b');
});

test('机器人能识别神速时机并完成目标选择', () => {
  const s = setup();
  for (let i = 0; i < 3; i++) s.give('a', 'standard-sha');
  const view = rules.view(s.battle as unknown as Json, 'a');
  const action = activeAction(view, 'a') as Record<string, Json>;
  assert.equal(action.selection, 'players');
  s.act('a', action); s.passResponse();
  assert.equal(s.battle.history.findLast(entry => entry.type === 'played')?.cardIds?.length, 0);
});
