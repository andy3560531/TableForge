import test from 'node:test';
import assert from 'node:assert/strict';
import type { Json } from '../packages/protocol/index.ts';
import type { Battle, BattleView, RuleEvent } from '../plugins/three-kingdoms-duel/model.ts';
import { createBattle, applyAction } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { enqueueEvents } from '../plugins/three-kingdoms-duel/engine/frames.ts';
import { drain, waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { createSeat, equipmentPileId, moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { cardPoolForPacks, validatePackOptions } from '../plugins/three-kingdoms-duel/content-packs.ts';
import { extraPool } from '../plugins/three-kingdoms-duel/cards/extra-pool.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';
import { createBattleTable } from '../plugins/three-kingdoms-duel/battle-table.ts';
import { passiveAction } from '../plugins/three-kingdoms-duel/bot/passive.ts';
import { JSDOM } from 'jsdom';
import type { GameRoomProps } from '../packages/protocol/index.ts';

const players = ['a', 'b', 'c', 'd'].map(id => ({ id, nickname: id }));
function setup(heroes: string[] = []) {
  const base = { ...duel, openingHand: 0, firstTurnDraw: 0, drawPerTurn: 0, firstPlayer: () => 'a', result: () => null,
    setup(ps: typeof players) { return ps.map((player, index) => createSeat(player, registry.heroes.get(heroes[index] ?? 'frontier-captain')!, '反贼')); } };
  const mode = { ...base, pool: cardPoolForPacks(base, ['standard', 'extra']) };
  const cardCounts = Object.fromEntries(mode.pool.entries.map(entry => [entry.id, entry.defaultCount]));
  let battle = createBattle(mode, registry, players, { cardCounts, cardPackIds: ['standard', 'extra'] }, 17);
  const act = (id: string, action: object) => applyAction(battle, mode, registry, id, { turn: battle.turn, ...action });
  const answer = (selection: string, extra: object = {}) => { const choice = waitingChoice(battle)!.choice; act(choice.playerId, { type: 'choose', choiceId: choice.id, selection, ...extra }); };
  const give = (id: string, definition: string, nature?: string) => {
    const card = battle.deck.find(item => item.definition === definition && (nature === undefined || item.nature === nature)); assert.ok(card, definition);
    return moveCard(battle, card.id, { kind: 'hand', playerId: id });
  };
  const equip = (id: string, definition: string, slot: 'weapon' | 'armor' | 'treasure' | 'accessory1') => {
    const card = give(id, definition); moveCard(battle, card.id, { kind: 'equipment', playerId: id, slot }); return card;
  };
  const run = (...events: RuleEvent[]) => { enqueueEvents(battle, events); drain(battle, mode, registry); };
  const view = (id: string) => rules.view(battle as unknown as Json, id) as unknown as BattleView;
  const restore = () => { battle = JSON.parse(JSON.stringify(battle)) as Battle; };
  return { get battle() { return battle; }, act, answer, give, equip, run, view, restore };
}

test('军争实体牌与参考牌堆一致，可与标准包组合且保留来源和属性', () => {
  assert.equal(extraPool.entries.length, 53);
  const count = (name: string, nature?: string) => extraPool.entries.filter(entry => entry.definitionId === name && entry.nature === nature).length;
  assert.equal(count('standard-sha', 'fire'), 5); assert.equal(count('standard-sha', 'thunder'), 9);
  assert.equal(count('standard-shan'), 9); assert.equal(count('standard-tao'), 4); assert.equal(count('standard-wuxie'), 3);
  assert.equal(count('extra-jiu'), 5); assert.equal(count('extra-tiesuo'), 6); assert.equal(count('extra-muniu'), 1);
  const options = validatePackOptions(duel, registry, { cardPackIds: ['standard', 'extra'], heroPackIds: ['example'] });
  assert.equal(Object.values(options.cardCounts).reduce((sum, value) => sum + value, 0), 161);
  const s = setup(); const fire = s.give('a', 'standard-sha', 'fire');
  assert.equal(fire.packId, 'extra'); assert.equal(s.view('a').seats[0].hand[0].label, '火杀');
});

test('万箭和多目标牌生成一次公开目标连线，重铸与自己用牌不产生连线', () => {
  const group = setup(); const arrows = group.give('a', 'standard-wanjian');
  group.act('a', { type: 'play-card', cardId: arrows.id, targetIds: ['b', 'c', 'd'] });
  assert.deepEqual(group.view('b').targetLines, [{ seq: 1, sourceId: 'a', targetIds: ['b', 'c', 'd'] }]);
  assert.deepEqual(group.view('d').targetLines, group.view('b').targetLines);
  const single = setup(); const link = single.give('a', 'extra-tiesuo');
  single.act('a', { type: 'play-card', cardId: link.id, targetIds: ['b', 'c'] });
  assert.deepEqual(single.battle.targetLines, [{ seq: 1, sourceId: 'a', targetIds: ['b', 'c'] }]);
  const self = setup(); const wine = self.give('a', 'extra-jiu'); const recast = self.give('a', 'extra-tiesuo');
  self.act('a', { type: 'play-card', cardId: wine.id, targetId: 'a' });
  self.act('a', { type: 'recast-card', cardId: recast.id });
  assert.deepEqual(self.battle.targetLines ?? [], []);
});

test('其他角色响应无懈时连向受影响的玩家', () => {
  const s = setup(); const tactic = s.give('a', 'extra-huogong');
  s.give('b', 'standard-shan'); const counter = s.give('c', 'standard-wuxie');
  s.act('a', { type: 'play-card', cardId: tactic.id, targetId: 'b' });
  assert.equal(waitingChoice(s.battle)!.choice.playerId, 'c');
  s.answer('card', { cardId: counter.id });
  assert.deepEqual(s.battle.targetLines?.map(line => [line.sourceId, line.targetIds]), [['a', ['b']], ['c', ['b']]]);
});

test('酒为下一张杀增加伤害、共用杀次数，且可在濒死时自救', () => {
  const s = setup(); const wine = s.give('a', 'extra-jiu'), fire = s.give('a', 'standard-sha', 'fire');
  s.act('a', { type: 'play-card', cardId: wine.id, targetId: 'a' });
  assert.throws(() => { const second = s.give('a', 'extra-jiu'); s.act('a', { type: 'play-card', cardId: second.id, targetId: 'a' }); });
  s.act('a', { type: 'play-card', cardId: fire.id, targetId: 'b' });
  assert.equal(waitingChoice(s.battle)!.choice.playerId, 'b'); s.answer('pass');
  assert.equal(s.battle.seats[1].hp, 2);
  assert.equal(s.battle.usage['turn-mark:a:wine'], undefined);
  assert.equal(s.battle.history.findLast(item => item.type === 'hp-lost' && item.ids?.[0] === 'b')!.nature, 'fire');
  const rescue = setup(); const selfWine = rescue.give('b', 'extra-jiu'); rescue.battle.seats[1].hp = 1;
  rescue.run({ type: 'damage', sourceId: 'a', targetId: 'b', amount: 1, label: '伤害' });
  assert.ok(waitingChoice(rescue.battle)!.choice.cardIds.includes(selfWine.id)); rescue.answer('card', { cardId: selfWine.id });
  assert.equal(rescue.battle.seats[1].hp, 1);
});

test('酒不能用于救援其他角色，使用杀后即使被闪也消耗酒效果', () => {
  const s = setup(); const wine = s.give('a', 'extra-jiu'), sha = s.give('a', 'standard-sha'); const shan = s.give('b', 'standard-shan');
  s.act('a', { type: 'play-card', cardId: wine.id, targetId: 'a' }); s.act('a', { type: 'play-card', cardId: sha.id, targetId: 'b' });
  s.answer('card', { cardId: shan.id }); assert.equal(s.battle.seats[1].hp, 4); assert.equal(s.battle.usage['turn-mark:a:wine'], undefined);
  const rescue = setup(); const otherWine = rescue.give('b', 'extra-jiu'); rescue.battle.seats[2].hp = 1;
  rescue.run({ type: 'damage', sourceId: 'a', targetId: 'c', amount: 1, label: '伤害' });
  for (const id of ['c', 'd', 'a']) { assert.equal(waitingChoice(rescue.battle)!.choice.playerId, id); rescue.answer('pass'); }
  assert.equal(waitingChoice(rescue.battle)!.choice.playerId, 'b'); assert.ok(!waitingChoice(rescue.battle)!.choice.cardIds.includes(otherWine.id));
});

test('铁索连环可横置与重置，重铸弃牌摸牌且不算使用锦囊', () => {
  const s = setup(); const link = s.give('a', 'extra-tiesuo');
  s.act('a', { type: 'play-card', cardId: link.id, targetIds: ['b', 'c'] });
  assert.equal(s.battle.seats[1].linked, true); assert.equal(s.battle.seats[2].linked, true);
  assert.equal(s.view('b').seats[1].linked, true);
  const second = s.give('a', 'extra-tiesuo'); s.act('a', { type: 'play-card', cardId: second.id, targetId: 'b' });
  assert.equal(s.battle.seats[1].linked, false); assert.equal(s.battle.seats[2].linked, true);
  const recast = s.give('a', 'extra-tiesuo'); const before = s.battle.seats[0].hand.length;
  assert.equal(s.view('a').seats[0].hand.find(card => card.id === recast.id)!.canRecast, true);
  s.act('a', { type: 'recast-card', cardId: recast.id });
  assert.equal(s.battle.seats[0].hand.length, before); assert.ok(s.battle.discard.some(card => card.id === recast.id));
  assert.ok(!s.battle.history.some(entry => entry.type === 'played' && entry.cardIds?.includes(recast.id)));
});

test('属性伤害传导给其他连环角色，防具分别生效并在受伤后重置', () => {
  const s = setup(); s.equip('b', 'extra-tengjia', 'armor'); s.equip('c', 'extra-baiyin', 'armor');
  for (const seat of s.battle.seats.slice(1)) seat.linked = true;
  s.run({ type: 'damage', sourceId: 'a', targetId: 'b', amount: 1, label: '火攻', nature: 'fire' });
  assert.deepEqual(s.battle.seats.slice(1).map(seat => seat.hp), [2, 3, 2]);
  assert.ok(s.battle.seats.slice(1).every(seat => seat.linked === false));
  assert.equal(s.battle.history.filter(entry => entry.type === 'hp-lost').length, 3);
});

test('藤甲抵御普通杀及南蛮，火焰伤害加一；青釭剑可无视防具', () => {
  const s = setup(); s.equip('b', 'extra-tengjia', 'armor'); s.battle.seats[1].linked = true;
  const normal = s.give('a', 'standard-sha'); s.act('a', { type: 'play-card', cardId: normal.id, targetId: 'b' });
  assert.equal(s.battle.seats[1].hp, 4); assert.equal(s.battle.seats[1].linked, true); assert.equal(waitingChoice(s.battle), null);
  s.run({ type: 'respond-or-damage', sourceId: 'a', targetId: 'b', amount: 1, label: '南蛮入侵', window: 'sha', originCard: { definitionId: 'standard-nanman', playerId: 'a' } });
  assert.equal(s.battle.seats[1].hp, 4);
  const pierce = setup(); pierce.equip('a', 'standard-qinggang', 'weapon'); pierce.equip('b', 'extra-tengjia', 'armor');
  const sha = pierce.give('a', 'standard-sha'); pierce.act('a', { type: 'play-card', cardId: sha.id, targetId: 'b' }); pierce.answer('pass');
  assert.equal(pierce.battle.seats[1].hp, 3);
});

test('白银狮子限制伤害并在离开装备区后回复，枭姬仍可发动', () => {
  const s = setup(['frontier-captain', 'standard-sunshangxiang']); const armor = s.equip('b', 'extra-baiyin', 'armor');
  s.run({ type: 'damage', sourceId: 'a', targetId: 'b', amount: 3, label: '伤害' }); assert.equal(s.battle.seats[1].hp, 2);
  s.run({ type: 'move', cardId: armor.id, to: { kind: 'discard' } });
  assert.match(waitingChoice(s.battle)!.choice.text, /枭姬/); s.answer('accept');
  assert.equal(s.battle.seats[1].hp, 3); assert.equal(s.battle.seats[1].hand.length, 2);
});

test('古锭刀对空手目标增伤但不在连环传导中再次增伤', () => {
  const s = setup(); s.equip('a', 'extra-guding', 'weapon'); s.battle.seats[1].linked = true; s.battle.seats[2].linked = true;
  const sha = s.give('a', 'standard-sha', 'fire'); s.act('a', { type: 'play-card', cardId: sha.id, targetId: 'b' }); s.answer('pass');
  assert.equal(s.battle.seats[1].hp, 2); assert.equal(s.battle.seats[2].hp, 2);
});

test('裸衣不重复增加传导伤害，青釭剑只无视原杀目标的防具', () => {
  const xuchu = setup(['standard-xuzhu']);
  xuchu.battle.usage['turn-mark:a:standard-luoyi'] = 1;
  xuchu.battle.seats[1].linked = true; xuchu.battle.seats[2].linked = true;
  const slash = xuchu.give('a', 'standard-sha', 'fire');
  xuchu.act('a', { type: 'play-card', cardId: slash.id, targetId: 'b' }); xuchu.answer('pass');
  assert.equal(xuchu.battle.seats[1].hp, 2); assert.equal(xuchu.battle.seats[2].hp, 2);

  const qinggang = setup(); qinggang.equip('a', 'standard-qinggang', 'weapon'); qinggang.equip('c', 'extra-tengjia', 'armor');
  qinggang.battle.seats[1].linked = true; qinggang.battle.seats[2].linked = true;
  const fire = qinggang.give('a', 'standard-sha', 'fire');
  qinggang.act('a', { type: 'play-card', cardId: fire.id, targetId: 'b' }); qinggang.answer('pass');
  assert.equal(qinggang.battle.seats[1].hp, 3); assert.equal(qinggang.battle.seats[2].hp, 2);
});

test('连环伤害按当前回合行动顺序传导，传导伤害不触发寒冰剑和麒麟弓', () => {
  const ordered = setup(); for (const seat of ordered.battle.seats) seat.linked = true;
  ordered.run({ type: 'damage', sourceId: 'a', targetId: 'c', amount: 1, label: '火攻', nature: 'fire' });
  assert.deepEqual(ordered.battle.history.filter(entry => entry.type === 'hp-lost').map(entry => entry.ids![0]), ['c', 'a', 'b', 'd']);

  for (const weapon of ['standard-hanbing', 'standard-qilin']) {
    const s = setup(); s.equip('a', weapon, 'weapon'); s.equip('c', 'standard-dilu', 'accessory1');
    s.battle.seats[1].linked = true; s.battle.seats[2].linked = true;
    const fire = s.give('a', 'standard-sha', 'fire');
    s.act('a', { type: 'play-card', cardId: fire.id, targetId: 'b' }); s.answer('pass');
    assert.equal(waitingChoice(s.battle), null); assert.equal(s.battle.seats[2].hp, 3);
    assert.ok(s.battle.seats[2].equipment.accessory1);
  }
});

test('响应时打出的属性杀保留牌面和语音属性', () => {
  const s = setup(); const thunder = s.give('b', 'standard-sha', 'thunder');
  s.run({ type: 'respond-or-damage', sourceId: 'a', targetId: 'b', amount: 1, label: '南蛮入侵', window: 'sha',
    originCard: { definitionId: 'standard-nanman', playerId: 'a' } });
  s.answer('card', { cardId: thunder.id });
  assert.equal(s.battle.cardFlights!.at(-1)!.card.label, '雷杀');
  assert.equal(s.battle.cardFlights!.at(-1)!.card.nature, 'thunder');
  assert.equal(s.battle.cardVoices!.at(-1)!.definitionId, 'extra-sha-thunder');
});

test('朱雀羽扇可将普通杀改为火杀，并保留原实体牌', () => {
  const s = setup(); s.equip('a', 'extra-zhuque', 'weapon'); s.equip('b', 'extra-tengjia', 'armor');
  const sha = s.give('a', 'standard-sha'); s.act('a', { type: 'play-card', cardId: sha.id, targetId: 'b' });
  assert.match(waitingChoice(s.battle)!.choice.text, /朱雀羽扇/); s.answer('accept'); s.answer('pass');
  assert.equal(s.battle.seats[1].hp, 2); assert.equal(sha.nature, undefined);
  assert.equal(s.battle.history.findLast(entry => entry.type === 'hp-lost')!.nature, 'fire');
});

test('火攻由目标展示手牌，使用者可弃同花色手牌造成火伤害', () => {
  const s = setup(); const tactic = s.give('a', 'extra-huogong'), cost = s.give('a', 'standard-sha');
  const shown = s.give('b', 'standard-shan'); shown.suit = 'heart'; cost.suit = 'heart';
  s.act('a', { type: 'play-card', cardId: tactic.id, targetId: 'b' });
  assert.deepEqual(s.battle.targetLines, [{ seq: 1, sourceId: 'a', targetIds: ['b'] }]);
  assert.equal(waitingChoice(s.battle)!.choice.playerId, 'b'); s.answer('card', { cardId: shown.id });
  assert.equal(s.view('c').revealedHandCard!.card.id, shown.id);
  assert.ok(s.battle.seats[1].hand.some(card => card.id === shown.id));
  assert.ok(!s.battle.processing.some(card => card.id === shown.id));
  assert.ok(waitingChoice(s.battle)!.choice.cardIds.includes(cost.id)); s.restore(); s.answer('card', { cardId: cost.id });
  assert.equal(s.battle.seats[1].hp, 3); assert.equal(s.battle.history.findLast(entry => entry.type === 'hp-lost')!.nature, 'fire');
  assert.ok(s.battle.discard.some(card => card.id === cost.id)); assert.equal(s.battle.revealedHandCard, null);
  assert.ok(s.battle.log.some(line => line.startsWith('a 弃置') && line.includes('杀')));
  assert.ok(!s.battle.log.some(line => line.startsWith('弃置') && line.includes('杀')));
  assert.ok(s.battle.seats[1].hand.some(card => card.id === shown.id));
});

test('火攻没有同花色手牌时仍等待使用者放弃，机器人也能继续结算', () => {
  for (const withOtherCard of [false, true]) {
    const s = setup(); const tactic = s.give('a', 'extra-huogong');
    const other = withOtherCard ? s.give('a', 'standard-sha') : null;
    if (other) other.suit = 'spade';
    const shown = s.give('b', 'standard-shan'); shown.suit = 'heart';
    s.act('a', { type: 'play-card', cardId: tactic.id, targetId: 'b' });
    s.answer('card', { cardId: shown.id });
    const choice = waitingChoice(s.battle)!.choice;
    assert.equal(choice.playerId, 'a'); assert.equal(choice.kind, 'respond');
    assert.deepEqual(choice.cardIds, []); assert.equal(choice.canPass, true); assert.equal(choice.passLabel, '放弃响应');
    assert.match(choice.text, /没有.*相同花色/);
    assert.equal(s.view('a').revealedHandCard!.card.id, shown.id);
    assert.equal(s.view('c').revealedHandCard!.card.id, shown.id);
    assert.ok(s.battle.seats[1].hand.some(card => card.id === shown.id));
    assert.ok(s.battle.processing.some(card => card.id === tactic.id));
    if (other) assert.throws(() => s.act('a', { type: 'choose', choiceId: choice.id, selection: 'card', cardId: other.id }), /请选择响应牌/);
    const action = passiveAction(s.view('a') as unknown as Json, 'a');
    assert.deepEqual(action, { type: 'choose', turn: s.battle.turn, choiceId: choice.id, selection: 'pass' });
    s.restore(); s.act('a', action as object);
    assert.equal(waitingChoice(s.battle), null); assert.equal(s.battle.revealedHandCard, null);
    assert.equal(s.battle.seats[1].hp, 4);
    assert.ok(s.battle.seats[1].hand.some(card => card.id === shown.id));
    assert.ok(s.battle.discard.some(card => card.id === tactic.id));
    if (other) assert.ok(s.battle.seats[0].hand.some(card => card.id === other.id));
  }
});

test('火攻展示牌从玩家手牌位置飞到交锋区，真人和机器人都保留实体牌', () => {
  for (const viewer of ['a', 'b'] as const) {
    const s = setup(); const tactic = s.give('a', 'extra-huogong');
    const shown = s.give('b', 'standard-sha', 'thunder'); shown.suit = 'heart';
    const other = s.give('b', 'standard-tao');
    s.act('a', { type: 'play-card', cardId: tactic.id, targetId: 'b' });
    const dom = new JSDOM('<main></main><div id="layer"></div>', { url: 'http://localhost/' }); const win = dom.window;
    const previous = { document: globalThis.document, window: globalThis.window, HTMLButtonElement: globalThis.HTMLButtonElement,
      requestAnimationFrame: globalThis.requestAnimationFrame, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
    const frames: FrameRequestCallback[] = [];
    const animations: { element: HTMLElement; frames: Keyframe[]; options: KeyframeAnimationOptions; onfinish: (() => void) | null; oncancel: (() => void) | null }[] = [];
    globalThis.document = win.document; globalThis.window = win as unknown as Window & typeof globalThis; globalThis.HTMLButtonElement = win.HTMLButtonElement;
    globalThis.requestAnimationFrame = ((callback: FrameRequestCallback) => { frames.push(callback); return frames.length; }) as typeof requestAnimationFrame;
    globalThis.matchMedia = (() => ({ matches: false })) as unknown as typeof matchMedia;
    globalThis.getComputedStyle = win.getComputedStyle.bind(win) as typeof getComputedStyle;
    const box = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} }) as DOMRect;
    win.HTMLElement.prototype.getBoundingClientRect = function () {
      if (this.matches('.duel-hand [data-card-id]')) return box(20, 40, 80, 110);
      if (this.matches('.duel-hand-count')) return box(90, 30, 50, 40);
      if (this.matches('[data-revealed-hand-card-id]')) return box(300, 200, 130, 180);
      return box(200, 100, 130, 180);
    };
    win.HTMLElement.prototype.animate = function (keyframes, options) {
      const animation = { element: this, frames: keyframes as Keyframe[], options: options as KeyframeAnimationOptions, onfinish: null, oncancel: null };
      animations.push(animation); return animation as unknown as Animation;
    };
    const flush = () => { while (frames.length) frames.shift()!(0); };
    const props = { player: { id: viewer, nickname: viewer }, connected: true, message: '', asset: () => '/asset.png',
      room: { phase: 'playing', matchId: 'one', modeId: 'duel', name: '测试', hostId: 'a' }, game: { modes: [{ id: 'duel', label: '测试' }] },
      controls: { play: async () => true } } as unknown as GameRoomProps;
    try {
      const renderer = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, win.document.querySelector<HTMLElement>('#layer')!);
      const before = renderer.render(props, s.view(viewer)); win.document.querySelector('main')!.append(before); flush();
      if (viewer === 'a') {
        const action = passiveAction(s.view('b') as unknown as Json, 'b') as Record<string, unknown>;
        assert.equal(action.selection, 'card');
        assert.equal(action.cardId, shown.id); s.act('b', action);
      } else s.answer('card', { cardId: shown.id });
      const flight = s.view('c').cardFlights!.at(-1)!;
      assert.equal(flight.playerId, 'b'); assert.equal(flight.card.id, shown.id);
      assert.equal(flight.card.label, '雷杀'); assert.equal(flight.card.nature, 'thunder'); assert.equal(flight.card.suit, 'heart');
      assert.ok(!s.battle.history.some(item => (item.type === 'played' || item.type === 'responded') && item.cardIds?.includes(shown.id)));
      assert.ok(!JSON.stringify(s.view('c')).includes(other.id));
      const after = renderer.render(props, s.view(viewer)); win.document.querySelector('main')!.replaceChildren(after);
      const tile = after.querySelector<HTMLElement>('[data-revealed-hand-card-id]')!;
      assert.equal(tile.style.visibility, 'hidden'); flush();
      const animation = animations.find(item => item.element.classList.contains('duel-play-card'))!;
      assert.ok(animation); assert.equal(animation.element.getAttribute('aria-label'), '雷杀');
      assert.equal(animation.options.duration, 500);
      assert.match(String(animation.frames[0].transform), viewer === 'b' ? /translate\(60px, 95px\)/ : /translate\(115px, 50px\)/);
      assert.match(String(animation.frames[1].transform), /translate\(365px, 290px\)/);
      animation.onfinish!(); assert.equal(tile.style.visibility, '');
      assert.ok(s.battle.seats[1].hand.some(card => card.id === shown.id));
      assert.ok(!s.battle.processing.some(card => card.id === shown.id));
    } finally {
      globalThis.document = previous.document; globalThis.window = previous.window; globalThis.HTMLButtonElement = previous.HTMLButtonElement;
      globalThis.requestAnimationFrame = previous.requestAnimationFrame; globalThis.matchMedia = previous.matchMedia; globalThis.getComputedStyle = previous.getComputedStyle;
      win.close();
    }
  }
});

