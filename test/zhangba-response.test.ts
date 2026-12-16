import assert from 'node:assert/strict';
import test from 'node:test';
import type { Json } from '../packages/protocol/index.ts';
import type { Battle, BattleView } from '../plugins/three-kingdoms-duel/model.ts';
import { createBattle, applyAction } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { createSeat, moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { standardPool } from '../plugins/three-kingdoms-duel/cards/standard-pool.ts';

const entries = [
  { id: 'standard-sha', defaultCount: 2 }, { id: 'standard-tao', defaultCount: 4 },
  { id: 'standard-nanman', defaultCount: 1 }, { id: 'standard-juedou', defaultCount: 1 },
  { id: 'standard-jiedao', defaultCount: 1 }, { id: 'standard-zhangba', defaultCount: 1 },
];
const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, firstPlayer: () => 'a', result: () => null,
  pool: { ...standardPool, entries },
  setup(players: Parameters<typeof duel.setup>[0], rules: typeof registry) {
    return players.map(player => createSeat(player, rules.heroes.get('frontier-captain')!, player.id));
  },
};
const counts = Object.fromEntries(entries.map(entry => [entry.id, entry.defaultCount]));
function setup(ids = ['a', 'b']) {
  const battle = createBattle(mode, registry, ids.map(id => ({ id, nickname: id })), { cardCounts: counts }, 123);
  const give = (playerId: string, definition: string) => moveCard(battle, battle.deck.find(card => card.definition === definition)!.id, { kind: 'hand', playerId });
  const equip = (playerId: string) => {
    const weapon = give(playerId, 'standard-zhangba');
    moveCard(battle, weapon.id, { kind: 'equipment', playerId, slot: 'weapon' });
    return weapon;
  };
  const act = (playerId: string, action: object) => applyAction(battle, mode, registry, playerId, { turn: battle.turn, ...action });
  return { battle, give, equip, act };
}
function convert(battle: Battle, act: (id: string, value: object) => void, playerId: string, ids: string[]) {
  const choice = waitingChoice(battle)!.choice;
  assert.equal(choice.playerId, playerId);
  assert.equal(choice.conversions?.[0]?.skillId, 'standard-zhangba');
  act(playerId, { type: 'choose', choiceId: choice.id, selection: 'conversion', skillId: 'standard-zhangba', materialIds: ids });
}

test('南蛮响应：双手牌合法性、隐私、序列化和清理', () => {
  const { battle, give, equip, act } = setup();
  const nanman = give('a', 'standard-nanman');
  equip('b');
  const one = give('b', 'standard-tao');
  const two = give('b', 'standard-tao');
  const outsider = give('a', 'standard-tao');
  act('a', { type: 'play-card', cardId: nanman.id, targetIds: ['b'] });
  const choice = waitingChoice(battle)!.choice;
  assert.equal(choice.kind, 'respond');
  assert.deepEqual(choice.cardIds, []);
  assert.deepEqual(choice.conversions?.[0].materialIds.sort(), [one.id, two.id].sort());
  const own = rules.view(battle as unknown as Json, 'b') as unknown as BattleView;
  const other = rules.view(battle as unknown as Json, 'a') as unknown as BattleView;
  assert.equal(own.choice?.own?.conversions?.[0].materialCount, 2);
  assert.equal(other.choice?.own, null);
  for (const bad of [[one.id, one.id], [one.id], [one.id, outsider.id]]) {
    assert.throws(() => act('b', { type: 'choose', choiceId: choice.id, selection: 'conversion', skillId: 'standard-zhangba', materialIds: bad }));
    assert.equal(waitingChoice(battle)?.choice.id, choice.id);
  }
  assert.throws(() => act('a', { type: 'choose', choiceId: choice.id, selection: 'conversion', skillId: 'standard-zhangba', materialIds: [one.id, two.id] }));
  const saved = JSON.parse(JSON.stringify(battle)) as Battle;
  const choose = waitingChoice(saved)!.choice;
  applyAction(saved, mode, registry, 'b', { type: 'choose', turn: 1, choiceId: choose.id, selection: 'conversion', skillId: 'standard-zhangba', materialIds: [one.id, two.id] });
  assert.equal(saved.seats[1].hp, 4);
  assert.equal(saved.processing.length, 0);
  assert.ok([one.id, two.id].every(id => saved.discard.some(card => card.id === id)));
  assert.deepEqual(saved.history.find(entry => entry.type === 'responded' && entry.ids?.[0] === 'b')?.cardIds?.sort(), [one.id, two.id].sort());
  const groups = saved.clash!.events.filter(event => event.kind === 'enter');
  assert.equal(groups[0].group.slot, 'main');
  assert.equal(groups[1].group.slot, 'secondary');
  assert.deepEqual(groups[1].group.materialIds, [one.id, two.id]);
  assert.deepEqual(groups[1].group.cards.map(card => card.id), [one.id, two.id]);
  assert.equal(saved.usage.attack, undefined);
});

