import assert from 'node:assert/strict';
import test from 'node:test';
import type { Json } from '@tableforge/protocol';
import type { Battle, BattleView, ModeDefinition, Registry, SkillDefinition } from '../plugins/three-kingdoms-duel/model.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';
import { createBattle, applyAction } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { createSeat, moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import { kurou } from '../plugins/three-kingdoms-duel/heroes/standard.ts';

const players = ['a', 'b', 'c'].map(id => ({ id, nickname: id }));
const cause = { ownerId: 'a', skillId: 'standard-kurou', source: { kind: 'hero' as const, id: 'standard-huanggai' } };

function setup(use: Extract<NonNullable<SkillDefinition['active']>, { use: unknown }>) {
  const skill: SkillDefinition = { id: 'standard-kurou', label: '苦肉', active: use };
  const local: Registry = { ...registry, skills: new Map([...registry.skills, [skill.id, skill]]) };
  const mode: ModeDefinition = { ...duel, openingHand: 0, firstTurnDraw: 0, firstPlayer: () => 'a', result: () => null,
    setup(ps, definitions) {
      return ps.map((player, index) => createSeat(player, definitions.heroes.get(index ? 'frontier-captain' : 'standard-huanggai')!, ''));
    } };
  const battle = createBattle(mode, local, players, { cardCounts: { strike: 8 } }, 0);
  return { battle, mode, local };
}

test('uninterrupted skill effects form one display group per activation', () => {
  const { battle, mode, local } = setup(kurou.active as Extract<NonNullable<SkillDefinition['active']>, { use: unknown }>);
  for (let i = 0; i < 2; i++) applyAction(battle, mode, local, 'a', { type: 'use-skill', turn: 1, skillId: 'standard-kurou', targetIds: [], materialIds: [] });
  const view = rules.view(battle as unknown as Json, 'a') as unknown as BattleView;
  const starts = view.log.flatMap((entry, i) => entry === 'a 发动「苦肉」。' ? [i] : []);
  assert.equal(starts.length, 2);
  for (const start of starts) {
    assert.deepEqual(view.log.slice(start, start + 3), ['a 发动「苦肉」。', 'a 失去 1 点体力。', 'a 摸了 2 张牌。']);
    assert.ok(view.logGroups![start]);
    assert.equal(view.logGroups![start], view.logGroups![start + 1]);
    assert.equal(view.logGroups![start], view.logGroups![start + 2]);
  }
  assert.notEqual(view.logGroups![starts[0]], view.logGroups![starts[1]]);
});

test('intervening skills prevent merging the entire activation', () => {
  for (const outcome of [{ amountDelta: 1 }, { cancel: true }]) {
    const { battle, mode, local } = setup(kurou.active as Extract<NonNullable<SkillDefinition['active']>, { use: unknown }>);
    const modifier: SkillDefinition = { id: 'modify-draw', label: '改摸', hooks: [
      { on: 'draw', timing: 'before', scope: 'global', run: () => outcome },
    ] };
    local.skills = new Map([...local.skills, [modifier.id, modifier]]);
    battle.seats[1].skills.push({ id: modifier.id, source: { kind: 'effect', id: 'test' } });
    applyAction(battle, mode, local, 'a', { type: 'use-skill', turn: 1, skillId: 'standard-kurou', targetIds: [], materialIds: [] });
    battle.seats[1].skills = battle.seats[1].skills.filter(skill => skill.id !== modifier.id);
    const view = rules.view(battle as unknown as Json, 'a') as unknown as BattleView;
    const start = view.log.indexOf('a 发动「苦肉」。');
    assert.equal(view.logGroups![start], '');
    assert.equal(view.logGroups![start + 1], '');
  }
});

test('a different skill groups public and private results without revealing cards', () => {
  const { battle, mode, local } = setup({ targets: { relation: 'self', min: 0, max: 0 }, unlimited: true,
    use(owner, _targets, _materials, state) { return [
      { type: 'lose-hp', targetId: owner.ownerId, amount: 1 },
      { type: 'move', cardId: state.deck[0].id, to: { kind: 'hand', playerId: owner.ownerId } },
    ]; } });
  battle.deck[0].suit = 'heart'; battle.deck[0].rank = 13;
  applyAction(battle, mode, local, 'a', { type: 'use-skill', turn: 1, skillId: 'standard-kurou', targetIds: [], materialIds: [] });
  const owner = rules.view(battle as unknown as Json, 'a') as unknown as BattleView;
  const observer = rules.view(battle as unknown as Json, 'c') as unknown as BattleView;
  const start = owner.log.indexOf('a 发动「苦肉」。');
  assert.equal(owner.logGroups![start], owner.logGroups![start + 2]);
  assert.ok(owner.logGroups![start]);
  assert.ok(owner.log[start + 2].includes('「♥K」'));
  assert.ok(!observer.log[start + 2].includes('「♥K」'));
  assert.equal(observer.logGroups![start], observer.logGroups![start + 2]);
});

test('a future skill can move an opponent hand card without exposing it to other players', () => {
  const { battle, mode, local } = setup({ targets: { relation: 'opponent', min: 1, max: 1 }, unlimited: true,
    use(owner, targets, _materials, state) {
      return [{ type: 'move', cardId: state.seats.find(seat => seat.id === targets[0])!.hand[0].id,
        to: { kind: 'hand', playerId: owner.ownerId } }];
    } });
  const card = battle.deck[0];
  card.suit = 'spade'; card.rank = 7;
  moveCard(battle, card.id, { kind: 'hand', playerId: 'b' });
  applyAction(battle, mode, local, 'a', { type: 'use-skill', turn: 1, skillId: 'standard-kurou', targetIds: ['b'], materialIds: [] });
  const movement = battle.history.find(entry => entry.type === 'card-moved' && entry.cardIds?.includes(card.id))!;
  assert.deepEqual(movement.skillCause, cause);
  assert.deepEqual(movement.cardMove?.from, { kind: 'hand', playerId: 'b' });
  assert.deepEqual(movement.cardMove?.to, { kind: 'hand', playerId: 'a' });
  assert.deepEqual(movement.cardMove?.cardViewers, ['b', 'a']);
  const saved = JSON.parse(JSON.stringify(battle)) as Json;
  for (const id of ['a', 'b']) {
    const view = rules.view(saved, id) as unknown as BattleView;
    assert.ok(view.log.includes('a 获得了 b 的手牌「♠7」杀。'));
  }
  const observer = rules.view(saved, 'c') as unknown as BattleView;
  assert.ok(observer.log.includes('a 获得了 b 的一张手牌。'));
  assert.ok(!JSON.stringify(observer).includes('「♠7」'));
  assert.ok(!JSON.stringify(observer).includes(card.id));
});

test('a skill may take a card from the deck without exposing its face to other players', () => {
  const { battle, mode, local } = setup({ targets: { relation: 'self', min: 0, max: 0 }, unlimited: true,
    use(owner, _targets, _materials, state) { return [{ type: 'move', cardId: state.deck[0].id, to: { kind: 'hand', playerId: owner.ownerId } }]; } });
  const card = battle.deck[0];
  card.suit = 'heart'; card.rank = 13;
  applyAction(battle, mode, local, 'a', { type: 'use-skill', turn: 1, skillId: 'standard-kurou', targetIds: [], materialIds: [] });
  const movement = battle.history.find(entry => entry.type === 'card-moved' && entry.cardIds?.includes(card.id))!;
  assert.deepEqual(movement.cardMove?.from, { kind: 'deck' });
  assert.deepEqual(movement.cardMove?.cardViewers, ['a']);
  const owner = rules.view(battle as unknown as Json, 'a') as unknown as BattleView;
  const observer = rules.view(battle as unknown as Json, 'c') as unknown as BattleView;
  assert.ok(owner.log.includes('a 获得了「♥K」杀。'));
  assert.ok(observer.log.includes('a 获得了一张牌。'));
  assert.ok(!JSON.stringify(observer).includes('「♥K」'));
  assert.ok(!JSON.stringify(observer).includes(card.id));
});

test('a card obtained from the public processing area is visible to everyone', () => {
  const { battle, mode, local } = setup({ targets: { relation: 'self', min: 0, max: 0 }, unlimited: true,
    use(owner, _targets, _materials, state) { return [{ type: 'move', cardId: state.processing[0].id, to: { kind: 'hand', playerId: owner.ownerId } }]; } });
  const card = battle.deck[0];
  card.suit = 'diamond'; card.rank = 11;
  moveCard(battle, card.id, { kind: 'processing' });
  applyAction(battle, mode, local, 'a', { type: 'use-skill', turn: 1, skillId: 'standard-kurou', targetIds: [], materialIds: [] });
  for (const viewer of ['a', 'b', 'c']) {
    const view = rules.view(battle as unknown as Json, viewer) as unknown as BattleView;
    assert.ok(view.log.includes('a 获得了「♦J」杀。'));
  }
  assert.equal(battle.history.find(entry => entry.type === 'card-moved')?.cardMove?.cardViewers, 'public');
});

test('a skill discard records the now-public card exactly once', () => {
  const { battle, mode, local } = setup({ targets: { relation: 'opponent', min: 1, max: 1 }, unlimited: true,
    use(_owner, targets, _materials, state) { return [{ type: 'move', cardId: state.seats.find(seat => seat.id === targets[0])!.hand[0].id,
      to: { kind: 'discard' }, reason: 'discard' }]; } });
  const card = battle.deck[0];
  card.suit = 'club'; card.rank = 8;
  moveCard(battle, card.id, { kind: 'hand', playerId: 'b' });
  applyAction(battle, mode, local, 'a', { type: 'use-skill', turn: 1, skillId: 'standard-kurou', targetIds: ['b'], materialIds: [] });
  const observer = rules.view(battle as unknown as Json, 'c') as unknown as BattleView;
  assert.equal(observer.log.filter(line => line.includes('弃置')).length, 1);
  assert.ok(observer.log.includes('b 的「♣8」杀被弃置。'));
  assert.equal(battle.history.find(entry => entry.type === 'card-moved')?.cardMove?.cardViewers, 'public');
});

test('a canceled skill move is not recorded as a completed result', () => {
  const { battle, mode, local } = setup({ targets: { relation: 'opponent', min: 1, max: 1 }, unlimited: true,
    use(owner, targets, _materials, state) { return [{ type: 'move', cardId: state.seats.find(seat => seat.id === targets[0])!.hand[0].id,
      to: { kind: 'hand', playerId: owner.ownerId } }]; } });
  const block: SkillDefinition = { id: 'block-move', label: '阻止', hooks: [
    { on: 'move', timing: 'before', scope: 'global', run: () => ({ cancel: true }) },
  ] };
  local.skills = new Map([...local.skills, [block.id, block]]);
  battle.seats[1].skills.push({ id: 'block-move', source: { kind: 'effect', id: 'test' } });
  const card = battle.deck[0];
  moveCard(battle, card.id, { kind: 'hand', playerId: 'b' });
  applyAction(battle, mode, local, 'a', { type: 'use-skill', turn: 1, skillId: 'standard-kurou', targetIds: ['b'], materialIds: [] });
  assert.ok(battle.seats[1].hand.some(item => item.id === card.id));
  assert.ok(!battle.history.some(entry => entry.type === 'card-moved' && entry.cardIds?.includes(card.id)));
  assert.ok(!battle.log.some(line => line.includes('获得了')));
  const cancellation = battle.history.find(entry => entry.type === 'skill-adjustment' && entry.skillCause?.skillId === 'block-move');
  assert.equal(cancellation?.skillAdjustment?.cancelled, true);
});

test('skill provenance survives a player choice and does not duplicate the existing zone log', () => {
  const { battle, mode, local } = setup({ targets: { relation: 'opponent', min: 1, max: 1 }, unlimited: true,
    use(owner, targets) { return [{ type: 'choose-zone-card', sourceId: owner.ownerId, targetId: targets[0], destination: 'hand' }]; } });
  const card = battle.deck[0];
  card.suit = 'heart'; card.rank = 3;
  moveCard(battle, card.id, { kind: 'hand', playerId: 'b' });
  applyAction(battle, mode, local, 'a', { type: 'use-skill', turn: 1, skillId: 'standard-kurou', targetIds: ['b'], materialIds: [] });
  const restored = JSON.parse(JSON.stringify(battle)) as Battle;
  const choice = waitingChoice(restored)!.choice;
  applyAction(restored, mode, local, 'a', { type: 'choose', turn: 1, choiceId: choice.id, selection: 'card', cardId: choice.options![0].id });
  assert.equal(restored.log.filter(line => line.includes('获得了')).length, 1);
  assert.deepEqual(restored.history.find(entry => entry.type === 'card-moved')?.skillCause, cause);
  const observer = rules.view(restored as unknown as Json, 'c') as unknown as BattleView;
  assert.ok(observer.log.includes('a 获得了 b 的一张手牌。'));
  assert.ok(!JSON.stringify(observer).includes('「♥3」'));
});

test('skill provenance survives a response before damage resolves', () => {
  const { battle, mode, local } = setup({ targets: { relation: 'self', min: 0, max: 0 }, unlimited: true,
    use(owner) { return [{ type: 'attack', sourceId: owner.ownerId, targetId: 'b', amount: 2, label: '杀' }]; } });
  // The deck determines which response windows exist, including this defense card.
  battle.responseWindows.push('attack');
  const brace = { ...battle.deck[0], id: 'defense-card', definition: 'brace' };
  battle.seats.find(seat => seat.id === 'b')!.hand.push(brace);
  applyAction(battle, mode, local, 'a', { type: 'use-skill', turn: 1, skillId: 'standard-kurou', targetIds: [], materialIds: [] });
  const restored = JSON.parse(JSON.stringify(battle)) as Battle;
  const choice = waitingChoice(restored)!.choice;
  applyAction(restored, mode, local, 'b', { type: 'choose', turn: 1, choiceId: choice.id, selection: 'card', cardId: brace.id });
  const damage = restored.history.find(entry => entry.type === 'hp-lost' && entry.ids?.includes('b'));
  assert.equal(damage?.amount, 1);
  assert.deepEqual(damage?.skillCause, cause);
  assert.equal(restored.log.filter(line => line.includes('失去 1 点体力')).length, 1);
});

test('an unused or zero-result skill effect does not create a result record', () => {
  const { battle, mode, local } = setup({ targets: { relation: 'self', min: 0, max: 0 }, unlimited: true,
    use(owner) { return [{ type: 'heal', targetId: owner.ownerId, amount: 1 }, { type: 'draw', targetId: owner.ownerId, amount: 0 }]; } });
  applyAction(battle, mode, local, 'a', { type: 'use-skill', turn: 1, skillId: 'standard-kurou', targetIds: [], materialIds: [] });
  assert.ok(!battle.log.some(line => line.includes('回复') || line.includes('摸了')));
});

test('skill effects report the actual healing and reusable changes to skills and phases', () => {
  const granted = { id: 'standard-paoxiao', source: { kind: 'effect' as const, id: 'temporary' } };
  const { battle, mode, local } = setup({ targets: { relation: 'opponent', min: 1, max: 1 }, unlimited: true,
    use(owner, targets) { return [
      { type: 'heal', targetId: owner.ownerId, amount: 3, label: '苦肉' },
      { type: 'add-skill', targetId: targets[0], skill: granted },
      { type: 'remove-skill', targetId: targets[0], skill: granted },
      { type: 'skip-phase', targetId: targets[0], phase: 'play' },
    ]; } });
  battle.seats[0].hp = 3;
  applyAction(battle, mode, local, 'a', { type: 'use-skill', turn: 1, skillId: 'standard-kurou', targetIds: ['b'], materialIds: [] });
  assert.ok(battle.log.includes('a 回复 1 点体力。'));
  assert.ok(battle.log.includes('b 获得技能「咆哮」。'));
  assert.ok(battle.log.includes('b 失去技能「咆哮」。'));
  assert.ok(battle.log.includes('b 将跳过出牌阶段。'));
  for (const type of ['hp-gained', 'skill-added', 'skill-removed', 'phase-skip-scheduled']) {
    assert.deepEqual(battle.history.find(entry => entry.type === type)?.skillCause, cause);
  }
});
