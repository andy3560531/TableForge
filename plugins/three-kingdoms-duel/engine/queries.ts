import { getCard } from '../cards/index.ts';
import type { Battle, CardDefinition, Query, Registry, Seat, SkillRef, TargetRule, UsageRule } from '../model.ts';
import { skillsInPlay } from './skills.ts';

export function targetOptions(battle: Battle, registry: Registry, query: Query, defaults: TargetRule) {
  const skills = skillsInPlay(battle, registry);
  let rule = { ...defaults };
  for (const skill of skills) {
    const change = registry.skills.get(skill.instance.id)!.modifiers?.targets;
    if (change) rule = change(rule, query, skill, battle);
  }
  const ids = battle.seats.filter(seat => !seat.eliminated && seat.hp > 0 &&
    (rule.relation === 'any' || (seat.id === query.playerId) === (rule.relation === 'self')) &&
    !skills.some(skill => registry.skills.get(skill.instance.id)!.modifiers?.forbidTarget?.(
      { ...query, targetId: seat.id }, skill, battle,
    )),
  ).map(seat => seat.id);
  return { ids, min: rule.min, max: Math.min(rule.max, ids.length), relation: rule.relation };
}

export function usesLeft(battle: Battle, registry: Registry, query: Query, rule?: UsageRule) {
  if (!rule) return true;
  let limit = rule.limit;
  for (const skill of skillsInPlay(battle, registry)) {
    const modifier = registry.skills.get(skill.instance.id)!.modifiers?.useLimit;
    if (modifier) limit = modifier(limit, { ...query, usageKey: rule.key }, skill, battle);
  }
  return (battle.usage[rule.key] ?? 0) < limit;
}

export function countUse(battle: Battle, rule?: UsageRule) {
  if (rule) battle.usage[rule.key] = (battle.usage[rule.key] ?? 0) + 1;
}

export function cardOptions(battle: Battle, registry: Registry, actor: Seat, definition: CardDefinition) {
  if (definition.category === 'response') return null;
  const query = { playerId: actor.id, definitionId: definition.id, category: definition.category };
  const targets = targetOptions(battle, registry, query, definition.category === 'equipment'
    ? { relation: 'self', min: 1, max: 1 } : definition.targets);
  const allowed = definition.category === 'equipment' ||
    (usesLeft(battle, registry, query, definition.usage) && (definition.canUse?.(actor, battle) ?? true));
  return { ...targets, allowed: allowed && targets.min <= targets.max };
}

function activeOptions(battle: Battle, registry: Registry, actor: Seat, owner: SkillRef) {
  const active = registry.skills.get(owner.instance.id)?.active;
  if (!active) return null;
  const query = { playerId: actor.id, definitionId: owner.instance.id, category: 'skill' } as const;
  let targets = targetOptions(battle, registry, query, active.targets);
  const usage = active.usage ?? { key: 'skill:' + owner.instance.id, limit: 1 };
  const materialCount = active.materials?.count ?? 0;
  const materialIds = materialCount > 0
    ? actor.hand.filter(card => active.materials?.filter?.(card, battle) ?? true).map(card => card.id) : [];
  if (materialIds.length < materialCount || targets.min > targets.max ||
      !usesLeft(battle, registry, query, usage) || !(active.canUse?.(owner, battle) ?? true)) return null;
  if ('asCard' in active) {
    const card = getCard(active.asCard, registry.cards);
    if (card.category === 'equipment' || card.category === 'response') return null;
    const allowed = cardOptions(battle, registry, actor, card);
    if (!allowed?.allowed) return null;
    const ids = targets.ids.filter(id => allowed.ids.includes(id));
    targets = { ...targets, ids, min: Math.max(targets.min, allowed.min), max: Math.min(targets.max, allowed.max, ids.length) };
    if (targets.min > targets.max) return null;
  }
  return { targets, usage, materialCount, materialIds, active };
}

export function availableSkills(battle: Battle, registry: Registry, actor: Seat) {
  const seen = new Set<string>();
  return skillsInPlay(battle, registry).flatMap(owner => {
    if (owner.ownerId !== actor.id || seen.has(owner.instance.id)) return [];
    const options = activeOptions(battle, registry, actor, owner);
    if (!options) return [];
    seen.add(owner.instance.id);
    return [{ owner, ...options }];
  });
}

export function responseCards(registry: Registry, seat: Seat, window: 'attack' | 'rescue') {
  return seat.hand.filter(card => {
    const definition = getCard(card.definition, registry.cards);
    return definition.category === 'response' && definition.window === window;
  }).map(card => card.id);
}