test('决斗中双牌打杀后对手未响应，奸雄取得决斗牌而非响应材料', () => {
  const { battle, give, equip, act } = setup();
  const duelCard = give('a', 'standard-juedou');
  equip('b');
  const one = give('b', 'standard-tao');
  const two = give('b', 'standard-tao');
  battle.seats[0].heroId = 'standard-caocao';
  battle.seats[0].skills.push({ id: 'standard-jianxiong', source: { kind: 'hero', id: 'standard-caocao' } });
  act('a', { type: 'play-card', cardId: duelCard.id, targetId: 'b' });
  convert(battle, act, 'b', [one.id, two.id]);
  assert.equal(battle.seats[0].hp, 3);
  assert.equal(battle.impact?.sourceId, 'b');
  const choice = waitingChoice(battle)!.choice;
  assert.equal(choice.kind, 'trigger');
  act('a', { type: 'choose', choiceId: choice.id, selection: 'accept' });
  assert.deepEqual(battle.seats[0].hand.map(card => card.id), [duelCard.id]);
  assert.ok(battle.clash!.events.some(event => event.kind === 'move' && event.cardId === duelCard.id && event.to.kind === 'hand' && event.to.playerId === 'a'));
  assert.ok([one.id, two.id].every(id => battle.discard.some(card => card.id === id)));
  assert.equal(battle.processing.length, 0);
});

test('借刀杀人使用双牌视为杀，奸雄取得两张材料而非借刀杀人', () => {
  const { battle, give, equip, act } = setup(['a', 'b', 'c']);
  const trick = give('a', 'standard-jiedao');
  const weapon = equip('b');
  const one = give('b', 'standard-tao');
  const two = give('b', 'standard-tao');
  battle.seats[2].heroId = 'standard-caocao';
  battle.seats[2].skills.push({ id: 'standard-jianxiong', source: { kind: 'hero', id: 'standard-caocao' } });
  act('a', { type: 'play-card', cardId: trick.id, targetId: 'b' });
  const selectTarget = waitingChoice(battle)!.choice;
  assert.equal(selectTarget.kind, 'select-player');
  act('a', { type: 'choose', choiceId: selectTarget.id, selection: 'card', cardId: selectTarget.options!.find(option => option.label === 'c')!.id });
  assert.equal(waitingChoice(battle)!.choice.kind, 'forced-attack');
  convert(battle, act, 'b', [one.id, two.id]);
  assert.equal(battle.seats[2].hp, 3);
  const choice = waitingChoice(battle)!.choice;
  assert.equal(choice.playerId, 'c'); assert.equal(choice.kind, 'trigger');
  act('c', { type: 'choose', choiceId: choice.id, selection: 'accept' });
  assert.deepEqual(battle.seats[2].hand.map(card => card.id).sort(), [one.id, two.id].sort());
  assert.equal(battle.seats[1].equipment.weapon?.id, weapon.id);
  assert.ok(battle.discard.some(card => card.id === trick.id));
  assert.equal(battle.usage.attack, undefined);
  assert.equal(battle.processing.length, 0);
});

