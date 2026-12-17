import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import type { GameRoomProps, Json } from '../packages/protocol/index.ts';
import type { BattleView, CardDefinition, SkillDefinition } from '../plugins/three-kingdoms-duel/model.ts';
import { createBattle, applyAction } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { enqueueEvents } from '../plugins/three-kingdoms-duel/engine/frames.ts';
import { drain, waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { advanceJudgmentStage, pendingJudgmentStage } from '../plugins/three-kingdoms-duel/engine/judgment-presentation.ts';
import { createSeat, moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { passiveAction } from '../plugins/three-kingdoms-duel/bot/passive.ts';
import { createBattleTable } from '../plugins/three-kingdoms-duel/battle-table.ts';
import { standardPool } from '../plugins/three-kingdoms-duel/cards/standard-pool.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';

const players = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id, nickname: id }));
function setup(heroes: string[], count = 5) {
  const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, drawPerTurn: 0, firstPlayer: () => 'a', result: () => null, pool: standardPool,
    discard: { kind: 'hand-limit' as const, limit: (seat: { hp: number }) => seat.hp },
    setup(ps: typeof players) { return ps.map((p, i) => createSeat(p, registry.heroes.get(heroes[i] ?? 'frontier-captain')!, p.id === 'a' ? '主公' : '反贼')); } };
  const cardCounts = Object.fromEntries(standardPool.entries.map(entry => [entry.id, entry.defaultCount]));
  const battle = createBattle(mode, registry, players.slice(0, count), { cardCounts }, 31);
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

test('吕蒙、甘宁、大乔及技能属于标准吴势力武将', () => {
  for (const [id, gender, hp, skills] of [
    ['lvmeng', 'male', 4, ['keji']], ['ganning', 'male', 4, ['qixi']], ['daqiao', 'female', 3, ['guose', 'liuli']],
  ] as const) {
    const hero = registry.heroes.get('standard-' + id)!;
    assert.equal(hero.faction, 'wu'); assert.equal(hero.gender, gender); assert.equal(hero.maxHp, hp);
    assert.deepEqual(hero.defaultSkillIds, skills.map(id => 'standard-' + id));
  }
});

test('克己可跳过弃牌阶段，也可放弃并正常弃牌', () => {
  for (const accept of [true, false]) {
    const s = setup(['standard-lvmeng']);
    for (let i = 0; i < 5; i++) s.give('a', 'standard-sha');
    s.act('a', { type: 'end-turn' });
    assert.equal(waitingChoice(s.battle)!.choice.kind, 'trigger'); s.answer(accept ? 'accept' : 'pass');
    assert.equal(s.battle.log.filter(line => line.includes('跳过了弃牌阶段')).length, accept ? 1 : 0);
    assert.ok(!s.battle.log.some(line => line.includes('取消了 本次效果')));
    if (accept) { assert.equal(s.battle.seats[0].hand.length, 5); assert.equal(s.battle.activeId, 'b'); }
    else {
      const choice = waitingChoice(s.battle)!.choice; assert.equal(choice.kind, 'discard'); assert.equal(choice.count, 1);
      s.answer('cards', { cardIds: [choice.cardIds[0]] }); assert.equal(s.battle.seats[0].hand.length, 4);
    }
  }
});

test('出牌阶段使用杀或在决斗中打出杀，均不能发动克己', () => {
  const direct = setup(['standard-lvmeng']);
  const sha = direct.give('a', 'standard-sha');
  for (let i = 0; i < 5; i++) direct.give('a', 'standard-tao');
  direct.act('a', { type: 'play-card', cardId: sha.id, targetId: 'b' }); direct.answer('pass');
  direct.act('a', { type: 'end-turn' }); assert.equal(waitingChoice(direct.battle)!.choice.kind, 'discard');
  const respond = setup(['standard-lvmeng']);
  const duelCard = respond.give('a', 'standard-juedou'); const aSha = respond.give('a', 'standard-sha'); const bSha = respond.give('b', 'standard-sha');
  for (let i = 0; i < 5; i++) respond.give('a', 'standard-tao');
  respond.act('a', { type: 'play-card', cardId: duelCard.id, targetId: 'b' });
  respond.answer('card', { cardId: bSha.id }); respond.answer('card', { cardId: aSha.id });
  respond.act('a', { type: 'end-turn' }); assert.equal(waitingChoice(respond.battle)!.choice.kind, 'discard');
});

