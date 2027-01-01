import type { Supplies } from '../../../packages/protocol/index.ts';
import { grantCards, offerHeroes, openingChoice } from './supplies.ts';
import { getCard } from '../cards/index.ts';
import { logPlayers } from '../model.ts';
import type { Json, Player } from '../../../packages/protocol/index.ts';
import { createDeck } from '../cards/pool.ts';
import { cardPoolForPacks, heroIdsForPacks } from '../content-packs.ts';
import type {
  ActionInput, Battle, CardLoss, CardPoolOptions, ModeDefinition, Play, Registry, Seat, Selection,
} from '../model.ts';
import { ask, enqueueCardLosses, enqueueEvents, playWindow, record } from './frames.ts';
import { availableSkills, bluffPlayOptions, cardOptions, countUse } from './queries.ts';
import { beginBluff } from './bluff.ts';
import { answer, drain, parentEvent, waitingChoice } from './schedule.ts';
import { seatOrder } from './skills.ts';
import { draw, moveCardWithLoss, randomIndex, seatOf, shuffle, usableHandCards } from './zones.ts';
import { pendingCardPresentation } from './card-presentation.ts';
import { CARD_PRESENTATION_MS } from '../presentation-settings.ts';
import { effectiveCard } from './card-properties.ts';
import { pendingDiscardPresentation } from './discard-presentation.ts';

export function createBattle(
  mode: ModeDefinition, registry: Registry, players: Player[], options: CardPoolOptions,
  seed = crypto.getRandomValues(new Uint32Array(1))[0],
  presentJudgments = false,
  presentCards = false,
  presentDiscard = false,
  supplies?: Supplies,
): Battle {
  const heroPoolIds = options.heroPackIds ? heroIdsForPacks(options.heroPackIds, registry, options.heroPackYears) : undefined;
  const initialHero = heroPoolIds ? registry.heroes.get(heroPoolIds[0]) : undefined;
  const seats = mode.setup(players, registry, initialHero);
  if (seats.length === 0 || new Set(seats.map(seat => seat.id)).size !== seats.length || !mode.phases.includes('play')) {
    throw new Error('模式的玩家或回合阶段无效');
  }
  for (const seat of seats) {
    if (!registry.heroes.has(seat.heroId) || seat.skills.some(skill => !registry.skills.has(skill.id))) {
      throw new Error('模式引用了未注册的武将或技能');
    }
  }
  const pool = options.cardPackIds ? cardPoolForPacks(mode, options.cardPackIds) : mode.pool;
  const deck = createDeck(pool, options, registry);
  const requiredOpeningCards = seats.length * mode.openingHand;
  if (deck.length < requiredOpeningCards) {
    throw new Error(`当前牌池只有 ${deck.length} 张，不足以为 ${seats.length} 名玩家各发 ${mode.openingHand} 张起始手牌（至少需要 ${requiredOpeningCards} 张）`);
  }
  const responseWindows = new Set(deck.flatMap(card => {
    const definition = getCard(card.definition, registry.cards);
    return definition.category === 'response' ? [definition.window]
      : definition.category !== 'equipment' && definition.response ? [definition.response.window] : [];
  }));
  const battle: Battle = {
    modeId: mode.id, ...(options.cardPackIds ? { cardPackIds: [...options.cardPackIds] } : {}),
    cardIdentities: [...new Map(deck.map(card => [`${card.definition}:${card.nature ?? 'normal'}`, { definitionId: card.definition, ...(card.nature && card.nature !== 'normal' ? { nature: card.nature } : {}) }])).values()],
    ...(heroPoolIds ? { heroPoolIds } : {}), ...(options.debugMode ? { debugMode: true } : {}), ...(presentJudgments ? { judgmentPresentationEnabled: true } : {}), ...(presentCards ? { cardPresentationEnabled: true } : {}), cardPresentationMs: options.cardPresentationMs ?? CARD_PRESENTATION_MS, seats, deck, discard: [], processing: [],
    ...(presentDiscard ? { discardPresentationEnabled: true } : {}), activeId: '', turn: 1, phase: mode.phases[0], usage: {}, skipPhases: [],
    responseWindows: [...responseWindows], impact: null, impactSeq: null, result: null, log: [],
    history: [], frames: [{ kind: 'turn', nextPhase: -1 }], nextId: 1, rngState: seed >>> 0,
  };
  mode.initialize?.(battle);
  const starter = mode.firstPlayer ? seatOf(battle, mode.firstPlayer(battle)) : seats[randomIndex(battle, seats.length)];
  if (starter.eliminated) throw new Error('模式指定的先手已退场');
  battle.activeId = starter.id;
  logPlayers(battle, [{ playerId: starter.id }, ' 获得先手。']);
  for (const seat of battle.seats) {
    if (seat.identity && battle.seats.every(viewer => mode.identityVisible?.(seat, viewer.id, battle) ?? true)) {
      const index = battle.log.length;
      logPlayers(battle, [{ playerId: seat.id }, ` 身份是${seat.identity}。`]);
      (battle.logIdentities ??= {})[index] = seat.identity;
    }
  }
  if (supplies) {
    battle.supplies = { ...supplies, used:{}, waiting:[], templates:{} };
    for (const ids of Object.values(supplies.items)) for (const sku of ids) {
      if (['redraw','pick','expand','refresh'].includes(sku)) continue;
      const candidates = deck.filter(card => card.definition === sku);
      const template = candidates.find(card => !card.nature || card.nature === 'normal') ?? candidates[0];
      if (!template) throw new Error('携带的卡牌不在当前牌池中');
      battle.supplies.templates[sku] = { ...template };
    }
  }
  shuffle(battle, battle.deck);
  if (mode.chooseHeroes || (heroPoolIds && heroPoolIds.length > 1)) {
    battle.heroSelection = { pendingIds: seatOrder(battle).map(seat => seat.id), chosenIds: [] };
    if (supplies?.draft) offerHeroes(battle,availableHeroes(battle,registry).map(h=>h.id));
    return battle;
  }
  finishSetup(battle, mode, registry);
  return battle;
}

