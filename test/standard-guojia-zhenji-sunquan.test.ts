import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import type { Json } from '../packages/protocol/index.ts';
import type { BattleView } from '../plugins/three-kingdoms-duel/model.ts';
import { createBattle, applyAction } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { enqueueEvents } from '../plugins/three-kingdoms-duel/engine/frames.ts';
import { drain, waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { advanceJudgmentStage, pendingJudgmentStage } from '../plugins/three-kingdoms-duel/engine/judgment-presentation.ts';
import { createSeat, moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { passiveAction } from '../plugins/three-kingdoms-duel/bot/passive.ts';
import { createPrivateDistributionPicker } from '../plugins/three-kingdoms-duel/private-distribution.ts';
import { standardPool } from '../plugins/three-kingdoms-duel/cards/standard-pool.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';

const players = ['a', 'b', 'c', 'd'].map(id => ({ id, nickname: id }));
function setup(heroes: string[]) {
  const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, firstPlayer: () => 'a', result: () => null, pool: standardPool,
    setup(ps: typeof players) { return ps.map((p, i) => createSeat(p, registry.heroes.get(heroes[i] ?? 'frontier-captain')!, p.id === 'a' ? '主公' : '反贼')); } };
  const cardCounts = Object.fromEntries(standardPool.entries.map(entry => [entry.id, entry.defaultCount]));
  const battle = createBattle(mode, registry, players, { cardCounts }, 31);
  const act = (id: string, action: object) => applyAction(battle, mode, registry, id, { turn: battle.turn, ...action });
  const answer = (selection: string, extra: object = {}) => { const choice = waitingChoice(battle)!.choice; act(choice.playerId, { type: 'choose', choiceId: choice.id, selection, ...extra }); };
  const give = (id: string, definition: string, suit?: 'heart' | 'diamond' | 'spade' | 'club') => {
    const card = battle.deck.find(item => item.definition === definition)!; assert.ok(card, definition);
    if (suit) card.suit = suit;
    return moveCard(battle, card.id, { kind: 'hand', playerId: id });
  };
  const run = (event: Parameters<typeof enqueueEvents>[1][number]) => { enqueueEvents(battle, [event]); drain(battle, mode, registry); };
  const view = (id: string) => rules.view(battle as unknown as Json, id) as unknown as BattleView;
  return { battle, mode, act, answer, give, run, view };
}

test('郭嘉、甄姬、孙权及其标准技能已注册', () => {
  for (const [id, faction, gender, hp, skills] of [
    ['guojia', 'wei', 'male', 3, ['tiandu', 'yiji']],
    ['zhenji', 'wei', 'female', 3, ['luoshen', 'qingguo']],
    ['sunquan', 'wu', 'male', 4, ['zhiheng', 'jiuyuan']],
  ] as const) {
    const hero = registry.heroes.get('standard-' + id)!;
    assert.equal(hero.faction, faction); assert.equal(hero.gender, gender); assert.equal(hero.maxHp, hp);
    assert.deepEqual(hero.defaultSkillIds, skills.map(skill => 'standard-' + skill));
    for (const skill of skills) assert.ok(registry.skills.has('standard-' + skill));
  }
});

test('天妒获得最终判定牌，鬼才替换后不会获得原判定牌', () => {
  const { battle, answer, give, run } = setup(['frontier-captain', 'standard-guojia', 'standard-simayi']);
  const replacement = give('c', 'standard-tao', 'club');
  const original = battle.deck[0];
  run({ type: 'judge', targetId: 'b', ruleId: 'standard-tieji' });
  assert.equal(waitingChoice(battle)!.choice.playerId, 'c'); answer('card', { cardId: replacement.id });
  assert.equal(waitingChoice(battle)!.choice.playerId, 'b'); answer('accept');
  assert.ok(battle.seats[1].hand.some(card => card.id === replacement.id));
  assert.ok(battle.discard.some(card => card.id === original.id));
  assert.ok(!battle.discard.some(card => card.id === replacement.id));
});

test('天妒在闪电伤害之前获得判定牌，可用得到的桃救援自己', () => {
  const s = setup(['frontier-captain', 'standard-guojia']);
  const index = s.battle.deck.findIndex(card => card.definition === 'standard-tao');
  const [peach] = s.battle.deck.splice(index, 1); peach.suit = 'spade'; peach.rank = 2; s.battle.deck.unshift(peach);
  s.run({ type: 'judge', targetId: 'b', ruleId: 'standard-shandian' });
  assert.equal(waitingChoice(s.battle)!.choice.kind, 'trigger'); assert.equal(s.battle.seats[1].hp, 3);
  s.answer('accept');
  assert.equal(s.battle.seats[1].hp, 0); assert.equal(waitingChoice(s.battle)!.choice.kind, 'rescue');
  assert.ok(waitingChoice(s.battle)!.choice.cardIds.includes(peach.id)); s.answer('card', { cardId: peach.id });
  assert.equal(s.battle.seats[1].hp, 1); assert.equal(s.battle.seats[1].eliminated, false);
});

test('遗计对每点伤害独立询问，私密分配并验证所有目标和牌', () => {
  const s = setup(['frontier-captain', 'standard-guojia']);
  const deckBefore = s.battle.deck.length;
  const [first, second] = s.battle.deck.slice(0, 2).map(card => card.id);
  s.run({ type: 'damage', sourceId: 'a', targetId: 'b', amount: 2, label: '伤害' });
  assert.equal(waitingChoice(s.battle)!.choice.kind, 'trigger'); s.answer('accept');
  const choice = waitingChoice(s.battle)!.choice;
  assert.equal(choice.kind, 'distribute-private'); assert.equal(s.battle.deck.length, deckBefore - 2);
  assert.deepEqual(s.view('b').distributionCards?.map(card => card.id), [first, second]);
  for (const id of ['a', 'c', 'd']) {
    const v = s.view(id); assert.equal(v.distributionCards, undefined); assert.equal(v.choice?.own, null);
    assert.ok(!JSON.stringify(v).includes(first)); assert.ok(!JSON.stringify(v).includes(second));
  }
  assert.deepEqual(JSON.parse(JSON.stringify(s.battle)).privatePiles[choice.eventId].cards.map((card: { id: string }) => card.id), [first, second]);
  for (const assignments of [
    [{ cardId: first, playerId: 'b' }],
    [{ cardId: first, playerId: 'b' }, { cardId: first, playerId: 'c' }],
    [{ cardId: first, playerId: 'b' }, { cardId: second, playerId: 'nobody' }],
  ]) assert.throws(() => s.act('b', { type: 'choose', choiceId: choice.id, selection: 'distribution', assignments }));
  assert.throws(() => s.act('a', { type: 'choose', choiceId: choice.id, selection: 'distribution', assignments: [{ cardId: first, playerId: 'a' }, { cardId: second, playerId: 'a' }] }));
  s.answer('distribution', { assignments: [{ cardId: first, playerId: 'b' }, { cardId: second, playerId: 'c' }] });
  assert.ok(s.battle.seats[1].hand.some(card => card.id === first)); assert.ok(s.battle.seats[2].hand.some(card => card.id === second));
  assert.ok(!JSON.stringify(s.view('d')).includes(first)); assert.ok(!JSON.stringify(s.view('d')).includes(second));
  assert.equal(waitingChoice(s.battle)!.choice.kind, 'trigger'); s.answer('pass');
  assert.equal(waitingChoice(s.battle), null);
  assert.equal(Object.keys(s.battle.privatePiles ?? {}).length, 0);
});

test('遗计首次放弃后仍可发动第二次；被动机器人能完成必选分配', () => {
  const s = setup(['frontier-captain', 'standard-guojia']);
  s.run({ type: 'damage', targetId: 'b', amount: 2, label: '伤害' }); s.answer('pass');
  assert.equal(waitingChoice(s.battle)!.choice.kind, 'trigger'); s.answer('accept');
  const choice = waitingChoice(s.battle)!.choice;
  const action = passiveAction(s.view('b') as unknown as Json, 'b') as Record<string, Json>;
  assert.equal(action.selection, 'distribution'); assert.equal((action.assignments as Json[]).length, 2);
  s.act('b', action); assert.equal(waitingChoice(s.battle), null);
  assert.ok(choice.cardIds.every(id => s.battle.seats[1].hand.some(card => card.id === id)));
});

test('洛神连续获得黑色判定牌，红色判定后停止；每次可选择停止', () => {
  const s = setup(['frontier-captain', 'standard-zhenji']);
  const [black1, black2, red] = s.battle.deck.slice(0, 3);
  black1.suit = 'spade'; black2.suit = 'club'; red.suit = 'heart';
  s.run({ type: 'phase', playerId: 'b', phase: 'prepare' }); s.answer('accept');
  assert.ok(s.battle.seats[1].hand.some(card => card.id === black1.id)); s.answer('accept');
  assert.ok(s.battle.seats[1].hand.some(card => card.id === black2.id)); s.answer('accept');
  assert.equal(waitingChoice(s.battle), null); assert.ok(s.battle.discard.some(card => card.id === red.id));
  const stopped = setup(['frontier-captain', 'standard-zhenji']); stopped.battle.deck[0].suit = 'club';
  stopped.run({ type: 'phase', playerId: 'b', phase: 'prepare' }); stopped.answer('accept'); stopped.answer('pass');
  assert.equal(waitingChoice(stopped.battle), null); assert.equal(stopped.battle.seats[1].hand.length, 1);
});

test('鬼才能改变洛神判定结果并决定是否继续', () => {
  const s = setup(['frontier-captain', 'standard-zhenji', 'standard-simayi']);
  const replacement = s.give('c', 'standard-tao', 'club'); s.battle.deck[0].suit = 'heart';
  s.run({ type: 'phase', playerId: 'b', phase: 'prepare' }); s.answer('accept');
  assert.equal(waitingChoice(s.battle)!.choice.playerId, 'c'); s.answer('card', { cardId: replacement.id });
  assert.ok(s.battle.seats[1].hand.some(card => card.id === replacement.id));
  assert.equal(waitingChoice(s.battle)!.choice.playerId, 'b'); s.answer('pass');
});

test('洛神连续判定能依次完成动画，不会留下旧判定或处理区卡牌', () => {
  const s = setup(['frontier-captain', 'standard-zhenji']);
  s.battle.judgmentPresentationEnabled = true;
  const [black, red] = s.battle.deck.slice(0, 2); black.suit = 'club'; red.suit = 'diamond';
  const tick = () => {
    const pending = pendingJudgmentStage(s.battle); assert.ok(pending);
    advanceJudgmentStage(s.battle, pending.key); drain(s.battle, s.mode, registry);
  };
  s.run({ type: 'phase', playerId: 'b', phase: 'prepare' }); s.answer('accept');
  assert.equal(s.battle.judgmentPresentation?.stage, 'reveal'); tick();
  assert.ok(s.battle.seats[1].hand.some(card => card.id === black.id)); s.answer('accept');
  assert.equal(s.battle.judgmentPresentation?.stage, 'reveal'); tick();
  while (pendingJudgmentStage(s.battle)) tick();
  assert.equal(s.battle.judgmentPresentation, null);
  assert.equal(s.battle.judgmentPresentationStack, undefined);
  assert.ok(s.battle.discard.some(card => card.id === red.id));
  assert.equal(s.battle.processing.length, 0); assert.equal(waitingChoice(s.battle), null);
});

test('倾国只能将黑色手牌当闪响应，不能用红牌或装备区的牌', () => {
  const s = setup(['frontier-captain', 'standard-zhenji']);
  const black = s.give('b', 'standard-tao', 'club'); const red = s.give('b', 'standard-tao', 'heart');
  const weapon = s.give('b', 'standard-qinggang', 'spade'); moveCard(s.battle, weapon.id, { kind: 'equipment', playerId: 'b', slot: 'weapon' });
  s.run({ type: 'attack', sourceId: 'a', targetId: 'b', amount: 1, label: '杀' });
  const choice = waitingChoice(s.battle)!.choice;
  const option = choice.conversions!.find(item => item.skillId === 'standard-qingguo')!;
  assert.ok(option.materialIds.includes(black.id)); assert.ok(!option.materialIds.includes(red.id)); assert.ok(!option.materialIds.includes(weapon.id));
  assert.throws(() => s.answer('conversion', { skillId: option.skillId, materialIds: [red.id] }));
  s.answer('conversion', { skillId: option.skillId, materialIds: [black.id] });
  assert.equal(s.battle.seats[1].hp, 3); assert.ok(s.battle.discard.some(card => card.id === black.id));
});

test('制衡可同时弃置手牌和装备，摸等量牌且每回合限一次', () => {
  const s = setup(['standard-sunquan']);
  const hand = s.give('a', 'standard-sha'); const weapon = s.give('a', 'standard-qinggang');
  moveCard(s.battle, weapon.id, { kind: 'equipment', playerId: 'a', slot: 'weapon' });
  s.act('a', { type: 'use-skill', skillId: 'standard-zhiheng', materialIds: [hand.id, weapon.id] });
  assert.equal(s.battle.seats[0].hand.length, 2); assert.equal(s.battle.seats[0].equipment.weapon, null);
  assert.ok([hand.id, weapon.id].every(id => s.battle.discard.some(card => card.id === id)));
  const moved = s.battle.history.filter(entry => entry.type === 'card-moved' && entry.skillCause?.skillId === 'standard-zhiheng');
  assert.deepEqual(moved.map(entry => entry.cardMove?.from.kind), ['hand', 'equipment']);
  assert.throws(() => s.act('a', { type: 'use-skill', skillId: 'standard-zhiheng', materialIds: [s.battle.seats[0].hand[0].id] }));
});

test('救援只增强其他吴势力角色对主公的濒死桃', () => {
  for (const [helper, lord, expected] of [['standard-zhouyu', true, 1], ['standard-caocao', true, 0], ['standard-zhouyu', false, 0]] as const) {
    const s = setup(['standard-sunquan', helper]);
    if (!lord) s.battle.seats[0].identity = '反贼';
    const peach = s.give('b', 'standard-tao'); s.battle.seats[0].hp = 1;
    s.run({ type: 'damage', targetId: 'a', amount: 2, label: '伤害' });
    assert.equal(waitingChoice(s.battle)!.choice.playerId, 'a'); s.answer('pass');
    assert.equal(waitingChoice(s.battle)!.choice.playerId, 'b'); s.answer('card', { cardId: peach.id });
    assert.equal(s.battle.seats[0].hp, expected);
    assert.equal(s.battle.history.some(entry => entry.type === 'skill-triggered' && entry.ids?.includes('standard-jiuyuan')), expected === 1);
  }
});

test('私密分配界面保留选择并在禁用时禁止提交', () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  const previous = globalThis.document; Object.assign(globalThis, { document: dom.window.document });
  try {
    const cards = [{ id: 'one', label: '杀', definitionId: 'standard-sha', description: '', category: 'attack' as const },
      { id: 'two', label: '闪', definitionId: 'standard-shan', description: '', category: 'response' as const }];
    const draft = { choiceId: 'choice', assignments: { one: 'a', two: 'a' } };
    let result: { cardId: string; playerId: string }[] | undefined;
    const picker = createPrivateDistributionPicker(cards, players, draft, (face, card) => { face.textContent = card.label; }, value => { result = value; });
    const select = picker.element.querySelectorAll('select')[1]; select.value = 'b'; select.dispatchEvent(new dom.window.Event('change'));
    picker.setDisabled(true); picker.element.querySelector('button')!.click(); assert.equal(result, undefined);
    picker.setDisabled(false); picker.element.querySelector('button')!.click();
    assert.deepEqual(result, [{ cardId: 'one', playerId: 'a' }, { cardId: 'two', playerId: 'b' }]);
    assert.equal(draft.assignments.two, 'b');
  } finally { Object.assign(globalThis, { document: previous }); dom.window.close(); }
});