test('奇袭用黑色手牌或装备当过河拆桥，保留正常选牌和弃牌结算', () => {
  for (const equipment of [false, true]) {
    const s = setup(['standard-ganning']);
    const material = s.give('a', equipment ? 'standard-qinggang' : 'standard-tao', 'club');
    if (equipment) moveCard(s.battle, material.id, { kind: 'equipment', playerId: 'a', slot: 'weapon' });
    const victim = s.give('b', 'standard-tao');
    const red = s.give('a', 'standard-tao', 'heart');
    assert.throws(() => s.act('a', { type: 'use-skill', skillId: 'standard-qixi', materialIds: [red.id], targetId: 'b' }));
    s.act('a', { type: 'use-skill', skillId: 'standard-qixi', materialIds: [material.id], targetId: 'b' });
    const choice = waitingChoice(s.battle)!.choice; assert.equal(choice.kind, 'zone-card');
    s.answer('card', { cardId: choice.cardIds[0] });
    assert.ok([material.id, victim.id].every(id => s.battle.discard.some(card => card.id === id)));
    assert.ok(s.battle.cardFlights?.some(flight => flight.card.definitionId === 'standard-guohe'));
  }
});

test('国色的方片实体牌在判定区显示为乐不思蜀，并可被无懈可击抵消', () => {
  const s = setup(['standard-daqiao']);
  const material = s.give('a', 'standard-tao', 'diamond');
  const counter = s.give('a', 'standard-wuxie');
  s.act('a', { type: 'use-skill', skillId: 'standard-guose', materialIds: [material.id], targetId: 'b' });
  assert.equal(s.battle.seats[1].judgments[0].card.id, material.id);
  assert.equal(s.battle.seats[1].judgments[0].card.definition, 'standard-tao');
  assert.equal(s.battle.seats[1].judgments[0].ruleId, 'standard-lebu');
  assert.equal(s.battle.seats[1].judgments[0].definitionId, 'standard-lebu');
  assert.equal(s.view('a').seats[1].judgmentCards?.[0].definitionId, 'standard-lebu');
  assert.equal(s.view('a').zoneFlights?.findLast(flight => flight.card?.id === material.id)?.card?.definitionId, 'standard-lebu');
  const before = s.battle.deck.length;
  s.run({ type: 'judge', targetId: 'b', ruleId: 'standard-lebu', delayedCardId: material.id });
  const choice = waitingChoice(s.battle)!.choice; assert.equal(choice.kind, 'respond'); assert.match(choice.text, /乐不思蜀/);
  s.answer('card', { cardId: counter.id });
  assert.equal(s.battle.seats[1].judgments.length, 0); assert.ok(s.battle.discard.some(card => card.id === material.id));
  assert.equal(s.battle.deck.length, before); assert.ok(!s.battle.skipPhases.some(phase => phase.playerId === 'b'));
});

test('判定区的国色牌被拆除时，以乐不思蜀展示并弃置原实体牌', () => {
  const s = setup(['standard-daqiao']);
  const material = s.give('a', 'standard-tao', 'diamond');
  s.act('a', { type: 'use-skill', skillId: 'standard-guose', materialIds: [material.id], targetId: 'b' });
  const guohe = s.give('a', 'standard-guohe');
  s.act('a', { type: 'play-card', cardId: guohe.id, targetId: 'b' });
  const choice = waitingChoice(s.battle)!.choice;
  assert.equal(s.view('a').zoneCards?.[0].card?.label, '乐不思蜀');
  s.answer('card', { cardId: choice.cardIds[0] });
  assert.equal(s.battle.discard.find(card => card.id === material.id)?.definition, 'standard-tao');
  assert.ok(s.battle.log.some(line => line.includes('判定区') && line.includes('乐不思蜀')));
});

