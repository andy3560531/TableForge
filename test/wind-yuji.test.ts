import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createBattle, applyAction } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { drain, waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { advanceCardPresentation, pendingCardPresentation } from '../plugins/three-kingdoms-duel/engine/card-presentation.ts';
import { enqueueEvents } from '../plugins/three-kingdoms-duel/engine/frames.ts';
import { skillsInPlay } from '../plugins/three-kingdoms-duel/engine/skills.ts';
import { createSeat, moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { standardPool } from '../plugins/three-kingdoms-duel/cards/standard-pool.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import { heroIdsForPacks } from '../plugins/three-kingdoms-duel/content-packs.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';
import { createBattleTable } from '../plugins/three-kingdoms-duel/battle-table.ts';
import { activeAction } from '../plugins/three-kingdoms-duel/bot/active.ts';
import type { BattleView, ModeDefinition } from '../plugins/three-kingdoms-duel/model.ts';
import type { GameRoomProps, Json } from '../packages/protocol/index.ts';

const entries = [
  { id: 'standard-sha', defaultCount: 8 }, { id: 'standard-shan', defaultCount: 4 },
  { id: 'standard-tao', defaultCount: 4 }, { id: 'standard-wuxie', defaultCount: 3 },
  { id: 'standard-wuzhong', defaultCount: 3 }, { id: 'standard-juedou', defaultCount: 2 },
  { id: 'standard-jiedao', defaultCount: 1 },
  { id: 'standard-zhuge', defaultCount: 2 },
  { id: 'fire-sha', definitionId: 'standard-sha', nature: 'fire' as const, defaultCount: 2 },
];
function setup(presentCards = false, yujiIndex = 0) {
  const mode: ModeDefinition = { ...duel, openingHand: 0, firstTurnDraw: 0, drawPerTurn: 0,
    firstPlayer: () => 'a', result: () => null, pool: { ...standardPool, entries },
    setup(players) { return players.map((player, index) => createSeat(player,
      registry.heroes.get(index === yujiIndex ? 'wind-yuji' : 'frontier-captain')!, player.id)); } };
  const battle = createBattle(mode, registry, ['a', 'b', 'c', 'd'].map(id => ({ id, nickname: id })),
    { cardCounts: Object.fromEntries(entries.map(entry => [entry.id, entry.defaultCount])), cardPresentationMs: 0 }, 1, false, presentCards);
  const act = (id: string, action: object) => applyAction(battle, mode, registry, id, { turn: battle.turn, ...action });
  const give = (id: string, definition: string, nature?: 'fire') => {
    const card = battle.deck.find(item => item.definition === definition && (item.nature ?? 'normal') === (nature ?? 'normal'))!;
    return moveCard(battle, card.id, { kind: 'hand', playerId: id });
  };
  const answer = (selection: string, data: object = {}) => {
    const choice = waitingChoice(battle)!.choice;
    act(choice.playerId, { type: 'choose', choiceId: choice.id, selection, ...data });
  };
  const advance = () => {
    const pending = pendingCardPresentation(battle);
    if (pending) { advanceCardPresentation(battle, pending.key); drain(battle, mode, registry); }
  };
  return { battle, mode, act, give, answer, advance };
}

test('于吉及蛊惑、缠怨已加入风包', () => {
  const hero = registry.heroes.get('wind-yuji')!;
  assert.ok(heroIdsForPacks(['wind'], registry).includes(hero.id));
  assert.equal(hero.maxHp, 3); assert.equal(hero.faction, 'qun');
  assert.deepEqual(hero.defaultSkillIds, ['wind-guhuo']);
  assert.ok(registry.skills.get('wind-chanyuan'));
});

test('蛊惑在质疑前保密，按座次选择并翻开真牌，质疑者获得缠怨', () => {
  const s = setup(true); const card = s.give('a', 'standard-sha');
  s.act('a', { type: 'use-skill', skillId: 'wind-guhuo', declaredCardId: 'standard-sha', materialIds: [card.id], targetIds: ['b'] });
  assert.equal(waitingChoice(s.battle)!.choice.playerId, 'b');
  const hidden = rules.view(s.battle as unknown as Json, 'b') as unknown as BattleView;
  assert.equal(hidden.bluffPresentation?.stage, 'hidden');
  assert.equal(hidden.bluffPresentation?.revealed, undefined);
  assert.ok(!JSON.stringify(hidden).includes(card.id), '公开视图不得包含扣置牌 ID');
  s.answer('card', { cardId: 'trust' });
  assert.equal(waitingChoice(s.battle)!.choice.playerId, 'c');
  s.answer('card', { cardId: 'challenge' });
  assert.equal(s.battle.bluffPresentation?.stage, 'reveal');
  assert.equal(s.battle.bluffPresentation?.revealed?.id, card.id);
  assert.ok(pendingCardPresentation(s.battle));
  s.advance();
  assert.ok(s.battle.seats[2].skills.some(skill => skill.id === 'wind-chanyuan'));
  assert.ok(s.battle.history.some(entry => entry.type === 'played' && entry.cardIds?.includes(card.id)));
});

test('假牌被质疑后作废，消耗实体牌和本回合蛊惑次数', () => {
  const s = setup(); const card = s.give('a', 'standard-shan');
  s.act('a', { type: 'use-skill', skillId: 'wind-guhuo', declaredCardId: 'standard-sha', materialIds: [card.id], targetIds: ['b'] });
  s.answer('card', { cardId: 'challenge' });
  assert.equal(s.battle.seats[1].hp, 4);
  assert.ok(s.battle.discard.some(item => item.id === card.id));
  assert.ok(!s.battle.seats[1].skills.some(skill => skill.id === 'wind-chanyuan'));
  assert.ok(!s.battle.history.some(entry => entry.type === 'played' && entry.cardIds?.includes(card.id)));
  assert.equal(s.battle.usage['turn-mark:a:bluff:wind-guhuo'], 1);
});

test('蛊惑的次数随每名角色的回合刷新，可在其他角色回合响应', () => {
  const s = setup(); const fake = s.give('a', 'standard-shan');
  const next = s.give('a', 'standard-tao'); const sha = s.give('b', 'standard-sha');
  s.act('a', { type: 'use-skill', skillId: 'wind-guhuo', declaredCardId: 'standard-sha', materialIds: [fake.id], targetIds: ['b'] });
  s.answer('card', { cardId: 'challenge' });
  s.act('a', { type: 'end-turn' });
  assert.equal(s.battle.activeId, 'b');
  s.act('b', { type: 'play-card', cardId: sha.id, targetId: 'a' });
  const choice = waitingChoice(s.battle)!.choice;
  assert.ok(choice.conversions?.some(item => item.bluff && item.definitionId === 'standard-shan' && item.materialIds.includes(next.id)));
});

test('无人质疑时即使是假牌也按声明结算，且缠怨角色不参与质疑', () => {
  const s = setup(); const card = s.give('a', 'standard-shan');
  s.battle.seats[1].skills.push({ id: 'wind-chanyuan', source: { kind: 'effect', id: 'wind-guhuo' } });
  s.act('a', { type: 'use-skill', skillId: 'wind-guhuo', declaredCardId: 'standard-wuzhong', materialIds: [card.id], targetIds: ['a'] });
  assert.equal(waitingChoice(s.battle)!.choice.playerId, 'c');
  s.answer('card', { cardId: 'trust' }); s.answer('card', { cardId: 'trust' });
  assert.ok(s.battle.history.some(entry => entry.type === 'played' && entry.cardIds?.includes(card.id)));
  while (waitingChoice(s.battle)?.resume.kind === 'counter') s.answer('pass');
  assert.equal(s.battle.seats[0].hand.length, 2);
});

test('缠怨只在体力为一时屏蔽其他技能，体力恢复后生效', () => {
  const s = setup();
  const victim = s.battle.seats[1];
  victim.skills.push({ id: 'standard-paoxiao', source: { kind: 'hero', id: victim.heroId } });
  victim.skills.push({ id: 'wind-chanyuan', source: { kind: 'effect', id: 'wind-guhuo' } });
  victim.hp = 1;
  assert.ok(!skillsInPlay(s.battle, registry).some(ref => ref.ownerId === 'b' && ref.instance.id === 'standard-paoxiao'));
  assert.ok(skillsInPlay(s.battle, registry).some(ref => ref.ownerId === 'b' && ref.instance.id === 'wind-chanyuan'));
  victim.hp = 2;
  assert.ok(skillsInPlay(s.battle, registry).some(ref => ref.ownerId === 'b' && ref.instance.id === 'standard-paoxiao'));
});

test('响应杀时可用蛊惑声明闪；假牌被质疑后可以继续使用真正的闪', () => {
  const s = setup(false, 1); const sha = s.give('a', 'standard-sha');
  const fake = s.give('b', 'standard-tao'); const real = s.give('b', 'standard-shan');
  s.act('a', { type: 'play-card', cardId: sha.id, targetId: 'b' });
  const choice = waitingChoice(s.battle)!.choice;
  const conversion = choice.conversions?.find(item => item.bluff && item.definitionId === 'standard-shan')!;
  assert.ok(conversion);
  s.act('b', { type: 'choose', choiceId: choice.id, selection: 'conversion', skillId: conversion.skillId, materialIds: [fake.id] });
  assert.equal(waitingChoice(s.battle)!.choice.playerId, 'a');
  s.answer('card', { cardId: 'challenge' });
  assert.equal(waitingChoice(s.battle)!.choice.playerId, 'b');
  assert.ok(waitingChoice(s.battle)!.choice.cardIds.includes(real.id));
  assert.ok(!waitingChoice(s.battle)!.choice.conversions?.some(item => item.bluff));
  s.answer('card', { cardId: real.id });
  assert.equal(s.battle.seats[1].hp, 3);
  assert.ok(s.battle.discard.some(item => item.id === fake.id));
});

test('响应杀时真实的蛊惑闪被误质疑，依然抵消伤害', () => {
  const s = setup(false, 1); const sha = s.give('a', 'standard-sha'); const shan = s.give('b', 'standard-shan');
  s.act('a', { type: 'play-card', cardId: sha.id, targetId: 'b' });
  const choice = waitingChoice(s.battle)!.choice;
  const conversion = choice.conversions?.find(item => item.bluff && item.definitionId === 'standard-shan')!;
  s.act('b', { type: 'choose', choiceId: choice.id, selection: 'conversion', skillId: conversion.skillId, materialIds: [shan.id] });
  s.answer('card', { cardId: 'challenge' });
  assert.equal(s.battle.seats[1].hp, 3);
  assert.ok(s.battle.seats[0].skills.some(skill => skill.id === 'wind-chanyuan'));
  assert.ok(s.battle.history.some(entry => entry.type === 'responded' && entry.cardIds?.includes(shan.id)));
});

test('无懈可击响应窗口允许蛊惑；质疑假牌后可放弃并继续结算锦囊', () => {
  const s = setup(false, 1); const trick = s.give('a', 'standard-wuzhong'); const fake = s.give('b', 'standard-shan');
  s.act('a', { type: 'play-card', cardId: trick.id, targetId: 'a' });
  let choice = waitingChoice(s.battle)!.choice;
  assert.equal(choice.playerId, 'b');
  const conversion = choice.conversions?.find(item => item.bluff && item.definitionId === 'standard-wuxie')!;
  assert.ok(conversion);
  s.act('b', { type: 'choose', choiceId: choice.id, selection: 'conversion', skillId: conversion.skillId, materialIds: [fake.id] });
  s.answer('card', { cardId: 'trust' }); s.answer('card', { cardId: 'challenge' });
  choice = waitingChoice(s.battle)!.choice; assert.equal(choice.playerId, 'b');
  s.answer('pass');
  while (waitingChoice(s.battle)?.resume.kind === 'counter') s.answer('pass');
  assert.equal(s.battle.seats[0].hand.length, 2);
  assert.ok(s.battle.discard.some(card => card.id === fake.id));
});

test('属性杀声明须与实体杀属性一致，火杀不能冒充普通杀通过质疑', () => {
  const s = setup(); const fire = s.give('a', 'standard-sha', 'fire');
  s.act('a', { type: 'use-skill', skillId: 'wind-guhuo', declaredCardId: 'standard-sha', materialIds: [fire.id], targetIds: ['b'] });
  s.answer('card', { cardId: 'challenge' });
  assert.equal(s.battle.seats[1].hp, 4);
  assert.ok(s.battle.discard.some(card => card.id === fire.id));
});

test('真实的蛊惑无懈被质疑后，质疑者获得缠怨且锦囊被抵消', () => {
  const s = setup(false, 1); const trick = s.give('a', 'standard-wuzhong'); const wuxie = s.give('b', 'standard-wuxie');
  s.act('a', { type: 'play-card', cardId: trick.id, targetId: 'a' });
  const choice = waitingChoice(s.battle)!.choice;
  const conversion = choice.conversions?.find(item => item.bluff && item.definitionId === 'standard-wuxie')!;
  s.act('b', { type: 'choose', choiceId: choice.id, selection: 'conversion', skillId: conversion.skillId, materialIds: [wuxie.id] });
  s.answer('card', { cardId: 'challenge' });
  while (waitingChoice(s.battle)?.resume.kind === 'counter') s.answer('pass');
  assert.equal(s.battle.seats[0].hand.length, 0);
  assert.ok(s.battle.seats[0].skills.some(skill => skill.id === 'wind-chanyuan'));
  assert.ok(s.battle.discard.some(card => card.id === wuxie.id));
});

test('借刀时可用蛊惑出杀，假牌作废后仍可选择放弃并交出武器', () => {
  const s = setup(false, 1); const trick = s.give('a', 'standard-jiedao');
  const weapon = s.give('b', 'standard-zhuge'); const fake = s.give('b', 'standard-shan');
  moveCard(s.battle, weapon.id, { kind: 'equipment', playerId: 'b', slot: 'weapon' });
  s.act('a', { type: 'play-card', cardId: trick.id, targetIds: ['b', 'c'] });
  while (waitingChoice(s.battle)?.resume.kind === 'counter') s.answer('pass');
  const choice = waitingChoice(s.battle)!.choice;
  assert.equal(choice.kind, 'forced-attack');
  const conversion = choice.conversions?.find(item => item.bluff && item.definitionId === 'standard-sha' && !item.nature)!;
  assert.ok(conversion);
  s.act('b', { type: 'choose', choiceId: choice.id, selection: 'conversion', skillId: conversion.skillId, materialIds: [fake.id] });
  s.answer('card', { cardId: 'challenge' });
  assert.equal(waitingChoice(s.battle)!.choice.kind, 'forced-attack');
  s.answer('pass');
  assert.ok(s.battle.seats[0].hand.some(card => card.id === weapon.id));
  assert.equal(s.battle.seats[2].hp, 4);
});

test('濒死时可以蛊惑声明桃自救，真桃被质疑后仍回复体力', () => {
  const s = setup(false, 1); const tao = s.give('b', 'standard-tao');
  s.battle.seats[1].hp = 0;
  enqueueEvents(s.battle, [{ type: 'dying', targetId: 'b' }]); drain(s.battle, s.mode, registry);
  if (waitingChoice(s.battle)!.choice.playerId === 'a') s.answer('pass');
  const choice = waitingChoice(s.battle)!.choice;
  const conversion = choice.conversions?.find(item => item.bluff && item.definitionId === 'standard-tao')!;
  assert.ok(conversion);
  s.act('b', { type: 'choose', choiceId: choice.id, selection: 'conversion', skillId: conversion.skillId, materialIds: [tao.id] });
  s.answer('card', { cardId: 'challenge' });
  assert.equal(s.battle.seats[1].hp, 1);
  assert.equal(s.battle.seats[1].eliminated, false);
  assert.ok(s.battle.seats[0].skills.some(skill => skill.id === 'wind-chanyuan'));
});

test('无人质疑的假杀仍具有实体伤害牌，奸雄可以获得该牌', () => {
  const s = setup();
  s.battle.seats[1] = createSeat({ id: 'b', nickname: 'b' }, registry.heroes.get('standard-caocao')!, 'b');
  const card = s.give('a', 'standard-shan');
  s.act('a', { type: 'use-skill', skillId: 'wind-guhuo', declaredCardId: 'standard-sha', materialIds: [card.id], targetIds: ['b'] });
  for (let i = 0; i < 3; i++) s.answer('card', { cardId: 'trust' });
  assert.equal(waitingChoice(s.battle)!.choice.kind, 'respond'); s.answer('pass');
  assert.equal(waitingChoice(s.battle)!.choice.kind, 'trigger'); s.answer('accept');
  assert.ok(s.battle.seats[1].hand.some(item => item.id === card.id));
});

test('机器人能选择声明和质疑，且不会通过视图看到暗置牌', () => {
  const s = setup(); const fake = s.give('a', 'standard-shan');
  const view = rules.view(s.battle as unknown as Json, 'a');
  const action = activeAction(view, 'a') as Record<string, Json>;
  assert.equal(action.type, 'use-skill'); assert.equal(action.skillId, 'wind-guhuo');
  s.act('a', action);
  const challenger = waitingChoice(s.battle)!.choice.playerId;
  const otherView = rules.view(s.battle as unknown as Json, challenger);
  assert.ok(!JSON.stringify(otherView).includes(fake.id));
  const response = activeAction(otherView, challenger) as Record<string, Json>;
  assert.ok(['trust', 'challenge'].includes(String(response.cardId)));
  s.act(challenger, response);
});

test('蛊惑界面先声明牌面，再选择实体牌和目标', async () => {
  const s = setup(); const material = s.give('a', 'standard-shan');
  const view = rules.view(s.battle as unknown as Json, 'a') as unknown as BattleView;
  const dom = new JSDOM('<main></main><div id="layer"></div>', { url: 'http://localhost/' }); const win = dom.window;
  const old = { document: globalThis.document, window: globalThis.window, HTMLButtonElement: globalThis.HTMLButtonElement,
    requestAnimationFrame: globalThis.requestAnimationFrame, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = win.document; globalThis.window = win as unknown as Window & typeof globalThis; globalThis.HTMLButtonElement = win.HTMLButtonElement;
  globalThis.requestAnimationFrame = (() => 0) as typeof requestAnimationFrame;
  globalThis.matchMedia = (() => ({ matches: true })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = win.getComputedStyle.bind(win) as typeof getComputedStyle;
  const actions: Json[] = [];
  const props = { player: { id: 'a', nickname: 'a' }, connected: true, message: '', asset: () => '/asset.png',
    room: { phase: 'playing', matchId: 'one', modeId: 'duel', name: '测试', hostId: 'a' }, game: { modes: [{ id: 'duel', label: '测试' }] },
    controls: { play: async (action: Json) => { actions.push(action); return true; } } } as unknown as GameRoomProps;
  try {
    const renderer = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, win.document.querySelector<HTMLElement>('#layer')!);
    const table = renderer.render(props, view); win.document.querySelector('main')!.append(table);
    [...table.querySelectorAll<HTMLButtonElement>('.duel-toolbar button')].find(button => button.textContent === '蛊惑')!.click();
    const declared = [...table.querySelectorAll<HTMLButtonElement>('.duel-bluff-options button')].find(button => button.getAttribute('aria-label') === '杀')!;
    assert.ok(declared); declared.click();
    table.querySelector<HTMLButtonElement>(`.duel-hand [data-card-id="${material.id}"]`)!.click();
    const target = table.querySelector<HTMLButtonElement>('.duel-seat[data-player-id="b"] .duel-target')!;
    assert.equal(target.disabled, false); target.click();
    const confirm = [...table.querySelectorAll<HTMLButtonElement>('.duel-toolbar button')].find(button => button.textContent === '确认发动')!;
    assert.equal(confirm.disabled, false); confirm.click(); await Promise.resolve();
    assert.deepEqual(actions[0], { type: 'use-skill', turn: 1, skillId: 'wind-guhuo', declaredCardId: 'standard-sha', materialIds: [material.id], targetIds: ['b'] });
    renderer.reset();
  } finally { Object.assign(globalThis, old); win.close(); }
});

test('质疑界面展示牌背与真、假选项，翻开后才渲染实体牌', async () => {
  const s = setup(true); const card = s.give('a', 'standard-sha');
  s.act('a', { type: 'use-skill', skillId: 'wind-guhuo', declaredCardId: 'standard-sha', materialIds: [card.id], targetIds: ['b'] });
  const dom = new JSDOM('<main></main><div id="layer"></div>', { url: 'http://localhost/' }); const win = dom.window;
  const old = { document: globalThis.document, window: globalThis.window, HTMLButtonElement: globalThis.HTMLButtonElement,
    requestAnimationFrame: globalThis.requestAnimationFrame, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = win.document; globalThis.window = win as unknown as Window & typeof globalThis; globalThis.HTMLButtonElement = win.HTMLButtonElement;
  globalThis.requestAnimationFrame = (() => 0) as typeof requestAnimationFrame;
  globalThis.matchMedia = (() => ({ matches: true })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = win.getComputedStyle.bind(win) as typeof getComputedStyle;
  const actions: Json[] = [];
  const props = { player: { id: 'b', nickname: 'b' }, connected: true, message: '', asset: () => '/asset.png',
    room: { phase: 'playing', matchId: 'one', modeId: 'duel', name: '测试', hostId: 'a' }, game: { modes: [{ id: 'duel', label: '测试' }] },
    controls: { play: async (action: Json) => { actions.push(action); return true; } } } as unknown as GameRoomProps;
  try {
    const renderer = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, win.document.querySelector<HTMLElement>('#layer')!);
    let table = renderer.render(props, rules.view(s.battle as unknown as Json, 'b') as unknown as BattleView); win.document.querySelector('main')!.append(table);
    assert.ok(table.querySelector('.duel-bluff-back'));
    assert.equal(table.querySelector('.duel-bluff-front'), null);
    const challenge = table.querySelector<HTMLButtonElement>('.duel-bluff-decision.challenge')!;
    assert.match(challenge.textContent ?? '', /假.*质疑/); challenge.click(); await Promise.resolve();
    assert.equal((actions[0] as Record<string, Json>).cardId, 'challenge');
    s.answer('card', { cardId: 'challenge' });
    table = renderer.render(props, rules.view(s.battle as unknown as Json, 'b') as unknown as BattleView); win.document.querySelector('main')!.replaceChildren(table);
    assert.ok(table.querySelector(`.duel-bluff-front[data-card-id="${card.id}"]`));
    assert.match(table.querySelector('.duel-bluff-vote')?.textContent ?? '', /质疑/);
    renderer.reset();
  } finally { Object.assign(globalThis, old); win.close(); }
});
