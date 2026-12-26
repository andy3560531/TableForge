import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import type { GameRoomProps, Json } from '../packages/protocol/index.ts';
import type { Battle, BattleView, RuleEvent } from '../plugins/three-kingdoms-duel/model.ts';
import { createBattleTable } from '../plugins/three-kingdoms-duel/battle-table.ts';
import { applyAction, createBattle } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { enqueueEvents } from '../plugins/three-kingdoms-duel/engine/frames.ts';
import { drain, waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { defaultPool } from '../plugins/three-kingdoms-duel/cards/pool.ts';
import { identity } from '../plugins/three-kingdoms-duel/modes/identity.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import { observe } from '../plugins/three-kingdoms-duel/identity-evidence.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';

const players = ['a','b','c','d'].map(id => ({ id, nickname: id }));
const view = (battle: Battle, id = 'a') => rules.view(battle as unknown as Json, id) as unknown as BattleView;
function setup() {
  const mode = { ...identity, openingHand: 0, firstTurnDraw: 0, drawPerTurn: 0, chooseHeroes: false,
    initialize(battle: Battle) {
      battle.seats.forEach((s,i) => { s.identity = ['主公','忠臣','反贼','内奸'][i]; s.skills = []; });
    },
  };
  const battle = createBattle(mode, registry, players, defaultPool(mode.pool), 1);
  const run = (...events: RuleEvent[]) => { enqueueEvents(battle, events); drain(battle, mode, registry); };
  const give = (playerId: string, def: string) => moveCard(battle, battle.deck.find(c => c.definition === def)!.id, { kind: 'hand', playerId });
  const act = (id: string, action: object) => applyAction(battle, mode, registry, id, { turn: battle.turn, ...action });
  const respond = (cardId?: string) => {
    const { choice } = waitingChoice(battle)!;
    act(choice.playerId, { type: 'choose', choiceId: choice.id, selection: cardId ? 'card' : 'pass', ...(cardId ? { cardId } : {}) });
  };
  const slash = (targetId: string) => act('b', { type: 'play-card', targetId, cardId: give('b','standard-sha').id });
  const score = (id: string) => view(battle).seats.find(s => s.id === id)!.identityTendency;
  act('a', { type: 'end-turn' });
  return { battle, run, give, act, respond, slash, score };
}

test('公开出杀和实际伤害分开判断，隐藏身份互换不改变推测，亮明身份不发推测值', () => {
  const { battle, slash, score, respond } = setup();
  assert.equal(score('a'), undefined);
  assert.equal(score('b'), 0);
  slash('a');
  assert.equal(score('b'), -25);
  respond();
  assert.equal(score('b'), -40);
  assert.equal(view(battle, 'b').seats[1].identityTendency, undefined);
  const before = view(battle);
  [battle.seats[1].identity, battle.seats[2].identity] = ['反贼','忠臣'];
  assert.deepEqual(view(battle), before);
  assert.equal(view(battle, 'd').seats[1].identityTendency, -40);
  assert.ok(!('identityEvidence' in before));
  battle.result = { winnerIds: ['b'], reason: 'rebels' };
  assert.ok(view(battle).seats.every(s => s.identityTendency === undefined));
  const other = createBattle(duel, registry, players.slice(0,2), defaultPool(duel.pool), 1);
  assert.equal(other.identityEvidence, undefined);
  assert.ok(view(other).seats.every(s => s.identityTendency === undefined));
});

test('阵亡前无倾向的目标也能回溯，濒死尚未亮明，重复读档和重复死亡不重复计分', () => {
  const { battle, run, slash, score, respond } = setup();
  battle.seats[2].hp = 1;
  slash('c');
  respond();
  assert.ok(waitingChoice(battle));
  assert.equal(score('b'), 0);
  assert.equal(view(battle).seats[2].identity, '未知');
  while (waitingChoice(battle)) respond();
  assert.equal(view(battle).seats[2].identity, '反贼');
  assert.equal(score('c'), undefined);
  assert.equal(score('b'), 25);
  run({ type: 'death', targetId: 'c', sourceId: 'b' });
  assert.equal(view(JSON.parse(JSON.stringify(battle))).seats[1].identityTendency, 25);
});

test('阵亡亮忠、反、内分别替换原推测，攻击和救援方向相反', () => {
  for (const [role, result] of [['反贼',25], ['忠臣',-25], ['内奸',0]] as const) {
    const { battle, slash, score, respond, run } = setup();
    const swap = battle.seats.find(s => s.identity === role)!;
    [swap.identity, battle.seats[2].identity] = [battle.seats[2].identity, role];
    observe(battle.identityEvidence, 'c', 'a', 'heal');
    observe(battle.identityEvidence, 'd', 'c', 'rescue');
    slash('c');
    respond();
    assert.equal(score('b'), -8);
    assert.equal(score('d'), 8);
    battle.seats[2].hp = 0;
    run({ type: 'death', targetId: 'c' });
    assert.equal(score('b'), result);
    assert.equal(score('d'), -result || 0);
  }
});

test('出闪不计实际伤害，救主计入出桃者，连环传导不计，赠牌每轮最多三张', () => {
  const { battle, slash, score, give, act, respond, run } = setup();
  const shan = give('a', 'standard-shan');
  slash('a');
  respond(shan.id);
  assert.equal(score('b'), -25);
  const peach = give('d', 'standard-tao');
  run({ type: 'damage', sourceId: 'b', targetId: 'a', chained: true, amount: battle.seats[0].hp, label: '连环' });
  while (waitingChoice(battle)) respond(waitingChoice(battle)!.choice.playerId === 'd' ? peach.id : undefined);
  assert.equal(score('d'), 45);
  assert.equal(score('b'), -25);
  for (let i = 0; i < 5; i++) observe(battle.identityEvidence, 'c', 'a', 'gift');
  assert.equal(score('c'), 15);
  for (const id of ['b','c','d']) act(id, { type: 'end-turn' });
  observe(battle.identityEvidence, 'c', 'a', 'gift');
  assert.equal(score('c'), 20);
});

test('群攻只轻微影响推测，主公濒危时使用额外扣分，群体治疗不加分', () => {
  for (const hp of [1, 3]) {
    const { battle, act, give, respond, score } = setup();
    battle.seats[0].hp = hp;
    act('b', { type: 'play-card', cardId: give('b','standard-nanman').id, targetIds: ['a','c','d'] });
    while (waitingChoice(battle)) respond();
    if (hp === 1) {
      assert.equal(battle.identityEvidence!.players.b.direct, -20);
    } else {
      assert.equal(score('b'), -5);
      act('b', { type: 'play-card', cardId: give('b','standard-taoyuan').id, targetIds: ['a','b','c','d'] });
      assert.equal(score('b'), -5);
    }
  }
});

test('青囊定向治疗与无懈保护主公分别记入行动者', () => {
  const { battle, act, give, respond, score } = setup();
  battle.seats[0].hp--;
  battle.seats[1].skills.push({ id: 'standard-qingnang', source: { kind: 'hero', id: 'standard-huatuo' } });
  act('b', { type: 'use-skill', skillId: 'standard-qingnang', materialIds: [give('b','standard-shan').id], targetId: 'a' });
  assert.equal(score('b'), 25);
  const counter = give('c','standard-wuxie');
  give('a','standard-sha');
  act('b', { type: 'play-card', cardId: give('b','standard-guohe').id, targetId: 'a' });
  respond(counter.id);
  assert.equal(score('c'), 20);
  assert.equal(score('b'), 25);
});

test('身份牌可手动锁定、重连保留、恢复最新推测，亮明和新局自动清除', () => {
  const { battle, run } = setup();
  const dom = new JSDOM('<main></main><div id="layer"></div>', { url: 'http://localhost/' });
  const win = dom.window;
  const previous = { document: globalThis.document, window: globalThis.window, HTMLButtonElement: globalThis.HTMLButtonElement,
    requestAnimationFrame: globalThis.requestAnimationFrame, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  const tasks: FrameRequestCallback[] = [];
  Object.assign(globalThis, { document: win.document, window: win, HTMLButtonElement: win.HTMLButtonElement,
    requestAnimationFrame: (task: FrameRequestCallback) => tasks.push(task), matchMedia: () => ({ matches: true }), getComputedStyle: win.getComputedStyle.bind(win) });
  win.HTMLDialogElement.prototype.showModal = function() { this.open = true; };
  win.HTMLDialogElement.prototype.close = function() { this.open = false; };
  let plays = 0;
  const props = { player: players[0], connected: true, message: '', asset: (name: string) => '/assets/' + name,
    room: { phase: 'playing', matchId: 'one', modeId: 'identity', name: '测试', hostId: 'a' }, game: { modes: [{ id: 'identity', label: '身份局' }] },
    controls: { play: async () => { plays++; return true; } } } as unknown as GameRoomProps;
  try {
    const make = () => createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, win.document.querySelector('#layer')!);
    let renderer = make();
    const mount = (state = view(battle)) => {
      const table = renderer.render(props, state);
      win.document.querySelector('main')!.replaceChildren(table);
      return table;
    };
    const mark = () => win.document.querySelector<HTMLButtonElement>('[data-player-id="b"] .duel-identity-mark')!;
    const select = (label: string) => {
      const options = win.document.querySelectorAll<HTMLButtonElement>('.duel-mark-dialog[open] .duel-mark-choices button');
      [...options].find(b => b.textContent === label)!.click();
    };
    for (const [score, expected] of [[-60,'反'],[-59,'反？'],[-25,'反？'],[-24,'？'],[24,'？'],[25,'忠？'],[59,'忠？'],[60,'忠']] as const) {
      const state = view(battle);
      state.seats[1].identityTendency = score;
      assert.equal(mount(state).querySelectorAll('.duel-identity-mark').length, 3);
      assert.equal(mark().textContent, expected);
    }
    mark().click();
    select('内奸');
    assert.equal(mark().textContent, '内');
    renderer = make();
    observe(battle.identityEvidence, 'b', 'c', 'rescue');
    battle.seats[2].hp = 0;
    run({ type: 'death', targetId: 'c' });
    assert.equal(mount().querySelectorAll('.duel-identity-mark').length, 2);
    assert.equal(mark().textContent, '内');
    mark().click();
    tasks.length = 0;
    mount();
    for (const task of tasks.splice(0)) task(0);
    assert.match(win.document.querySelector('.duel-mark-dialog p')!.textContent!, /偏反（-25）/);
    select('恢复自动');
    assert.equal(mark().textContent, '反？');
    mark().click();
    select('未知');
    assert.equal(mark().textContent, '？');
    props.room.matchId = 'two';
    mount();
    assert.equal(mark().textContent, '反？');
    mark().click();
    select('忠臣');
    battle.seats[1].hp = 0;
    run({ type: 'death', targetId: 'b' });
    mount();
    assert.equal(mark(), null);
    assert.equal(win.sessionStorage.length, 0);
    assert.equal(plays, 0);
  } finally {
    Object.assign(globalThis, previous);
    win.close();
  }
});
