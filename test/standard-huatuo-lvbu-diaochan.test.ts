import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import type { GameRoomProps, Json } from '../packages/protocol/index.ts';
import type { BattleView } from '../plugins/three-kingdoms-duel/model.ts';
import { createBattle, applyAction } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { enqueueEvents } from '../plugins/three-kingdoms-duel/engine/frames.ts';
import { drain, waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { createSeat, moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { createBattleTable } from '../plugins/three-kingdoms-duel/battle-table.ts';
import { standardPool } from '../plugins/three-kingdoms-duel/cards/standard-pool.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';

const players = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id, nickname: id }));
function setup(heroes: string[]) {
  const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, drawPerTurn: 0, firstPlayer: () => 'a', result: () => null, pool: standardPool,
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

test('华佗、吕布、貂蝉及标准技能已注册', () => {
  for (const [id, gender, hp, skills] of [
    ['huatuo', 'male', 3, ['qingnang', 'jijiu']], ['lvbu', 'male', 4, ['wushuang']], ['diaochan', 'female', 3, ['lijian', 'biyue']],
  ] as const) {
    const hero = registry.heroes.get('standard-' + id)!;
    assert.equal(hero.faction, 'qun'); assert.equal(hero.gender, gender); assert.equal(hero.maxHp, hp);
    assert.deepEqual(hero.defaultSkillIds, skills.map(skill => 'standard-' + skill));
  }
  assert.deepEqual(registry.skills.get('standard-wushuang')!.types, ['锁定技']);
});

test('青囊只可弃置手牌治疗已受伤角色，每出牌阶段限一次', () => {
  const s = setup(['standard-huatuo']); s.battle.seats[1].hp = 2;
  const cost = s.give('a', 'standard-sha'); const weapon = s.give('a', 'standard-qinggang');
  moveCard(s.battle, weapon.id, { kind: 'equipment', playerId: 'a', slot: 'weapon' });
  const skill = s.view('a').skills.find(item => item.id === 'standard-qingnang')!;
  assert.deepEqual(skill.targets.ids, ['b']); assert.ok(skill.materialIds.includes(cost.id)); assert.ok(!skill.materialIds.includes(weapon.id));
  assert.throws(() => s.act('a', { type: 'use-skill', skillId: 'standard-qingnang', materialIds: [weapon.id], targetId: 'b' }));
  assert.throws(() => s.act('a', { type: 'use-skill', skillId: 'standard-qingnang', materialIds: [cost.id], targetId: 'c' }));
  s.act('a', { type: 'use-skill', skillId: 'standard-qingnang', materialIds: [cost.id], targetId: 'b' });
  assert.equal(s.battle.seats[1].hp, 3); assert.ok(s.battle.discard.some(card => card.id === cost.id));
  assert.equal(s.battle.recoveryEffects?.at(-1)?.label, '青囊');
  assert.throws(() => s.act('a', { type: 'use-skill', skillId: 'standard-qingnang', materialIds: [cost.id], targetId: 'b' }));
});

test('青囊可点击整张本方武将牌选择自己，并显示和取消选中状态', async () => {
  for (const otherHurt of [false, true]) {
    const s = setup(['standard-huatuo']);
    s.battle.seats[0].hp = 2;
    if (otherHurt) s.battle.seats[1].hp = 2;
    const cost = s.give('a', 'standard-sha');
    const peach = s.give('a', 'standard-tao');
    const view = s.view('a');
    const dom = new JSDOM('<main></main><div id="layer"></div>', { url: 'http://localhost/' }), win = dom.window;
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
      const button = (text: string) => [...table.querySelectorAll<HTMLButtonElement>('.duel-toolbar button')].find(node => node.textContent === text)!;
      button('青囊').click();
      table.querySelector<HTMLButtonElement>(`.duel-hand [data-card-id="${cost.id}"]`)!.click();
      const own = table.querySelector<HTMLElement>('.duel-seat[data-player-id="a"]')!;
      const self = own.querySelector<HTMLButtonElement>('.duel-target-overlay')!;
      assert.equal(self.disabled, false);
      assert.equal(self.textContent, '');
      assert.equal(button('确认发动').disabled, true);
      assert.ok(!own.classList.contains('targeted'));
      self.click();
      assert.equal(self.getAttribute('aria-pressed'), 'true');
      assert.ok(own.classList.contains('targeted'));
      assert.equal(button('确认发动').disabled, false);
      self.click();
      assert.equal(self.getAttribute('aria-pressed'), 'false');
      assert.ok(!own.classList.contains('targeted'));
      assert.equal(button('确认发动').disabled, true);
      if (otherHurt) {
        const other = table.querySelector<HTMLElement>('.duel-seat[data-player-id="b"]')!;
        other.querySelector<HTMLButtonElement>('.duel-target-overlay')!.click();
        assert.ok(other.classList.contains('targeted'));
        self.click();
        assert.ok(!other.classList.contains('targeted'));
      } else self.click();
      assert.ok(own.classList.contains('targeted'));
      button('确认发动').click(); await Promise.resolve();
      assert.deepEqual(actions[0], { type: 'use-skill', turn: 1, skillId: 'standard-qingnang', materialIds: [cost.id], targetIds: ['a'] });
      table.querySelector<HTMLButtonElement>(`.duel-hand [data-card-id="${peach.id}"]`)!.click();
      assert.ok(own.classList.contains('targeted'));
      assert.equal(button('确认出牌').disabled, false);
      button('确认出牌').click(); await Promise.resolve();
      assert.deepEqual(actions[1], { type: 'play-card', turn: 1, cardId: peach.id, targetIds: ['a'] });
      if (!otherHurt) {
        const choiceView = structuredClone(view);
        choiceView.choice = { kind: 'select-players', own: { id: 'choose-self', text: '选择目标', cardIds: [], playerIds: ['a'], min: 1, max: 1, canPass: false } };
        choiceView.waiting = { title: '请选择目标', own: true };
        const choiceTable = renderer.render(props, choiceView);
        const choiceOwn = choiceTable.querySelector<HTMLElement>('.duel-seat[data-player-id="a"]')!;
        const choiceTarget = choiceOwn.querySelector<HTMLButtonElement>('.duel-target-overlay')!;
        const choiceConfirm = [...choiceTable.querySelectorAll<HTMLButtonElement>('.duel-toolbar button')].find(node => node.textContent === '确认目标')!;
        assert.equal(choiceConfirm.disabled, true);
        assert.equal(choiceTarget.disabled, false);
        choiceTarget.click();
        assert.ok(choiceOwn.classList.contains('targeted'));
        assert.equal(choiceConfirm.disabled, false);
        choiceConfirm.click(); await Promise.resolve();
        assert.deepEqual(actions[2], { type: 'choose', turn: 1, choiceId: 'choose-self', selection: 'players', playerIds: ['a'] });
      }
      renderer.reset();
    } finally { Object.assign(globalThis, old); win.close(); }
  }
});

