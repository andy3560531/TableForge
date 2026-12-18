import type { Battle, CardDefinition, CardZone, ClashEvent, ClashGroup, ClashJournal, EventFrame, PublicCard } from '../model.ts';

function journal(battle: Battle): ClashJournal {
  return battle.clash ??= { seq: 0, events: [], contexts: {}, order: [], cardGroups: {}, eventContexts: {} };
}

function append(state: ClashJournal, event: Omit<Extract<ClashEvent, { kind: 'enter' }>, 'seq'> | Omit<Extract<ClashEvent, { kind: 'move' }>, 'seq'> | Omit<Extract<ClashEvent, { kind: 'release' }>, 'seq'> | Omit<Extract<ClashEvent, { kind: 'end' }>, 'seq'>) {
  state.events.push({ ...event, seq: ++state.seq } as ClashEvent);
  if (state.events.length > 256) state.events.splice(0, state.events.length - 256);
}

/** 顺着事件树查找所属的用牌；无懈链的父事件可能已进入历史。 */
function parentContext(battle: Battle, frame: EventFrame): string | undefined {
  const state = battle.clash;
  if (!state) return undefined;
  let parent = frame.parentId;
  const seen = new Set<string>();
  while (parent && !seen.has(parent)) {
    seen.add(parent);
    const contextId = state.eventContexts[parent];
    if (contextId && state.contexts[contextId]) return contextId;
    const current = battle.frames.findLast(item => item.kind === 'event' && item.id === parent);
    const history = battle.history.findLast(item => item.eventId === parent && item.parentId !== undefined);
    parent = current?.kind === 'event' ? current.parentId : history?.parentId ?? null;
  }
  return undefined;
}

/** 将一次用牌或打出的所有实体材料归为同一槽位，不改变规则牌区。 */
export function enterClash(battle: Battle, frame: EventFrame, definition: CardDefinition, cards: PublicCard[]): string | undefined {
  const event = frame.event;
  if (event.type !== 'use-card' && event.type !== 'respond') return undefined;
  if (event.type === 'respond' && event.continuation.kind === 'judgment-replacement') return undefined;
  const contextId = event.type === 'use-card' ? frame.id : parentContext(battle, frame);
  if (!contextId || !cards.length) return undefined;
  const state = journal(battle);
  const materialIds = event.type === 'use-card' ? event.card.materialIds : event.materialIds ?? (event.cardId ? [event.cardId] : []);
  const multiTarget = event.type === 'use-card' && (event.targetIds.length > 1 ||
    ((definition.category === 'attack' || definition.category === 'tactic') && !!definition.targets.all));
  const group: ClashGroup = { id: frame.id, contextId, slot: event.type === 'use-card' ? 'main' : 'secondary',
    playerId: event.type === 'use-card' ? event.sourceId : event.playerId, cards: cards.map(card => ({ ...card })),
    materialIds: [...materialIds], multiTarget: !!multiTarget,
    ...(event.presentationAlreadyPlaced ? { alreadyPlaced: true } : {}),
    ...(event.type === 'respond' ? { responseKind: event.continuation.kind } : {}) };
  if (group.slot === 'main') {
    state.contexts[contextId] = { main: group, destinations: {} };
    state.order.push(contextId);
  } else {
    const context = state.contexts[contextId];
    if (!context) return undefined;
    context.secondary = group;
  }
  state.eventContexts[frame.id] = contextId;
  for (const id of materialIds) state.cardGroups[id] = frame.id;
  append(state, { kind: 'enter', group });
  return group.id;
}

/** 记录实体牌的实际去向，供客户端选择弃牌堆、手牌区或装备区动画。 */
export function moveClashCard(battle: Battle, cardId: string, to: CardZone): string | undefined {
  const state = battle.clash;
  const groupId = state?.cardGroups[cardId];
  const contextId = groupId && state?.eventContexts[groupId];
  const context = contextId && state?.contexts[contextId];
  if (!state || !groupId || !contextId || !context) return undefined;
  context.destinations[cardId] = { ...to };
  append(state, { kind: 'move', contextId, groupId, cardId, to: { ...to } });
  delete state.cardGroups[cardId];
  if (context.main.multiTarget && context.secondary?.id === groupId && context.secondary.responseKind !== 'counter' &&
      context.secondary.materialIds.every(id => !!context.destinations[id])) delete context.secondary;
  return groupId;
}

export function endClash(battle: Battle, contextId: string) {
  const state = battle.clash;
  if (!state?.contexts[contextId]) return;
  append(state, { kind: 'end', contextId });
  delete state.contexts[contextId];
  state.order = state.order.filter(id => id !== contextId);
  for (const [eventId, id] of Object.entries(state.eventContexts)) if (id === contextId) delete state.eventContexts[eventId];
  for (const [cardId, groupId] of Object.entries(state.cardGroups)) if (!state.eventContexts[groupId]) delete state.cardGroups[cardId];
}

/** 无懈链结束后可让最后一张响应牌离开；若主牌同时结束，客户端会合并离场。 */
export function releaseClashResponse(battle: Battle, eventId: string | null) {
  const state = battle.clash;
  const contextId = eventId ? state?.eventContexts[eventId] : undefined;
  const context = contextId ? state?.contexts[contextId] : undefined;
  if (!state || !eventId || !contextId || context?.secondary?.id !== eventId) return;
  append(state, { kind: 'release', contextId, groupId: eventId });
  if (context.secondary.materialIds.every(id => !!context.destinations[id])) delete context.secondary;
}

export function endAllClashes(battle: Battle) {
  for (const id of [...(battle.clash?.order ?? [])].reverse()) endClash(battle, id);
}
