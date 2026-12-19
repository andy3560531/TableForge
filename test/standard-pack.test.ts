import assert from 'node:assert/strict';
import test from 'node:test';
import rules from '../plugins/three-kingdoms-duel/server.ts';
import type { BattleView } from '../plugins/three-kingdoms-duel/model.ts';
import type { Json } from '../packages/protocol/index.ts';
import { standardPool } from '../plugins/three-kingdoms-duel/cards/standard-pool.ts';
import { defaultPool, createDeck } from '../plugins/three-kingdoms-duel/cards/pool.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { applyAction, createBattle } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { createSeat } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { usesLeft } from '../plugins/three-kingdoms-duel/engine/queries.ts';
import { moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';

test('standard pool retains distinct physical card suits and ranks', () => {
  const deck = createDeck(standardPool, defaultPool(standardPool), registry);
  assert.equal(deck.filter(card => card.definition === 'standard-tao').length, 8);
  assert.equal(deck.filter(card => card.definition === 'standard-wuxie').length, 4);
  assert.ok(deck.every(card => card.suit && card.rank));
  assert.equal(new Set(deck.map(card => card.id)).size, deck.length);
});

test('wuzhong emits draw flights when it resolves during the play phase', () => {
  const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, firstPlayer: () => 'a', result: () => null,
    pool: { ...standardPool, entries: [{ id: 'standard-wuzhong', defaultCount: 1 }, { id: 'standard-sha', defaultCount: 3 }] } };
  const battle = createBattle(mode, registry, [{ id: 'a', nickname: 'a' }, { id: 'b', nickname: 'b' }],
    { cardCounts: { 'standard-wuzhong': 1, 'standard-sha': 3 } }, 0);
  const trick = battle.deck.find(card => card.definition === 'standard-wuzhong')!;
  moveCard(battle, trick.id, { kind: 'hand', playerId: 'a' });
  const before = battle.zoneFlightSeq ?? 0;
  applyAction(battle, mode, registry, 'a', { type: 'play-card', turn: 1, cardId: trick.id, targetId: 'a' });
  const draws = (battle.zoneFlights ?? []).filter(flight => flight.seq > before && flight.from.kind === 'deck' && flight.to.kind === 'hand');
  assert.equal(draws.length, 2);
  assert.ok(draws.every(flight => flight.to.kind === 'hand' && flight.to.playerId === 'a'));
});

test('discard flights only record publicly processing cards moved to discard', () => {
  const battle = createBattle(duel, registry, [{ id: 'a', nickname: 'a' }, { id: 'b', nickname: 'b' }], defaultPool(duel.pool), 0);
  const hidden = battle.seats[0].hand[0];
  moveCard(battle, hidden.id, { kind: 'discard' });
  assert.equal(battle.discardFlights?.length ?? 0, 0);
  const publicCard = battle.seats[0].hand[0];
  moveCard(battle, publicCard.id, { kind: 'processing' });
  moveCard(battle, publicCard.id, { kind: 'discard' });
  assert.deepEqual(battle.discardFlights?.map(flight => flight.card.id), [publicCard.id]);
  const view = rules.view(battle as unknown as Json, 'b') as unknown as BattleView;
  assert.deepEqual(view.discardFlights?.map(flight => flight.card.id), [publicCard.id]);
});

test('crossbow removes attack count restriction only for its owner', () => {
  const mode = { ...duel, pool: standardPool };
  const battle = createBattle(mode, registry, [{ id: 'a', nickname: 'a' }, { id: 'b', nickname: 'b' }], defaultPool(standardPool), 0);
  const owner = battle.seats[0];
  const crossbow = [...battle.deck, ...owner.hand, ...battle.seats[1].hand].find(card => card.definition === 'standard-zhuge')!;
  moveCard(battle, crossbow.id, { kind: 'equipment', playerId: owner.id, slot: 'weapon' });
  battle.usage.attack = 1;
  const query = (playerId: string) => ({ playerId, definitionId: 'standard-sha', category: 'attack' as const });
  assert.equal(usesLeft(battle, registry, query(owner.id), { key: 'attack', limit: 1 }), true);
  assert.equal(usesLeft(battle, registry, query(battle.seats[1].id), { key: 'attack', limit: 1 }), false);
});