test('急救在回合外可连续将红色手牌和装备当桃救援', () => {
  const s = setup(['frontier-captain', 'frontier-captain', 'standard-huatuo']);
  const hand = s.give('c', 'standard-sha', 'heart'); const weapon = s.give('c', 'standard-qinggang', 'diamond');
  moveCard(s.battle, weapon.id, { kind: 'equipment', playerId: 'c', slot: 'weapon' });
  const black = s.give('c', 'standard-sha', 'club'); s.battle.seats[1].hp = 1;
  s.run({ type: 'damage', sourceId: 'a', targetId: 'b', amount: 2, label: '伤害' });
  s.answer('pass'); let choice = waitingChoice(s.battle)!.choice; assert.equal(choice.playerId, 'c');
  const option = choice.conversions!.find(item => item.skillId === 'standard-jijiu')!;
  assert.ok(option.materialIds.includes(hand.id) && option.materialIds.includes(weapon.id)); assert.ok(!option.materialIds.includes(black.id));
  assert.throws(() => s.answer('conversion', { skillId: option.skillId, materialIds: [black.id] }));
  s.answer('conversion', { skillId: option.skillId, materialIds: [hand.id] }); assert.equal(s.battle.seats[1].hp, 0);
  choice = waitingChoice(s.battle)!.choice; assert.equal(choice.playerId, 'c');
  s.answer('conversion', { skillId: option.skillId, materialIds: [weapon.id] });
  assert.equal(s.battle.seats[1].hp, 1); assert.equal(s.battle.seats[2].equipment.weapon, null);
  assert.ok([hand.id, weapon.id].every(id => s.battle.discard.some(card => card.id === id)));
});

