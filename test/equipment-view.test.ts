import assert from 'node:assert/strict';
import test from 'node:test';
import type { Json } from '@tableforge/protocol';
import rules from '../plugins/three-kingdoms-duel/server.ts';
import { createBattle } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { defaultPool } from '../plugins/three-kingdoms-duel/cards/pool.ts';
import { standardPool } from '../plugins/three-kingdoms-duel/cards/standard-pool.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import type { BattleView } from '../plugins/three-kingdoms-duel/model.ts';

test('equipment view includes the public card face and clears when removed', () => {
  const mode = { ...duel, pool: standardPool };
  const battle = createBattle(mode, registry, [{ id: 'a', nickname: '甲' }, { id: 'b', nickname: '乙' }], defaultPool(standardPool), 0);
  const weapon = [...battle.deck, ...battle.seats.flatMap(seat => seat.hand)].find(card => card.definition === 'standard-zhuge')!;
  moveCard(battle, weapon.id, { kind: 'equipment', playerId: 'a', slot: 'weapon' });
  const view = (id: string) => rules.view(battle as unknown as Json, id) as BattleView;
  for (const id of ['a', 'b']) {
    const seat = view(id).seats.find(player => player.id === 'a')!;
    assert.equal(seat.equipmentCards!.weapon!.definitionId, 'standard-zhuge');
    assert.equal(seat.equipmentCards!.weapon!.suit, weapon.suit);
    assert.equal(seat.equipmentCards!.weapon!.rank, weapon.rank);
  }
  moveCard(battle, weapon.id, { kind: 'discard' });
  assert.equal(view('a').seats.find(player => player.id === 'a')!.equipmentCards!.weapon, null);
});