test('area tactic requires all targets and resolves each response independently', () => {
  const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, firstPlayer: () => 'a',
    pool: { ...standardPool, entries: [
      { id: 'standard-sha', suit: 'spade' as const, rank: 2, defaultCount: 4 }, { id: 'standard-nanman', suit: 'club' as const, rank: 7, defaultCount: 1 },
    ] },
    setup(players: Parameters<typeof duel.setup>[0], rules: typeof registry) {
      return players.map(player => createSeat(player, rules.heroes.get('frontier-captain')!, player.id));
    }, result: () => null,
  };
  const battle = createBattle(mode, registry, ['a', 'b', 'c'].map(id => ({ id, nickname: id })),
    { cardCounts: { 'standard-sha': 4, 'standard-nanman': 1 } }, 0);
  const give = (playerId: string, def: string) => {
    const card = battle.deck.find(item => item.definition === def)!;
    return moveCard(battle, card.id, { kind: 'hand', playerId });
  };
  const nanman = give('a', 'standard-nanman');
  const sha = give('b', 'standard-sha');
  const act = (id: string, action: object) => applyAction(battle, mode, registry, id, { turn: battle.turn, ...action });
  assert.throws(() => act('a', { type: 'play-card', cardId: nanman.id, targetIds: ['b'] }), /目标无效/);
  act('a', { type: 'play-card', cardId: nanman.id, targetIds: ['b', 'c'] });
  assert.deepEqual(battle.targetLines, [{ seq: 1, sourceId: 'a', targetIds: ['b', 'c'] }]);
  assert.deepEqual((rules.view(battle as unknown as Json, 'b') as unknown as BattleView).targetLines, battle.targetLines);
  const choice = waitingChoice(battle)!.choice;
  assert.equal(choice.playerId, 'b');
  act('b', { type: 'choose', choiceId: choice.id, selection: 'card', cardId: sha.id });
  assert.equal(battle.seats.find(seat => seat.id === 'b')!.hp, 4);
  assert.equal(battle.seats.find(seat => seat.id === 'c')!.hp, 3);
  assert.ok(battle.log.includes('a 使用「♣7」南蛮入侵。'));
  assert.ok(!battle.log.find(line => line.includes('使用「♣7」南蛮入侵'))?.includes('目标为'));
  assert.ok(battle.log.includes('b 打出「♠2」杀。'));
  assert.ok(battle.log.includes('「♣7」南蛮入侵结算，c 失去 1 点体力。'));
});

test('standard dodge cancels an attack even when damage was increased', () => {
  const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, firstPlayer: () => 'a',
    pool: { ...standardPool, entries: [
      { id: 'standard-sha', defaultCount: 1 }, { id: 'standard-shan', defaultCount: 1 },
      { id: 'frontier-blade', defaultCount: 1 },
    ] },
  };
  const battle = createBattle(mode, registry, [{ id: 'a', nickname: 'a' }, { id: 'b', nickname: 'b' }],
    { cardCounts: { 'standard-sha': 1, 'standard-shan': 1, 'frontier-blade': 1 } }, 0);
  const take = (def: string, playerId: string) => moveCard(battle, battle.deck.find(card => card.definition === def)!.id, { kind: 'hand', playerId });
  const blade = take('frontier-blade', 'a');
  moveCard(battle, blade.id, { kind: 'equipment', playerId: 'a', slot: 'weapon' });
  const sha = take('standard-sha', 'a');
  const shan = take('standard-shan', 'b');
  applyAction(battle, mode, registry, 'a', { type: 'play-card', turn: 1, cardId: sha.id, targetId: 'b' });
  assert.ok(battle.log.some(line => line.includes('使用杀，目标为 b。')));
  const choice = waitingChoice(battle)!.choice;
  const attacker = rules.view(battle as unknown as Json, 'a') as unknown as BattleView;
  const defender = rules.view(battle as unknown as Json, 'b') as unknown as BattleView;
  assert.deepEqual(attacker.waiting, { title: '等待 烽台校尉 响应「杀」', own: false, playerId: 'b' });
  assert.deepEqual(defender.waiting, { title: '请响应「杀」', detail: '请响应攻击，或放弃响应', own: true, playerId: 'b' });
  applyAction(battle, mode, registry, 'b', { type: 'choose', turn: 1, choiceId: choice.id, selection: 'card', cardId: shan.id });
  assert.deepEqual((rules.view(battle as unknown as Json, 'a') as unknown as BattleView).waiting,
    { title: '你的出牌阶段', own: true, playerId: 'a', kind: 'play' });
  assert.equal(battle.seats[1].hp, 4);
  assert.equal(battle.history.some(entry => entry.type === 'damage'), false);
});

test('played and response cards emit public voice events with the acting hero gender', () => {
  const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, firstPlayer: () => 'a',
    pool: { ...standardPool, entries: [{ id: 'standard-sha', defaultCount: 1 }, { id: 'standard-shan', defaultCount: 1 }] } };
  const female = { ...registry.heroes.get('frontier-captain')!, id: 'female-test', gender: 'female' as const };
  const local = { ...registry, heroes: new Map([...registry.heroes, [female.id, female]]) };
  const battle = createBattle(mode, local, [{ id: 'a', nickname: 'a' }, { id: 'b', nickname: 'b' }],
    { cardCounts: { 'standard-sha': 1, 'standard-shan': 1 } }, 0);
  battle.seats[1].heroId = female.id;
  const take = (def: string, playerId: string) => moveCard(battle, battle.deck.find(card => card.definition === def)!.id, { kind: 'hand', playerId });
  const sha = take('standard-sha', 'a');
  const shan = take('standard-shan', 'b');
  applyAction(battle, mode, local, 'a', { type: 'play-card', turn: 1, cardId: sha.id, targetId: 'b' });
  assert.deepEqual(battle.targetLines, [{ seq: 1, sourceId: 'a', targetIds: ['b'] }]);
  const choice = waitingChoice(battle)!.choice;
  applyAction(battle, mode, local, 'b', { type: 'choose', turn: 1, choiceId: choice.id, selection: 'card', cardId: shan.id });
  assert.deepEqual(battle.cardVoices, [
    { seq: 1, definitionId: 'standard-sha', gender: 'male' },
    { seq: 2, definitionId: 'standard-shan', gender: 'female' },
  ]);
  assert.deepEqual(battle.cardFlights?.map(flight => [flight.seq, flight.playerId, flight.card.id, flight.card.definitionId]), [
    [1, 'a', sha.id, 'standard-sha'], [2, 'b', shan.id, 'standard-shan'],
  ]);
  assert.ok(battle.cardFlights?.every(flight => !battle.processing.some(card => card.id === flight.card.id)));
  assert.deepEqual(battle.discardFlights?.map(flight => [flight.seq, flight.card.id]), [[1, shan.id], [2, sha.id]]);
});

