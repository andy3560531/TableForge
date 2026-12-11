import { getCard } from '../cards/index.ts';
import type { Battle, CardDefinition, Query, Registry, ResponseWindow, Seat, SkillRef, TargetRule, UsageRule } from '../model.ts';
import { skillsInPlay } from './skills.ts';

/** Distance around the table, excluding eliminated seats. */
export function seatDistance(battle: Battle, fromId: string, toId: string): number {
  const living = battle.seats.filter(seat => !seat.eliminated);
  const from = living.findIndex(seat => seat.id === fromId);
  const to = living.findIndex(seat => seat.id === toId);
  if (from < 0 || to < 0) return Infinity;
  const steps = Math.abs(from - to);
  return Math.min(steps, living.length - steps);
}

export function targetOptions(battle: Battle, registry: Registry, query: Query, defaults: TargetRule) {
  const skills = skillsInPlay(battle, registry);
  const definition = registry.cards.get(query.definitionId);
  const source = battle.seats.find(seat => seat.id === query.playerId);
  let rule = { ...defaults };
  for (const skill of skills) {
    const change = registry.skills.get(skill.instance.id)!.modifiers?.targets;
    if (change) rule = change(rule, query, skill, battle);
  }
  const distance = (targetId: string) => skills.reduce((value, skill) => {
    const change = registry.skills.get(skill.instance.id)!.modifiers?.distance;
    return change ? change(value, { ...query, targetId }, skill, battle) : value;
  }, seatDistance(battle, query.playerId, targetId));
  const ids = battle.seats.filter(seat => !seat.eliminated && seat.hp > 0 &&
    (rule.relation === 'any' || (seat.id === query.playerId) === (rule.relation === 'self')) &&
    (!definition || definition.category === 'response' || definition.category === 'equipment' ||
      !definition.canTarget || (!!source && definition.canTarget(source, seat, battle, registry))) &&
    (query.ignoreDistance || rule.maxDistance === undefined || Math.max(1, distance(seat.id)) <= rule.maxDistance) &&
    !skills.some(skill => registry.skills.get(skill.instance.id)!.modifiers?.forbidTarget?.(
      { ...query, targetId: seat.id }, skill, battle,
    )),
  ).map(seat => seat.id);
  return { ids, min: rule.all ? Math.max(rule.min, ids.length) : rule.min,
    max: rule.all ? ids.length : Math.min(rule.max, ids.length), relation: rule.relation, all: rule.all };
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

export function cardOptions(battle: Battle, registry: Registry, actor: Seat, definition: CardDefinition, cardId?: string, materialIds?: readonly string[]) {
  if (definition.category === 'response') return null;
  const query = { playerId: actor.id, definitionId: definition.id, category: definition.category, cardId, materialIds };
  let targets = targetOptions(battle, registry, query, definition.category === 'equipment'
    ? { relation: 'self', min: 1, max: 1 } : definition.targets);
  if (definition.category !== 'equipment' && definition.filterTarget) {
    const ids = targets.ids.filter(id => definition.filterTarget!(actor, battle.seats.find(seat => seat.id === id)!, battle));
    targets = { ...targets, ids, min: targets.all ? ids.length : targets.min, max: Math.min(targets.max, ids.length) };
  }
  const allowed = definition.category === 'equipment' ||
    (usesLeft(battle, registry, query, definition.usage) && (definition.canUse?.(actor, battle) ?? true));
  return { ...targets, allowed: allowed && targets.min <= targets.max };
}

function activeOptions(battle: Battle, registry: Registry, actor: Seat, owner: SkillRef, selectedMaterials?: readonly string[]) {
  const active = registry.skills.get(owner.instance.id)?.active;
  if (!active) return null;
  const query = { playerId: actor.id, definitionId: owner.instance.id, category: 'skill' } as const;
  let targets = targetOptions(battle, registry, query, active.targets);
  const usage = active.unlimited ? undefined : active.usage ?? { key: 'skill:' + owner.instance.id, limit: 1 };
  const materialCount = active.materials?.count ?? 0;
  const materialIds = materialCount > 0
    ? actor.hand.filter(card => active.materials?.filter?.(card, battle) ?? true).map(card => card.id) : [];
  if (materialIds.length < materialCount || targets.min > targets.max ||
      !usesLeft(battle, registry, query, usage) || !(active.canUse?.(owner, battle) ?? true)) return null;
  if ('asCard' in active) {
    const card = getCard(active.asCard, registry.cards);
    if (card.category === 'equipment' || card.category === 'response') return null;
    const materials = selectedMaterials ?? (materialCount > 0 && materialCount === actor.hand.length && materialIds.length === materialCount ? materialIds : undefined);
    const allowed = cardOptions(battle, registry, actor, card, undefined, materials);
    if (!allowed?.allowed) return null;
    const ids = targets.ids.filter(id => allowed.ids.includes(id));
    const extraTargets = Math.max(0, allowed.max - Math.min(card.targets.max, allowed.ids.length));
    targets = { ...targets, ids, min: Math.max(targets.min, allowed.min), max: Math.min(targets.max + extraTargets, allowed.max, ids.length) };
    if (targets.min > targets.max) return null;
  }
  return { targets, usage, materialCount, materialIds, active };
}

export function availableSkills(battle: Battle, registry: Registry, actor: Seat, selectedMaterials?: readonly string[]) {
  const seen = new Set<string>();
  return skillsInPlay(battle, registry).flatMap(owner => {
    if (owner.ownerId !== actor.id || seen.has(owner.instance.id)) return [];
    const options = activeOptions(battle, registry, actor, owner, selectedMaterials);
    if (!options) return [];
    seen.add(owner.instance.id);
    return [{ owner, ...options }];
  });
}

/** 可用的视为响应技能；只公开给需要响应的玩家。 */
export function responseConversions(battle: Battle, registry: Registry, seat: Seat, window: ResponseWindow, targetId?: string, ignoreDistance = false) {
  return skillsInPlay(battle, registry).flatMap(owner => {
    if (owner.ownerId !== seat.id) return [];
    const skill = registry.skills.get(owner.instance.id)!;
    const conversion = skill.responseAsCard;
    if (!conversion || conversion.window !== window || !(conversion.canUse?.(owner, battle) ?? true)) return [];
    const definition = registry.cards.get(conversion.definitionId);
    if (!definition || definition.category === 'equipment') return [];
    const response = definition.category === 'response' ? definition : definition.response;
    if (!response || response.window !== window) return [];
    const materialIds = seat.hand.filter(card => conversion.materials.filter?.(card, battle) ?? true).map(card => card.id);
    if (materialIds.length < conversion.materials.count || conversion.materials.count < 1) return [];
    if (targetId) {
      if (definition.category !== 'attack' && definition.category !== 'tactic') return [];
      const targets = targetOptions(battle, registry, { playerId: seat.id, definitionId: definition.id, category: definition.category, ignoreDistance }, definition.targets);
      if (!targets.ids.includes(targetId) || !(definition.canUse?.(seat, battle) ?? true)) return [];
    }
    return [{ skillId: skill.id, label: skill.label, definitionId: definition.id,
      materialCount: conversion.materials.count, materialIds, owner }];
  });
}

export function responseCards(registry: Registry, seat: Seat, window: ResponseWindow) {
  return seat.hand.filter(card => {
    const definition = getCard(card.definition, registry.cards);
    return definition.category === 'response' ? definition.window === window
      : definition.category !== 'equipment' && definition.response?.window === window;
  }).map(card => card.id);
}