function finishSetup(battle: Battle, mode: ModeDefinition, registry: Registry) {
  if (battle.modeId === 'identity') {
    const lord = battle.seats.find(seat => seat.identity === '主公');
    if (lord) battle.identityEvidence = {
      lord: lord.id, revealed: {},
      players: Object.fromEntries(battle.seats.map(seat => [seat.id, { direct: 0, gifts: 0, relations: {} }])),
    };
  }
  for (const seat of battle.seats) {
    const cardIds = draw(battle, seat.id, mode.openingHand);
    record(battle, { type: 'opening-hand', eventId: 'setup', ids: [seat.id], cardIds, visibleTo: seat.id });
  }
  if (battle.supplies) {
    battle.supplies.waiting = battle.seats.filter(seat=>battle.deck.length>=seat.hand.length &&
      battle.supplies!.items[seat.id]?.includes('redraw')).map(seat=>seat.id);
    if (battle.supplies.waiting.length) return;
    grantCards(battle);
  }
  drain(battle, mode, registry);
}

export function heroOptions(battle: Battle, registry: Registry) {
  const offer=battle.supplies?.offer;
  const all=availableHeroes(battle,registry);
  return offer ? all.filter(h=>offer.includes(h.id)) : all;
}

function availableHeroes(battle: Battle, registry: Registry) {
  const selection = battle.heroSelection;
  if (!selection) return [];
  const heroes = battle.heroPoolIds ? battle.heroPoolIds.flatMap(id => { const hero = registry.heroes.get(id); return hero ? [hero] : []; }) : [...registry.heroes.values()];
  return heroes.filter(hero => heroes.length < battle.seats.length || !selection.chosenIds.includes(hero.id));
}

function handCard(actor: Seat, value: Json | undefined) {
  const card = actor.hand.find(card => card.id === value);
  if (!card) throw new Error('只能使用自己的手牌');
  return card;
}

function ids(value: Json | undefined, error: string): string[] {
  if (!Array.isArray(value) || value.some(id => typeof id !== 'string') || new Set(value).size !== value.length) {
    throw new Error(error);
  }
  return value as string[];
}

function targets(battle: Battle, action: ActionInput, options: { ids: string[]; min: number; max: number }, ordered = false) {
  const requested = ids(action.targetIds ?? (typeof action.targetId === 'string' ? [action.targetId] : []), '目标无效');
  if (requested.length < options.min || requested.length > options.max || requested.some(id => !options.ids.includes(id))) {
    throw new Error('目标无效');
  }
  return ordered ? requested : seatOrder(battle).filter(seat => requested.includes(seat.id)).map(seat => seat.id);
}