test('steal uses choice-scoped opaque identifiers and moves the selected hidden card', () => {
  const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, firstPlayer: () => 'a',
    pool: { ...standardPool, entries: [{ id: 'standard-sha', defaultCount: 1 }, { id: 'standard-shunshou', defaultCount: 1 }] },
  };
  const battle = createBattle(mode, registry, [{ id: 'a', nickname: '同名' }, { id: 'b', nickname: '同名' }],
    { cardCounts: { 'standard-sha': 1, 'standard-shunshou': 1 } }, 0);
  const take = (def: string, playerId: string) => moveCard(battle, battle.deck.find(card => card.definition === def)!.id, { kind: 'hand', playerId });
  const trick = take('standard-shunshou', 'a');
  const hidden = take('standard-sha', 'b');
  battle.seats[1].equipment.weapon = { id: 'public-weapon', definition: 'standard-zhuge', packId: 'standard' };
  battle.seats[1].judgments.push({ card: { id: 'public-judgment', definition: 'standard-lebu', packId: 'standard' }, ruleId: 'standard-lebu' });
  applyAction(battle, mode, registry, 'a', { type: 'play-card', turn: 1, cardId: trick.id, targetId: 'b' });
  const logIndex = battle.log.findIndex(line => line.includes('顺手牵羊'));
  assert.ok(battle.log[logIndex].includes('目标为 同名'));
  assert.deepEqual(battle.logPlayers?.[logIndex].map(ref => ref.playerId), ['a', 'b']);
  const choice = waitingChoice(battle)!.choice;
  assert.equal(choice.kind, 'zone-card');
  const own = rules.view(battle as unknown as Json, 'a') as BattleView;
  const other = rules.view(battle as unknown as Json, 'b') as BattleView;
  assert.deepEqual(own.zoneCards?.map(card => card.zone), ['hand', 'equipment', 'judgment']);
  assert.equal(own.zoneCards?.[0].card, undefined);
  assert.equal(own.zoneCards?.[1].card?.definitionId, 'standard-zhuge');
  assert.equal(own.zoneCards?.[2].card?.definitionId, 'standard-lebu');
  assert.equal(other.zoneCards, undefined);
  assert.equal(choice.options?.[0].label, '手牌');
  assert.notEqual(choice.options?.[0].id, hidden.id);
  assert.throws(() => applyAction(battle, mode, registry, 'a', {
    type: 'choose', turn: 1, choiceId: choice.id, selection: 'card', cardId: hidden.id,
  }), /所选操作无效/);
  applyAction(battle, mode, registry, 'a', {
    type: 'choose', turn: 1, choiceId: choice.id, selection: 'card', cardId: choice.options![0].id,
  });
  assert.ok(battle.seats[0].hand.some(card => card.id === hidden.id));
});

test('zone selection logs reveal stolen hand cards only to the two involved players', () => {
  for (const [kind, zone] of [['steal', 'hand'], ['steal', 'equipment'], ['steal', 'judgment'], ['discard', 'hand']] as const) {
    const trickId = kind === 'steal' ? 'standard-shunshou' : 'standard-guohe';
    const cardId = zone === 'equipment' ? 'standard-zhuge' : zone === 'judgment' ? 'standard-lebu' : 'standard-sha';
    const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, firstPlayer: () => 'a',
      pool: { ...standardPool, entries: [
        { id: trickId, defaultCount: 1 }, { id: cardId, suit: 'spade' as const, rank: 2, defaultCount: 1 },
      ] },
      setup(players: Parameters<typeof duel.setup>[0], rules: typeof registry) {
        return players.map(player => createSeat(player, rules.heroes.get('frontier-captain')!, player.id));
      }, result: () => null,
    };
    const battle = createBattle(mode, registry, ['a', 'b', 'c'].map(id => ({ id, nickname: id })),
      { cardCounts: { [trickId]: 1, [cardId]: 1 } }, 0);
    const trick = moveCard(battle, battle.deck.find(card => card.definition === trickId)!.id, { kind: 'hand', playerId: 'a' });
    const target = battle.deck.find(card => card.definition === cardId)!;
    moveCard(battle, target.id, zone === 'hand' ? { kind: 'hand', playerId: 'b' }
      : zone === 'equipment' ? { kind: 'equipment', playerId: 'b', slot: 'weapon' }
      : { kind: 'judgment', playerId: 'b', ruleId: 'standard-lebu' });
    applyAction(battle, mode, registry, 'a', { type: 'play-card', turn: 1, cardId: trick.id, targetId: 'b' });
    const choice = waitingChoice(battle)!.choice;
    applyAction(battle, mode, registry, 'a', { type: 'choose', turn: 1, choiceId: choice.id, selection: 'card', cardId: choice.options![0].id });
    const restored = JSON.parse(JSON.stringify(battle)) as Json;
    const views = ['a', 'b', 'c'].map(id => rules.view(restored, id) as unknown as BattleView);
    const selectedLog = (view: BattleView) => view.log.find(line => line.includes(kind === 'steal' ? '获得了' : '弃置了'))!;
    assert.ok(selectedLog(views[0]).includes('「♠2」'));
    assert.ok(selectedLog(views[1]).includes('「♠2」'));
    if (kind === 'steal' && zone === 'hand') {
      assert.match(selectedLog(views[2]), /一张手牌/);
      assert.ok(!JSON.stringify(views[2]).includes('「♠2」'));
      assert.ok(!JSON.stringify(views[2]).includes(target.id));
    } else assert.ok(selectedLog(views[2]).includes('「♠2」'));
    for (const view of views) {
      const index = view.log.findIndex(line => line === selectedLog(view));
      assert.deepEqual(view.logPlayers?.[index].map(ref => ref.playerId), ['a', 'b']);
    }
  }
});