test('急救不能在华佗自己的回合使用，牌池没有实体桃时仍可救援', () => {
  const own = setup(['standard-huatuo']); own.give('a', 'standard-sha', 'heart'); own.battle.seats[1].hp = 1;
  own.run({ type: 'damage', targetId: 'b', amount: 1, label: '伤害' });
  for (const id of ['b', 'c', 'd', 'e']) { assert.equal(waitingChoice(own.battle)!.choice.playerId, id); own.answer('pass'); }
  assert.equal(waitingChoice(own.battle)!.choice.playerId, 'a');
  assert.ok(!waitingChoice(own.battle)!.choice.conversions?.some(item => item.skillId === 'standard-jijiu'));
  const noPeach = setup(['frontier-captain', 'frontier-captain', 'standard-huatuo']);
  const red = noPeach.give('c', 'standard-sha', 'heart'); noPeach.battle.responseWindows = noPeach.battle.responseWindows.filter(window => window !== 'rescue');
  noPeach.battle.seats[1].hp = 1; noPeach.run({ type: 'damage', targetId: 'b', amount: 1, label: '伤害' });
  assert.equal(waitingChoice(noPeach.battle)!.choice.playerId, 'b'); noPeach.answer('pass');
  noPeach.answer('conversion', { skillId: 'standard-jijiu', materialIds: [red.id] }); assert.equal(noPeach.battle.seats[1].hp, 1);
});

