import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import type { Json, Player, GameRoomProps } from '../packages/protocol/index.ts';
import type { Battle, BattleView, ModeDefinition, PublicCard } from '../plugins/three-kingdoms-duel/model.ts';
import { applyAction, createBattle } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { cardOptions } from '../plugins/three-kingdoms-duel/engine/queries.ts';
import { waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { createSeat, moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { createBattleTable } from '../plugins/three-kingdoms-duel/battle-table.ts';
import { createDeckArrangementPicker } from '../plugins/three-kingdoms-duel/deck-arrangement.ts';
import { passiveAction } from '../plugins/three-kingdoms-duel/bot/passive.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';

const players = Array.from({ length: 7 }, (_, i) => ({ id: String.fromCharCode(97 + i), nickname: '玩家' + i }));
const mode: ModeDefinition = { ...duel, openingHand: 0, firstTurnDraw: 0, firstPlayer: () => 'a', result: () => null,
  setup(ps: Player[]) { return ps.map((p, index) => createSeat(p, registry.heroes.get(index === 0 ? 'standard-zhugeliang' : 'frontier-captain')!, '')); },
};
function battle(size = 4) { return createBattle(mode, registry, players.slice(0, size), { cardCounts: { strike: 12, brace: 6, 'frontier-blade': 2 } }, 17); }
function act(b: Battle, player: string, action: Record<string, Json>) { applyAction(b, mode, registry, player, { turn: b.turn, ...action }); }
function accept(b: Battle) { const c = waitingChoice(b)!.choice; assert.equal(c.kind, 'trigger'); act(b, 'a', { type: 'choose', choiceId: c.id, selection: 'accept' }); return waitingChoice(b)!.choice; }
function arrange(b: Battle, topIds: string[], bottomIds: string[]) { const c = waitingChoice(b)!.choice; act(b, 'a', { type: 'choose', choiceId: c.id, selection: 'arrange-deck', topIds, bottomIds }); }
function view(b: Battle, id: string): BattleView { return rules.view(b as unknown as Json, id) as unknown as BattleView; }

test('观星在准备阶段按存活角色数查看牌，仅本人可见并可在重连后继续排序', () => {
  const b = battle();
  assert.equal(b.phase, 'prepare');
  const initial = b.deck.map(card => card.id);
  const choice = accept(b);
  assert.equal(choice.kind, 'arrange-deck');
  assert.deepEqual(choice.cardIds, initial.slice(0, 4));
  const own = view(b, 'a'); const other = view(b, 'b');
  assert.deepEqual(own.arrangeDeckCards!.map(card => card.id), choice.cardIds);
  assert.equal(other.arrangeDeckCards, undefined);
  assert.equal(other.choice?.kind, 'waiting'); assert.equal(other.choice?.own, null);
  assert.ok(!JSON.stringify(other).includes(choice.cardIds[0]));
  const restored = JSON.parse(JSON.stringify(b)) as Battle;
  assert.deepEqual(view(restored, 'a').arrangeDeckCards, own.arrangeDeckCards);
  const [a,b1,c,d] = choice.cardIds;
  arrange(restored, [d,a], [c,b1]);
  assert.deepEqual(restored.deck.map(card => card.id), [d,a,...initial.slice(4),c,b1]);
  assert.equal(restored.phase, 'play');
  assert.equal(waitingChoice(restored), null);
  assert.ok(restored.log.some(line => line.includes('2 张牌置于牌堆顶') && line.includes('2 张牌置于牌堆底')));
  assert.ok(!restored.log.some(line => choice.cardIds.some(id => line.includes(id))));
});

test('观星可选择不发动，且最多查看五张牌', () => {
  const b = battle(7); const before = b.deck.map(card => card.id);
  const trigger = waitingChoice(b)!.choice;
  act(b, 'a', { type: 'choose', choiceId: trigger.id, selection: 'pass' });
  assert.deepEqual(b.deck.map(card => card.id), before); assert.equal(b.phase, 'play');
  const c = accept(battle(7)); assert.equal(c.cardIds.length, 5);
});

test('牌堆排序拒绝他人、重复、遗漏、伪造和错误类型，选择仍可正常完成', () => {
  const b = battle(); const c = accept(b); const ids = c.cardIds;
  for (const [player, action] of [
    ['b', { selection: 'arrange-deck', topIds: ids, bottomIds: [] }],
    ['a', { selection: 'arrange-deck', topIds: [ids[0],ids[0]], bottomIds: ids.slice(2) }],
    ['a', { selection: 'arrange-deck', topIds: ids.slice(1), bottomIds: [] }],
    ['a', { selection: 'arrange-deck', topIds: [...ids.slice(1),'invalid'], bottomIds: [] }],
    ['a', { selection: 'card', cardId: ids[0] }],
  ] as [string, Record<string, Json>][]) {
    assert.throws(() => act(b, player, { type: 'choose', choiceId: c.id, ...action }));
    assert.equal(waitingChoice(b)?.choice.id, c.id);
  }
  arrange(b, [], ids); assert.equal(b.phase, 'play');
});

test('观星牌堆不足时洗入弃牌并保留所有牌，机器人可安全放弃或完成排序', () => {
  const b = battle(); b.discard.push(...b.deck.splice(2));
  const initial = [...b.deck, ...b.discard].map(card => card.id).sort();
  const c = accept(b); assert.equal(c.cardIds.length, 4); assert.equal(b.discard.length, 0);
  assert.deepEqual(b.deck.map(card => card.id).sort(), initial);
  const bot = passiveAction(view(b, 'a') as unknown as Json, 'a') as Record<string, Json>;
  assert.equal(bot.selection, 'arrange-deck');
  applyAction(b, mode, registry, 'a', bot); assert.equal(b.phase, 'play');
  assert.deepEqual(b.deck.map(card => card.id).sort(), initial);
  const another = battle();
  assert.equal((passiveAction(view(another, 'a') as Record<string, Json>, 'a') as Record<string, Json>).selection, 'pass');
});

test('空城只在没有手牌时阻止杀和决斗选为目标，不阻止其他牌或改变其他角色', () => {
  const b = battle(); const attacker = b.seats[1], zhuge = b.seats[0];
  const allowed = (id: string) => cardOptions(b, registry, attacker, registry.cards.get(id)!)!.ids.includes(zhuge.id);
  for (const id of ['standard-sha', 'strike', 'standard-juedou']) assert.equal(allowed(id), false, id);
  const weapon = b.deck.find(card => card.definition === 'frontier-blade')!;
  moveCard(b, weapon.id, { kind: 'equipment', playerId: 'a', slot: 'weapon' });
  assert.equal(allowed('standard-guohe'), true);
  assert.equal(allowed('standard-sha'), false);
  moveCard(b, b.deck[0].id, { kind: 'hand', playerId: 'a' });
  for (const id of ['standard-sha', 'strike', 'standard-juedou']) assert.equal(allowed(id), true, id);
  assert.ok(cardOptions(b, registry, attacker, registry.cards.get('standard-sha')!)!.ids.includes('c'));
});

test('观星点击选择、取消、交换和移动牌，并以完整排列提交', () => {
  const dom = new JSDOM(''); const previous = globalThis.document; globalThis.document = dom.window.document;
  try {
    const cards: PublicCard[] = ['a','b','c'].map(id => ({ id, label: id, definitionId: id, description: '', category: 'attack' }));
    const draft = { choiceId: 'x', topIds: ['a','b','c'], bottomIds: [] as string[], selectedId: null as string | null };
    let result: [string[], string[]] | undefined;
    const picker = createDeckArrangementPicker(cards, draft, (node, card) => { node.textContent = card.label; }, (top,bottom) => { result = [top,bottom]; });
    dom.window.document.body.append(picker.element);
    const card = (id: string) => picker.element.querySelector<HTMLButtonElement>('.duel-arrange-card[data-card-id="' + id + '"]')!;
    const row = (side: string) => picker.element.querySelector<HTMLElement>('[data-pile="' + side + '"] .duel-arrange-cards')!;
    card('a').click(); assert.equal(card('a').getAttribute('aria-pressed'), 'true');
    card('a').click(); assert.equal(card('a').getAttribute('aria-pressed'), 'false');
    row('top').scrollLeft = 42;
    card('a').click(); card('c').click(); assert.deepEqual(draft.topIds, ['c','b','a']);
    assert.equal(row('top').scrollLeft, 42);
    card('b').click(); assert.equal(row('bottom').tabIndex, 0);
    assert.equal(row('top').getAttribute('aria-disabled'), null);
    row('bottom').dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    assert.deepEqual(draft.bottomIds, ['b']);
    card('a').click(); row('bottom').click(); assert.deepEqual(draft.bottomIds, ['b','a']);
    card('a').click(); card('c').click();
    assert.deepEqual(draft.topIds, ['a']); assert.deepEqual(draft.bottomIds, ['b','c']);
    card('c').click(); row('top').click(); assert.deepEqual(draft.topIds, ['a','c']);
    card('a').click(); row('top').click(); assert.equal(card('a').getAttribute('aria-pressed'), 'true');
    card('a').click(); assert.equal(card('a').getAttribute('aria-pressed'), 'false');
    assert.equal(picker.element.querySelector('.duel-arrange-controls'), null);
    picker.element.querySelector<HTMLButtonElement>('.duel-arrange-confirm')!.click();
    assert.deepEqual(result, [['a','c'], ['b']]);
    picker.setDisabled(true); assert.ok([...picker.element.querySelectorAll('button')].every(button => button.disabled));
    card('a').click(); row('bottom').click(); assert.deepEqual(draft.topIds, ['a','c']);
  } finally { globalThis.document = previous; dom.window.close(); }
});

test('观星交换时为两张牌播放动画，跨牌区移动的动画不会放在滚动区内', () => {
  const dom = new JSDOM(''); const win = dom.window; const previous = globalThis.document; globalThis.document = win.document;
  const oldRect = win.HTMLElement.prototype.getBoundingClientRect;
  const oldAnimate = win.HTMLElement.prototype.animate;
  const motions: { id: string; frames: Keyframe[]; animation: Animation }[] = [];
  win.HTMLElement.prototype.getBoundingClientRect = function() {
    if (!this.classList.contains('duel-arrange-entry')) return { left: 0, top: 0, width: 700, height: 600 } as DOMRect;
    const side = this.closest<HTMLElement>('.duel-arrange-group')?.dataset.pile;
    const index = [...this.parentElement!.querySelectorAll('.duel-arrange-entry')].indexOf(this);
    return { left: 20 + index * 140, top: side === 'top' ? 100 : 360, width: 130, height: 180 } as DOMRect;
  };
  win.HTMLElement.prototype.animate = function(frames: Keyframe[] | PropertyIndexedKeyframes | null) {
    const animation = { onfinish: null, oncancel: null, cancel() {} } as unknown as Animation;
    motions.push({ id: this.dataset.cardId!, frames: frames as Keyframe[], animation }); return animation;
  };
  try {
    const cards: PublicCard[] = ['a','b'].map(id => ({ id, label: id, definitionId: id, description: '', category: 'attack' }));
    const draft = { choiceId: 'x', topIds: ['a'], bottomIds: ['b'] };
    const picker = createDeckArrangementPicker(cards, draft, (node, card) => { node.textContent = card.label; }, () => {});
    win.document.body.append(picker.element);
    const card = (id: string) => picker.element.querySelector<HTMLButtonElement>('.duel-arrange-card[data-card-id="' + id + '"]')!;
    card('a').click(); card('b').click();
    assert.deepEqual(draft.topIds, ['b']); assert.deepEqual(draft.bottomIds, ['a']);
    assert.deepEqual(new Set(motions.map(m => m.id)), new Set(['a','b']));
    assert.equal(picker.element.querySelectorAll(':scope > .duel-arrange-ghost').length, 2);
    assert.ok(motions.some(m => String(m.frames[1].transform).includes('260px')));
    assert.ok(motions.some(m => String(m.frames[1].transform).includes('-260px')));
    for (const motion of motions) motion.animation.onfinish?.(new win.Event('finish') as unknown as AnimationPlaybackEvent);
    assert.equal(picker.element.querySelectorAll('.duel-arrange-ghost').length, 0);
  } finally {
    win.HTMLElement.prototype.getBoundingClientRect = oldRect;
    win.HTMLElement.prototype.animate = oldAnimate;
    globalThis.document = previous; win.close();
  }
});

test('观星查看数量随存活人数减少，弃牌不足时只展示实际可用的牌', () => {
  const b = battle(6);
  for (const seat of b.seats.slice(3)) seat.eliminated = true;
  b.deck.splice(2); b.discard.length = 0;
  const c = accept(b);
  assert.equal(c.cardIds.length, 2);
  arrange(b, c.cardIds, []);
  const another = battle(6);
  for (const seat of another.seats.slice(3)) seat.eliminated = true;
  assert.equal(accept(another).cardIds.length, 3);
});

test('牌桌中观星界面显示私密牌，状态更新时保留草稿并提交排列', async () => {
  const b = battle(); const choice = accept(b); const current = view(b, 'a');
  const dom = new JSDOM('<main></main><div id="layer"></div>', { url: 'http://localhost/' }); const win = dom.window;
  const previous = { document: globalThis.document, window: globalThis.window, HTMLButtonElement: globalThis.HTMLButtonElement,
    requestAnimationFrame: globalThis.requestAnimationFrame, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = win.document; globalThis.window = win as unknown as Window & typeof globalThis; globalThis.HTMLButtonElement = win.HTMLButtonElement;
  globalThis.requestAnimationFrame = (() => 0) as typeof requestAnimationFrame;
  globalThis.matchMedia = (() => ({ matches: true })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = win.getComputedStyle.bind(win) as typeof getComputedStyle;
  const actions: Json[] = [];
  const props = { player: { id: 'a', nickname: 'a' }, connected: true, message: '', asset: () => '/asset.png',
    room: { phase: 'playing', matchId: 'one', modeId: 'duel', name: '测试', hostId: 'a' },
    game: { modes: [{ id: 'duel', label: '测试' }] },
    controls: { play: async (action: Json) => { actions.push(action); return true; } } } as unknown as GameRoomProps;
  try {
    const renderer = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, win.document.querySelector<HTMLElement>('#layer')!);
    const first = renderer.render(props, current); win.document.querySelector('main')!.append(first);
    const moved = choice.cardIds[0];
    first.querySelector<HTMLButtonElement>('.duel-arrange-card[data-card-id="' + moved + '"]')!.click();
    first.querySelector<HTMLElement>('[data-pile="bottom"] .duel-arrange-cards')!.click();
    const next = renderer.render(props, current); first.replaceWith(next);
    assert.ok(next.querySelector('[data-pile="bottom"] [data-card-id="' + moved + '"]'));
    next.querySelector<HTMLButtonElement>('.duel-arrange-confirm')!.click(); await Promise.resolve();
    assert.deepEqual(actions[0], { type: 'choose', turn: 1, choiceId: choice.id, selection: 'arrange-deck', topIds: choice.cardIds.slice(1), bottomIds: [moved] });
    applyAction(b, mode, registry, 'a', actions[0]); assert.equal(b.phase, 'play');
    renderer.reset();
  } finally { Object.assign(globalThis, previous); win.close(); }
});


test('标准身份局可选诸葛亮并通过游戏插件接口完成观星', () => {
  let state = rules.create(players.slice(0, 4), 'identity', { cardPackIds: ['standard'], heroPackIds: ['standard'], debugMode: false });
  let first = true; let lord = '';
  for (;;) {
    const battle = state as unknown as Battle;
    const current = battle.heroSelection?.pendingIds[0];
    if (!current) break;
    const visible = rules.view(state, current) as unknown as BattleView;
    const heroId = first ? 'standard-zhugeliang' : visible.heroSelection!.options[0].id;
    if (first) { lord = current; first = false; }
    state = rules.apply(state, current, { turn: 1, type: 'choose-hero', heroId }).state;
  }
  const turnWait = rules.nextAutomatic!(state)!;
  rules.advanceAutomatic!(state, turnWait.key);
  let privateView = rules.view(state, lord) as unknown as BattleView;
  assert.equal(privateView.choice?.kind, 'trigger');
  state = rules.apply(state, lord, { type: 'choose', turn: 1, choiceId: privateView.choice!.own!.id, selection: 'accept' }).state;
  privateView = rules.view(state, lord) as unknown as BattleView;
  const ids = privateView.arrangeDeckCards!.map(card => card.id);
  assert.equal(ids.length, 4);
  const rival = players.find(player => player.id !== lord)!.id;
  assert.equal((rules.view(state, rival) as unknown as BattleView).arrangeDeckCards, undefined);
  state = rules.apply(state, lord, { type: 'choose', turn: 1, choiceId: privateView.choice!.own!.id,
    selection: 'arrange-deck', topIds: [ids[1], ids[0]], bottomIds: ids.slice(2) }).state;
  const finalView = rules.view(state, lord) as unknown as BattleView;
  assert.equal(finalView.phase, 'play');
  assert.equal(finalView.seats.find(seat => seat.id === lord)!.heroId, 'standard-zhugeliang');
});