test('counter prompt exposes the public trick context without revealing the responder to observers', () => {
  const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, firstPlayer: () => 'a', result: () => null,
    pool: { ...standardPool, entries: [
      { id: 'standard-guohe', suit: 'heart' as const, rank: 3, defaultCount: 1 },
      { id: 'standard-wuxie', defaultCount: 1 }, { id: 'standard-sha', defaultCount: 1 },
    ] },
    setup(players: Parameters<typeof duel.setup>[0], definitions: typeof registry) {
      return players.map(player => createSeat(player, definitions.heroes.get('frontier-captain')!, ''));
    } };
  const players = [{ id: 'a', nickname: '出牌者' }, { id: 'b', nickname: '响应者' }, { id: 'c', nickname: '目标' }];
  const battle = createBattle(mode, registry, players, { cardCounts: { 'standard-guohe': 1, 'standard-wuxie': 1, 'standard-sha': 1 } }, 0);
  const give = (definition: string, playerId: string) => moveCard(battle, battle.deck.find(card => card.definition === definition)!.id, { kind: 'hand', playerId });
  const trick = give('standard-guohe', 'a');
  give('standard-wuxie', 'b');
  give('standard-sha', 'c');
  applyAction(battle, mode, registry, 'a', { type: 'play-card', turn: 1, cardId: trick.id, targetId: 'c' });
  const responder = rules.view(battle as unknown as Json, 'b') as unknown as BattleView;
  const observer = rules.view(battle as unknown as Json, 'c') as unknown as BattleView;
  assert.equal(responder.waiting?.detail, `是否使用无懈可击，响应 ${registry.heroes.get(battle.seats[0].heroId)!.label} 使用的「♥3」过河拆桥（目标：${registry.heroes.get(battle.seats[2].heroId)!.label}）？`);
  assert.equal(observer.waiting?.title, `等待玩家响应（对 ${registry.heroes.get(battle.seats[0].heroId)!.label} 使用的「♥3」过河拆桥（目标：${registry.heroes.get(battle.seats[2].heroId)!.label}））`);
  assert.equal(observer.waiting?.kind, 'hidden-response');
  assert.equal(responder.waiting?.kind, 'hidden-response');
  assert.ok(!JSON.stringify(observer.waiting).includes('响应者'));
});

test('duel alternates sha responses and damages the first player unable to respond', () => {
  const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, firstPlayer: () => 'a',
    pool: { ...standardPool, entries: [{ id: 'standard-sha', defaultCount: 1 }, { id: 'standard-juedou', defaultCount: 1 }] },
  };
  const battle = createBattle(mode, registry, [{ id: 'a', nickname: 'a' }, { id: 'b', nickname: 'b' }],
    { cardCounts: { 'standard-sha': 1, 'standard-juedou': 1 } }, 0);
  const give = (id: string, definition: string) => moveCard(battle, battle.deck.find(card => card.definition === definition)!.id, { kind: 'hand', playerId: id });
  const trick = give('a', 'standard-juedou');
  const sha = give('b', 'standard-sha');
  applyAction(battle, mode, registry, 'a', { type: 'play-card', turn: 1, cardId: trick.id, targetId: 'b' });
  const choice = waitingChoice(battle)!.choice;
  assert.equal(choice.playerId, 'b');
  applyAction(battle, mode, registry, 'b', { type: 'choose', turn: 1, choiceId: choice.id, selection: 'card', cardId: sha.id });
  assert.deepEqual(battle.targetLines?.map(line => [line.sourceId, line.targetIds]), [['a', ['b']], ['b', ['a']]]);
  assert.equal(battle.seats.find(seat => seat.id === 'a')!.hp, 3);
  assert.equal(battle.seats.find(seat => seat.id === 'b')!.hp, 4);
  assert.equal(battle.impact?.sourceId, 'b');
});