test('弃牌槽位两张牌保持原尺寸，多张牌铺满槽位并标注武将', () => {
  const s = setup();
  const dom = new JSDOM('<main></main><div id="layer"></div>', { url: 'http://localhost/' }); const win = dom.window;
  const previous = { document: globalThis.document, window: globalThis.window, HTMLButtonElement: globalThis.HTMLButtonElement,
    requestAnimationFrame: globalThis.requestAnimationFrame, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = win.document; globalThis.window = win as unknown as Window & typeof globalThis; globalThis.HTMLButtonElement = win.HTMLButtonElement;
  globalThis.requestAnimationFrame = (() => 0) as typeof requestAnimationFrame;
  globalThis.matchMedia = (() => ({ matches: true })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = win.getComputedStyle.bind(win) as typeof getComputedStyle;
  try {
    const props = { player: { id: 'a', nickname: 'a' }, connected: true, message: '', asset: () => '/asset.png',
      room: { phase: 'playing', matchId: 'one', modeId: 'duel', name: '测试', hostId: 'a' }, game: { modes: [{ id: 'duel', label: '测试' }] },
      controls: { play: async () => true } } as unknown as GameRoomProps;
    const renderer = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, win.document.querySelector<HTMLElement>('#layer')!);
    s.battle.debugMode = true; s.act('a', { type: 'use-skill', skillId: 'debug-take-card', targetIds: [], materialIds: [] });
    const view = s.view('a'); const cards = view.debugCards!.slice(0, 4).map(item => item.card);
    for (const count of [1, 2, 3, 4]) {
      view.discardPresentation = { id: 'discard', playerId: 'a', stage: 'hold', cards: cards.slice(0, count) };
      const table = renderer.render(props, view); win.document.querySelector('main')!.replaceChildren(table);
      const entries = [...table.querySelectorAll<HTMLElement>('.duel-discard-slot .duel-clash-card')];
      assert.equal(entries.length, count);
      const labels = table.querySelectorAll('.duel-discard-slot > .duel-card-actor');
      assert.equal(labels.length, 1);
      assert.ok(labels[0].textContent?.endsWith('· 弃牌'));
      assert.ok(entries.every(entry => !entry.querySelector('.duel-card-actor')));
      const scale = Number(entries[0].style.transform.match(/scale\(([^)]+)\)/)![1]);
      assert.equal(scale === 1, count <= 2);
      if (count > 1) {
        assert.ok(Math.abs(parseFloat(entries[0].style.left) - 25 * scale) < .001);
        assert.ok(Math.abs(parseFloat(entries[count - 1].style.left) - (100 - 25 * scale)) < .001);
      }
    }
  } finally { Object.assign(globalThis, previous); win.close(); }
});

