import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import type { GameRoomProps, Json } from '../packages/protocol/index.ts';
import type { BattleView } from '../plugins/three-kingdoms-duel/model.ts';
import { renderResponseHint } from '../plugins/three-kingdoms-duel/response-hint.ts';
import { createBattleTable } from '../plugins/three-kingdoms-duel/battle-table.ts';
import { createBattle, applyAction } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { createSeat, moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { standardPool } from '../plugins/three-kingdoms-duel/cards/standard-pool.ts';
import { waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { validatePackOptions } from '../plugins/three-kingdoms-duel/content-packs.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';

test('响应提示保留文字并按花色给点数着色', () => {
  const dom = new JSDOM(''); const previous = globalThis.document; globalThis.document = dom.window.document;
  try {
    const node = dom.window.document.createElement('div');
    const text = '是否响应「♥10」杀与「♠A」闪？';
    renderResponseHint(node, text);
    assert.equal(node.textContent, text);
    assert.equal(node.querySelector('.red')?.textContent, '♥10');
    assert.equal(node.querySelector('.black')?.textContent, '♠A');
    renderResponseHint(node, '请选择♦3或♣K');
    assert.equal(node.querySelector('.red')?.textContent, '♦3');
    assert.equal(node.querySelector('.black')?.textContent, '♣K');
    renderResponseHint(node, '普通提示'); assert.equal(node.textContent, '普通提示');
  } finally { globalThis.document = previous; dom.window.close(); }
});

test('等待自己响应时提示留在手牌按钮上方，响应后恢复普通提示', async () => {
  const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, firstPlayer: () => 'a' };
  const options = validatePackOptions(mode, registry, { cardPackIds: ['standard'], heroPackIds: ['example'] });
  const battle = createBattle(mode, registry, ['a', 'b'].map(id => ({ id, nickname: id })), options, 1);
  const sha = battle.deck.find(card => card.definition === 'standard-sha')!;
  const shan = battle.deck.find(card => card.definition === 'standard-shan')!;
  moveCard(battle, sha.id, { kind: 'hand', playerId: 'a' });
  moveCard(battle, shan.id, { kind: 'hand', playerId: 'b' });
  applyAction(battle, mode, registry, 'a', { type: 'play-card', turn: battle.turn, cardId: sha.id, targetId: 'b' });
  const choice = waitingChoice(battle)!.choice;
  assert.equal(choice.playerId, 'b');
  const view = rules.view(battle as unknown as Json, 'b') as unknown as BattleView;
  view.waiting = { title: '请响应', detail: '请响应「♥10」与「♠A」', own: true };

  const dom = new JSDOM('<main></main><div id="layer"></div>', { url: 'http://localhost/' }); const win = dom.window;
  const previous = { document: globalThis.document, window: globalThis.window, HTMLButtonElement: globalThis.HTMLButtonElement,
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
    const layer = win.document.querySelector<HTMLElement>('#layer')!;
    const table = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, layer);
    const waiting = table.render(props, view); win.document.querySelector('main')!.append(waiting);
    const hint = waiting.querySelector<HTMLElement>('.duel-hand-area > .duel-hint')!;
    assert.ok(hint.classList.contains('own')); assert.notEqual(hint.style.visibility, 'hidden');
    assert.equal(hint.nextElementSibling?.className, 'duel-toolbar');
    assert.equal(hint.textContent, '请响应「♥10」与「♠A」');
    assert.equal(hint.querySelector('.duel-response-face.red')?.textContent, '♥10');
    assert.equal(hint.querySelector('.duel-response-face.black')?.textContent, '♠A');
    assert.equal(layer.querySelector('.duel-response-flight'), null);
    const members = [
      { id: 'a', nickname: 'a', ready: true, online: false, reconnectBy: 30_000, bot: false, botTakeover: false },
      { id: 'b', nickname: 'b', ready: true, online: true, reconnectBy: null, bot: false, botTakeover: false },
    ];
    const statusRenderer = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, layer);
    const statusProps = { ...props, room: { ...props.room, members } } as GameRoomProps;
    let statusTable = statusRenderer.render(statusProps, view);
    assert.equal(statusTable.querySelector('.duel-seat[data-player-id="a"] .duel-connection-status')?.textContent, '断线');
    members[0].botTakeover = true;
    statusTable = statusRenderer.render(statusProps, view);
    assert.equal(statusTable.querySelector('.duel-seat[data-player-id="a"] .duel-connection-status')?.textContent, '托管');
    members[0].online = true;
    members[0].botTakeover = false;
    statusTable = statusRenderer.render(statusProps, view);
    assert.equal(statusTable.querySelector('.duel-seat[data-player-id="a"] .duel-connection-status'), null);
    statusRenderer.reset();
    const shanButton = waiting.querySelector<HTMLButtonElement>(`.duel-hand [data-card-id="${shan.id}"]`)!;
    shanButton.click();
    const event = new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
    assert.equal(shanButton.dispatchEvent(event), false);
    await Promise.resolve();
    assert.deepEqual(actions[0], { type: 'choose', turn: battle.turn, choiceId: choice.id, selection: 'card', cardId: shan.id });

    const observer = rules.view(battle as unknown as Json, 'a') as unknown as BattleView;
    const observerProps = { ...props, player: { id: 'a', nickname: 'a' } } as GameRoomProps;
    const observerTable = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, layer).render(observerProps, observer);
    assert.ok(observerTable.querySelector('.duel-seat[data-player-id="b"]')?.classList.contains('targeted'));
    assert.ok(observerTable.querySelector('.duel-hand-area > .duel-hint .duel-waiting-icon'));
    assert.ok(observerTable.querySelector('.duel-seat[data-player-id="b"] .duel-nickname .duel-waiting-icon'));
    observer.waiting = { title: '等待其他玩家响应', own: false };
    const privateTable = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, layer).render(observerProps, observer);
    assert.equal(privateTable.querySelector('.duel-waiting-icon'), null);
    assert.equal(privateTable.querySelector('.duel-seat.targeted'), null);

    applyAction(battle, mode, registry, 'b', { type: 'choose', turn: battle.turn, choiceId: choice.id, selection: 'card', cardId: shan.id });
    const after = table.render(props, rules.view(battle as unknown as Json, 'b') as unknown as BattleView);
    win.document.querySelector('main')!.replaceChildren(after);
    const ordinary = after.querySelector<HTMLElement>('.duel-hand-area > .duel-hint')!;
    assert.equal(ordinary.classList.contains('own'), false); assert.notEqual(ordinary.style.visibility, 'hidden');
    assert.equal(layer.querySelector('.duel-response-flight'), null);
  } finally {
    globalThis.document = previous.document; globalThis.window = previous.window; globalThis.HTMLButtonElement = previous.HTMLButtonElement;
    globalThis.requestAnimationFrame = previous.requestAnimationFrame; globalThis.matchMedia = previous.matchMedia; globalThis.getComputedStyle = previous.getComputedStyle;
    win.close();
  }
});

