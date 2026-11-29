import assert from 'node:assert/strict';
import test from 'node:test';
import { strike } from '../plugins/three-kingdoms-duel/cards/frontier-standard.ts';
import { duel } from '../plugins/three-kingdoms-duel/modes/duel.ts';
import { resolveDamageModifiers } from '../plugins/three-kingdoms-duel/skills/resolve.ts';
import type { SkillDefinition } from '../plugins/three-kingdoms-duel/model.ts';

test('a seat can receive a registered skill without changing its hero', () => {
  const battle = duel.create([{ id: 'a', nickname: '甲' }, { id: 'b', nickname: '乙' }]);
  const [attacker, defender] = battle.seats;
  assert.equal(attacker.heroId, defender.heroId);
  const guard: SkillDefinition = {
    id: 'test-guard',
    beforeDamage(owner, effect) {
      return owner.id === effect.targetId ? { ...effect, amount: 0 } : { ...effect };
    },
  };
  const skills = new Map([[guard.id, guard]]);
  const [damage] = strike.play(attacker, defender);
  assert.equal(resolveDamageModifiers(battle, damage, skills).amount, 1);
  defender.skills.push(guard.id);
  assert.equal(resolveDamageModifiers(battle, damage, skills).amount, 0);
  assert.equal(resolveDamageModifiers(battle, strike.play(defender, attacker)[0], skills).amount, 1);
});