function enqueuePlay(battle: Battle, play: Play) {
  const losses: CardLoss[] = [];
  for (const id of play.card.materialIds) moveCardWithLoss(battle, id, { kind: 'processing' }, losses);
  const parentId = parentEvent(battle)?.id;
  enqueueEvents(battle, [{ type: 'use-card', ...play }], parentId);
  enqueueCardLosses(battle, losses, parentId);
}

function playCard(battle: Battle, registry: Registry, actor: Seat, action: ActionInput) {
  const card = usableHandCards(battle, actor).find(item => item.id === action.cardId);
  if (!card) throw new Error('只能使用自己可用的牌');
  const definition = getCard(card.definition, registry.cards);
  const options = cardOptions(battle, registry, actor, definition, card.id);
  if (!options?.allowed || definition.category === 'response') throw new Error('当前无法使用这张牌');
  const selected = targets(battle, action, options, !!options.orderedTargets);
  if (options.orderedTargets && (selected.length !== 2 || !options.orderedTargets.pairs[selected[0]]?.includes(selected[1]))) {
    throw new Error('目标顺序或目标组合无效');
  }
  const targetIds = options.orderedTargets ? [selected[0]] : selected;
  if (definition.category !== 'equipment') countUse(battle, definition.usage);
  enqueuePlay(battle, { sourceId: actor.id, card: { definitionId: definition.id, materialIds: [card.id], effectiveSuits: [effectiveCard(battle, registry, card, actor.id).suit ?? null], ...(card.nature ? { nature: card.nature } : {}) }, targetIds,
    ...(options.orderedTargets ? { addedTargetIds: [selected[1]] } : {}) });
}

function playSkill(battle: Battle, registry: Registry, actor: Seat, action: ActionInput) {
  if (typeof action.skillId === 'string' && registry.skills.get(action.skillId)?.bluff) {
    const skill = bluffPlayOptions(battle, registry, actor).find(item => item.owner.instance.id === action.skillId);
    const materialIds = ids(action.materialIds ?? [], '声明技能材料无效');
    const material = materialIds.length === 1 ? usableHandCards(battle, actor).find(card => card.id === materialIds[0]) : undefined;
    const nature = action.declaredNature === 'fire' || action.declaredNature === 'thunder' ? action.declaredNature : undefined;
    if (action.declaredNature !== undefined && action.declaredNature !== 'fire' && action.declaredNature !== 'thunder') throw new Error('声明属性无效');
    const declaration = skill?.declarations.find(item => item.definitionId === action.declaredCardId && item.nature === nature);
    const options = material && declaration?.materials[material.id];
    if (!skill || !material || !declaration || !options) throw new Error('声明的牌或材料不可用');
    const selected = targets(battle, action, options.targets, !!options.orderedTargets);
    if (options.orderedTargets && (selected.length !== 2 || !options.orderedTargets.pairs[selected[0]]?.includes(selected[1]))) throw new Error('目标顺序或目标组合无效');
    const targetIds = options.orderedTargets ? [selected[0]] : selected;
    beginBluff(battle, registry, { owner: skill.owner, materialId: material.id, definitionId: declaration.definitionId,
      ...(nature ? { nature } : {}), targetIds: selected, parentId: parentEvent(battle)?.id ?? null,
      success: { type: 'use-card', sourceId: actor.id, targetIds,
        ...(options.orderedTargets ? { addedTargetIds: [selected[1]] } : {}), presentationAlreadyPlaced: true,
        card: { definitionId: declaration.definitionId, materialIds: [material.id], skillId: skill.owner.instance.id,
          effectiveSuits: [effectiveCard(battle, registry, material, actor.id).suit ?? null], ...(nature ? { nature } : {}) } } });
    return;
  }
  const options = availableSkills(battle, registry, actor).find(skill => skill.owner.instance.id === action.skillId);
  if (!options) throw new Error('当前无法发动该技能');
  const { active, owner } = options;
  const materialIds = ids(action.materialIds ?? [], '技能材料无效');
  if ((materialIds.length < options.materialCount || materialIds.length > options.materialMax) || materialIds.some(id => !options.materialIds.includes(id))) {
    throw new Error('技能材料无效');
  }
  const selectedOptions = availableSkills(battle, registry, actor, materialIds).find(skill => skill.owner.instance.id === action.skillId);
  if (!selectedOptions) throw new Error('当前无法发动该技能');
  const targetIds = targets(battle, action, selectedOptions.targets, !!selectedOptions.orderedTargets);
  if (selectedOptions.orderedTargets && (targetIds.length !== 2 || !selectedOptions.orderedTargets.pairs[targetIds[0]]?.includes(targetIds[1]))) throw new Error('目标顺序或目标组合无效');
  countUse(battle, options.usage);
  const asCard = 'asCard' in active ? active.asCard : null;
  const effectiveSuits = materialIds.map(id => {
    const card = [...actor.hand, ...Object.values(actor.equipment).filter(item => item !== null), ...usableHandCards(battle, actor)].find(item => item.id === id);
    return card ? effectiveCard(battle, registry, card, actor.id).suit ?? null : null;
  });
  if (asCard) {
    const definition = getCard(asCard, registry.cards);
    if (definition.category === 'tactic' || definition.category === 'attack') countUse(battle, definition.usage);
  }
  const losses: CardLoss[] = [];
  if (!active.materials?.retain) for (const id of materialIds) moveCardWithLoss(battle, id, { kind: 'processing' }, losses);
  const parentId = parentEvent(battle)?.id;
  enqueueEvents(battle, [{
    type: 'use-skill', owner, targetIds, materialIds, ...(asCard ? { asCard, effectiveSuits } : {}),
  }], parentId);
  enqueueCardLosses(battle, losses, parentId);
}