test('公开出牌阶段与响应阶段显示实际行动者，并在阶段切换时更新', () => {
  const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, firstPlayer: () => 'a', result: () => null };
  const options = validatePackOptions(mode, registry, { cardPackIds: ['standard'], heroPackIds: ['example'] });
  const players = [{ id: 'a', nickname: '等待' }, { id: 'b', nickname: '乙' }];
  const battle = createBattle(mode, registry, players, options, 1);
  const sha = battle.deck.find(card => card.definition === 'standard-sha')!;
  const shan = battle.deck.find(card => card.definition === 'standard-shan')!;
  moveCard(battle, sha.id, { kind: 'hand', playerId: 'a' });
  moveCard(battle, shan.id, { kind: 'hand', playerId: 'b' });
  const view = (id: string) => rules.view(battle as unknown as Json, id) as unknown as BattleView;

  const dom = new JSDOM('<main></main><div id="layer"></div>', { url: 'http://localhost/' }); const win = dom.window;
  const previous = { document: globalThis.document, window: globalThis.window, HTMLButtonElement: globalThis.HTMLButtonElement,
    requestAnimationFrame: globalThis.requestAnimationFrame, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = win.document; globalThis.window = win as unknown as Window & typeof globalThis; globalThis.HTMLButtonElement = win.HTMLButtonElement;
  globalThis.requestAnimationFrame = (() => 0) as typeof requestAnimationFrame;
  globalThis.matchMedia = (() => ({ matches: true })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = win.getComputedStyle.bind(win) as typeof getComputedStyle;
  const props = { player: players[1], connected: true, message: '', asset: (name: string) => '/assets/' + name,
    room: { phase: 'playing', matchId: 'one', modeId: 'duel', name: '测试', hostId: 'a' }, game: { modes: [{ id: 'duel', label: '测试' }] },
    controls: { play: async () => true } } as unknown as GameRoomProps;
  try {
    const layer = win.document.querySelector<HTMLElement>('#layer')!;
    const renderer = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, layer);
    assert.deepEqual(view('b').waiting, { title: '等待 烽台校尉 出牌', own: false, playerId: 'a', kind: 'play' });
    assert.equal(view('a').waiting?.playerId, 'a');
    let table = renderer.render(props, view('b')); win.document.querySelector('main')!.append(table);
    const hint = table.querySelector<HTMLElement>('.duel-hand-area > .duel-hint')!;
    const icon = hint.querySelector<HTMLImageElement>('.duel-waiting-icon')!;
    assert.equal(hint.textContent, '等待 烽台校尉 出牌');
    assert.equal(icon.previousSibling?.textContent, '等待 烽台校尉');
    assert.equal(icon.nextSibling?.textContent, ' 出牌');
    assert.match(icon.src, /waiting\.gif$/);
    assert.ok(table.querySelector('.duel-seat[data-player-id="a"]')?.classList.contains('targeted'));
    assert.ok(table.querySelector('.duel-seat[data-player-id="a"] .duel-nickname .duel-waiting-icon'));
    assert.ok(!table.querySelector('.duel-seat[data-player-id="b"]')?.classList.contains('targeted'));

    const ownTable = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, layer)
      .render({ ...props, player: players[0] } as GameRoomProps, view('a'));
    assert.ok(ownTable.querySelector('.duel-seat[data-player-id="a"]')?.classList.contains('targeted'));
    assert.equal(ownTable.querySelector('.duel-hint')?.textContent, '选一张手牌，或结束出牌');
    assert.equal(ownTable.querySelector('.duel-hint')?.classList.contains('own'), false);
    assert.equal(ownTable.querySelector<HTMLButtonElement>(`.duel-hand [data-card-id="${sha.id}"]`)!.disabled, false);

    const paused = renderer.render({ ...props, connected: false } as GameRoomProps, view('b'));
    assert.equal(paused.querySelector('.duel-seat.targeted'), null);
    assert.equal(paused.querySelector('.duel-waiting-icon'), null);

    applyAction(battle, mode, registry, 'a', { type: 'play-card', turn: battle.turn, cardId: sha.id, targetId: 'b' });
    const choice = waitingChoice(battle)!.choice;
    assert.equal(choice.playerId, 'b');
    table = renderer.render({ ...props, player: players[0] } as GameRoomProps, view('a'));
    assert.ok(table.querySelector('.duel-seat[data-player-id="b"]')?.classList.contains('targeted'));
    assert.ok(!table.querySelector('.duel-seat[data-player-id="a"]')?.classList.contains('targeted'));
    applyAction(battle, mode, registry, 'b', { type: 'choose', turn: battle.turn, choiceId: choice.id, selection: 'card', cardId: shan.id });
    table = renderer.render(props, view('b'));
    assert.ok(table.querySelector('.duel-seat[data-player-id="a"]')?.classList.contains('targeted'));
    assert.ok(!table.querySelector('.duel-seat[data-player-id="b"]')?.classList.contains('targeted'));
    battle.result = { winnerIds: ['a'], reason: '测试结束' };
    const finished = renderer.render(props, view('b'));
    assert.equal(finished.querySelector('.duel-seat.targeted'), null);
    assert.equal(finished.querySelector('.duel-waiting-icon'), null);
    assert.equal(finished.querySelector('.duel-result-title')?.textContent, '本局结束');
    assert.equal(finished.querySelector('.duel-result-winners')?.textContent, '获胜：等待');
    const winner = renderer.render({ ...props, player: players[0] } as GameRoomProps, view('a'));
    assert.equal(winner.querySelector('.duel-result-title')?.textContent, '胜利');
    battle.result = { winnerIds: [], reason: '平局' };
    const draw = renderer.render(props, view('b'));
    assert.equal(draw.querySelector('.duel-result-title')?.textContent, '平局');
    assert.equal(draw.querySelector('.duel-result-winners'), null);
  } finally {
    globalThis.document = previous.document; globalThis.window = previous.window; globalThis.HTMLButtonElement = previous.HTMLButtonElement;
    globalThis.requestAnimationFrame = previous.requestAnimationFrame; globalThis.matchMedia = previous.matchMedia; globalThis.getComputedStyle = previous.getComputedStyle;
    win.close();
  }
});

