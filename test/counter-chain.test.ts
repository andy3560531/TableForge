import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, createBattle } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { waitingChoice } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { moveCard, createSeat } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import type { Battle, Card, CardDefinition, ModeDefinition, Registry } from '../plugins/three-kingdoms-duel/model.ts';
import { waitingView } from '../plugins/three-kingdoms-duel/waiting-view.ts';

const source = { packId: 'test', packName: 'test' };
const trick: CardDefinition = { id: 'counter-test-trick', label: '锦囊', description: '', source,
  category: 'tactic', targets: { relation: 'opponent', min: 1, max: 1 }, counterable: true,
  play: (_, target) => [{ type: 'lose-hp', targetId: target.id, amount: 1 }] };
const counter: CardDefinition = { id: 'counter-test-card', label: '无懈', description: '', source,
  category: 'response', window: 'counter', amount: 1 };
const rules: Registry = { ...registry, cards: new Map([...registry.cards, [trick.id, trick], [counter.id, counter]]) };
const mode: ModeDefinition = { ...duel, id: 'counter-test', openingHand: 0,
  pool: { ...duel.pool, entries: [{ id: trick.id, defaultCount: 2 }, { id: counter.id, defaultCount: 2 }] },
  setup(players, reg) { return players.map(player => createSeat(player, reg.heroes.get('frontier-captain')!, player.id)); } };

function give(battle: Battle, playerId: string, name: string) {
  const card = battle.deck.find(item => item.definition === name)!;
  return moveCard(battle, card.id, { kind: 'hand', playerId });
}
function choose(battle: Battle, cardId?: string) {
  const choice = waitingChoice(battle)!.choice;
  applyAction(battle, mode, rules, choice.playerId, { turn: battle.turn, type: 'choose', choiceId: choice.id,
    selection: cardId ? 'card' : 'pass', ...(cardId ? { cardId } : {}) });
}

test('counter chains negate by parity, retain independent card materials and survive serialization', () => {
  for (const double of [false, true]) {
    let battle = createBattle(mode, rules, [{ id: 'a', nickname: 'a' }, { id: 'b', nickname: 'b' }],
      { cardCounts: { [trick.id]: 2, [counter.id]: 2 } }, 0);
    const actor = battle.seats.find(seat => seat.id === battle.activeId)!;
    const target = battle.seats.find(seat => seat.id !== actor.id)!;
    const played = give(battle, actor.id, trick.id);
    const first = give(battle, target.id, counter.id);
    const second: Card | null = double ? give(battle, actor.id, counter.id) : null;
    applyAction(battle, mode, rules, actor.id, { turn: battle.turn, type: 'play-card', cardId: played.id, targetId: target.id });
    const current = waitingChoice(battle)!.choice;
    const observer = battle.seats.find(seat => seat.id !== current.playerId)!;
    const context = `${rules.heroes.get(actor.heroId)!.label} 使用的锦囊（目标：${rules.heroes.get(target.heroId)!.label}）`;
    assert.deepEqual(waitingView(current, observer.id, battle.seats), { title: `等待玩家响应（对 ${context}）`, own: false, kind: 'hidden-response' });
    assert.deepEqual(waitingView(current, current.playerId, battle.seats), { title: '请决定是否使用无懈可击', detail: `是否使用无懈可击，响应 ${context}？`, own: true, kind: 'hidden-response' });
    if (double) choose(battle); // actor passes first opportunity
    choose(battle, first.id);
    assert.deepEqual(battle.targetLines?.slice(0, 2).map(line => [line.sourceId, line.targetIds]),
      [[actor.id, [target.id]], [target.id, [actor.id]]]);
    const initialEntries = battle.clash!.events.filter(event => event.kind === 'enter');
    assert.equal(initialEntries[0].group.slot, 'main');
    assert.equal(initialEntries[1].group.slot, 'secondary');
    assert.equal(initialEntries[1].group.contextId, initialEntries[0].group.contextId);
    assert.deepEqual(initialEntries[1].group.materialIds, [first.id]);
    assert.ok(battle.log.includes(`${target.nickname} 打出无懈，解除 ${target.nickname} 的锦囊效果。`));
    battle = JSON.parse(JSON.stringify(battle));
    if (double) {
      const next = waitingChoice(battle)!.choice;
      assert.match(next.text, new RegExp(`${rules.heroes.get(target.heroId)!.label} 打出的无懈`));
      assert.ok(next.text.includes(context));
      choose(battle, second!.id);
      assert.deepEqual(battle.targetLines?.at(-1) && [battle.targetLines.at(-1)!.sourceId, battle.targetLines.at(-1)!.targetIds], [actor.id, [target.id]]);
      const entries = battle.clash!.events.filter(event => event.kind === 'enter');
      assert.equal(entries[2].group.slot, 'secondary');
      assert.equal(entries[2].group.contextId, entries[0].group.contextId);
      assert.deepEqual(entries[2].group.materialIds, [second!.id]);
      assert.ok(battle.log.includes(`${actor.nickname} 打出无懈，解除 ${target.nickname} 的无懈效果。`));
    }
    assert.equal(waitingChoice(battle), null);
    assert.equal(battle.seats.find(seat => seat.id === target.id)!.hp, double ? 3 : 4);
    assert.equal(battle.discard.filter(card => card.definition === counter.id).length, double ? 2 : 1);
    assert.equal(battle.processing.length, 0);
    assert.ok(battle.clash!.events.some(event => event.kind === 'move' && event.cardId === played.id && event.to.kind === 'discard'));
    assert.ok(battle.clash!.events.some(event => event.kind === 'release' && event.groupId === (double ? battle.clash!.events.filter(item => item.kind === 'enter')[2].group.id : initialEntries[1].group.id)));
  }
});