test('视为延时锦囊的逻辑牌 ID 可独立于判定规则 ID', () => {
  const s = setup(['standard-daqiao']);
  const material = s.give('a', 'standard-tao', 'diamond'); const counter = s.give('a', 'standard-wuxie');
  const base = registry.cards.get('standard-lebu')!;
  const logical: CardDefinition = { id: 'test-delayed-card', label: '测试延时锦囊', description: '测试', source: base.source,
    category: 'tactic', counterable: true, judgmentRuleId: 'test-delayed-rule', targets: { relation: 'opponent', min: 1, max: 1 },
    play: (_source, target, card) => [{ type: 'move', cardId: card.materialIds[0],
      to: { kind: 'judgment', playerId: target.id, ruleId: 'test-delayed-rule' } }] };
  const conversion: SkillDefinition = { id: 'test-delayed-skill', label: '测试转化',
    active: { unlimited: true, asCard: logical.id, targets: { relation: 'opponent', min: 1, max: 1 }, materials: { count: 1 } } };
  const cards = new Map(registry.cards); cards.set(logical.id, logical);
  const skills = new Map(registry.skills); skills.set(conversion.id, conversion);
  const judgments = new Map(registry.judgments); judgments.set('test-delayed-rule', { id: 'test-delayed-rule', resolve: () => [] });
  const local = { ...registry, cards, skills, judgments };
  s.battle.seats[0].skills.push({ id: conversion.id, source: { kind: 'effect', id: 'test' } });
  applyAction(s.battle, s.mode, local, 'a', { type: 'use-skill', turn: s.battle.turn, skillId: conversion.id, materialIds: [material.id], targetId: 'b' });
  const entry = s.battle.seats[1].judgments[0];
  assert.equal(entry.definitionId, logical.id); assert.equal(entry.ruleId, 'test-delayed-rule'); assert.equal(entry.card.definition, 'standard-tao');
  enqueueEvents(s.battle, [{ type: 'judge', targetId: 'b', ruleId: entry.ruleId, delayedCardId: material.id }]); drain(s.battle, s.mode, local);
  const choice = waitingChoice(s.battle)!.choice; assert.match(choice.text, /测试延时锦囊/);
  applyAction(s.battle, s.mode, local, 'a', { type: 'choose', turn: s.battle.turn, choiceId: choice.id, selection: 'card', cardId: counter.id });
  assert.ok(s.battle.discard.some(card => card.id === material.id));
});

test('国色不能选择非方片或已有乐不思蜀的目标，装备牌可作为实体材料', () => {
  const s = setup(['standard-daqiao']);
  const red = s.give('a', 'standard-tao', 'heart'); const weapon = s.give('a', 'standard-qinggang', 'diamond');
  moveCard(s.battle, weapon.id, { kind: 'equipment', playerId: 'a', slot: 'weapon' });
  const lebu = s.give('b', 'standard-lebu'); moveCard(s.battle, lebu.id, { kind: 'judgment', playerId: 'b', ruleId: 'standard-lebu' });
  assert.throws(() => s.act('a', { type: 'use-skill', skillId: 'standard-guose', materialIds: [red.id], targetId: 'c' }));
  assert.throws(() => s.act('a', { type: 'use-skill', skillId: 'standard-guose', materialIds: [weapon.id], targetId: 'b' }));
  s.act('a', { type: 'use-skill', skillId: 'standard-guose', materialIds: [weapon.id], targetId: 'c' });
  assert.equal(s.battle.seats[0].equipment.weapon, null); assert.equal(s.battle.seats[2].judgments[0].card.id, weapon.id);
  assert.equal(s.view('a').seats[2].judgmentCards?.[0].label, '乐不思蜀');
});

test('国色的判定动画和结算使用逻辑牌，最后将原实体牌置入弃牌堆', () => {
  const s = setup(['standard-daqiao']);
  const material = s.give('a', 'standard-tao', 'diamond');
  s.act('a', { type: 'use-skill', skillId: 'standard-guose', materialIds: [material.id], targetId: 'b' });
  s.battle.judgmentPresentationEnabled = true; s.battle.deck[0].suit = 'spade';
  s.run({ type: 'judge', targetId: 'b', ruleId: 'standard-lebu', delayedCardId: material.id });
  assert.equal(s.view('a').judgmentPresentation?.delayed?.definitionId, 'standard-lebu');
  while (pendingJudgmentStage(s.battle)) {
    advanceJudgmentStage(s.battle, pendingJudgmentStage(s.battle)!.key); drain(s.battle, s.mode, registry);
  }
  assert.ok(s.battle.skipPhases.some(phase => phase.playerId === 'b' && phase.phase === 'play'));
  assert.equal(s.battle.discard.find(card => card.id === material.id)?.definition, 'standard-tao');
});

