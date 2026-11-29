import type { Battle, Effect, SkillDefinition } from '../model.ts';

export function resolveDamageModifiers(
  battle: Battle, effect: Effect, skills: ReadonlyMap<string, SkillDefinition>,
): Effect {
  let current = effect;
  for (const id of [effect.sourceId, effect.targetId]) {
    const seat = battle.seats.find(seat => seat.id === id);
    if (!seat) throw new Error('技能结算对象不存在');
    for (const skillId of seat.skills) {
      const skill = skills.get(skillId);
      if (!skill) throw new Error('未注册的技能');
      current = skill.beforeDamage(seat, current);
    }
  }
  return current;
}
