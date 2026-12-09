import assert from 'node:assert/strict';
import test from 'node:test';
import type { Json } from '@tableforge/protocol';
import { defaultPool } from '../plugins/three-kingdoms-duel/cards/pool.ts';
import { standardPool } from '../plugins/three-kingdoms-duel/cards/standard-pool.ts';
import { createBattle } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { enqueueEvents } from '../plugins/three-kingdoms-duel/engine/frames.ts';
import { drain } from '../plugins/three-kingdoms-duel/engine/schedule.ts';
import { moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import rules from '../plugins/three-kingdoms-duel/server.ts';
import type { BattleView } from '../plugins/three-kingdoms-duel/model.ts';

test('recovery effects retain each target and actual gain with the originating card', () => {
  const mode = { ...duel, pool: standardPool };
  const battle = createBattle(mode, registry, [{id:'a', nickname:'甲'}, {id:'b', nickname:'乙'}], defaultPool(standardPool), 0);
  const card = [...battle.deck, ...battle.seats.flatMap(seat => seat.hand)].find(item => item.definition === 'standard-taoyuan')!;
  moveCard(battle, card.id, {kind:'processing'});
  battle.seats[0].hp = 3; battle.seats[1].hp = 2;
  enqueueEvents(battle, [{type:'heal', targetId:'a', amount:1, originMaterialIds:[card.id]}, {type:'heal', targetId:'b', amount:1, originMaterialIds:[card.id]}, {type:'heal', targetId:'a', amount:1, originMaterialIds:[card.id]}]);
  drain(battle, mode, registry);
  const result = (rules.view(battle as unknown as Json, 'a') as BattleView).recoveryEffects!;
  assert.deepEqual(result.map(({seq, targetId, label, amount}) => ({seq, targetId, label, amount})), [
    {seq:1, targetId:'a', label:'桃园结义', amount:1}, {seq:2, targetId:'b', label:'桃园结义', amount:1},
  ]);
});