test('countering a delayed judgment prevents the judgment and disposes or transfers its card', () => {
  for (const transfer of [false, true]) {
    const judgmentId = 'test-delay';
    let triggered = false;
    const localRules: Registry = { ...rules, judgments: new Map([[judgmentId, {
      id: judgmentId,
      resolve: () => { triggered = true; return []; },
      ...(transfer ? { onCounter: (_: string, cardId: string) => [
        { type: 'move' as const, cardId, to: { kind: 'hand' as const, playerId: 'a' } },
      ] } : {}),
    }]]) };
    const battle = createBattle(mode, localRules, [{ id: 'a', nickname: 'a' }, { id: 'b', nickname: 'b' }],
      { cardCounts: { [trick.id]: 2, [counter.id]: 2 } }, 0);
    const current = battle.activeId;
    const next = battle.seats.find(seat => seat.id !== current)!;
    const delayed = give(battle, next.id, trick.id);
    moveCard(battle, delayed.id, { kind: 'judgment', playerId: next.id, ruleId: judgmentId });
    const answer = give(battle, current, counter.id);
    applyAction(battle, mode, localRules, current, { turn: battle.turn, type: 'end-turn' });
    const choice = waitingChoice(battle)!.choice;
    assert.equal(choice.playerId, current);
    assert.ok(choice.text.includes(`${rules.heroes.get(next.heroId)!.label} 判定区的锦囊`));
    assert.ok(battle.log.includes(`${next.nickname} 正在进行锦囊判定。`));
    applyAction(battle, mode, localRules, current, { turn: battle.turn, type: 'choose', choiceId: choice.id, selection: 'card', cardId: answer.id });
    assert.ok(battle.log.includes(`${current} 使用无懈可击，跳过锦囊判定。`));
    assert.ok(battle.log.includes('锦囊未生效。'));
    assert.ok(!battle.log.some(line => line.includes('判定翻出')));
    assert.equal(triggered, false);
    assert.equal(next.judgments.length, 0);
    assert.equal(transfer ? battle.seats[0].hand.some(card => card.id === delayed.id)
      : battle.discard.some(card => card.id === delayed.id), true);
  }
});