test('harvest reveal is serialized, honors a countered target and discards the unclaimed card', () => {
  const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, firstPlayer: () => 'a',
    pool: { ...standardPool, entries: [
      { id: 'standard-sha', suit: 'spade' as const, rank: 2, defaultCount: 3 }, { id: 'standard-wugu', suit: 'heart' as const, rank: 4, defaultCount: 1 }, { id: 'standard-wuxie', suit: 'club' as const, rank: 12, defaultCount: 1 },
    ] },
    setup(players: Parameters<typeof duel.setup>[0], rules: typeof registry) {
      return players.map(player => createSeat(player, rules.heroes.get('frontier-captain')!, player.id));
    }, result: () => null,
  };
  let battle = createBattle(mode, registry, ['a', 'b', 'c'].map(id => ({ id, nickname: id })),
    { cardCounts: { 'standard-sha': 3, 'standard-wugu': 1, 'standard-wuxie': 1 } }, 0);
  const give = (id: string, definition: string) => moveCard(battle, battle.deck.find(card => card.definition === definition)!.id, { kind: 'hand', playerId: id });
  const wugu = give('a', 'standard-wugu');
  const counter = give('b', 'standard-wuxie');
  const choose = (id: string, cardId: string) => {
    const choice = waitingChoice(battle)!.choice;
    applyAction(battle, mode, registry, id, { type: 'choose', turn: 1, choiceId: choice.id, selection: 'card', cardId });
  };
  applyAction(battle, mode, registry, 'a', { type: 'play-card', turn: 1, cardId: wugu.id, targetIds: ['a', 'b', 'c'] });
  assert.equal(waitingChoice(battle)!.choice.playerId, 'b');
  const waitingObserver = rules.view(battle as unknown as Json, 'a') as unknown as BattleView;
  const waitingResponder = rules.view(battle as unknown as Json, 'b') as unknown as BattleView;
  assert.equal(waitingObserver.sharedCards?.length, 3);
  assert.equal(waitingObserver.sharedTargetId, 'a');
  assert.equal(waitingResponder.sharedTargetId, 'a');
  assert.deepEqual(waitingObserver.waiting, { title: '等待玩家响应（对 烽台校尉 使用的「♥4」五谷丰登（目标：烽台校尉））', own: false, kind: 'hidden-response' });
  assert.deepEqual(waitingResponder.waiting, { title: '请决定是否使用无懈可击', detail: '是否使用无懈可击，响应 烽台校尉 使用的「♥4」五谷丰登（目标：烽台校尉）？', own: true, kind: 'hidden-response' });
  choose('b', counter.id);
  assert.ok(battle.log.includes('b 打出「♣Q」无懈可击，解除 a 的「♥4」五谷丰登效果。'));
  battle = JSON.parse(JSON.stringify(battle));
  const first = waitingChoice(battle)!.choice;
  assert.equal(first.kind, 'shared-card');
  assert.equal(first.playerId, 'b');
  assert.equal((rules.view(battle as unknown as Json, 'a') as unknown as BattleView).sharedTargetId, 'b');
  assert.equal(first.options?.length, 3);
  choose('b', first.options![0].id);
  assert.ok(battle.zoneFlights?.some(flight => flight.from.kind === 'processing' && flight.to.kind === 'hand' && flight.to.playerId === 'b'));
  const during = rules.view(battle as unknown as Json, 'c') as unknown as BattleView;
  assert.equal(during.sharedCards?.length, 3);
  assert.equal(during.sharedCards?.filter(card => card.selectedBy === 'b').length, 1);
  assert.equal(during.sharedBatches?.length ?? 0, 0);
  assert.ok(during.zoneFlights?.some(flight => flight.card?.id === during.sharedCards!.find(card => card.selectedBy === 'b')!.id && flight.from.kind === 'processing' && flight.to.kind === 'hand'));
  assert.ok(battle.log.includes('b 选择并获取了「♠2」杀。'));
  const second = waitingChoice(battle)!.choice;
  assert.equal(second.playerId, 'c');
  assert.equal((rules.view(battle as unknown as Json, 'b') as unknown as BattleView).sharedTargetId, 'c');
  assert.equal(second.options?.length, 2);
  choose('c', second.options![0].id);
  const finished = rules.view(battle as unknown as Json, 'a') as unknown as BattleView;
  assert.deepEqual(finished.sharedBatches?.at(-1)?.selections.map(item => item.playerId), ['b', 'c']);
  assert.equal(finished.sharedCards?.length, 0);
  assert.equal(finished.sharedTargetId, undefined);
  assert.ok(battle.log.includes('c 选择并获取了「♠2」杀。'));
  assert.equal(battle.seats.find(seat => seat.id === 'a')!.hand.length, 0);
  assert.equal(battle.seats.find(seat => seat.id === 'b')!.hand.length, 1);
  assert.equal(battle.seats.find(seat => seat.id === 'c')!.hand.length, 1);
  assert.equal(battle.processing.length, 0);
  assert.equal(battle.discard.filter(card => card.definition === 'standard-sha').length, 1);
});

test('五谷选到无懈后可立即响应下一名角色的结算', () => {
  const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, firstPlayer: () => 'a',
    pool: { ...standardPool, entries: [
      { id: 'standard-wugu', defaultCount: 1 }, { id: 'standard-wuxie', defaultCount: 1 }, { id: 'standard-sha', defaultCount: 2 },
    ] },
    setup(players: Parameters<typeof duel.setup>[0], rules: typeof registry) {
      return players.map(player => createSeat(player, rules.heroes.get('frontier-captain')!, player.id));
    }, result: () => null,
  };
  const battle = createBattle(mode, registry, ['a', 'b', 'c'].map(id => ({ id, nickname: id })),
    { cardCounts: { 'standard-wugu': 1, 'standard-wuxie': 1, 'standard-sha': 2 } }, 0);
  const trick = moveCard(battle, battle.deck.find(card => card.definition === 'standard-wugu')!.id, { kind: 'hand', playerId: 'a' });
  applyAction(battle, mode, registry, 'a', { type: 'play-card', turn: 1, cardId: trick.id, targetIds: ['a', 'b', 'c'] });
  const choice = waitingChoice(battle)!.choice;
  const view = rules.view(battle as unknown as Json, 'a') as unknown as BattleView;
  const counter = view.sharedCards!.find(card => card.definitionId === 'standard-wuxie')!;
  assert.equal(choice.kind, 'shared-card');
  assert.ok(counter.optionId);
  applyAction(battle, mode, registry, 'a', { type: 'choose', turn: 1, choiceId: choice.id, selection: 'card', cardId: counter.optionId! });
  const response = waitingChoice(battle)!.choice;
  const responseView = rules.view(battle as unknown as Json, 'a') as unknown as BattleView;
  assert.equal(response.playerId, 'a');
  assert.ok(response.cardIds.includes(counter.id));
  assert.ok(responseView.seats.find(seat => seat.id === 'a')!.hand.some(card => card.id === counter.id && card.canUse));
  applyAction(battle, mode, registry, 'a', { type: 'choose', turn: 1, choiceId: response.id, selection: 'card', cardId: counter.id });
  assert.ok(battle.log.some(line => line.includes('无懈可击')));
});