test('调试取牌可跨筛选与牌堆多选，确认后一次取牌', async () => {
  const s = setup(); s.battle.debugMode = true;
  const wuxie = s.battle.deck.find(card => card.definition === 'standard-wuxie')!;
  moveCard(s.battle, wuxie.id, { kind: 'discard' });
  s.act('a', { type: 'use-skill', skillId: 'debug-take-card', targetIds: [], materialIds: [] });
  const dom = new JSDOM('<main></main><div id="layer"></div>', { url: 'http://localhost/' }); const win = dom.window;
  const previous = { document: globalThis.document, window: globalThis.window, HTMLButtonElement: globalThis.HTMLButtonElement,
    requestAnimationFrame: globalThis.requestAnimationFrame, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = win.document; globalThis.window = win as unknown as Window & typeof globalThis; globalThis.HTMLButtonElement = win.HTMLButtonElement;
  globalThis.requestAnimationFrame = (() => 0) as typeof requestAnimationFrame;
  globalThis.matchMedia = (() => ({ matches: true })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = win.getComputedStyle.bind(win) as typeof getComputedStyle;
  const actions: Json[] = [];
  let acceptAction = false;
  const props = { player: { id: 'a', nickname: 'a' }, connected: true, message: '', asset: () => '/asset.png',
    room: { phase: 'playing', matchId: 'one', modeId: 'duel', name: '测试', hostId: 'a' }, game: { modes: [{ id: 'duel', label: '测试' }] },
    controls: { play: async (action: Json) => { actions.push(action); if (!acceptAction) return false; s.act('a', action as object); return true; } } } as unknown as GameRoomProps;
  try {
    const renderer = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, win.document.querySelector<HTMLElement>('#layer')!);
    let table = renderer.render(props, s.view('a')); win.document.querySelector('main')!.append(table);
    const cardId = (definitionId: string, nature?: string) => s.view('a').debugCards!.find(item => item.card.definitionId === definitionId && (!nature || item.card.nature === nature))!.card.id;
    const examples = {
      basic: [cardId('standard-sha'), cardId('standard-sha', 'fire'), cardId('standard-shan'), cardId('standard-tao'), cardId('extra-jiu')],
      equipment: [cardId('standard-bagua')], trick: [wuxie.id, cardId('extra-huogong')],
      delayed: [cardId('standard-lebu'), cardId('standard-shandian'), cardId('extra-bingliang')],
    };
    const select = (label: string) => [...table.querySelectorAll<HTMLButtonElement>('.duel-debug-filter')].find(button => button.textContent === label)!;
    const visible = (id: string) => table.querySelector<HTMLElement>(`.duel-debug-picker [data-card-id="${id}"]`)!.style.display !== 'none';
    for (const [type, label] of [['basic', '基本牌'], ['equipment', '装备牌'], ['trick', '锦囊（非延时）'], ['delayed', '延时锦囊']] as const) {
      select(label).click(); assert.equal(select(label).getAttribute('aria-pressed'), 'true');
      for (const [group, ids] of Object.entries(examples)) for (const id of ids) assert.equal(visible(id), group === type, `${label}: ${id}`);
    }
    select('锦囊（非延时）').click();
    table = renderer.render(props, s.view('a')); win.document.querySelector('main')!.replaceChildren(table);
    assert.equal(select('锦囊（非延时）').getAttribute('aria-pressed'), 'true'); assert.equal(visible(wuxie.id), true);
    const tile = (id: string) => table.querySelector<HTMLButtonElement>(`.duel-debug-picker [data-card-id="${id}"]`)!;
    const take = () => [...table.querySelectorAll<HTMLButtonElement>('.duel-debug-actions button')].find(button => button.textContent === '确认取牌')!;
    const count = () => table.querySelector('.duel-debug-selected-count')!.textContent;
    assert.equal(take().disabled, true);
    tile(wuxie.id).click(); assert.equal(tile(wuxie.id).getAttribute('aria-pressed'), 'true');
    assert.equal(actions.length, 0); assert.equal(count(), '已选择 1 张');
    select('基本牌').click(); tile(examples.basic[0]).click();
    assert.equal(count(), '已选择 2 张'); assert.equal(take().disabled, false);
    table = renderer.render(props, s.view('a')); win.document.querySelector('main')!.replaceChildren(table);
    assert.equal(select('基本牌').getAttribute('aria-pressed'), 'true');
    assert.equal(tile(wuxie.id).getAttribute('aria-pressed'), 'true');
    assert.equal(tile(examples.basic[0]).getAttribute('aria-pressed'), 'true');
    tile(examples.basic[0]).click(); assert.equal(count(), '已选择 1 张');
    tile(examples.basic[0]).click(); assert.equal(count(), '已选择 2 张');
    take().click(); await Promise.resolve();
    assert.equal(count(), '已选择 2 张'); assert.equal(take().disabled, false);
    assert.ok(!s.battle.seats[0].hand.some(card => card.id === wuxie.id));
    acceptAction = true;
    take().click(); await Promise.resolve();
    assert.deepEqual((actions[1] as { selection: string; cardIds: string[] }).selection, 'cards');
    assert.deepEqual((actions[1] as { cardIds: string[] }).cardIds, [wuxie.id, examples.basic[0]]);
    assert.ok(s.battle.seats[0].hand.some(card => card.id === wuxie.id));
    assert.ok(s.battle.seats[0].hand.some(card => card.id === examples.basic[0]));
    renderer.render(props, s.view('a'));
    s.act('a', { type: 'use-skill', skillId: 'debug-take-card', targetIds: [], materialIds: [] });
    table = renderer.render(props, s.view('a')); win.document.querySelector('main')!.replaceChildren(table);
    assert.equal(select('全部').getAttribute('aria-pressed'), 'true');
    assert.equal(count(), '已选择 0 张'); assert.equal(take().disabled, true);
    const remaining = s.view('a').debugCards![0].card.id;
    tile(remaining).click(); assert.equal(count(), '已选择 1 张');
    [...table.querySelectorAll<HTMLButtonElement>('.duel-debug-actions button')].find(button => button.textContent === '取消')!.click();
    await Promise.resolve();
    assert.equal((actions.at(-1) as { selection: string }).selection, 'pass');
    assert.ok(!s.battle.seats[0].hand.some(card => card.id === remaining));
  } finally {
    globalThis.document = previous.document; globalThis.window = previous.window; globalThis.HTMLButtonElement = previous.HTMLButtonElement;
    globalThis.requestAnimationFrame = previous.requestAnimationFrame; globalThis.matchMedia = previous.matchMedia; globalThis.getComputedStyle = previous.getComputedStyle;
    win.close();
  }
});

test('兵粮寸断判定非梅花跳过摸牌阶段，梅花不跳过', () => {
  for (const suit of ['club', 'heart'] as const) {
    const s = setup(); const card = s.give('a', 'extra-bingliang');
    s.act('a', { type: 'play-card', cardId: card.id, targetId: 'b' });
    assert.equal(s.battle.seats[1].judgments[0].ruleId, 'extra-bingliang'); s.battle.deck[0].suit = suit;
    s.run({ type: 'judge', targetId: 'b', ruleId: 'extra-bingliang', delayedCardId: card.id });
    assert.equal(s.battle.skipPhases.some(item => item.playerId === 'b' && item.phase === 'draw'), suit !== 'club');
  }
});

test('木牛流马保存并移交附属牌，只向当前持有者显示，可用于出牌与响应', () => {
  const s = setup(); const treasure = s.equip('a', 'extra-muniu', 'treasure');
  const stored = s.give('a', 'standard-shan');
  s.act('a', { type: 'use-skill', skillId: 'extra-muniu', materialIds: [stored.id] });
  assert.equal(waitingChoice(s.battle)!.choice.kind, 'select-players');
  assert.equal(s.battle.seats[0].hand.length, 0); assert.equal(s.view('a').seats[0].hand[0].stored, true);
  assert.equal(s.view('b').seats[0].hand.length, 0); assert.equal(s.view('b').seats[0].treasureCount, 1);
  s.answer('players', { playerIds: ['b'] });
  assert.equal(s.battle.seats[1].equipment.treasure!.id, treasure.id);
  assert.equal(s.battle.privatePiles![equipmentPileId(treasure.id)].ownerId, 'b');
  assert.equal(s.view('b').seats[1].hand[0].id, stored.id); assert.equal(s.view('a').seats[1].hand.length, 0);
  s.run({ type: 'attack', sourceId: 'a', targetId: 'b', amount: 1, label: '杀', originCard: { definitionId: 'standard-sha', playerId: 'a' } });
  assert.ok(waitingChoice(s.battle)!.choice.cardIds.includes(stored.id)); s.answer('card', { cardId: stored.id });
  assert.equal(s.battle.seats[1].hp, 4); assert.equal(s.battle.privatePiles![equipmentPileId(treasure.id)].cards.length, 0);
});

test('木牛流马离开装备区时弃置附属牌，使用附属牌不触发连营', () => {
  const s = setup(['standard-luxun']); const treasure = s.equip('a', 'extra-muniu', 'treasure');
  const stored = s.give('a', 'standard-sha'); const extra = s.give('a', 'standard-shan');
  s.act('a', { type: 'use-skill', skillId: 'extra-muniu', materialIds: [stored.id] }); s.answer('pass');
  s.run({ type: 'move', cardId: extra.id, to: { kind: 'discard' } });
  assert.match(waitingChoice(s.battle)!.choice.text, /连营/); s.answer('pass');
  s.act('a', { type: 'play-card', cardId: stored.id, targetId: 'b' });
  assert.equal(waitingChoice(s.battle)!.choice.playerId, 'b'); s.answer('pass');
  assert.equal(s.battle.seats[0].hand.length, 0);
  const second = s.give('a', 'standard-shan'); s.battle.usage = {};
  s.act('a', { type: 'use-skill', skillId: 'extra-muniu', materialIds: [second.id] });
  assert.match(waitingChoice(s.battle)!.choice.text, /连营/); s.answer('pass'); s.answer('pass');
  s.run({ type: 'move', cardId: treasure.id, to: { kind: 'hand', playerId: 'b' } });
  assert.ok(s.battle.discard.some(card => card.id === second.id));
  assert.equal(s.battle.privatePiles![equipmentPileId(treasure.id)], undefined);
});

test('火攻展示牌与火攻牌并排显示，无同花色时只能放弃响应', async () => {
  const s = setup(['standard-caocao', 'standard-zhangfei']); const tactic = s.give('a', 'extra-huogong');
  const other = s.give('a', 'standard-sha'); other.suit = 'spade';
  const shown = s.give('b', 'standard-shan'); shown.suit = 'heart';
  const hidden = s.give('b', 'standard-tao');
  s.act('a', { type: 'play-card', cardId: tactic.id, targetId: 'b' });
  s.answer('card', { cardId: shown.id });
  const choice = waitingChoice(s.battle)!.choice;
  const observerView = s.view('c');
  assert.equal(observerView.revealedHandCard!.card.id, shown.id);
  assert.equal(observerView.seats.find(seat => seat.id === 'b')!.hand.length, 0);
  assert.ok(!JSON.stringify(observerView).includes(hidden.id));

  const dom = new JSDOM('<main></main><div id="layer"></div>', { url: 'http://localhost/' }); const win = dom.window;
  const previous = { document: globalThis.document, window: globalThis.window, HTMLButtonElement: globalThis.HTMLButtonElement,
    requestAnimationFrame: globalThis.requestAnimationFrame, matchMedia: globalThis.matchMedia, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = win.document; globalThis.window = win as unknown as Window & typeof globalThis; globalThis.HTMLButtonElement = win.HTMLButtonElement;
  globalThis.requestAnimationFrame = (() => 0) as typeof requestAnimationFrame;
  globalThis.matchMedia = (() => ({ matches: true })) as unknown as typeof matchMedia;
  globalThis.getComputedStyle = win.getComputedStyle.bind(win) as typeof getComputedStyle;
  const actions: Json[] = [];
  const props = { player: { id: 'a', nickname: 'a' }, connected: true, message: '', asset: () => '/asset.png',
    room: { phase: 'playing', matchId: 'one', modeId: 'duel', name: '测试', hostId: 'a' }, game: { modes: [{ id: 'duel', label: '测试' }] },
    controls: { play: async (action: Json) => { actions.push(action); s.act('a', action as object); return true; } } } as unknown as GameRoomProps;
  try {
    const renderer = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, win.document.querySelector<HTMLElement>('#layer')!);
    const table = renderer.render(props, s.view('a')); win.document.querySelector('main')!.append(table);
    const row = table.querySelector<HTMLElement>('.duel-center > .duel-clash-slots')!;
    const cards = [...row.querySelectorAll<HTMLElement>('.duel-clash-slot > .duel-center-card > .duel-card.duel-table-card')];
    assert.equal(cards.length, 2); assert.equal(cards[0].dataset.cardId, tactic.id);
    assert.equal(cards[1].dataset.revealedHandCardId, shown.id);
    assert.equal(cards[0].closest<HTMLElement>('[data-clash-slot]')?.dataset.clashSlot, 'main');
    assert.equal(cards[1].closest<HTMLElement>('[data-clash-slot]')?.dataset.clashSlot, 'secondary');
    assert.equal(cards[0].parentElement!.querySelector('.duel-card-actor')?.textContent, '曹操 · 出牌');
    assert.equal(cards[1].parentElement!.querySelector('.duel-card-actor')?.textContent, '张飞 · 展示');
    assert.equal(cards[1].getAttribute('aria-label'), '闪');
    assert.equal(table.querySelector('.duel-center > .duel-fire-reveal')?.textContent, 'b展示的手牌');
    assert.equal(table.querySelector<HTMLButtonElement>(`.duel-hand [data-card-id="${other.id}"]`)!.disabled, true);
    const buttons = [...table.querySelectorAll<HTMLButtonElement>('.duel-toolbar button')];
    assert.equal(buttons.find(button => button.textContent === '确认响应')!.disabled, true);
    const pass = buttons.find(button => button.textContent === '放弃响应')!;
    assert.equal(pass.disabled, false); pass.click(); await Promise.resolve();
    assert.deepEqual(actions[0], { type: 'choose', turn: s.battle.turn, choiceId: choice.id, selection: 'pass' });
    const after = renderer.render(props, s.view('a')); win.document.querySelector('main')!.replaceChildren(after);
    assert.equal(after.querySelector('[data-revealed-hand-card-id]'), null);
    assert.ok(s.battle.seats[1].hand.some(card => card.id === shown.id));
  } finally {
    globalThis.document = previous.document; globalThis.window = previous.window; globalThis.HTMLButtonElement = previous.HTMLButtonElement;
    globalThis.requestAnimationFrame = previous.requestAnimationFrame; globalThis.matchMedia = previous.matchMedia; globalThis.getComputedStyle = previous.getComputedStyle;
    win.close();
  }
});

test('客户端可重铸铁索连环并使用木牛流马存牌', async () => {
  const dom = new JSDOM('<main></main><div id="layer"></div>', { url: 'http://localhost/' }); const win = dom.window;
  const previous = { document: globalThis.document, window: globalThis.window, HTMLButtonElement: globalThis.HTMLButtonElement,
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
    const s = setup(); const link = s.give('a', 'extra-tiesuo');
    const table = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, win.document.querySelector<HTMLElement>('#layer')!).render(props, s.view('a'));
    win.document.querySelector('main')!.append(table);
    table.querySelector<HTMLButtonElement>(`.duel-hand [data-card-id="${link.id}"]`)!.click();
    const recast = [...table.querySelectorAll<HTMLButtonElement>('.duel-toolbar button')].find(button => button.textContent === '重铸')!;
    assert.equal(recast.hidden, false); assert.equal(recast.disabled, false); recast.click(); await Promise.resolve();
    assert.deepEqual(actions.pop(), { type: 'recast-card', turn: 1, cardId: link.id });

    const wood = setup(); wood.equip('a', 'extra-muniu', 'treasure'); const card = wood.give('a', 'standard-shan');
    const next = createBattleTable({ get: () => ({ bgm: 50, effects: 50 }), set: () => {} }, win.document.querySelector<HTMLElement>('#layer')!).render(props, wood.view('a'));
    win.document.querySelector('main')!.replaceChildren(next);
    [...next.querySelectorAll<HTMLButtonElement>('.duel-toolbar button')].find(button => button.textContent === '木牛流马')!.click();
    next.querySelector<HTMLButtonElement>(`.duel-hand [data-card-id="${card.id}"]`)!.click();
    const confirm = [...next.querySelectorAll<HTMLButtonElement>('.duel-toolbar button')].find(button => button.textContent === '确认发动')!;
    assert.equal(confirm.disabled, false); confirm.click(); await Promise.resolve();
    assert.deepEqual(actions.pop(), { type: 'use-skill', turn: 1, skillId: 'extra-muniu', materialIds: [card.id], targetIds: [] });
  } finally {
    globalThis.document = previous.document; globalThis.window = previous.window; globalThis.HTMLButtonElement = previous.HTMLButtonElement;
    globalThis.requestAnimationFrame = previous.requestAnimationFrame; globalThis.matchMedia = previous.matchMedia; globalThis.getComputedStyle = previous.getComputedStyle;
    win.close();
  }
});