test('手牌不足时不能转化；有普通杀时仍可直接打出', () => {
  for (const hasSha of [false, true]) {
    const { battle, give, equip, act } = setup();
    const nanman = give('a', 'standard-nanman');
    equip('b');
    give('b', 'standard-tao');
    const sha = hasSha ? give('b', 'standard-sha') : null;
    act('a', { type: 'play-card', cardId: nanman.id, targetIds: ['b'] });
    if (sha) {
      const choice = waitingChoice(battle)!.choice;
      assert.equal(choice.conversions?.length, 1);
      act('b', { type: 'choose', choiceId: choice.id, selection: 'card', cardId: sha.id });
      assert.equal(battle.seats[1].hp, 4);
    } else {
      assert.equal(waitingChoice(battle), null);
      assert.equal(battle.seats[1].hp, 3);
    }
  }
});
import { JSDOM } from 'jsdom';
import { createBattleTable } from '../plugins/three-kingdoms-duel/battle-table.ts';
import type { GameRoomProps } from '../packages/protocol/index.ts';

test('客户端可切换丈八蛇矛，选择两张牌并提交虚拟响应', async () => {
  const { battle, give, equip, act } = setup();
  const nanman = give('a', 'standard-nanman');
  equip('b');
  const one = give('b', 'standard-tao');
  const two = give('b', 'standard-tao');
  const sha = give('b', 'standard-sha');
  act('a', { type: 'play-card', cardId: nanman.id, targetIds: ['b'] });
  const view = rules.view(battle as unknown as Json, 'b') as unknown as BattleView;
  const dom = new JSDOM('<main></main><div id="layer"></div>', { url: 'http://localhost/' });
  const win = dom.window;
  const previous = { document: globalThis.document, window: globalThis.window, HTMLButtonElement: globalThis.HTMLButtonElement,
    requestAnimationFrame: globalThis.requestAnimationFrame, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = win.document; globalThis.window = win as unknown as Window & typeof globalThis;
  globalThis.HTMLButtonElement = win.HTMLButtonElement;
  globalThis.requestAnimationFrame = (() => 0) as typeof requestAnimationFrame;
  globalThis.matchMedia = (() => ({ matches: true })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = win.getComputedStyle.bind(win) as typeof getComputedStyle;
  const actions: Json[] = [];
  const props = {
    player: { id: 'b', nickname: 'b' }, connected: true, message: '', asset: () => '/asset.png',
    room: { phase: 'playing', matchId: 'one', modeId: 'duel', name: '测试', hostId: 'a' },
    game: { modes: [{ id: 'duel', label: '测试' }] },
    controls: { play: async (action: Json) => { actions.push(action); return true; } },
  } as unknown as GameRoomProps;
  try {
    const playLayer = win.document.querySelector<HTMLElement>('#layer')!;
    const table = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, playLayer).render(props, view);
    win.document.querySelector('main')!.append(table);
    const toolbar = table.querySelector<HTMLElement>('.duel-toolbar')!;
    const button = (text: string) => [...toolbar.querySelectorAll('button')].find(el => el.textContent === text)!;
    const first = table.querySelector<HTMLButtonElement>(`.duel-hand [data-card-id="${one.id}"]`)!;
    const second = table.querySelector<HTMLButtonElement>(`.duel-hand [data-card-id="${two.id}"]`)!;
    const ordinary = table.querySelector<HTMLButtonElement>(`.duel-hand [data-card-id="${sha.id}"]`)!;
    assert.equal(first.disabled, true); assert.equal(ordinary.disabled, false);
    button('丈八蛇矛').click();
    assert.equal(first.disabled, false); assert.equal(second.disabled, false);
    first.click(); assert.equal(first.getAttribute('aria-pressed'), 'true');
    assert.equal(button('确认以2张牌出杀').disabled, true);
    second.click(); assert.equal(button('确认以2张牌出杀').disabled, false);
    button('确认以2张牌出杀').click();
    await Promise.resolve();
    assert.deepEqual(actions[0], { type: 'choose', turn: 1, choiceId: view.choice!.own!.id,
      selection: 'conversion', skillId: 'standard-zhangba', materialIds: [one.id, two.id] });
  } finally {
    globalThis.document = previous.document; globalThis.window = previous.window;
    globalThis.HTMLButtonElement = previous.HTMLButtonElement; globalThis.requestAnimationFrame = previous.requestAnimationFrame;
    globalThis.matchMedia = previous.matchMedia; globalThis.getComputedStyle = previous.getComputedStyle;
    win.close();
  }
});

test('丈八蛇矛使用的虚拟杀按两张材料颜色对仁王盾生效', () => {
  for (const [suits, blocked] of [[['spade', 'club'], true], [['heart', 'diamond'], false], [['spade', 'heart'], false]] as const) {
    const { battle, give, equip, act } = setup();
    equip('a');
    const one = give('a', 'standard-tao'); const two = give('a', 'standard-tao');
    one.suit = suits[0]; two.suit = suits[1];
    battle.seats[1].equipment.armor = { id: 'shield', definition: 'standard-renwang', packId: 'standard' };
    act('a', { type: 'use-skill', skillId: 'standard-zhangba', materialIds: [one.id, two.id], targetId: 'b' });
    assert.equal(battle.seats[1].hp, blocked ? 4 : 3, suits.join(','));
    assert.ok([one.id, two.id].every(id => battle.discard.some(card => card.id === id)));
    const flights = battle.cardFlights?.filter(item => [one.id, two.id].includes(item.card.id)) ?? [];
    assert.deepEqual(flights.map(item => [item.card.id, item.card.definitionId, item.card.suit]),
      [[one.id, 'standard-tao', suits[0]], [two.id, 'standard-tao', suits[1]]]);
    if (!blocked) assert.ok(battle.log.some(line => line.includes('「杀」结算')));
  }
});

test('丈八蛇矛响应被取消时仍清理两张材料并继续原效果', () => {
  const { battle, give, equip } = setup();
  const nanman = give('a', 'standard-nanman'); equip('b');
  const one = give('b', 'standard-tao'); const two = give('b', 'standard-tao');
  const cancelSkill = { id: 'cancel-response-test', label: '取消响应', hooks: [
    { on: 'respond' as const, timing: 'before' as const, scope: 'global' as const, run: () => ({ cancel: true }) },
  ] };
  const local = { ...registry, skills: new Map([...registry.skills, [cancelSkill.id, cancelSkill]]) };
  battle.seats[0].skills.push({ id: cancelSkill.id, source: { kind: 'mode', id: 'test' } });
  applyAction(battle, mode, local, 'a', { type: 'play-card', turn: 1, cardId: nanman.id, targetIds: ['b'] });
  const choice = waitingChoice(battle)!.choice;
  applyAction(battle, mode, local, 'b', { type: 'choose', turn: 1, choiceId: choice.id, selection: 'conversion',
    skillId: 'standard-zhangba', materialIds: [one.id, two.id] });
  assert.equal(battle.seats[1].hp, 3);
  assert.equal(battle.processing.length, 0);
  assert.ok([one.id, two.id].every(id => battle.discard.some(card => card.id === id)));
});

test('丈八蛇矛响应时发送两张带原始牌面和花色的飞行事件', () => {
  const { battle, give, equip, act } = setup();
  const nanman = give('a', 'standard-nanman'); equip('b');
  const one = give('b', 'standard-tao'); one.suit = 'heart'; one.rank = 3;
  const two = give('b', 'standard-sha'); two.suit = 'spade'; two.rank = 7;
  act('a', { type: 'play-card', cardId: nanman.id, targetIds: ['b'] });
  convert(battle, act, 'b', [one.id, two.id]);
  const flights = battle.cardFlights!.filter(flight => flight.playerId === 'b');
  assert.deepEqual(flights.map(flight => [flight.card.id, flight.card.definitionId, flight.card.suit, flight.card.rank]),
    [[one.id, 'standard-tao', 'heart', 3], [two.id, 'standard-sha', 'spade', 7]]);
  assert.deepEqual(flights.map(flight => flight.materialGroup), [{ index: 0, count: 2 }, { index: 1, count: 2 }]);
  assert.ok([one.id, two.id].every(id => battle.discardFlights!.some(flight => flight.card.id === id)));
});

test('主动使用装备后记录实际装备区去向', () => {
  const { battle, give, act } = setup();
  const weapon = give('a', 'standard-zhangba');
  act('a', { type: 'play-card', cardId: weapon.id, targetId: 'a' });
  const entry = battle.clash!.events.find(event => event.kind === 'enter');
  assert.ok(entry && entry.kind === 'enter');
  assert.equal(entry.group.slot, 'main');
  const movement = battle.clash!.events.find(event => event.kind === 'move' && event.cardId === weapon.id);
  assert.ok(movement && movement.kind === 'move');
  assert.deepEqual(movement.to, { kind: 'equipment', playerId: 'a', slot: 'weapon' });
});

test('决斗双方依次打出的杀属于同一个从槽位，决斗牌始终是主牌', () => {
  const { battle, give, act } = setup();
  const duelCard = give('a', 'standard-juedou');
  const first = give('b', 'standard-sha'); const second = give('a', 'standard-sha');
  act('a', { type: 'play-card', cardId: duelCard.id, targetId: 'b' });
  for (const [playerId, card] of [['b', first], ['a', second]] as const) {
    const choice = waitingChoice(battle)!.choice;
    assert.equal(choice.playerId, playerId);
    act(playerId, { type: 'choose', choiceId: choice.id, selection: 'card', cardId: card.id });
  }
  const groups = battle.clash!.events.filter(event => event.kind === 'enter');
  assert.deepEqual(groups.map(event => event.group.slot), ['main', 'secondary', 'secondary']);
  assert.deepEqual(groups.map(event => event.group.materialIds), [[duelCard.id], [first.id], [second.id]]);
  assert.ok(groups.every(event => event.group.contextId === groups[0].group.contextId));
});

test('丈八蛇矛的两张实体牌分别飞入交锋区，并按到达位置衔接弃牌', () => {
  for (const waitForDodge of [true, false]) {
    const { battle, give, equip, act } = setup();
    equip('a');
    const one = give('a', 'standard-tao'); one.suit = 'heart'; one.rank = 3;
    const two = give('a', 'standard-sha'); two.suit = 'spade'; two.rank = 7;
    if (waitForDodge) {
      battle.seats[1].hand.push({ id: 'dodge', definition: 'standard-shan', packId: 'standard' });
      battle.responseWindows.push('attack');
    }
    const before = rules.view(battle as unknown as Json, 'a') as unknown as BattleView;
    const dom = new JSDOM('<main></main><div id="layer" class="duel-play-layer"></div>', { url: 'http://localhost/' });
    const win = dom.window;
    const previous = { document: globalThis.document, window: globalThis.window, HTMLButtonElement: globalThis.HTMLButtonElement,
      requestAnimationFrame: globalThis.requestAnimationFrame, matchMedia: globalThis.matchMedia,
      getComputedStyle: globalThis.getComputedStyle, setTimeout: globalThis.setTimeout };
    globalThis.document = win.document; globalThis.window = win as unknown as Window & typeof globalThis;
    globalThis.HTMLButtonElement = win.HTMLButtonElement;
    const frames: FrameRequestCallback[] = [];
    globalThis.requestAnimationFrame = ((callback: FrameRequestCallback) => { frames.push(callback); return frames.length; }) as typeof requestAnimationFrame;
    globalThis.matchMedia = (() => ({ matches: false })) as unknown as typeof matchMedia;
    globalThis.getComputedStyle = win.getComputedStyle.bind(win) as typeof getComputedStyle;
    const timers: (() => void)[] = [];
    globalThis.setTimeout = ((callback: TimerHandler, delay?: number, ...args: unknown[]) => {
      if (delay === 500 && typeof callback === 'function') { timers.push(() => callback(...args)); return 0 as unknown as ReturnType<typeof setTimeout>; }
      return previous.setTimeout(callback, delay, ...args);
    }) as typeof setTimeout;
    const rectangle = (left: number, top: number, width: number, height: number) => ({ x: left, y: top, left, top, width, height, right: left + width, bottom: top + height, toJSON() {} }) as DOMRect;
    win.HTMLElement.prototype.getBoundingClientRect = function() {
      if (this.matches('.duel-hand [data-card-id]')) return rectangle(this.dataset.cardId === one.id ? 100 : 240, 600, 100, 140);
      if (this.matches('.duel-center [data-card-id]')) return rectangle(this.dataset.cardId === one.id ? 430 : 564, 250, 130, 180);
      if (this.classList.contains('duel-center')) return rectangle(400, 220, 400, 240);
      if (this.classList.contains('duel-pile')) return rectangle(850, 260, 64, 80);
      if (this.classList.contains('duel-play-card')) return rectangle(0, 0, 130, 180);
      return rectangle(0, 0, 100, 140);
    };
    const animations: { label: string; frames: Keyframe[]; onfinish: (() => void) | null; oncancel: (() => void) | null }[] = [];
    win.HTMLElement.prototype.animate = function(keyframes) {
      const animation = { label: this.getAttribute('aria-label') ?? '', frames: keyframes as Keyframe[], onfinish: null, oncancel: null };
      if (this.classList.contains('duel-play-card')) animations.push(animation);
      return animation as unknown as Animation;
    };
    const flushFrames = () => { while (frames.length) frames.splice(0).forEach(callback => callback(0)); };
    const props = { player: { id: 'a', nickname: 'a' }, connected: true, message: '', asset: () => '/asset.png',
      room: { phase: 'playing', matchId: 'flight', modeId: 'duel', name: '测试', hostId: 'a' },
      game: { modes: [{ id: 'duel', label: '测试' }] }, controls: { play: async () => true } } as unknown as GameRoomProps;
    try {
      const layer = win.document.querySelector<HTMLElement>('#layer')!;
      const renderer = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, layer);
      const firstTable = renderer.render(props, before); win.document.querySelector('main')!.append(firstTable); flushFrames();
      act('a', { type: 'use-skill', skillId: 'standard-zhangba', materialIds: [one.id, two.id], targetId: 'b' });
      const after = rules.view(battle as unknown as Json, 'a') as unknown as BattleView;
      const nextTable = renderer.render(props, after); firstTable.replaceWith(nextTable);
      if (waitForDodge) {
        for (const id of [one.id, two.id]) assert.equal(nextTable.querySelector<HTMLElement>(`.duel-center [data-card-id="${id}"]`)!.style.visibility, 'hidden');
        for (const label of nextTable.querySelectorAll<HTMLElement>('.duel-center-card .duel-card-actor')) {
          assert.equal(label.textContent, '烽台校尉 · 出牌'); assert.equal(label.style.visibility, 'hidden');
        }
      }
      flushFrames();
      assert.deepEqual(animations.map(item => item.label), ['桃', '杀']);
      assert.deepEqual([...layer.querySelectorAll('.duel-play-card .duel-card-actor')].map(node => node.textContent), ['烽台校尉 · 出牌', '烽台校尉 · 出牌']);
      assert.ok(String(animations[0].frames[0].transform).includes('translate(150px, 670px)'));
      assert.ok(String(animations[1].frames[0].transform).includes('translate(290px, 670px)'));
      assert.notEqual(animations[0].frames[1].transform, animations[1].frames[1].transform);
      const arrivals = animations.map(item => item.frames[1].transform);
      animations[0].onfinish!(); animations[1].onfinish!();
      if (waitForDodge) {
        for (const id of [one.id, two.id]) assert.equal(nextTable.querySelector<HTMLElement>(`.duel-center [data-card-id="${id}"]`)!.style.visibility, '');
        for (const label of nextTable.querySelectorAll<HTMLElement>('.duel-center-card .duel-card-actor')) assert.equal(label.style.visibility, '');
        assert.equal(timers.length, 0);
      } else {
        assert.equal(timers.length, 0);
        flushFrames();
        assert.equal(animations.length, 4);
        assert.deepEqual(animations.slice(2).map(item => item.frames[0].transform), arrivals);
      }
      renderer.reset();
    } finally {
      globalThis.document = previous.document; globalThis.window = previous.window; globalThis.HTMLButtonElement = previous.HTMLButtonElement;
      globalThis.requestAnimationFrame = previous.requestAnimationFrame; globalThis.matchMedia = previous.matchMedia;
      globalThis.getComputedStyle = previous.getComputedStyle; globalThis.setTimeout = previous.setTimeout;
      win.close();
    }
  }
});