function selectionFrom(action: ActionInput): Selection {
  switch (action.selection) {
    case 'card-target':
      if (typeof action.cardId === 'string' && typeof action.playerId === 'string') return { kind: 'card-target', cardId: action.cardId, playerId: action.playerId };
      break;
    case 'distribution':
      if (Array.isArray(action.assignments) && action.assignments.every(item => item && typeof item === 'object' && !Array.isArray(item) && typeof item.cardId === 'string' && typeof item.playerId === 'string')) {
        return { kind: 'distribution', assignments: action.assignments.map(item => ({ cardId: (item as { cardId: string }).cardId, playerId: (item as { playerId: string }).playerId })) };
      }
      break;
    case 'arrange-deck':
      return { kind: 'arrange-deck', topIds: ids(action.topIds, '牌堆顺序无效'), bottomIds: ids(action.bottomIds, '牌堆顺序无效') };
    case 'conversion':
      if (typeof action.skillId === 'string') return { kind: 'conversion', skillId: action.skillId, materialIds: ids(action.materialIds, '技能材料无效') };
      break;
    case 'cards':
      if (Array.isArray(action.cardIds) && action.cardIds.every(id => typeof id === 'string')) return { kind: 'cards', cardIds: action.cardIds as string[] };
      break;
    case 'players':
      return { kind: 'players', playerIds: ids(action.playerIds, '目标无效') };
    case 'card':
      if (typeof action.cardId === 'string') return { kind: 'card', cardId: action.cardId };
      break;
    case 'pass': return { kind: 'pass' };
    case 'accept': return { kind: 'accept' };
  }
  throw new Error('选择格式无效');
}