test('borrowed sword forces a legal attack without using the holder’s turn quota, or transfers the weapon', () => {
  for (const hasAttack of [true, false]) {
    const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, firstPlayer: () => 'a',
      pool: { ...standardPool, entries: [
        { id: 'standard-sha', defaultCount: 1 }, { id: 'standard-jiedao', defaultCount: 1 }, { id: 'standard-fangtian', defaultCount: 1 },
      ] },
      setup(players: Parameters<typeof duel.setup>[0], rules: typeof registry) {
        return players.map(player => createSeat(player, rules.heroes.get('frontier-captain')!, player.id));
      }, result: () => null,
    };
    const battle = createBattle(mode, registry, ['a', 'b', 'c'].map(id => ({ id, nickname: id })),
      { cardCounts: { 'standard-sha': 1, 'standard-jiedao': 1, 'standard-fangtian': 1 } }, 0);
    const give = (id: string, definition: string) => moveCard(battle, battle.deck.find(card => card.definition === definition)!.id, { kind: 'hand', playerId: id });
    const trick = give('a', 'standard-jiedao');
    const weapon = give('b', 'standard-fangtian');
    moveCard(battle, weapon.id, { kind: 'equipment', playerId: 'b', slot: 'weapon' });
    const attack = hasAttack ? give('b', 'standard-sha') : null;
    const act = (id: string, action: object) => applyAction(battle, mode, registry, id, { turn: 1, ...action });
    act('a', { type: 'play-card', cardId: trick.id, targetIds: ['b', 'c'] });
    if (attack) {
      const chooseAttack = waitingChoice(battle)!.choice;
      assert.equal(chooseAttack.kind, 'forced-attack');
      act('b', { type: 'choose', choiceId: chooseAttack.id, selection: 'card', cardId: attack.id });
      assert.equal(battle.seats.find(seat => seat.id === 'c')!.hp, 3);
      assert.equal(battle.usage.attack, undefined);
      assert.equal(battle.seats.find(seat => seat.id === 'b')!.equipment.weapon?.id, weapon.id);
    } else {
      assert.ok(battle.seats.find(seat => seat.id === 'a')!.hand.some(card => card.id === weapon.id));
      assert.ok(battle.log.some(line => line.includes('b 将武器') && line.includes('交给 a')));
    }
  }
});

test('a countered borrowed sword leaves the weapon in place', () => {
  const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, firstPlayer: () => 'a',
    pool: { ...standardPool, entries: [
      { id: 'standard-jiedao', defaultCount: 1 }, { id: 'standard-fangtian', defaultCount: 1 }, { id: 'standard-wuxie', defaultCount: 1 },
    ] },
  };
  const battle = createBattle(mode, registry, ['a', 'b'].map(id => ({ id, nickname: id })),
    { cardCounts: { 'standard-jiedao': 1, 'standard-fangtian': 1, 'standard-wuxie': 1 } }, 0);
  const give = (id: string, definition: string) => moveCard(battle, battle.deck.find(card => card.definition === definition)!.id, { kind: 'hand', playerId: id });
  const trick = give('a', 'standard-jiedao');
  const weapon = give('b', 'standard-fangtian');
  const counter = give('b', 'standard-wuxie');
  moveCard(battle, weapon.id, { kind: 'equipment', playerId: 'b', slot: 'weapon' });
  applyAction(battle, mode, registry, 'a', { type: 'play-card', turn: 1, cardId: trick.id, targetIds: ['b', 'a'] });
  const choice = waitingChoice(battle)!.choice;
  applyAction(battle, mode, registry, 'b', { type: 'choose', turn: 1, choiceId: choice.id, selection: 'card', cardId: counter.id });
  assert.equal(waitingChoice(battle), null);
  assert.equal(battle.seats[1].equipment.weapon?.id, weapon.id);
  assert.equal(battle.seats[0].hp, 4);
});


