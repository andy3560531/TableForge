import assert from 'node:assert/strict';
import test from 'node:test';
import type { Json } from '@tableforge/protocol';
import { defaultPool } from '../plugins/three-kingdoms-duel/cards/pool.ts';
import { standardPool } from '../plugins/three-kingdoms-duel/cards/standard-pool.ts';
import { createBattle } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { createSeat, moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';
import type { BattleView } from '../plugins/three-kingdoms-duel/model.ts';

test('zone movements expose drawn and stolen hands only to entitled players', () => {
  const mode = { ...duel, pool: standardPool, openingHand: 0, firstTurnDraw: 0, firstPlayer: () => 'a', result: () => null,
    setup(players: Parameters<typeof duel.setup>[0]) { return players.map(player => createSeat(player, registry.heroes.get('frontier-captain')!, '')); } };
  const battle = createBattle(mode, registry, ['a', 'b', 'c'].map(id => ({ id, nickname: id })), defaultPool(standardPool), 0);
  const hidden = battle.deck.find(card => card.definition === 'standard-sha')!;
  moveCard(battle, hidden.id, { kind: 'hand', playerId: 'a' });
  moveCard(battle, hidden.id, { kind: 'hand', playerId: 'b' });
  const weapon = battle.deck.find(card => card.definition === 'standard-zhuge')!;
  moveCard(battle, weapon.id, { kind: 'processing' });
  moveCard(battle, weapon.id, { kind: 'equipment', playerId: 'a', slot: 'weapon' });
  const delayed = battle.deck.find(card => card.definition === 'standard-lebu')!;
  moveCard(battle, delayed.id, { kind: 'processing' });
  moveCard(battle, delayed.id, { kind: 'judgment', playerId: 'b', ruleId: 'standard-lebu' });
  const view = (id: string) => rules.view(battle as unknown as Json, id) as unknown as BattleView;
  const observer = view('c').zoneFlights!;
  assert.deepEqual(observer.map(flight => [flight.from.kind, flight.to.kind]), [['deck', 'hand'], ['hand', 'hand'], ['processing', 'equipment'], ['processing', 'judgment']]);
  assert.equal(observer[0].card, undefined);
  assert.equal(observer[1].card, undefined);
  assert.equal(view('a').zoneFlights![0].card?.id, hidden.id);
  assert.equal(view('b').zoneFlights![1].card?.id, hidden.id);
  assert.equal(observer[2].card?.id, weapon.id);
  assert.equal(observer[3].card?.id, delayed.id);
});
