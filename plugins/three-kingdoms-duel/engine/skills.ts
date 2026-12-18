import { getCard } from '../cards/index.ts';
import type { Battle, Hook, HookRef, Registry, RuleEvent, SkillInstance, SkillRef, Timing } from '../model.ts';

export function seatOrder(battle: Battle, from = battle.activeId) {
  const index = Math.max(0, battle.seats.findIndex(seat => seat.id === from));
  return [...battle.seats.slice(index), ...battle.seats.slice(0, index)];
}

export function skillsInPlay(battle: Battle, registry: Registry, includeEliminatedId?: string): SkillRef[] {
  const skills: SkillRef[] = [];
  for (const seat of seatOrder(battle)) {
    if (seat.eliminated && seat.id !== includeEliminatedId) continue;
    const instances = [...seat.skills];
    for (const card of Object.values(seat.equipment)) {
      if (!card) continue;
      const definition = getCard(card.definition, registry.cards);
      if (definition.category !== 'equipment') continue;
      for (const id of definition.skillIds ?? []) {
        instances.push({ id, source: { kind: 'equipment', id: card.id } });
      }
    }
    const blockers = instances.filter(instance => (instance.expiresAfterTurn ?? Infinity) >= battle.turn && registry.skills.get(instance.id)?.blocksSkill);
    const seen = new Set<string>();
    for (const instance of instances) {
      if ((instance.expiresAfterTurn ?? Infinity) < battle.turn) continue;
      const skill = registry.skills.get(instance.id);
      if (!skill) throw new Error('未注册的技能：' + instance.id);
      if (blockers.some(blocker => registry.skills.get(blocker.id)!.blocksSkill?.(instance, { ownerId: seat.id, instance: blocker }, battle))) continue;
      if (!skill.stackable && seen.has(skill.id)) continue;
      seen.add(skill.id);
      skills.push({ ownerId: seat.id, instance });
    }
  }
  return skills;
}

export function sameSkill(a: SkillInstance, b: SkillInstance) {
  return a.id === b.id && a.source.kind === b.source.kind && a.source.id === b.source.id;
}

function inScope(hook: Hook, event: RuleEvent, ownerId: string) {
  if (hook.scope === 'global') return true;
  const source = 'sourceId' in event ? event.sourceId : event.type === 'use-skill' ? event.owner.ownerId : null;
  if (hook.scope === 'source') return ownerId === source;
  if (hook.scope === 'target') {
    if ('targetId' in event) return ownerId === event.targetId;
    return 'targetIds' in event && event.targetIds.includes(ownerId);
  }
  if ('playerId' in event) return ownerId === event.playerId;
  if (event.type === 'move') return 'playerId' in event.to && ownerId === event.to.playerId;
  return ownerId === (source ?? ('targetId' in event ? event.targetId : null));
}

export function collectHooks(battle: Battle, registry: Registry, event: RuleEvent, timing: Timing): HookRef[] {
  const active = skillsInPlay(battle, registry, event.type === 'death' ? event.targetId : undefined);
  const lost: SkillRef[] = event.type === 'cards-lost' && !battle.seats.find(seat => seat.id === event.targetId)?.eliminated
    ? (event.equipmentCards ?? []).flatMap(card => {
      const definition = registry.cards.get(card.definition);
      return definition?.category === 'equipment' ? (definition.skillIds ?? []).map(id => ({ ownerId: event.targetId,
        instance: { id, source: { kind: 'equipment' as const, id: card.id } } })) : [];
    }).filter(ref => !active.some(item => item.ownerId === ref.ownerId && sameSkill(item.instance, ref.instance)) &&
      !active.some(item => item.ownerId === ref.ownerId && registry.skills.get(item.instance.id)?.blocksSkill?.(ref.instance, item, battle))) : [];
  return [...active, ...lost].flatMap(ref =>
    (registry.skills.get(ref.instance.id)!.hooks ?? []).flatMap((hook, hookIndex) => {
      if (hook.on !== event.type || hook.timing !== timing || !inScope(hook, event, ref.ownerId)) return [];
      if (lost.includes(ref) && !hook.activeOnLoss) return [];
      const count = hook.repeat?.(event, ref, battle) ?? 1;
      if (!Number.isSafeInteger(count) || count < 0 || count > 10000) throw new Error('技能触发次数无效');
      return Array.from({ length: count }, () => ({ ref: { ...ref, hookIndex }, priority: hook.priority ?? 0 }));
    }),
  ).sort((a, b) => b.priority - a.priority).map(item => item.ref);
}

export function applicableHook(battle: Battle, registry: Registry, event: RuleEvent, ref: HookRef) {
  const hook = registry.skills.get(ref.instance.id)?.hooks?.[ref.hookIndex];
  if (!hook || !inScope(hook, event, ref.ownerId)) return null;
  if ((event.type === 'attack' || event.type === 'attack-response' || event.type === 'damage') && event.ignoreArmor && event.targetId === ref.ownerId &&
      ref.instance.source.kind === 'equipment' && battle.seats.find(seat => seat.id === ref.ownerId)?.equipment.armor?.id === ref.instance.source.id) return null;
  const retainedOnLoss = hook.activeOnLoss && event.type === 'cards-lost' && ref.instance.source.kind === 'equipment' &&
    event.equipmentCards?.some(card => card.id === ref.instance.source.id) &&
    battle.seats.some(seat => seat.id === ref.ownerId && !seat.eliminated) &&
    !skillsInPlay(battle, registry).some(item => item.ownerId === ref.ownerId && registry.skills.get(item.instance.id)?.blocksSkill?.(ref.instance, item, battle));
  if (!retainedOnLoss && !skillsInPlay(battle, registry, event.type === 'death' ? event.targetId : undefined).some(active => active.ownerId === ref.ownerId && sameSkill(active.instance, ref.instance))) {
    return null;
  }
  return (hook.when?.(event, ref, battle, registry) ?? true) ? hook : null;
}