test('流离同时校验弃牌和目标，转移杀并保留原始伤害来源', () => {
  const s = setup(['frontier-captain', 'standard-daqiao']);
  const sha = s.give('a', 'standard-sha'); const cost = s.give('b', 'standard-tao');
  s.act('a', { type: 'play-card', cardId: sha.id, targetId: 'b' });
  const choice = waitingChoice(s.battle)!.choice;
  assert.equal(choice.kind, 'select-card-target'); assert.ok(choice.cardTargets?.[cost.id].includes('c'));
  assert.ok(!choice.cardTargets?.[cost.id].includes('a')); assert.ok(!choice.cardTargets?.[cost.id].includes('d'));
  assert.equal(s.view('a').choice?.own, null); assert.equal(s.view('b').choice?.own?.cardTargets?.[cost.id].includes('c'), true);
  assert.equal((passiveAction(s.view('b') as unknown as Json, 'b') as Record<string, Json>).selection, 'pass');
  assert.throws(() => s.act('b', { type: 'choose', choiceId: choice.id, selection: 'card-target', cardId: cost.id, playerId: 'a' }));
  assert.throws(() => s.act('b', { type: 'choose', choiceId: choice.id, selection: 'card-target', cardId: sha.id, playerId: 'c' }));
  s.answer('card-target', { cardId: cost.id, playerId: 'c' });
  assert.equal(s.battle.seats[1].hp, 3); assert.ok(s.battle.discard.some(card => card.id === cost.id));
  assert.equal(waitingChoice(s.battle)!.choice.playerId, 'c'); s.answer('pass');
  assert.equal(s.battle.seats[2].hp, 3); assert.equal(s.battle.impact?.sourceId, 'a');
  assert.ok(s.battle.discard.some(card => card.id === sha.id));
});

test('流离按弃牌后的范围计算，且转移目标不要求在原使用者的攻击范围内', () => {
  const s = setup(['frontier-captain', 'standard-daqiao']);
  const sha = s.give('a', 'standard-sha'); const cost = s.give('b', 'standard-tao');
  const weapon = s.give('b', 'standard-qinggang'); moveCard(s.battle, weapon.id, { kind: 'equipment', playerId: 'b', slot: 'weapon' });
  s.act('a', { type: 'play-card', cardId: sha.id, targetId: 'b' });
  const choice = waitingChoice(s.battle)!.choice;
  assert.ok(choice.cardTargets?.[cost.id].includes('d')); assert.ok(!choice.cardTargets?.[weapon.id].includes('d'));
  assert.throws(() => s.act('b', { type: 'choose', choiceId: choice.id, selection: 'card-target', cardId: weapon.id, playerId: 'd' }));
  s.answer('card-target', { cardId: cost.id, playerId: 'd' }); assert.equal(waitingChoice(s.battle)!.choice.playerId, 'd');
  s.answer('pass'); assert.equal(s.battle.seats[3].hp, 3); assert.equal(s.battle.seats[0].hp, 4);
});

test('流离不能转给空城目标，可放弃发动；两人时没有可转移目标', () => {
  const s = setup(['frontier-captain', 'standard-daqiao', 'standard-zhugeliang']);
  const sha = s.give('a', 'standard-sha'); const cost = s.give('b', 'standard-tao');
  const weapon = s.give('b', 'standard-qinggang'); moveCard(s.battle, weapon.id, { kind: 'equipment', playerId: 'b', slot: 'weapon' });
  s.act('a', { type: 'play-card', cardId: sha.id, targetId: 'b' });
  const choice = waitingChoice(s.battle)!.choice; assert.ok(!choice.cardTargets?.[cost.id].includes('c'));
  s.answer('pass'); assert.equal(waitingChoice(s.battle)!.choice.kind, 'respond'); s.answer('pass');
  assert.equal(s.battle.seats[1].hp, 2); assert.ok(s.battle.seats[1].hand.some(card => card.id === cost.id));
  const two = setup(['frontier-captain', 'standard-daqiao'], 2);
  const attack = two.give('a', 'standard-sha'); two.give('b', 'standard-tao');
  two.act('a', { type: 'play-card', cardId: attack.id, targetId: 'b' });
  assert.equal(waitingChoice(two.battle)!.choice.kind, 'respond');
});