export function applyAction(
  battle: Battle, mode: ModeDefinition, registry: Registry, playerId: string, action: Json,
) {
  if (battle.result) throw new Error('本局已结束');
  if (pendingDiscardPresentation(battle)) throw new Error('正在展示弃牌，请稍候');
  if (battle.judgmentPresentation && ['enter', 'reveal', 'depart'].includes(battle.judgmentPresentation.stage)) throw new Error('正在展示判定，请稍候');
  if (pendingCardPresentation(battle)) throw new Error('正在展示卡牌，请稍候');
  if (!action || typeof action !== 'object' || Array.isArray(action) || action.turn !== battle.turn) {
    throw new Error('回合已变化，请重试');
  }
  const actor = battle.seats.find(seat => seat.id === playerId);
  if (!actor) throw new Error('你不在本局中');
  if (battle.supplies?.waiting.length) {
    if (action.type!=='opening-choice' || typeof action.redraw!=='boolean') throw new Error('请先决定是否换手气');
    openingChoice(battle,actor,action.redraw);
    if (!battle.supplies.waiting.length) { grantCards(battle); drain(battle,mode,registry); }
    return;
  }
  if (battle.heroSelection) {
    if (battle.heroSelection.pendingIds[0] !== playerId) throw new Error('等待其他玩家选择武将');
    if (action.type==='refresh-heroes' && battle.supplies?.canRefresh) {
      offerHeroes(battle,availableHeroes(battle,registry).map(h=>h.id),true);
      return;
    }
    if (action.type !== 'choose-hero' || typeof action.heroId !== 'string') throw new Error('请选择武将');
    const hero = heroOptions(battle, registry).find(candidate => candidate.id === action.heroId);
    if (!hero || (hero.defaultSkillIds ?? []).some(id => !registry.skills.has(id))) throw new Error('武将不可选择');
    actor.heroId = hero.id;
    actor.maxHp = mode.heroMaxHp?.(actor, hero, battle) ?? hero.maxHp;
    actor.hp = actor.maxHp;
    actor.skills = (hero.defaultSkillIds ?? []).map(id => ({ id, source: { kind: 'hero', id: hero.id } }));
    battle.heroSelection.chosenIds.push(hero.id);
    battle.heroSelection.pendingIds.shift();
    if (!battle.heroSelection.pendingIds.length) {
      battle.heroSelection = null;
      finishSetup(battle, mode, registry);
    } else if (battle.supplies?.draft) offerHeroes(battle,availableHeroes(battle,registry).map(h=>h.id));
    return;
  }
  const waiting = waitingChoice(battle);
  if (waiting) {
    if (waiting.choice.playerId !== playerId) throw new Error('等待被攻击者或当前玩家完成选择');
    if (action.type === 'choose') {
      answer(battle, playerId, action.choiceId, selectionFrom(action));
    } else if ((action.type === 'respond-card' || action.type === 'pass-response') && waiting.choice.kind === 'respond') {
      answer(battle, playerId, action.choiceId, selectionFrom({
        ...action, selection: action.type === 'respond-card' ? 'card' : 'pass',
      }));
    } else {
      throw new Error('请先完成当前选择');
    }
  } else {
    if (!playWindow(battle, playerId)) throw new Error('还没轮到你');
    switch (action.type) {
      case 'play-card': playCard(battle, registry, actor, action); break;
      case 'recast-card': {
        const card = handCard(actor, action.cardId);
        const definition = getCard(card.definition, registry.cards);
        if ((definition.category !== 'tactic' && definition.category !== 'attack') || !definition.recastable) throw new Error('该牌不能重铸');
        enqueueEvents(battle, [{ type: 'recast', playerId: actor.id, cardId: card.id }], parentEvent(battle)?.id);
        break;
      }
      case 'use-skill':
        if (action.skillId === 'debug-take-card') {
          if (!battle.debugMode) throw new Error('未开启调试模式');
          if ((Array.isArray(action.materialIds) && action.materialIds.length) || (Array.isArray(action.targetIds) && action.targetIds.length)) throw new Error('调试技能不需要目标或材料');
          ask(battle, { eventId: 'debug-' + battle.nextId++, playerId, kind: 'debug-card', text: '从牌堆或弃牌堆选择一张或多张牌加入手牌', cardIds: [...battle.deck, ...battle.discard].map(card => card.id), canPass: true }, { kind: 'debug-card', playerId });
        } else playSkill(battle, registry, actor, action);
        break;
      case 'discard-card':
      case 'end-turn': {
        const card = action.type === 'discard-card' && mode.discard.kind === 'optional-one'
          ? handCard(actor, action.cardId) : null;
        if (action.type === 'discard-card' && !card) throw new Error('当前无法弃牌');
        battle.frames.pop();
        if (card) enqueueEvents(battle, [{ type: 'move', cardId: card.id, to: { kind: 'discard' }, reason: 'discard' }], parentEvent(battle)?.id);
        break;
      }
      case 'choose': throw new Error('选择已变化，请重试');
      default: throw new Error('未知的游戏操作');
    }
  }
  drain(battle, mode, registry);
}