test('仁王盾抵御黑杀但不抵御红杀，青釭剑可无视防具', () => {
  for (const [suit, qinggang, blocked] of [['spade', false, true], ['heart', false, false], ['club', true, false]] as const) {
    const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, firstPlayer: () => 'a', result: () => null,
      pool: { ...standardPool, entries: [{ id: 'standard-sha', defaultCount: 1 }, { id: 'standard-shan', defaultCount: 1 }] } };
    const battle = createBattle(mode, registry, [{ id: 'a', nickname: 'a' }, { id: 'b', nickname: 'b' }],
      { cardCounts: { 'standard-sha': 1, 'standard-shan': 1 } }, 0);
    const sha = battle.deck.find(card => card.definition === 'standard-sha')!; sha.suit = suit; sha.rank = 7;
    moveCard(battle, sha.id, { kind: 'hand', playerId: 'a' });
    battle.seats[1].equipment.armor = { id: 'armor', definition: 'standard-renwang', packId: 'standard' };
    if (qinggang) battle.seats[0].equipment.weapon = { id: 'sword', definition: 'standard-qinggang', packId: 'standard' };
    applyAction(battle, mode, registry, 'a', { type: 'play-card', turn: 1, cardId: sha.id, targetId: 'b' });
    const choice = waitingChoice(battle)?.choice;
    if (choice) applyAction(battle, mode, registry, 'b', { type: 'choose', turn: 1, choiceId: choice.id, selection: 'pass' });
    assert.equal(battle.seats[1].hp, blocked ? 4 : 3);
  }
});


test('麒麟弓伤害后可选择弃置目标坐骑，不暴露其他牌', () => {
  const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, firstPlayer: () => 'a', result: () => null,
    pool: { ...standardPool, entries: [{ id: 'standard-sha', defaultCount: 2 }, { id: 'standard-shan', defaultCount: 1 }] } };
  const battle = createBattle(mode, registry, [{ id: 'a', nickname: 'a' }, { id: 'b', nickname: 'b' }],
    { cardCounts: { 'standard-sha': 2, 'standard-shan': 1 } }, 0);
  const sha = battle.deck.find(card => card.definition === 'standard-sha')!;
  moveCard(battle, sha.id, { kind: 'hand', playerId: 'a' });
  battle.seats[0].equipment.weapon = { id: 'bow', definition: 'standard-qilin', packId: 'standard' };
  battle.seats[1].equipment.accessory1 = { id: 'horse', definition: 'standard-jueying', packId: 'standard' };
  battle.seats[1].equipment.armor = { id: 'armor', definition: 'standard-bagua', packId: 'standard' };
  applyAction(battle, mode, registry, 'a', { type: 'play-card', turn: 1, cardId: sha.id, targetId: 'b' });
  let choice = waitingChoice(battle)!.choice;
  if (choice.kind === 'trigger') { applyAction(battle, mode, registry, 'b', { type: 'choose', turn: 1, choiceId: choice.id, selection: 'pass' }); choice = waitingChoice(battle)!.choice; }
  if (choice.kind === 'respond') { applyAction(battle, mode, registry, 'b', { type: 'choose', turn: 1, choiceId: choice.id, selection: 'pass' }); choice = waitingChoice(battle)!.choice; }
  assert.equal(choice.playerId, 'a'); assert.equal(choice.kind, 'trigger');
  applyAction(battle, mode, registry, 'a', { type: 'choose', turn: 1, choiceId: choice.id, selection: 'accept' });
  choice = waitingChoice(battle)!.choice;
  assert.equal(choice.kind, 'zone-card'); assert.equal(choice.cardIds.length, 1);
  applyAction(battle, mode, registry, 'a', { type: 'choose', turn: 1, choiceId: choice.id, selection: 'card', cardId: choice.cardIds[0] });
  assert.equal(battle.seats[1].equipment.accessory1, null);
  assert.equal(battle.seats[1].equipment.armor?.id, 'armor');
  assert.ok(battle.discard.some(card => card.id === 'horse'));
});


test('寒冰剑防止伤害并依次选择弃置手牌或装备，不选判定牌', () => {
  const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, firstPlayer: () => 'a', result: () => null,
    pool: { ...standardPool, entries: [{ id: 'standard-sha', defaultCount: 2 }, { id: 'standard-shan', defaultCount: 1 }] } };
  const battle = createBattle(mode, registry, [{ id: 'a', nickname: 'a' }, { id: 'b', nickname: 'b' }],
    { cardCounts: { 'standard-sha': 2, 'standard-shan': 1 } }, 0);
  const sha = battle.deck.find(card => card.definition === 'standard-sha')!;
  moveCard(battle, sha.id, { kind: 'hand', playerId: 'a' });
  battle.seats[0].equipment.weapon = { id: 'sword', definition: 'standard-hanbing', packId: 'standard' };
  battle.seats[1].equipment.weapon = { id: 'weapon', definition: 'standard-zhuge', packId: 'standard' };
  battle.seats[1].hand.push({ id: 'hand', definition: 'standard-shan', packId: 'standard' });
  battle.seats[1].judgments.push({ card: { id: 'judgment', definition: 'standard-lebu', packId: 'standard' }, ruleId: 'standard-lebu' });
  applyAction(battle, mode, registry, 'a', { type: 'play-card', turn: 1, cardId: sha.id, targetId: 'b' });
  let choice = waitingChoice(battle)!.choice;
  assert.equal(choice.kind, 'respond');
  applyAction(battle, mode, registry, 'b', { type: 'choose', turn: 1, choiceId: choice.id, selection: 'pass' });
  choice = waitingChoice(battle)!.choice;
  assert.equal(choice.kind, 'trigger'); assert.equal(choice.playerId, 'a');
  applyAction(battle, mode, registry, 'a', { type: 'choose', turn: 1, choiceId: choice.id, selection: 'accept' });
  for (const count of [2, 1]) {
    choice = waitingChoice(battle)!.choice;
    assert.equal(choice.kind, 'zone-card'); assert.equal(choice.cardIds.length, count);
    applyAction(battle, mode, registry, 'a', { type: 'choose', turn: 1, choiceId: choice.id, selection: 'card', cardId: choice.cardIds[0] });
  }
  assert.equal(battle.seats[1].hp, 4);
  assert.equal(battle.seats[1].judgments[0].card.id, 'judgment');
  assert.equal(battle.seats[1].hand.length, 0); assert.equal(battle.seats[1].equipment.weapon, null);
});


