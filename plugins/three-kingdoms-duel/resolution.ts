import { getCard } from './cards/index.ts';
import { log } from './model.ts';
import type { Battle, Effect, PendingAttack, Seat, SkillDefinition } from './model.ts';
import { resolveDamageModifiers } from './skills/resolve.ts';

export function armedAttack(effect: Effect, actor: Seat): Effect {
  const weapon = actor.equipment.weapon;
  if (!weapon) return effect;
  const definition = getCard(weapon.definition);
  return definition.category === 'equipment' && definition.attackBonus
    ? { ...effect, amount: effect.amount + definition.attackBonus }
    : effect;
}

export function settleAttack(
  battle: Battle, attack: PendingAttack, reduction: number, skills: ReadonlyMap<string, SkillDefinition>,
) {
  const reduced = { ...attack.effect, amount: Math.max(0, attack.effect.amount - reduction) };
  if (!reduced.amount) {
    const target = battle.seats.find(seat => seat.id === reduced.targetId)!;
    battle.impact = { turn: battle.turn, sourceId: reduced.sourceId, targetId: target.id, label: attack.label, amount: 0 };
    log(battle, `${target.nickname} 挡住了攻击。`);
    return;
  }
  const resolved = resolveDamageModifiers(battle, reduced, skills);
  const target = battle.seats.find(seat => seat.id === resolved.targetId)!;
  const source = battle.seats.find(seat => seat.id === resolved.sourceId)!;
  let damage = Math.max(0, resolved.amount);
  const armor = target.equipment.armor;
  const definition = armor ? getCard(armor.definition) : undefined;
  if (damage > 0 && armor && definition?.category === 'equipment' && definition.absorbOnce) {
    damage = Math.max(0, damage - definition.absorbOnce);
    target.equipment.armor = null;
    battle.discard.push(armor);
    log(battle, `${target.nickname} 的「${definition.label}」抵挡伤害后破损。`);
  }
  const lost = Math.min(target.hp, damage);
  target.hp -= lost;
  battle.impact = { turn: battle.turn, sourceId: source.id, targetId: target.id, label: attack.label, amount: lost };
  log(battle, `${source.nickname} 的「${attack.label}」结算，${target.nickname} 失去 ${lost} 点体力。`);
}
