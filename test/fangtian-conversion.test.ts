import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, createBattle } from '../plugins/three-kingdoms-duel/engine/game.ts';
import { availableSkills } from '../plugins/three-kingdoms-duel/engine/queries.ts';
import { createSeat, moveCard } from '../plugins/three-kingdoms-duel/engine/zones.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';
import type { ModeDefinition, SkillDefinition } from '../plugins/three-kingdoms-duel/model.ts';

test('fangtian applies to a converted slash only when its materials consume the whole hand', () => {
  const convert: SkillDefinition = { id: 'convert-standard', label: '转化', active: {
    asCard: 'standard-sha', targets: { relation: 'opponent', min: 1, max: 1 }, materials: { count: 1 },
  } };
  const rules = { ...registry, skills: new Map([...registry.skills, [convert.id, convert]]) };
  const mode: ModeDefinition = { ...duel, id: 'conversion-test', openingHand: 0,
    pool: { ...duel.pool, entries: [{ id: 'standard-sha', defaultCount: 4 }, { id: 'standard-tao', defaultCount: 2 }, { id: 'standard-fangtian', defaultCount: 1 }] },
    setup(players, reg) { return players.map(player => createSeat(player, reg.heroes.get('frontier-captain')!, player.id)); } };
  const players = ['a', 'b', 'c', 'd'].map(id => ({ id, nickname: id }));
  const battle = createBattle(mode, rules, players, { cardCounts: { 'standard-sha': 4, 'standard-tao': 2, 'standard-fangtian': 1 } }, 0);
  const actor = battle.seats.find(seat => seat.id === battle.activeId)!;
  actor.skills.push({ id: convert.id, source: { kind: 'effect', id: 'test' } });
  const weapon = battle.deck.find(card => card.definition === 'standard-fangtian')!;
  moveCard(battle, weapon.id, { kind: 'equipment', playerId: actor.id, slot: 'weapon' });
  const materials = battle.deck.filter(card => card.definition === 'standard-tao');
  for (const card of materials) moveCard(battle, card.id, { kind: 'hand', playerId: actor.id });
  assert.equal(availableSkills(battle, rules, actor)[0].targets.max, 1);
  const others = battle.seats.filter(seat => seat.id !== actor.id);
  assert.throws(() => applyAction(battle, mode, rules, actor.id, { type: 'use-skill', turn: battle.turn,
    skillId: convert.id, materialIds: [materials[0].id], targetIds: others.map(seat => seat.id) }), /目标无效/);
  moveCard(battle, materials[1].id, { kind: 'discard' });
  assert.equal(availableSkills(battle, rules, actor)[0].targets.max, 3);
  applyAction(battle, mode, rules, actor.id, { type: 'use-skill', turn: battle.turn,
    skillId: convert.id, materialIds: [materials[0].id], targetIds: others.map(seat => seat.id) });
  assert.deepEqual(others.map(seat => seat.hp), [3, 3, 3]);
  assert.equal(battle.discard.filter(card => card.id === materials[0].id).length, 1);
});