test('非公开响应时所有存活玩家显示沙漏，且不会高亮或暴露响应者', () => {
  const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, firstPlayer: () => 'a', result: () => null,
    pool: { ...standardPool, entries: [
      { id: 'standard-guohe', suit: 'heart' as const, rank: 3, defaultCount: 1 },
      { id: 'standard-wuxie', defaultCount: 1 }, { id: 'standard-sha', defaultCount: 1 },
    ] },
    setup(players: Parameters<typeof duel.setup>[0], definitions: typeof registry) {
      return players.map(player => createSeat(player, definitions.heroes.get('frontier-captain')!, ''));
    } };
  const players = ['a', 'b', 'c', 'd'].map(id => ({ id, nickname: id }));
  const battle = createBattle(mode, registry, players, { cardCounts: { 'standard-guohe': 1, 'standard-wuxie': 1, 'standard-sha': 1 } }, 0);
  battle.seats.find(seat => seat.id === 'd')!.eliminated = true;
  const give = (definition: string, playerId: string) => moveCard(battle, battle.deck.find(card => card.definition === definition)!.id, { kind: 'hand', playerId });
  const trick = give('standard-guohe', 'a'); give('standard-wuxie', 'b'); give('standard-sha', 'c');
  applyAction(battle, mode, registry, 'a', { type: 'play-card', turn: 1, cardId: trick.id, targetId: 'c' });
  const choice = waitingChoice(battle)!.choice;
  assert.equal(choice.playerId, 'b');
  const view = (id: string) => rules.view(battle as unknown as Json, id) as unknown as BattleView;
  const dom = new JSDOM('<main></main><div id="layer"></div>', { url: 'http://localhost/' }); const win = dom.window;
  const previous = { document: globalThis.document, window: globalThis.window, HTMLButtonElement: globalThis.HTMLButtonElement,
    requestAnimationFrame: globalThis.requestAnimationFrame, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = win.document; globalThis.window = win as unknown as Window & typeof globalThis; globalThis.HTMLButtonElement = win.HTMLButtonElement;
  globalThis.requestAnimationFrame = (() => 0) as typeof requestAnimationFrame;
  globalThis.matchMedia = (() => ({ matches: true })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = win.getComputedStyle.bind(win) as typeof getComputedStyle;
  const props = { player: players[0], connected: true, message: '', asset: (name: string) => '/assets/' + name,
    room: { phase: 'playing', matchId: 'one', modeId: 'duel', name: '测试', hostId: 'a' }, game: { modes: [{ id: 'duel', label: '测试' }] },
    controls: { play: async () => true } } as unknown as GameRoomProps;
  try {
    const layer = win.document.querySelector<HTMLElement>('#layer')!;
    for (const player of players.slice(0, 3)) {
      const current = view(player.id);
      assert.equal(current.waiting?.kind, 'hidden-response');
      assert.equal(current.waiting?.playerId, undefined);
      if (player.id !== 'b') assert.match(current.waiting!.title, /^等待玩家响应/);
      const table = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, layer)
        .render({ ...props, player } as GameRoomProps, current);
      for (const alive of ['a', 'b', 'c']) assert.ok(table.querySelector(`.duel-seat[data-player-id="${alive}"] .duel-nickname .duel-waiting-icon`));
      assert.equal(table.querySelector('.duel-seat[data-player-id="d"] .duel-waiting-icon'), null);
      assert.equal(table.querySelector('.duel-seat.targeted'), null);
      if (player.id === 'b') assert.match(table.querySelector('.duel-hint')!.textContent!, /无懈可击/);
    }
    const renderer = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, layer);
    const paused = renderer.render({ ...props, connected: false } as GameRoomProps, view('a'));
    assert.equal(paused.querySelector('.duel-waiting-icon'), null);

    applyAction(battle, mode, registry, 'b', { type: 'choose', turn: 1, choiceId: choice.id, selection: 'pass' });
    assert.equal(waitingChoice(battle)!.choice.playerId, 'a');
    const next = view('c');
    assert.equal(next.waiting?.playerId, 'a');
    const table = renderer.render({ ...props, player: players[2] } as GameRoomProps, next);
    assert.ok(table.querySelector('.duel-seat[data-player-id="a"].targeted'));
    assert.ok(table.querySelector('.duel-seat[data-player-id="a"] .duel-waiting-icon'));
    for (const id of ['b', 'c', 'd']) assert.equal(table.querySelector(`.duel-seat[data-player-id="${id}"] .duel-waiting-icon`), null);
  } finally {
    globalThis.document = previous.document; globalThis.window = previous.window; globalThis.HTMLButtonElement = previous.HTMLButtonElement;
    globalThis.requestAnimationFrame = previous.requestAnimationFrame; globalThis.matchMedia = previous.matchMedia; globalThis.getComputedStyle = previous.getComputedStyle;
    win.close();
  }
});
