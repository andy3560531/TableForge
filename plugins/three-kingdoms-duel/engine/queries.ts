import { getCard } from '../cards/index.ts';
import type { Battle, CardDefinition, Query, Registry, ResponseAsCard, ResponseWindow, Seat, SkillRef, TargetRule, UsageRule } from '../model.ts';
import { skillsInPlay } from './skills.ts';
import { usableHandCards } from './zones.ts';

/** Distance around the table, excluding eliminated seats. */
export function seatDistance(battle: Battle, fromId: string, toId: string): number {
  const living = battle.seats.filter(seat => !seat.eliminated);
  const from = living.findIndex(seat => seat.id === fromId);
  const to = living.findIndex(seat => seat.id === toId);
  if (from < 0 || to < 0) return Infinity;
  const steps = Math.abs(from - to);
  return Math.min(steps, living.length - steps);
}

function targetQuery(battle: Battle, registry: Registry, query: Query, defaults: TargetRule) {
  const skills = skillsInPlay(battle, registry).filter(skill => skill.instance.source.kind !== 'equipment' || !query.materialIds?.includes(skill.instance.source.id));
  let rule = { ...defaults };
  for (const skill of skills) {
    const change = registry.skills.get(skill.instance.id)!.modifiers?.targets;
    if (change) rule = change(rule, query, skill, battle);
  }
  const distance = (targetId: string) => skills.reduce((value, skill) => {
    const change = registry.skills.get(skill.instance.id)!.modifiers?.distance;
    return change ? change(value, { ...query, targetId }, skill, battle) : value;
  }, seatDistance(battle, query.playerId, targetId));
  const inRange = (targetId: string) => query.ignoreDistance || rule.maxDistance === undefined || Math.max(1, distance(targetId)) <= rule.maxDistance;
  return { skills, rule, inRange };
}

/** 只检查距离；目标能否受到原牌影响由调用方按原使用者另行校验。 */
export function targetInRange(battle: Battle, registry: Registry, query: Query, defaults: TargetRule, targetId: string) {
  return targetQuery(battle, registry, query, defaults).inRange(targetId);
}

export function targetOptions(battle: Battle, registry: Registry, query: Query, defaults: TargetRule) {
  const { skills, rule, inRange } = targetQuery(battle, registry, query, defaults);
  const definition = registry.cards.get(query.definitionId);
  const source = battle.seats.find(seat => seat.id === query.playerId);
  const ids = battle.seats.filter(seat => !seat.eliminated && seat.hp > 0 &&
    (rule.relation === 'any' || (seat.id === query.playerId) === (rule.relation === 'self')) &&
    (!definition || definition.category === 'response' || definition.category === 'equipment' ||
      !definition.canTarget || (!!source && definition.canTarget(source, seat, battle, registry))) &&
    inRange(seat.id) &&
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
    if (skill.instance.source.kind === 'equipment' && query.materialIds?.includes(skill.instance.source.id)) continue;
    const modifier = registry.skills.get(skill.instance.id)!.modifiers?.useLimit;
    if (modifier) limit = modifier(limit, { ...query, usageKey: rule.key }, skill, battle);
  }
  return (battle.usage[rule.key] ?? 0) < limit;
}

export function countUse(battle: Battle, rule?: UsageRule) {
  if (rule) battle.usage[rule.key] = (battle.usage[rule.key] ?? 0) + 1;
}

export function cardOptions(battle: Battle, registry: Registry, actor: Seat, definition: CardDefinition, cardId?: string, materialIds?: readonly string[]):
  { ids: string[]; min: number; max: number; relation: TargetRule['relation']; all?: boolean; allowed: boolean; orderedTargets?: import('../model.ts').OrderedTargetOptions } | null {
  if (definition.category === 'response') return null;
  const query = { playerId: actor.id, definitionId: definition.id, category: definition.category, cardId, materialIds };
  let targets = targetOptions(battle, registry, query, definition.category === 'equipment'
    ? { relation: 'self', min: 1, max: 1 } : definition.targets);
  if (definition.category !== 'equipment' && definition.filterTarget) {
    const ids = targets.ids.filter(id => definition.filterTarget!(actor, battle.seats.find(seat => seat.id === id)!, battle, materialIds ?? (cardId ? [cardId] : [])));
    targets = { ...targets, ids, min: targets.all ? ids.length : targets.min, max: Math.min(targets.max, ids.length) };
  }
  const allowed = definition.category === 'equipment' ||
    (usesLeft(battle, registry, query, definition.usage) && (definition.canUse?.(actor, battle) ?? true));
  if (definition.category !== 'equipment' && definition.orderedTargets) {
    const living = new Set(battle.seats.filter(seat => !seat.eliminated && seat.hp > 0).map(seat => seat.id));
    const pairs = Object.fromEntries(Object.entries(definition.orderedTargets.options(actor, battle, registry, materialIds ?? (cardId ? [cardId] : [])))
      .flatMap(([first, candidates]) => {
        if (!targets.ids.includes(first)) return [];
        const seconds = [...new Set(candidates)].filter(second => second !== first && living.has(second));
        return seconds.length ? [[first, seconds]] : [];
      }));
    const ids = [...new Set(Object.entries(pairs).flatMap(([first, seconds]) => [first, ...seconds]))];
    return { ...targets, ids, min: 2, max: 2, all: false, allowed: allowed && Object.keys(pairs).length > 0,
      orderedTargets: { labels: [...definition.orderedTargets.labels] as [string, string], pairs } };
  }
  return { ...targets, allowed: allowed && targets.min <= targets.max };
}