test('方天画戟的多目标杀转移给已有目标时，不会对该目标重复结算', () => {
  const s = setup(['frontier-captain', 'standard-daqiao']);
  const weapon = s.give('a', 'standard-fangtian'); moveCard(s.battle, weapon.id, { kind: 'equipment', playerId: 'a', slot: 'weapon' });
  const sha = s.give('a', 'standard-sha'); const cost = s.give('b', 'standard-tao');
  s.act('a', { type: 'play-card', cardId: sha.id, targetIds: ['b', 'c'] });
  s.answer('card-target', { cardId: cost.id, playerId: 'c' });
  assert.equal(waitingChoice(s.battle)!.choice.playerId, 'c'); s.answer('pass');
  assert.equal(s.battle.seats[1].hp, 3); assert.equal(s.battle.seats[2].hp, 3);
  assert.equal(waitingChoice(s.battle), null);
});

test('流离可以连续转移，仍由原杀的使用者造成最终伤害', () => {
  const s = setup(['frontier-captain', 'standard-daqiao', 'standard-daqiao']);
  const sha = s.give('a', 'standard-sha'); const first = s.give('b', 'standard-tao'); const second = s.give('c', 'standard-tao');
  s.act('a', { type: 'play-card', cardId: sha.id, targetId: 'b' });
  s.answer('card-target', { cardId: first.id, playerId: 'c' });
  assert.equal(waitingChoice(s.battle)!.choice.playerId, 'c');
  s.answer('card-target', { cardId: second.id, playerId: 'd' });
  assert.equal(waitingChoice(s.battle)!.choice.playerId, 'd'); s.answer('pass');
  assert.equal(s.battle.seats[1].hp, 3); assert.equal(s.battle.seats[2].hp, 3); assert.equal(s.battle.seats[3].hp, 3);
  assert.equal(s.battle.impact?.sourceId, 'a'); assert.equal(s.battle.impact?.targetId, 'd');
});

test('客户端流离先选一张牌，再选合法目标并提交', async () => {
  const s = setup(['frontier-captain', 'standard-daqiao']);
  const sha = s.give('a', 'standard-sha'); const cost = s.give('b', 'standard-tao');
  s.act('a', { type: 'play-card', cardId: sha.id, targetId: 'b' }); const view = s.view('b');
  const dom = new JSDOM('<main></main><div id="layer"></div>', { url: 'http://localhost/' }), win = dom.window;
  const old = { document: globalThis.document, window: globalThis.window, HTMLButtonElement: globalThis.HTMLButtonElement,
    requestAnimationFrame: globalThis.requestAnimationFrame, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = win.document; globalThis.window = win as unknown as Window & typeof globalThis; globalThis.HTMLButtonElement = win.HTMLButtonElement;
  globalThis.requestAnimationFrame = (() => 0) as typeof requestAnimationFrame; globalThis.matchMedia = (() => ({ matches: true })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = win.getComputedStyle.bind(win) as typeof getComputedStyle; const actions: Json[] = [];
  const props = { player: { id: 'b', nickname: 'b' }, connected: true, message: '', asset: () => '/asset.png',
    room: { phase: 'playing', matchId: 'one', modeId: 'duel', name: '测试', hostId: 'a' }, game: { modes: [{ id: 'duel', label: '测试' }] },
    controls: { play: async (action: Json) => { actions.push(action); return true; } } } as unknown as GameRoomProps;
  try {
    const table = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, win.document.querySelector<HTMLElement>('#layer')!).render(props, view);
    win.document.querySelector('main')!.append(table);
    const material = table.querySelector<HTMLButtonElement>(`.duel-hand [data-card-id="${cost.id}"]`)!;
    const target = table.querySelector<HTMLButtonElement>('.duel-seat[data-player-id="c"] .duel-target')!;
    const confirm = [...table.querySelectorAll<HTMLButtonElement>('.duel-toolbar button')].find(el => el.textContent === '确认发动')!;
    assert.equal(confirm.disabled, true); assert.equal(target.disabled, true); material.click(); assert.equal(target.disabled, false);
    target.click(); assert.equal(confirm.disabled, false); confirm.click(); await Promise.resolve();
    assert.deepEqual(actions[0], { type: 'choose', turn: 1, choiceId: view.choice!.own!.id, selection: 'card-target', cardId: cost.id, playerId: 'c' });
  } finally {
    globalThis.document = old.document; globalThis.window = old.window; globalThis.HTMLButtonElement = old.HTMLButtonElement;
    globalThis.requestAnimationFrame = old.requestAnimationFrame; globalThis.matchMedia = old.matchMedia; globalThis.getComputedStyle = old.getComputedStyle; win.close();
  }
});