test('雌雄双股剑只对异性发动，目标可弃手牌或令使用者摸牌', () => {
  for (const scenario of ['discard', 'draw', 'empty', 'decline', 'same', 'unknown'] as const) {
    const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, firstPlayer: () => 'a', result: () => null,
      pool: { ...standardPool, entries: [{ id: 'standard-sha', defaultCount: 2 }, { id: 'standard-tao', defaultCount: 2 }] } };
    const hero = { id: 'test-hero', label: '测试武将', maxHp: 4,
      ...(scenario === 'same' ? { gender: 'male' as const } : scenario === 'unknown' ? {} : { gender: 'female' as const }) };
    const local = { ...registry, heroes: new Map([...registry.heroes, [hero.id, hero]]) };
    const battle = createBattle(mode, local, [{ id: 'a', nickname: 'a' }, { id: 'b', nickname: 'b' }],
      { cardCounts: { 'standard-sha': 2, 'standard-tao': 2 } }, 0);
    battle.seats[1].heroId = hero.id;
    const sha = battle.deck.find(card => card.definition === 'standard-sha')!;
    moveCard(battle, sha.id, { kind: 'hand', playerId: 'a' });
    if (scenario !== 'empty') battle.seats[1].hand.push({ id: 'target-card', definition: 'standard-tao', packId: 'standard' });
    battle.seats[0].equipment.weapon = { id: 'sword', definition: 'standard-cixiong', packId: 'standard' };
    applyAction(battle, mode, local, 'a', { type: 'play-card', turn: 1, cardId: sha.id, targetId: 'b' });
    const first = waitingChoice(battle)?.choice;
    if (scenario === 'same' || scenario === 'unknown') {
      assert.notEqual(first?.kind, 'trigger');
      assert.equal(battle.seats[0].hand.length, 0);
      continue;
    }
    assert.equal(first?.kind, 'trigger'); assert.equal(first?.playerId, 'a');
    applyAction(battle, mode, local, 'a', { type: 'choose', turn: 1, choiceId: first!.id, selection: scenario === 'decline' ? 'pass' : 'accept' });
    if (scenario === 'discard' || scenario === 'draw') {
      const choice = waitingChoice(battle)!.choice;
      assert.equal(choice.kind, 'discard'); assert.equal(choice.playerId, 'b'); assert.equal(choice.canPass, true);
      applyAction(battle, mode, local, 'b', scenario === 'discard'
        ? { type: 'choose', turn: 1, choiceId: choice.id, selection: 'cards', cardIds: ['target-card'] }
        : { type: 'choose', turn: 1, choiceId: choice.id, selection: 'pass' });
    }
    assert.equal(battle.seats[0].hand.length, scenario === 'draw' || scenario === 'empty' ? 1 : 0, scenario);
    assert.equal(battle.seats[1].hand.some(card => card.id === 'target-card'), scenario !== 'discard' && scenario !== 'empty', scenario);
    assert.equal(battle.seats[1].hp, 3, '杀继续结算');
  }
});


test('丈八蛇矛使用两张实体手牌作为杀，奸雄获得这两张实体牌', () => {
  const mode = { ...duel, openingHand: 0, firstTurnDraw: 0, firstPlayer: () => 'a', result: () => null,
    pool: { ...standardPool, entries: [{ id: 'standard-tao', defaultCount: 3 }, { id: 'standard-sha', defaultCount: 1 }] } };
  const battle = createBattle(mode, registry, [{ id: 'a', nickname: 'a' }, { id: 'b', nickname: 'b' }],
    { cardCounts: { 'standard-tao': 3, 'standard-sha': 1 } }, 0);
  const materials = battle.deck.filter(card => card.definition === 'standard-tao').slice(0, 2);
  for (const card of materials) moveCard(battle, card.id, { kind: 'hand', playerId: 'a' });
  battle.seats[0].equipment.weapon = { id: 'spear', definition: 'standard-zhangba', packId: 'standard' };
  battle.seats[1].heroId = 'standard-caocao';
  battle.seats[1].skills.push({ id: 'standard-jianxiong', source: { kind: 'hero', id: 'standard-caocao' } });
  applyAction(battle, mode, registry, 'a', { type: 'use-skill', turn: 1, skillId: 'standard-zhangba', materialIds: materials.map(card => card.id), targetId: 'b' });
  const choice = waitingChoice(battle)!.choice;
  assert.equal(choice.kind, 'trigger'); assert.equal(choice.playerId, 'b');
  applyAction(battle, mode, registry, 'b', { type: 'choose', turn: 1, choiceId: choice.id, selection: 'accept' });
  assert.deepEqual(battle.seats[1].hand.map(card => card.id).sort(), materials.map(card => card.id).sort());
  assert.equal(battle.seats[1].hp, 3); assert.equal(battle.usage.attack, 1);
});