test('急救界面可选择红色装备并提交救援', async () => {
  const s = setup(['frontier-captain', 'frontier-captain', 'standard-huatuo']);
  const weapon = s.give('c', 'standard-qinggang', 'diamond'); moveCard(s.battle, weapon.id, { kind: 'equipment', playerId: 'c', slot: 'weapon' });
  s.battle.seats[1].hp = 1; s.run({ type: 'damage', targetId: 'b', amount: 1, label: '伤害' }); s.answer('pass');
  const view = s.view('c'); const dom = new JSDOM('<main></main><div id="layer"></div>', { url: 'http://localhost/' }), win = dom.window;
  const old = { document: globalThis.document, window: globalThis.window, HTMLButtonElement: globalThis.HTMLButtonElement,
    requestAnimationFrame: globalThis.requestAnimationFrame, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = win.document; globalThis.window = win as unknown as Window & typeof globalThis; globalThis.HTMLButtonElement = win.HTMLButtonElement;
  globalThis.requestAnimationFrame = (() => 0) as typeof requestAnimationFrame; globalThis.matchMedia = (() => ({ matches: true })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = win.getComputedStyle.bind(win) as typeof getComputedStyle; const actions: Json[] = [];
  const props = { player: { id: 'c', nickname: 'c' }, connected: true, message: '', asset: () => '/asset.png',
    room: { phase: 'playing', matchId: 'one', modeId: 'duel', name: '测试', hostId: 'a' }, game: { modes: [{ id: 'duel', label: '测试' }] },
    controls: { play: async (action: Json) => { actions.push(action); return true; } } } as unknown as GameRoomProps;
  try {
    const table = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, win.document.querySelector<HTMLElement>('#layer')!).render(props, view);
    win.document.querySelector('main')!.append(table);
    const button = [...table.querySelectorAll<HTMLButtonElement>('.duel-toolbar button')].find(el => el.textContent === '急救')!; button.click();
    table.querySelector<HTMLElement>(`.duel-own-equipment [data-card-id="${weapon.id}"]`)!.click();
    const confirm = [...table.querySelectorAll<HTMLButtonElement>('.duel-toolbar button')].find(el => el.textContent?.includes('张牌出桃'))!;
    assert.equal(confirm.disabled, false); confirm.click(); await Promise.resolve();
    assert.deepEqual(actions[0], { type: 'choose', turn: 1, choiceId: view.choice!.own!.id, selection: 'conversion', skillId: 'standard-jijiu', materialIds: [weapon.id] });
  } finally {
    globalThis.document = old.document; globalThis.window = old.window; globalThis.HTMLButtonElement = old.HTMLButtonElement;
    globalThis.requestAnimationFrame = old.requestAnimationFrame; globalThis.matchMedia = old.matchMedia; globalThis.getComputedStyle = old.getComputedStyle; win.close();
  }
});

test('无双的杀需要两张闪，第一张后放弃仍受到完整伤害', () => {
  for (const secondDodge of [false, true]) {
    const s = setup(['standard-lvbu']); const sha = s.give('a', 'standard-sha');
    const first = s.give('b', 'standard-shan'); const second = secondDodge ? s.give('b', 'standard-shan') : null;
    s.act('a', { type: 'play-card', cardId: sha.id, targetId: 'b' });
    assert.match(waitingChoice(s.battle)!.choice.text, /2 张闪/); s.answer('card', { cardId: first.id });
    assert.equal(s.battle.seats[1].hp, 4); assert.equal(waitingChoice(s.battle)!.choice.playerId, 'b');
    s.answer(second ? 'card' : 'pass', second ? { cardId: second.id } : {});
    assert.equal(s.battle.seats[1].hp, second ? 4 : 3);
    assert.equal(s.battle.history.filter(entry => entry.type === 'slash-dodged').length, second ? 1 : 0);
  }
});

test('无双对高伤害的杀仍需两张闪，闪避次数与伤害值独立', () => {
  const s = setup(['standard-lvbu']); const first = s.give('b', 'standard-shan'), second = s.give('b', 'standard-shan');
  s.run({ type: 'attack', sourceId: 'a', targetId: 'b', amount: 2, label: '杀', originCard: { definitionId: 'standard-sha', playerId: 'a' } });
  s.answer('card', { cardId: first.id }); s.answer('card', { cardId: second.id });
  assert.equal(s.battle.seats[1].hp, 4); assert.equal(s.battle.history.filter(entry => entry.type === 'slash-dodged').length, 1);
});

test('无双的两次闪可分别由八卦阵判定提供', () => {
  const s = setup(['standard-lvbu']); const sha = s.give('a', 'standard-sha'); const armor = s.give('b', 'standard-bagua');
  moveCard(s.battle, armor.id, { kind: 'equipment', playerId: 'b', slot: 'armor' });
  const first = s.battle.deck[0], second = s.battle.deck[1]; first.suit = 'heart'; second.suit = 'diamond';
  s.act('a', { type: 'play-card', cardId: sha.id, targetId: 'b' });
  assert.equal(waitingChoice(s.battle)!.choice.kind, 'trigger'); s.answer('accept');
  assert.equal(waitingChoice(s.battle)!.choice.kind, 'trigger'); s.answer('accept');
  assert.equal(s.battle.seats[1].hp, 4); assert.equal(waitingChoice(s.battle), null);
  assert.ok([first.id, second.id].every(id => s.battle.discard.some(card => card.id === id)));
});

test('无双可先用倾国再用手牌闪，未补足时伤害仍归属于原杀', () => {
  for (const secondDodge of [false, true]) {
    const s = setup(['standard-lvbu', 'standard-caocao']);
    s.battle.seats[1].skills.push({ id: 'standard-qingguo', source: { kind: 'effect', id: 'test' } });
    const sha = s.give('a', 'standard-sha'); const black = s.give('b', 'standard-tao', 'club');
    const shan = secondDodge ? s.give('b', 'standard-shan') : null;
    s.act('a', { type: 'play-card', cardId: sha.id, targetId: 'b' });
    s.answer('conversion', { skillId: 'standard-qingguo', materialIds: [black.id] });
    s.answer(shan ? 'card' : 'pass', shan ? { cardId: shan.id } : {});
    if (shan) assert.equal(s.battle.seats[1].hp, 4);
    else {
      assert.equal(s.battle.seats[1].hp, 3);
      const loss = s.battle.history.findLast(entry => entry.type === 'hp-lost' && entry.ids?.[0] === 'b');
      assert.notEqual(loss?.skillCause?.skillId, 'standard-qingguo');
      assert.equal(waitingChoice(s.battle)!.choice.kind, 'trigger'); s.answer('accept');
      assert.ok(s.battle.seats[1].hand.some(card => card.id === sha.id));
    }
  }
});

test('无双的杀全部被闪避后，才询问青龙偃月刀追击', () => {
  const s = setup(['standard-lvbu']); const weapon = s.give('a', 'standard-qinglong');
  moveCard(s.battle, weapon.id, { kind: 'equipment', playerId: 'a', slot: 'weapon' });
  const sha = s.give('a', 'standard-sha'); s.give('a', 'standard-sha');
  const first = s.give('b', 'standard-shan'), second = s.give('b', 'standard-shan');
  s.act('a', { type: 'play-card', cardId: sha.id, targetId: 'b' }); s.answer('card', { cardId: first.id });
  assert.equal(waitingChoice(s.battle)!.choice.playerId, 'b'); s.answer('card', { cardId: second.id });
  assert.equal(waitingChoice(s.battle)!.choice.playerId, 'a'); assert.match(waitingChoice(s.battle)!.choice.text, /青龙/);
  s.answer('pass'); assert.equal(s.battle.seats[1].hp, 4);
});

test('护驾可以分别为无双的两次闪提供响应', () => {
  const s = setup(['standard-lvbu', 'standard-caocao', 'standard-xuzhu']);
  s.battle.seats[0].identity = '反贼'; s.battle.seats[1].identity = '主公';
  const sha = s.give('a', 'standard-sha'); const first = s.give('c', 'standard-shan'), second = s.give('c', 'standard-shan');
  s.act('a', { type: 'play-card', cardId: sha.id, targetId: 'b' });
  for (const card of [first, second]) {
    assert.equal(waitingChoice(s.battle)!.choice.playerId, 'b'); s.answer('pass'); s.answer('accept');
    assert.equal(waitingChoice(s.battle)!.choice.playerId, 'c'); s.answer('card', { cardId: card.id });
  }
  assert.equal(s.battle.seats[1].hp, 4); assert.equal(waitingChoice(s.battle), null);
});

test('无双的两次护驾均可由协助者的八卦判定提供', () => {
  const s = setup(['standard-lvbu', 'standard-caocao', 'standard-xuzhu']);
  s.battle.seats[0].identity = '反贼'; s.battle.seats[1].identity = '主公';
  const sha = s.give('a', 'standard-sha'); const armor = s.give('c', 'standard-bagua');
  moveCard(s.battle, armor.id, { kind: 'equipment', playerId: 'c', slot: 'armor' });
  s.battle.deck[0].suit = 'heart'; s.battle.deck[1].suit = 'diamond';
  s.act('a', { type: 'play-card', cardId: sha.id, targetId: 'b' });
  for (let i = 0; i < 2; i++) {
    assert.equal(waitingChoice(s.battle)!.choice.playerId, 'b'); s.answer('pass'); s.answer('accept');
    assert.equal(waitingChoice(s.battle)!.choice.playerId, 'c'); assert.match(waitingChoice(s.battle)!.choice.text, /八卦阵/); s.answer('accept');
  }
  assert.equal(s.battle.seats[1].hp, 4); assert.equal(waitingChoice(s.battle), null);
});

test('无双的多次响应在状态序列化恢复后仍保留剩余次数', () => {
  const s = setup(['standard-lvbu']); const sha = s.give('a', 'standard-sha');
  const first = s.give('b', 'standard-shan'), second = s.give('b', 'standard-shan');
  s.act('a', { type: 'play-card', cardId: sha.id, targetId: 'b' }); s.answer('card', { cardId: first.id });
  const restored = JSON.parse(JSON.stringify(s.battle)) as typeof s.battle;
  const choice = waitingChoice(restored)!.choice; assert.equal(choice.playerId, 'b');
  applyAction(restored, s.mode, registry, 'b', { type: 'choose', turn: restored.turn, choiceId: choice.id, selection: 'card', cardId: second.id });
  assert.equal(restored.seats[1].hp, 4); assert.equal(waitingChoice(restored), null);
});

test('无双的决斗需对手连续打出两张杀后才轮换', () => {
  const s = setup(['standard-lvbu']); const duelCard = s.give('a', 'standard-juedou');
  const aSha = s.give('a', 'standard-sha'), first = s.give('b', 'standard-sha'), second = s.give('b', 'standard-sha');
  s.act('a', { type: 'play-card', cardId: duelCard.id, targetId: 'b' });
  assert.match(waitingChoice(s.battle)!.choice.text, /2 张杀/); s.answer('card', { cardId: first.id });
  assert.equal(waitingChoice(s.battle)!.choice.playerId, 'b'); s.answer('card', { cardId: second.id });
  assert.equal(waitingChoice(s.battle)!.choice.playerId, 'a'); s.answer('card', { cardId: aSha.id });
  assert.equal(s.battle.seats[1].hp, 3); assert.equal(s.battle.impact?.sourceId, 'a');
});

test('吕布成为决斗目标时，对方每轮仍需打出两张杀', () => {
  const s = setup(['frontier-captain', 'standard-lvbu']); const duelCard = s.give('a', 'standard-juedou');
  const bSha = s.give('b', 'standard-sha'), aSha = s.give('a', 'standard-sha');
  s.act('a', { type: 'play-card', cardId: duelCard.id, targetId: 'b' });
  s.answer('card', { cardId: bSha.id }); assert.match(waitingChoice(s.battle)!.choice.text, /2 张杀/);
  s.answer('card', { cardId: aSha.id }); assert.equal(s.battle.seats[0].hp, 3); assert.equal(s.battle.impact?.sourceId, 'b');
});

test('两个拥有无双的角色决斗时，双方每轮都需打出两张杀', () => {
  const s = setup(['standard-lvbu', 'standard-lvbu']); const duelCard = s.give('a', 'standard-juedou');
  const b1 = s.give('b', 'standard-sha'), b2 = s.give('b', 'standard-sha'), a1 = s.give('a', 'standard-sha'), a2 = s.give('a', 'standard-sha');
  s.act('a', { type: 'play-card', cardId: duelCard.id, targetId: 'b' });
  s.answer('card', { cardId: b1.id }); s.answer('card', { cardId: b2.id });
  assert.match(waitingChoice(s.battle)!.choice.text, /2 张杀/); s.answer('card', { cardId: a1.id }); s.answer('card', { cardId: a2.id });
  assert.equal(s.battle.seats[1].hp, 3); assert.equal(s.battle.impact?.sourceId, 'a');
});

test('离间保留选人顺序，不可被无懈，决斗没有实体牌', () => {
  const s = setup(['standard-diaochan', 'standard-lvbu', 'standard-caocao', 'standard-zhenji']);
  const cost = s.give('a', 'standard-tao'); const counter = s.give('d', 'standard-wuxie');
  const skill = s.view('a').skills.find(item => item.id === 'standard-lijian')!;
  assert.ok(skill.orderedTargets?.pairs.c.includes('b')); assert.ok(!skill.orderedTargets?.pairs.c.includes('d'));
  assert.throws(() => s.act('a', { type: 'use-skill', skillId: 'standard-lijian', materialIds: [cost.id], targetIds: ['c', 'd'] }));
  s.act('a', { type: 'use-skill', skillId: 'standard-lijian', materialIds: [cost.id], targetIds: ['c', 'b'] });
  assert.equal(s.battle.seats[2].hp, 3); assert.equal(s.battle.impact?.sourceId, 'b'); assert.equal(s.battle.impact?.targetId, 'c');
  assert.equal(waitingChoice(s.battle), null); assert.ok(s.battle.seats[3].hand.some(card => card.id === counter.id));
  assert.ok(s.battle.discard.some(card => card.id === cost.id)); assert.ok(!s.battle.seats[2].hand.some(card => card.id === cost.id));
  assert.ok(!s.battle.history.some(entry => entry.type === 'skill-triggered' && entry.ids?.includes('standard-jianxiong')));
});

test('离间不能选择女性、自己或空城目标，可弃装备并每回合限一次', () => {
  const s = setup(['standard-diaochan', 'standard-zhugeliang', 'standard-lvbu', 'standard-zhenji']);
  const weapon = s.give('a', 'standard-qinggang'); moveCard(s.battle, weapon.id, { kind: 'equipment', playerId: 'a', slot: 'weapon' });
  const skill = s.view('a').skills.find(item => item.id === 'standard-lijian')!;
  assert.ok(!skill.orderedTargets?.pairs.b); assert.ok(skill.orderedTargets?.pairs.c.includes('b'));
  assert.throws(() => s.act('a', { type: 'use-skill', skillId: 'standard-lijian', materialIds: [weapon.id], targetIds: ['b', 'c'] }));
  s.act('a', { type: 'use-skill', skillId: 'standard-lijian', materialIds: [weapon.id], targetIds: ['c', 'b'] });
  assert.equal(s.battle.seats[0].equipment.weapon, null); assert.equal(s.battle.seats[2].hp, 3);
  assert.ok(!s.view('a').skills.some(item => item.id === 'standard-lijian'));
});

test('闭月可在结束阶段选择摸牌或放弃', () => {
  for (const accept of [true, false]) {
    const s = setup(['standard-diaochan']); const before = s.battle.seats[0].hand.length;
    s.act('a', { type: 'end-turn' }); assert.equal(waitingChoice(s.battle)!.choice.kind, 'trigger');
    s.answer(accept ? 'accept' : 'pass'); assert.equal(s.battle.seats[0].hand.length, before + Number(accept));
  }
});

test('离间界面按点击顺序显示并提交两个角色', async () => {
  const s = setup(['standard-diaochan', 'standard-lvbu', 'standard-caocao']); const cost = s.give('a', 'standard-tao');
  const view = s.view('a'); const dom = new JSDOM('<main></main><div id="layer"></div>', { url: 'http://localhost/' }), win = dom.window;
  const old = { document: globalThis.document, window: globalThis.window, HTMLButtonElement: globalThis.HTMLButtonElement,
    requestAnimationFrame: globalThis.requestAnimationFrame, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = win.document; globalThis.window = win as unknown as Window & typeof globalThis; globalThis.HTMLButtonElement = win.HTMLButtonElement;
  globalThis.requestAnimationFrame = (() => 0) as typeof requestAnimationFrame; globalThis.matchMedia = (() => ({ matches: true })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = win.getComputedStyle.bind(win) as typeof getComputedStyle; const actions: Json[] = [];
  const props = { player: { id: 'a', nickname: 'a' }, connected: true, message: '', asset: () => '/asset.png',
    room: { phase: 'playing', matchId: 'one', modeId: 'duel', name: '测试', hostId: 'a' }, game: { modes: [{ id: 'duel', label: '测试' }] },
    controls: { play: async (action: Json) => { actions.push(action); return true; } } } as unknown as GameRoomProps;
  try {
    const table = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, win.document.querySelector<HTMLElement>('#layer')!).render(props, view);
    win.document.querySelector('main')!.append(table);
    const button = [...table.querySelectorAll<HTMLButtonElement>('.duel-toolbar button')].find(el => el.textContent === '离间')!; button.click();
    table.querySelector<HTMLButtonElement>(`.duel-hand [data-card-id="${cost.id}"]`)!.click();
    const first = table.querySelector<HTMLButtonElement>('.duel-seat[data-player-id="c"] .duel-target')!;
    const second = table.querySelector<HTMLButtonElement>('.duel-seat[data-player-id="b"] .duel-target')!;
    first.click(); assert.equal(first.dataset.targetLabel, '先出杀'); second.click(); assert.equal(second.dataset.targetLabel, '使用决斗');
    const confirm = [...table.querySelectorAll<HTMLButtonElement>('.duel-toolbar button')].find(el => el.textContent === '确认发动')!;
    assert.equal(confirm.disabled, false); confirm.click(); await Promise.resolve();
    assert.deepEqual(actions[0], { type: 'use-skill', turn: 1, skillId: 'standard-lijian', materialIds: [cost.id], targetIds: ['c', 'b'] });
  } finally {
    globalThis.document = old.document; globalThis.window = old.window; globalThis.HTMLButtonElement = old.HTMLButtonElement;
    globalThis.requestAnimationFrame = old.requestAnimationFrame; globalThis.matchMedia = old.matchMedia; globalThis.getComputedStyle = old.getComputedStyle; win.close();
  }
});