function materialCards(actor: Seat, zones?: readonly ('hand' | 'equipment')[], battle?: Battle, includeStored = false) {
  const allowed = zones ?? ['hand'];
  return [...(allowed.includes('hand') ? (battle && includeStored ? usableHandCards(battle, actor) : actor.hand) : []),
    ...(allowed.includes('equipment') ? Object.values(actor.equipment).filter(card => card !== null) : [])];
}

function activeOptions(battle: Battle, registry: Registry, actor: Seat, owner: SkillRef, selectedMaterials?: readonly string[]) {
  const active = registry.skills.get(owner.instance.id)?.active;
  if (!active) return null;
  const query = { playerId: actor.id, definitionId: owner.instance.id, category: 'skill' } as const;
  let targets = targetOptions(battle, registry, query, active.targets);
  if (active.canTarget) {
    const ids = targets.ids.filter(id => active.canTarget!(owner, battle.seats.find(seat => seat.id === id)!, battle, registry));
    targets = { ...targets, ids, max: Math.min(targets.max, ids.length) };
  }
  const usage = active.unlimited ? undefined : active.usage ?? { key: 'skill:' + owner.instance.id, limit: 1 };
  const materialCount = active.materials?.count ?? 0;
  const materialIds = materialCount > 0
    ? materialCards(actor, active.materials?.zones, battle, 'asCard' in active).filter(card => active.materials?.filter?.(card, battle) ?? true).map(card => card.id) : [];
  const materialMax = active.materials?.max === 'all' ? materialIds.length : materialCount;
  if (materialIds.length < materialCount || targets.min > targets.max ||
      !usesLeft(battle, registry, query, usage) || !(active.canUse?.(owner, battle, registry) ?? true)) return null;
  const validationAsCard = 'asCard' in active ? active.asCard : active.validationAsCard;
  if (validationAsCard) {
    const card = getCard(validationAsCard, registry.cards);
    if (card.category === 'equipment' || card.category === 'response') return null;
    const materials = selectedMaterials ?? (materialCount > 0 && materialCount === actor.hand.length && materialIds.length === materialCount ? materialIds : undefined);
    const allowed = cardOptions(battle, registry, actor, card, undefined, materials);
    if (!allowed?.allowed) return null;
    const ids = targets.ids.filter(id => allowed.ids.includes(id));
    const extraTargets = Math.max(0, allowed.max - Math.min(card.targets.max, allowed.ids.length));
    targets = { ...targets, ids, min: Math.max(targets.min, allowed.min), max: Math.min(targets.max + extraTargets, allowed.max, ids.length) };
    if (targets.min > targets.max) return null;
  }
  const ordered = active.orderedTargets;
  const pairs = ordered && Object.fromEntries(Object.entries(ordered.options(owner, battle, registry, selectedMaterials ?? [])).flatMap(([first, seconds]) => {
    if (!targets.ids.includes(first)) return [];
    const eligible = [...new Set(seconds)].filter(second => second !== first && targets.ids.includes(second));
    return eligible.length ? [[first, eligible]] : [];
  }));
  if (ordered && !Object.keys(pairs ?? {}).length) return null;
  return { targets, usage, materialCount, materialMax, materialIds, active,
    ...(ordered && pairs ? { orderedTargets: { labels: [...ordered.labels] as [string, string], pairs } } : {}) };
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
    if (!skill.responseAsCard) return [];
    const conversions: readonly ResponseAsCard[] = Array.isArray(skill.responseAsCard)
      ? skill.responseAsCard : [skill.responseAsCard as ResponseAsCard];
    return conversions.flatMap(conversion => {
      if (conversion.window !== window || !(conversion.canUse?.(owner, battle) ?? true)) return [];
      const definition = registry.cards.get(conversion.definitionId);
      if (!definition || definition.category === 'equipment') return [];
      const response = definition.category === 'response' ? definition : definition.response;
      if (!response || response.window !== window) return [];
      const materialIds = materialCards(seat, conversion.materials.zones, battle, true).filter(card => conversion.materials.filter?.(card, battle) ?? true).map(card => card.id);
      if (materialIds.length < conversion.materials.count || conversion.materials.count < 1) return [];
      if (targetId) {
        if (definition.category !== 'attack' && definition.category !== 'tactic') return [];
        const targets = targetOptions(battle, registry, { playerId: seat.id, definitionId: definition.id, category: definition.category, ignoreDistance }, definition.targets);
        if (!targets.ids.includes(targetId) || !(definition.canUse?.(seat, battle) ?? true)) return [];
      }
      return [{ skillId: skill.id, label: skill.label, definitionId: definition.id,
        materialCount: conversion.materials.count, materialIds, owner }];
    });
  });
}

export function responseCards(registry: Registry, seat: Seat, window: ResponseWindow, battle?: Battle, targetId?: string) {
  return (battle ? usableHandCards(battle, seat) : seat.hand).filter(card => {
    const definition = getCard(card.definition, registry.cards);
    if (definition.category === 'response') return definition.window === window;
    if (definition.category === 'equipment' || definition.response?.window !== window) return false;
    return !definition.response.canRespond || (!!battle && !!targetId && definition.response.canRespond(seat, battle.seats.find(item => item.id === targetId)!, battle));
  }).map(card => card.id);
}
