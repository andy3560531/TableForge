import { getCard } from '../cards/index.ts';
import { publicPlay } from '../identity-evidence.ts';
import { cardDisplayLabel } from '../cards/display.ts';
import { judgmentRank, judgmentSuit } from '../cards/judgment-text.ts';
import { log, logPlayers, logPrivatePlayers } from '../model.ts';
import type { Battle, CardOrigin, DamageNature, Effect, EventFrame, ModeDefinition, Registry } from '../model.ts';
import { ask, continueAttackResponse, describeCard, enqueueCardLosses, enqueueEvents, findPublicCard, record } from './frames.ts';
import { cardOptions, playerDistance, responseCards, responseConversions, targetOptions } from './queries.ts';
import { effectiveCard } from './card-properties.ts';
import { recordSkillResult } from './skill-results.ts';
import { sameSkill, seatOrder, skillsInPlay } from './skills.ts';
import { cardZoneOf, draw, ensureDeckCards, equipmentPileId, heroName, moveCard, moveCardWithLoss, publicPileKey, refillDeck, seatOf, shuffle, usableHandCards } from './zones.ts';
import type { CardLoss } from '../model.ts';
import { skillVoice } from './skill-voice.ts';
import { revealJudgmentPresentation } from './judgment-presentation.ts';
import { startCardPresentation } from './card-presentation.ts';
import { enterClash } from './clash-presentation.ts';
import { recordTargetLines } from './target-presentation.ts';
import { cardMoved, credit, death, healthChange, useGift } from '../settlement/collector.ts';

function withCardOrigin(effects: readonly Effect[], materialIds: readonly string[], directHit = false, originCard?: CardOrigin, originSuits?: readonly (string | null)[]): Effect[] {
  return effects.map(effect => {
    if (effect.type === 'attack' || effect.type === 'damage' || effect.type === 'respond-or-damage' || effect.type === 'duel') {
      return { ...effect, originMaterialIds: [...materialIds], ...(originCard ? { originCard } : {}), ...((effect.type === 'attack' || effect.type === 'damage' || effect.type === 'respond-or-damage') && originSuits ? { originSuits: [...originSuits] } : {}),
        ...(effect.type === 'attack' && directHit ? { directHit: true } : {}) };
    }
    if (effect.type === 'reveal-hand') return { ...effect, originMaterialIds: [...materialIds], ...(originCard ? { originCard } : {}) };
    return effect.type === 'heal' || effect.type === 'draw' || effect.type === 'lose-hp'
      ? { ...effect, originMaterialIds: [...materialIds] } : effect;
  });
}

function cardVoice(battle: Battle, registry: Registry, playerId: string, definitionId: string, nature?: DamageNature) {
  const hero = registry.heroes.get(seatOf(battle, playerId).heroId);
  const voices = battle.cardVoices ??= [];
  const voiceId = definitionId === 'standard-sha' && (nature === 'fire' || nature === 'thunder') ? `extra-sha-${nature}` : definitionId;
  voices.push({ seq: battle.cardVoiceSeq = (battle.cardVoiceSeq ?? 0) + 1, definitionId: voiceId, gender: hero?.gender ?? 'male' });
  if (voices.length > 64) voices.splice(0, voices.length - 64);
}

/** 记录当前角色出牌阶段使用或打出的逻辑牌，供阶段条件类技能查询。 */
function recordPlayPhaseCard(battle: Battle, playerId: string, definitionId: string) {
  if (battle.phase === 'play' && battle.activeId === playerId) battle.usage[`phase-card:${playerId}:${definitionId}`] = 1;
}

function cardFlight(battle: Battle, registry: Registry, playerId: string, definitionId: string, materialIds: readonly string[], frame: EventFrame, nature?: DamageNature) {
  const definition = getCard(definitionId, registry.cards);
  for (const id of materialIds) {
    if (battle.processing.some(card => card.id === id)) (battle.processingCardPlayers ??= {})[id] = playerId;
  }
  const flights = battle.cardFlights ??= [];
  const created: typeof flights = [];
  const alreadyPlaced = (frame.event.type === 'use-card' || frame.event.type === 'respond') && frame.event.presentationAlreadyPlaced;
  const effectiveSuits = frame.event.type === 'use-card' ? frame.event.card.effectiveSuits : undefined;
  if (materialIds.length > 1) {
    const materials = materialIds.flatMap(id => { const card = findPublicCard(battle, [id]); return card ? [card] : []; });
    for (const [index, physical] of materials.entries()) {
      const card = effectiveSuits ? { ...physical, suit: effectiveSuits[index] ?? undefined } : effectiveCard(battle, registry, physical, playerId);
      const original = getCard(card.definition, registry.cards);
      created.push({ seq: battle.cardFlightSeq = (battle.cardFlightSeq ?? 0) + 1, playerId,
        materialGroup: { index, count: materials.length },
        card: { id: card.id, label: cardDisplayLabel(original.id, original.label, card.nature), definitionId: original.id, description: original.description, category: original.category,
          ...(original.displayType ? { displayType: original.displayType } : {}), ...(card.nature ? { nature: card.nature } : {}),
          ...(card.suit ? { suit: card.suit } : {}), ...(card.rank !== undefined ? { rank: card.rank } : {}) } });
    }
  } else {
    const physical = findPublicCard(battle, materialIds);
    const material = physical ? (effectiveSuits ? { ...physical, suit: effectiveSuits[0] ?? undefined } : effectiveCard(battle, registry, physical, playerId)) : undefined;
    const faceDefinition = alreadyPlaced && material ? getCard(material.definition, registry.cards) : definition;
    const faceNature = alreadyPlaced && material ? material.nature : nature;
    created.push({ seq: battle.cardFlightSeq = (battle.cardFlightSeq ?? 0) + 1, playerId, card: {
      id: material?.id ?? frame.id, label: cardDisplayLabel(faceDefinition.id, faceDefinition.label, faceNature), definitionId: faceDefinition.id, description: faceDefinition.description, category: faceDefinition.category,
      ...(faceDefinition.displayType ? { displayType: faceDefinition.displayType } : {}), ...(faceNature ? { nature: faceNature } : {}),
      ...(materialIds.length === 1 && material?.suit ? { suit: material.suit } : {}), ...(materialIds.length === 1 && material?.rank !== undefined ? { rank: material.rank } : {}),
    } });
  }
  const groupId = enterClash(battle, frame, definition, created.map(flight => flight.card));
  if (!alreadyPlaced) for (const flight of created) flights.push(groupId ? { ...flight, clashGroupId: groupId } : flight);
  if (flights.length > 64) flights.splice(0, flights.length - 64);
}

export function resolveEvent(battle: Battle, mode: ModeDefinition, registry: Registry, frame: EventFrame) {
  const { event, id } = frame;
  const target = 'targetId' in event ? seatOf(battle, event.targetId) : null;
  switch (event.type) {
    case 'health-lost':
    case 'health-gained': break;
    case 'add-public-pile': {
      if (target!.eliminated) break;
      const key = publicPileKey(target!.id, event.pileId);
      const pile = (battle.publicPiles ??= {})[key] ??= { ownerId: target!.id, pileId: event.pileId, label: event.label, skillId: event.skillId, cards: [] };
      const added = [];
      for (let i = 0; i < event.count; i++) {
        refillDeck(battle);
        const card = battle.deck[0];
        if (!card) break;
        added.push(moveCard(battle, card.id, { kind: 'public', playerId: target!.id, pileId: event.pileId }));
      }
      if (added.length) {
        logPlayers(battle, [{ playerId: target!.id }, ` 将${added.map(card => describeCard(card, registry)).join('、')}置为「${pile.label}」。`]);
        record(battle, { type: 'public-pile-added', eventId: id, ids: [target!.id], cardIds: added.map(card => card.id) });
      }
      break;
    }
    case 'remove-public-pile': {
      const pile = battle.publicPiles?.[publicPileKey(target!.id, event.pileId)];
      if (!pile || event.count <= 0 || pile.cards.length <= event.minRemaining) break;
      if (pile.cards.length === 1) {
        const card = pile.cards[0];
        logPlayers(battle, [{ playerId: target!.id }, ` 移去「${pile.label}」${describeCard(card, registry)}。`]);
        enqueueEvents(battle, [{ type: 'move', cardId: card.id, to: { kind: 'discard' } },
          { ...event, count: event.count - 1 }], id);
      } else {
        const cards: Record<string, string> = {};
        const options = pile.cards.map(card => { const optionId = 'option-' + battle.nextId++; cards[optionId] = card.id; return { id: optionId, label: describeCard(card, registry) }; });
        ask(battle, { eventId: id, playerId: target!.id, kind: 'zone-card', text: `请选择一张「${pile.label}」移去`,
          cardIds: options.map(option => option.id), options, canPass: false,
          wait: { action: `选择移去的「${pile.label}」`, showPlayer: true, ownTitle: `请选择一张「${pile.label}」移去` } },
        { kind: 'public-pile-card', targetId: target!.id, pileId: event.pileId, cards, remaining: event.count - 1, minRemaining: event.minRemaining });
      }
      break;
    }
    case 'prevent-dying':
    case 'stabilize-rescue': {
      const owner = skillsInPlay(battle, registry).find(ref => ref.ownerId === target!.id && ref.instance.id === event.skillId);
      if (!owner || target!.hp > 0 || !registry.skills.get(event.skillId)?.preventsDying?.(owner, battle)) break;
      let prevented = false;
      if (event.type === 'prevent-dying') {
        const healthEvent = battle.frames.find(item => item.kind === 'event' && item.id === frame.parentId);
        const pending = healthEvent?.kind === 'event' && battle.frames.find(item => item.kind === 'event' && item.parentId === healthEvent.parentId && item.event.type === 'dying' && item.event.targetId === target!.id);
        if (pending && pending.kind === 'event') { pending.cancelled = true; prevented = true; }
      } else {
        for (const rescue of battle.frames) if (rescue.kind === 'rescue' && rescue.targetId === target!.id) { rescue.stabilized = true; prevented = true; }
      }
      if (prevented) {
        target!.nonPositiveSurvivalSkill = event.skillId;
        logPlayers(battle, [{ playerId: target!.id }, ' 的「创」点数各不相同，暂不结算濒死。']);
      }
      break;
    }
    case 'sync-public-piles': {
      if (target!.eliminated) break;
      const active = new Set(skillsInPlay(battle, registry).filter(ref => ref.ownerId === target!.id).map(ref => ref.instance.id));
      if (target!.nonPositiveSurvivalSkill && !active.has(target!.nonPositiveSurvivalSkill)) delete target!.nonPositiveSurvivalSkill;
      const expired = Object.values(battle.publicPiles ?? {}).filter(pile => pile.ownerId === target!.id && !active.has(pile.skillId));
      const cards = expired.flatMap(pile => pile.cards);
      if (cards.length) {
        logPlayers(battle, [{ playerId: target!.id }, ' 的技能失效，移去相关牌。']);
        const needsDying = target!.hp <= 0 && !battle.frames.some(item => (item.kind === 'rescue' && item.targetId === target!.id) ||
          (item.kind === 'event' && item.event.type === 'dying' && item.event.targetId === target!.id && !item.cancelled));
        enqueueEvents(battle, [...cards.map(card => ({ type: 'move' as const, cardId: card.id, to: { kind: 'discard' as const } })),
          ...(needsDying ? [{ type: 'dying' as const, targetId: target!.id }] : [])], id);
      }
      break;
    }
    case 'report-dying': {
      if (target!.hp <= 0 && battle.frames.some(item => item.kind === 'rescue' && item.targetId === target!.id && !item.stabilized))
        logPlayers(battle, [{ playerId: target!.id }, ` 仍处于濒死状态，需要回复 ${1 - target!.hp} 点体力才能解除濒死。`]);
      break;
    }
    case 'phase': {
      const owner = seatOf(battle, event.playerId);
      switch (event.phase) {
        case 'judge':
          enqueueEvents(battle, owner.judgments.map(({ ruleId, card }) => ({
            type: 'judge', targetId: owner.id, ruleId, delayedCardId: card.id,
          })), id);
          break;
        case 'draw': {
          const amount = battle.turn === 1 ? mode.firstTurnDraw : mode.drawPerTurn;
          enqueueEvents(battle, [{ type: 'phase-draw', targetId: owner.id, amount }], id);
          break;
        }
        case 'play': battle.frames.push({ kind: 'play', playerId: owner.id }); break;
        case 'discard':
          logPlayers(battle, [{ playerId: owner.id }, ' 进入弃牌阶段。']);
          if (mode.discard.kind === 'hand-limit') enqueueEvents(battle, [{ type: 'discard-excess', targetId: owner.id }], id);
          break;
      }
      break;
    }
    case 'phase-draw': {
      if (!target!.eliminated && event.amount > 0) enqueueEvents(battle, [{ type: 'draw', targetId: target!.id, amount: event.amount }], id);
      break;
    }
    case 'set-turn-mark': {
      if (!target!.eliminated) battle.usage['turn-mark:' + target!.id + ':' + event.mark] = event.amount ?? 1;
      break;
    }
    case 'set-limited-skill': {
      (battle.limitedSkills ??= {})[`${event.targetId}:${event.skillId}`] = true;
      break;
    }
    case 'choose-effect': {
      if (target!.eliminated || !event.options.length) break;
      ask(battle, { eventId: id, playerId: target!.id, kind: 'select-player', text: event.prompt,
        cardIds: event.options.map(option => option.id), options: event.options.map(({ id: optionId, label }) => ({ id: optionId, label })),
        canPass: event.canPass === true, wait: { action: '选择技能效果', showPlayer: true, ownTitle: event.prompt } },
      { kind: 'choose-effect', options: event.options });
      break;
    }
    case 'after-damage-draw-lost-hp': {
      if (!target!.eliminated) {
        const amount = Math.min(event.max, Math.max(0, target!.maxHp - target!.hp));
        if (amount) enqueueEvents(battle, [{ type: 'draw', targetId: target!.id, amount }], id);
      }
      break;
    }
    case 'gain-if-in-pile': {
      if (!target!.eliminated && [...battle.discard, ...battle.deck].some(card => card.id === event.cardId))
        enqueueEvents(battle, [{ type: 'move', cardId: event.cardId, to: { kind: 'hand', playerId: target!.id } }], id);
      break;
    }
    case 'toggle-link': {
      if (target!.eliminated) break;
      target!.linked = !target!.linked;
      logPlayers(battle, [{ playerId: target!.id }, target!.linked ? ' 进入连环状态。' : ' 重置连环状态。']);
      record(battle, { type: target!.linked ? 'linked' : 'unlinked', eventId: id, ids: [target!.id] });
      break;
    }
    case 'turn-over': {
      if (target!.eliminated) break;
      target!.faceDown = !target!.faceDown;
      logPlayers(battle, [{ playerId: target!.id }, target!.faceDown ? ' 将武将牌翻至背面。' : ' 将武将牌翻至正面。']);
      record(battle, { type: target!.faceDown ? 'turned-face-down' : 'turned-face-up', eventId: id, ids: [target!.id] });
      break;
    }
    case 'chain-damage': {
      // 无视防具只作用于原杀的目标，传导到其他角色时仍须各自结算防具。
      if (!target!.eliminated && target!.linked) enqueueEvents(battle, [{ ...event.damage, targetId: target!.id, chained: true, ignoreArmor: false }], id);
      break;
    }
    case 'recast': {
      const actor = seatOf(battle, event.playerId);
      const card = actor.hand.find(item => item.id === event.cardId);
      if (!card || actor.eliminated) break;
      logPlayers(battle, [{ playerId: actor.id }, ` 重铸${describeCard(card, registry)}。`]);
      enqueueEvents(battle, [{ type: 'move', cardId: card.id, to: { kind: 'discard' } }, { type: 'draw', targetId: actor.id, amount: 1 }], id);
      break;
    }
    case 'discard-or-damage': {
      if (target!.eliminated) break;
      const damage = { type: 'damage' as const, sourceId: event.sourceId, targetId: event.targetId, amount: 1, label: event.label };
      if (target!.hand.length < event.count) {
        enqueueEvents(battle, [damage], id);
      } else {
        ask(battle, { eventId: id, playerId: target!.id, kind: 'discard', count: event.count,
          text: `请选择弃置 ${event.count} 张手牌，或受到 1 点伤害`, cardIds: target!.hand.map(card => card.id),
          canPass: true, passLabel: '承受伤害',
          wait: { action: '选择弃牌或承受伤害', showPlayer: true, ownTitle: '请弃牌或承受伤害' },
        }, { kind: 'discard-or-damage', damage });
      }
      break;
    }
    case 'reveal-hand': {
      const source = seatOf(battle, event.sourceId);
      if (source.eliminated || target!.eliminated || !target!.hand.length) break;
      const damage = { type: 'damage' as const, sourceId: source.id, targetId: target!.id, amount: 1, label: '火攻', nature: 'fire' as const,
        originMaterialIds: event.originMaterialIds, originCard: event.originCard };
      ask(battle, { eventId: id, playerId: target!.id, kind: 'respond', text: '请选择一张手牌供火攻展示',
        cardIds: target!.hand.map(card => card.id), canPass: false,
        wait: { action: '选择一张手牌展示', showPlayer: true, ownTitle: '请选择一张手牌展示' } },
      { kind: 'reveal-hand', sourceId: source.id, targetId: target!.id, damage });
      break;
    }
    case 'store-on-equipment': {
      const owner = seatOf(battle, event.sourceId);
      if (owner.eliminated || !owner.hand.some(card => card.id === event.cardId) ||
          !Object.values(owner.equipment).some(card => card?.id === event.equipmentId)) break;
      const pileId = equipmentPileId(event.equipmentId);
      const pile = (battle.privatePiles ??= {})[pileId] ??= { ownerId: owner.id, equipmentId: event.equipmentId, cards: [] };
      if (pile.ownerId !== owner.id || pile.equipmentId !== event.equipmentId) throw new Error('装备附属牌区无效');
      const losses: CardLoss[] = [];
      moveCardWithLoss(battle, event.cardId, { kind: 'private', playerId: owner.id, pileId }, losses);
      battle.usage[`turn-mark:${owner.id}:attached:${event.equipmentId}`] = 1;
      logPlayers(battle, [{ playerId: owner.id }, ' 将一张手牌置于装备牌下。']);
      record(battle, { type: 'equipment-card-stored', eventId: id, ids: [owner.id, event.equipmentId], cardIds: [event.cardId], visibleTo: owner.id });
      enqueueCardLosses(battle, losses, id);
      break;
    }
    case 'offer-equipment-transfer': {
      const owner = seatOf(battle, event.sourceId);
      if (owner.eliminated || owner.equipment.treasure?.id !== event.equipmentId) break;
      const candidates = battle.seats.filter(seat => seat.id !== owner.id && !seat.eliminated && !seat.equipment.treasure).map(seat => seat.id);
      if (candidates.length) ask(battle, { eventId: id, playerId: owner.id, kind: 'select-players',
        text: '是否将木牛流马及其附属牌移交给一名宝物区为空的角色？', cardIds: [], playerIds: candidates, min: 1, max: 1,
        canPass: true, passLabel: '不移交', wait: { action: '决定是否移交装备', showPlayer: true, ownTitle: '请选择移交目标或不移交' } },
      { kind: 'transfer-equipment', sourceId: owner.id, equipmentId: event.equipmentId });
      break;
    }
    case 'request-card-assist': {
      const owner = skillsInPlay(battle, registry).find(ref => ref.ownerId === event.sourceId && ref.instance.id === event.skillId);
      const assist = owner && registry.skills.get(owner.instance.id)?.responseAssist;
      if (!owner || !assist || !assist.canRequest(owner, battle)) break;
      const playerIds = seatOrder(battle, owner.ownerId).filter(seat => seat.id !== owner.ownerId && !seat.eliminated &&
        assist.canAssist(owner, seat, battle, registry)).map(seat => seat.id);
      if (playerIds.length) battle.frames.push({ kind: 'assist', eventId: id, playerIds, skillId: owner.instance.id,
        skillCause: { ownerId: owner.ownerId, skillId: owner.instance.id, source: { ...owner.instance.source } },
        original: { kind: 'use-card-assist', sourceId: owner.ownerId, targetIds: event.targetIds, definitionId: event.definitionId } });
      break;
    }
    case 'choose-suit-from-hand': {
      const source = seatOf(battle, event.sourceId);
      if (source.eliminated || target!.eliminated || !source.hand.length) break;
      const options = [{ id: 'spade', label: '♠ 黑桃' }, { id: 'heart', label: '♥ 红桃' },
        { id: 'club', label: '♣ 梅花' }, { id: 'diamond', label: '♦ 方块' }];
      ask(battle, { eventId: id, playerId: target!.id, kind: 'select-player', text: '请选择一个花色',
        cardIds: options.map(option => option.id), options, canPass: false,
        wait: { action: '选择花色', showPlayer: true, ownTitle: '请选择花色' },
      }, { kind: 'choose-suit', sourceId: source.id, targetId: target!.id });
      break;
    }
    case 'arrange-deck': {
      if (target!.eliminated || !Number.isSafeInteger(event.amount) || event.amount < 1) break;
      ensureDeckCards(battle, event.amount);
      const cardIds = battle.deck.slice(0, event.amount).map(card => card.id);
      if (cardIds.length) ask(battle, {
        eventId: id, playerId: target!.id, kind: 'arrange-deck',
        text: '请将这些牌按顺序放到牌堆顶或牌堆底', cardIds, canPass: false,
        wait: { action: '排列牌堆', showPlayer: true, ownTitle: '请排列牌堆顶和牌堆底' },
      }, { kind: 'arrange-deck' });
      break;
    }
    case 'distribute-private': {
      if (target!.eliminated || !Number.isSafeInteger(event.amount) || event.amount < 1) break;
      ensureDeckCards(battle, event.amount);
      const cardIds = battle.deck.slice(0, event.amount).map(card => card.id);
      if (!cardIds.length) break;
      (battle.privatePiles ??= {})[id] = { ownerId: target!.id, cards: [] };
      for (const cardId of cardIds) moveCard(battle, cardId, { kind: 'private', playerId: target!.id, pileId: id });
      ask(battle, { eventId: id, playerId: target!.id, kind: 'distribute-private',
        text: '请为每张牌选择获得的角色', cardIds, playerIds: battle.seats.filter(seat => !seat.eliminated).map(seat => seat.id), canPass: false,
        wait: { action: '分配牌', showPlayer: true, ownTitle: '请分配这些牌' },
      }, { kind: 'distribute-private', pileId: id, ownerId: target!.id });
      break;
    }
    case 'close-private-pile': {
      const pile = battle.privatePiles?.[event.pileId];
      if (!pile || pile.ownerId !== event.targetId) break;
      for (const card of [...pile.cards]) moveCard(battle, card.id, target!.eliminated ? { kind: 'discard' } : { kind: 'hand', playerId: target!.id });
      delete battle.privatePiles![event.pileId];
      break;
    }
    case 'use-card': {
      const source = seatOf(battle, event.sourceId);
      event.card.effectiveSuits ??= event.card.materialIds.map(cardId => {
        const card = findPublicCard(battle, [cardId]);
        return card ? effectiveCard(battle, registry, card, source.id).suit ?? null : null;
      });
      if (event.card.definitionId === 'standard-sha' && battle.usage[`turn-mark:${source.id}:wine`]) {
        delete battle.usage[`turn-mark:${source.id}:wine`];
        event.card.damageBonus = (event.card.damageBonus ?? 0) + 1;
      }
      recordPlayPhaseCard(battle, source.id, event.card.definitionId);
      const definition = getCard(event.card.definitionId, registry.cards);
      const physical = findPublicCard(battle, event.card.materialIds);
      const material = physical ? { ...physical, suit: event.card.effectiveSuits[0] ?? undefined } : undefined;
      const display = cardDisplayLabel(definition.id, definition.label, event.card.nature);
      const targetIds = definition.category !== 'response' && definition.category !== 'equipment' && !definition.targets.all
        ? event.targetIds : [];
      const parts: (string | { playerId: string })[] = [{ playerId: source.id }, ` 使用${material && event.card.materialIds.length === 1 ? describeCard(material, registry, display) : `「${display}」`}`];
      if (targetIds.length) {
        parts.push('，目标为 ');
        targetIds.forEach((targetId, index) => { if (index) parts.push('、'); parts.push({ playerId: targetId }); });
      }
      if (event.addedTargetIds?.length) {
        const label = definition.category !== 'response' && definition.category !== 'equipment' ? definition.orderedTargets?.labels[1] : undefined;
        parts.push(`，${label ?? '附加目标'}为 `);
        event.addedTargetIds.forEach((targetId, index) => { if (index) parts.push('、'); parts.push({ playerId: targetId }); });
      }
      parts.push('。');
      logPlayers(battle, parts);
      cardVoice(battle, registry, source.id, event.card.definitionId, event.card.nature);
      cardFlight(battle, registry, source.id, event.card.definitionId, event.card.materialIds, frame, event.card.nature);
      if (definition.category === 'attack' || definition.category === 'tactic') recordTargetLines(battle, source.id, event.targetIds);
      event.addedTargetIds?.forEach((targetId, index) => {
        const first = event.targetIds[index];
        if (first) recordTargetLines(battle, first, [targetId], 300);
      });
      if (!event.ignoreUsage && event.card.definitionId === 'standard-sha' && battle.phase === 'play' && battle.activeId === source.id) {
        if (battle.shaUseTurn !== battle.turn) { battle.shaUseTurn = battle.turn; battle.shaUseCount = 0; }
        battle.shaUseCount = (battle.shaUseCount ?? 0) + 1;
      }
      record(battle, { type: 'played', eventId: id, ids: [source.id, ...event.targetIds], cardIds: event.card.materialIds });
      publicPlay(battle, event);
      const first = definition.category === 'attack' || definition.category === 'tactic'
        ? definition.onUse?.(source, event.card, battle, { eventId: id, targetIds: event.targetIds }) ?? [] : [];
      enqueueEvents(battle, [
        ...withCardOrigin(first, event.card.materialIds, false, { definitionId: event.card.definitionId, playerId: source.id, useEventId: id, ...(event.card.nature ? { nature: event.card.nature } : {}) }),
        ...event.targetIds.map((targetId, index) => ({
          type: 'card-target' as const, sourceId: source.id, targetId, card: event.card,
          ...(event.addedTargetIds?.[index] ? { addedTargetId: event.addedTargetIds[index] } : {}), ...(event.uncounterable ? { uncounterable: true } : {}),
        })),
      ], id);
      startCardPresentation(battle, id, 'use');
      break;
    }
    case 'card-target': {
      if (target!.eliminated) break;
      const source = seatOf(battle, event.sourceId);
      const definition = getCard(event.card.definitionId, registry.cards);
      if (definition.category !== 'equipment') useGift(battle, source.id, event.card.materialIds);
      if (definition.category === 'equipment') {
        enqueueEvents(battle, [{ type: 'equip', targetId: target!.id, cardId: event.card.materialIds[0] }], id);
      } else if (definition.category !== 'response') {
        const effects = withCardOrigin(definition.play?.(source, target!, event.card, { useCardEventId: frame.parentId,
          ...(event.addedTargetId ? { addedTargetId: event.addedTargetId } : {}) }) ?? [], event.card.materialIds, event.directHit,
          { definitionId: event.card.definitionId, playerId: source.id, ...(frame.parentId ? { useEventId: frame.parentId } : {}), ...(event.card.nature ? { nature: event.card.nature } : {}) }, event.card.effectiveSuits);
        enqueueEvents(battle, effects.map(effect => {
          if (effect.type === 'attack' && event.redirectedFrom) return { ...effect, redirectedFrom: event.redirectedFrom };
          if (effect.type !== 'move' || effect.to.kind !== 'judgment' || !event.card.materialIds.includes(effect.cardId)) return effect;
          const physical = battle.processing.find(card => card.id === effect.cardId);
          return physical && physical.definition !== event.card.definitionId
            ? { ...effect, to: { ...effect.to, definitionId: event.card.definitionId } } : effect;
        }), id);
      }
      break;
    }
    case 'duel': {
      if (!target!.eliminated && !seatOf(battle, event.sourceId).eliminated) {
        battle.frames.push({ kind: 'duel', eventId: id, currentId: target!.id, opponentId: event.sourceId,
          ...(event.responseRequirements ? { responseRequirements: { ...event.responseRequirements } } : {}),
          originMaterialIds: event.originMaterialIds, originCard: event.originCard ?? { definitionId: 'standard-juedou', playerId: event.sourceId } });
      }
      break;
    }
    case 'use-virtual-card': {
      const source = seatOf(battle, event.sourceId);
      const definition = getCard(event.definitionId, registry.cards);
      const options = source.eliminated ? null : cardOptions(battle, registry, source, definition, undefined, [],
        { ignoreDistance: event.ignoreDistance, ignoreUsage: event.ignoreUsage });
      if (!options?.allowed || event.targetIds.length < options.min || event.targetIds.length > options.max || event.targetIds.some(targetId => !options.ids.includes(targetId))) break;
      enqueueEvents(battle, [{ type: 'use-card', sourceId: source.id, targetIds: [...event.targetIds],
        card: { definitionId: event.definitionId, materialIds: [] }, ...(event.uncounterable ? { uncounterable: true } : {}),
        ...(event.ignoreUsage ? { ignoreUsage: true } : {}) }], id);
      break;
    }
    case 'respond-or-damage': {
      if (target!.eliminated || event.amount <= 0) break;
      const { sourceId, targetId, amount, label, window, originMaterialIds, originCard, nature, ignoreArmor } = event;
      const damage = { type: 'damage' as const, sourceId, targetId, amount, label, originMaterialIds, originCard, nature, ignoreArmor };
      const cards = responseCards(registry, target!, window, battle);
      const conversions = responseConversions(battle, registry, target!, window).map(({ owner: _owner, ...option }) => option);
      const assist = skillsInPlay(battle, registry).some(owner => {
        const rule = registry.skills.get(owner.instance.id)?.responseAssist;
        return owner.ownerId === target!.id && rule?.window === window && rule.canRequest(owner, battle);
      });
      if (!cards.length && !conversions.length && !assist) {
        enqueueEvents(battle, [damage], id);
        break;
      }
      ask(battle, {
        eventId: id, playerId: target!.id, kind: 'respond',
        text: `请打出${window === 'sha' ? '杀' : '闪'}，或受到伤害`, cardIds: cards, conversions, canPass: true,
        wait: { action: `响应「${label}」`, showPlayer: true, ownTitle: `请响应「${label}」` },
      }, { kind: 'respond-or-damage', damage });
      break;
    }
    case 'attack': {
      if (target!.eliminated) break;
      const damage = { ...event, type: 'damage' } as const;
      if (damage.amount <= 0) break;
      if (event.directHit) {
        enqueueEvents(battle, [damage], id);
        break;
      }
      enqueueEvents(battle, [{ type: 'attack-response', targetId: target!.id, damage,
        remaining: event.responseRequired ?? 1, attackEventId: id, ...(event.ignoreArmor ? { ignoreArmor: true } : {}) }], id);
      break;
    }
    case 'attack-response': {
      if (target!.eliminated) break;
      const { damage, remaining } = event;
      if (event.supplied) {
        if (remaining === 1) credit(battle, { kind: 'block', actor: damage.sourceId, target: damage.targetId,
          amount: damage.amount, attack: damage.originCard?.useEventId });
        continueAttackResponse(battle, damage, remaining, id, event.attackEventId);
        break;
      }
      const conversions = responseConversions(battle, registry, target!, 'attack').map(({ owner: _owner, ...option }) => option);
      const canRequestAssist = skillsInPlay(battle, registry).some(owner => owner.ownerId === target!.id &&
        registry.skills.get(owner.instance.id)?.responseAssist?.window === 'attack' &&
        registry.skills.get(owner.instance.id)?.responseAssist?.canRequest(owner, battle));
      if (!battle.responseWindows.includes('attack') && !canRequestAssist && !conversions.length) {
        enqueueEvents(battle, [damage], id);
        break;
      }
      ask(battle, {
        eventId: id, playerId: target!.id, kind: 'respond', text: remaining > 1 ? `请再打出 ${remaining} 张闪，或放弃响应` : '请响应攻击，或放弃响应',
        cardIds: responseCards(registry, target!, 'attack', battle), conversions, canPass: true, attack: damage,
        wait: { action: `响应「${damage.label}」`, showPlayer: true, ownTitle: remaining > 1 ? `请再打出 ${remaining} 张闪` : `请响应「${damage.label}」` },
      }, { kind: 'attack', damage, remaining, ...(event.attackEventId ? { attackEventId: event.attackEventId } : {}) });
      break;
    }
    case 'adjust-response-requirement': {
      const parent = battle.frames.findLast(item => item.kind === 'event' && item.id === frame.parentId);
      if (parent?.kind !== 'event' || !Number.isSafeInteger(event.delta)) break;
      if (parent.event.type === 'attack' && parent.event.targetId === event.targetId) {
        parent.event.responseRequired = Math.max(1, (parent.event.responseRequired ?? 1) + event.delta);
      } else if (parent.event.type === 'duel' && [parent.event.sourceId, parent.event.targetId].includes(event.targetId)) {
        const requirements = parent.event.responseRequirements ??= {};
        requirements[event.targetId] = Math.max(1, (requirements[event.targetId] ?? 1) + event.delta);
      }
      break;
    }
    case 'set-direct-hit': {
      const cardTarget = battle.frames.findLast(item => item.kind === 'event' && item.event.type === 'card-target' && item.event.targetId === event.targetId);
      if (cardTarget?.kind === 'event' && cardTarget.event.type === 'card-target') cardTarget.event.directHit = true;
      break;
    }
    case 'increase-card-target-damage': {
      const cardTarget = battle.frames.findLast(item => item.kind === 'event' && item.event.type === 'card-target' && item.event.targetId === event.targetId);
      if (cardTarget?.kind === 'event' && cardTarget.event.type === 'card-target') {
        cardTarget.event.card = { ...cardTarget.event.card, damageBonus: (cardTarget.event.card.damageBonus ?? 0) + event.amount };
      }
      break;
    }
    case 'redirect-card-target': {
      const original = battle.frames.findLast(item => item.kind === 'event' && item.id === frame.parentId);
      if (original?.kind !== 'event' || original.event.type !== 'card-target' || !original.cancelled || original.event.targetId !== event.sourceId || target!.eliminated) break;
      const use = original.parentId ? battle.frames.findLast(item => item.kind === 'event' && item.id === original.parentId) : undefined;
      let alreadyTargeted = false;
      if (use?.kind === 'event' && use.event.type === 'use-card') {
        alreadyTargeted = use.event.targetIds.includes(event.targetId);
        use.event.targetIds = use.event.targetIds.filter(id => id !== event.sourceId);
        if (!alreadyTargeted) use.event.targetIds.push(event.targetId);
      }
      logPlayers(battle, [{ playerId: event.sourceId }, ' 将目标转移给 ', { playerId: event.targetId }, '。']);
      if (!alreadyTargeted) enqueueEvents(battle, [{ type: 'card-target', sourceId: original.event.sourceId,
        targetId: event.targetId, card: original.event.card, redirectedFrom: event.sourceId,
        ...(original.event.uncounterable ? { uncounterable: true } : {}) }], original.parentId);
      break;
    }
    case 'replace-judgment': {
      const source = seatOf(battle, event.sourceId);
      const judged = battle.frames.findLast(item => item.kind === 'event' && item.id === frame.parentId && item.event.type === 'judged');
      const card = [...source.hand, ...Object.values(source.equipment).filter(item => item !== null)].find(item => item.id === event.cardId);
      if (!card || source.eliminated || judged?.kind !== 'event' || judged.event.type !== 'judged') break;
      const losses: CardLoss[] = [];
      moveCardWithLoss(battle, card.id, { kind: 'processing' }, losses);
      enqueueEvents(battle, [{ type: 'respond', playerId: source.id, targetId: judged.event.targetId,
        cardId: card.id, materialIds: [card.id], definitionId: card.definition, amount: 1, assisted: true,
        continuation: { kind: 'judgment-replacement', judgedEventId: judged.id, ...(event.gainOriginal ? { gainOriginal: true } : {}) } }], id);
      enqueueCardLosses(battle, losses, id);
      break;
    }
    case 'cancel-attack': {
      const response = event.reason === 'dodge' ? battle.frames.findLast(item => item.kind === 'event' && item.event.type === 'attack-response' && item.event.targetId === event.targetId) : undefined;
      if (response?.kind === 'event' && response.event.type === 'attack-response') {
        response.event.supplied = true;
        if (response.event.remaining <= 1) recordSkillResult(battle, frame, { kind: 'attack-cancelled', playerId: event.targetId }, registry);
        break;
      }
      const attack = battle.frames.findLast(item => item.kind === 'event' && (item.event.type === 'attack' || item.event.type === 'respond-or-damage') && item.event.targetId === event.targetId);
      if (attack?.kind === 'event' && (attack.event.type === 'attack' || attack.event.type === 'respond-or-damage')) {
        const changed = attack.event.amount > 0;
        const missed = attack.event.type === 'attack' && event.reason === 'dodge' && attack.event.label === '杀' && attack.event.sourceId
          ? { ...attack.event, type: 'damage' as const } : null;
        if (changed) credit(battle, { kind: 'block', actor: attack.event.sourceId, target: event.targetId, amount: attack.event.amount });
        attack.event.amount = 0;
        if (changed && missed?.sourceId) enqueueEvents(battle, [{ type: 'slash-dodged', sourceId: missed.sourceId, targetId: missed.targetId, damage: missed }], id);
        if (changed) recordSkillResult(battle, frame, { kind: 'attack-cancelled', playerId: event.targetId }, registry);
      }
      break;
    }
    case 'respond': {
      recordPlayPhaseCard(battle, event.playerId, event.definitionId);
      const materialIds = event.materialIds ?? (event.cardId ? [event.cardId] : []);
      const card = findPublicCard(battle, materialIds);
      const nature = event.nature ?? (!event.skillId && materialIds.length === 1 && card?.definition === event.definitionId ? card.nature : undefined);
      const label = cardDisplayLabel(event.definitionId, getCard(event.definitionId, registry.cards).label, nature);
      const responseName = card && materialIds.length === 1 ? describeCard(card, registry, label) : `「${label}」`;
      if (event.continuation.kind === 'counter') {
        const counterId = event.continuation.counterId;
        const counter = battle.frames.findLast(frame => frame.kind === 'counter' && frame.eventId === counterId);
        const previous = counter?.kind === 'counter' && counter.lastResponseId
          ? battle.history.findLast(entry => entry.type === 'responded' && entry.eventId === counter.lastResponseId) : undefined;
        const targetEvent = battle.frames.findLast(frame => frame.kind === 'event' && frame.id === counterId);
        const original = targetEvent?.kind === 'event' ? targetEvent.event : undefined;
        const originalCard = original?.type === 'card-target' ? findPublicCard(battle, original.card.materialIds)
          : original?.type === 'judge' && original.delayedCardId ? findPublicCard(battle, [original.delayedCardId]) : undefined;
        const originalJudgment = original?.type === 'judge' && original.delayedCardId
          ? seatOf(battle, original.targetId).judgments.find(entry => entry.card.id === original.delayedCardId) : undefined;
        const originalLabel = original?.type === 'card-target' ? getCard(original.card.definitionId, registry.cards).label
          : originalJudgment ? getCard(originalJudgment.definitionId ?? originalJudgment.card.definition, registry.cards).label : undefined;
        const affected = previous ? findPublicCard(battle, previous.cardIds) : originalCard;
        const affectedLabel = previous ? (affected ? describeCard(affected, registry) : '无懈可击')
          : affected ? describeCard(affected, registry, originalLabel) : originalLabel ?? '锦囊';
        const affectedPlayer = previous?.ids?.[0] ?? event.targetId;
        logPlayers(battle, [{ playerId: event.playerId }, ` 打出${responseName}，解除 `, { playerId: affectedPlayer }, ` 的${affectedLabel}效果。`]);
        // 与参考项目一致，优先指向锦囊当前影响的角色；自己响应时改指被抵消牌的使用者。
        const lineTarget = event.targetId === event.playerId
          ? previous?.ids?.[0] ?? (original?.type === 'card-target' ? original.sourceId : undefined)
          : event.targetId;
        if (lineTarget) recordTargetLines(battle, event.playerId, [lineTarget]);
      } else if (!event.assisted) logPlayers(battle, [{ playerId: event.playerId }, ` 打出${responseName}。`]);
      if (event.continuation.kind === 'rescue') recordTargetLines(battle, event.playerId, [event.targetId]);
      if (event.continuation.kind === 'duel') {
        const duelId = event.continuation.duelId;
        const duel = battle.frames.findLast(item => item.kind === 'duel' && item.eventId === duelId);
        if (duel?.kind === 'duel') recordTargetLines(battle, event.playerId, [duel.opponentId]);
      }
      if (!event.assisted) {
        cardVoice(battle, registry, event.playerId, event.definitionId, nature);
        cardFlight(battle, registry, event.playerId, event.definitionId, materialIds, frame, nature);
        // 改判牌已有独立的判定展示阶段，避免重复等待和播放。
        if (event.continuation.kind !== 'judgment-replacement') startCardPresentation(battle, id, 'respond');
      }
      record(battle, { type: 'responded', eventId: id, ids: [event.playerId], cardIds: materialIds });
      break;
    }
    case 'damage':
    case 'lose-hp': {
      if (target!.eliminated) break;
      if (event.type === 'damage' && event.sourceId) event.sourceDistanceAtDamage = playerDistance(battle, registry, event.sourceId, event.targetId);
      const lost = Math.max(0, event.amount);
      if (lost) delete target!.nonPositiveSurvivalSkill;
      target!.hp -= lost;
      healthChange(battle, frame, target!, target!.hp + lost);
      if (event.type === 'damage') {
        if (lost > 0 && target!.linked && event.nature && event.nature !== 'normal') {
          target!.linked = false;
          record(battle, { type: 'unlinked', eventId: id, ids: [target!.id] });
          if (!event.chained) frame.chainDamage = { ...event, amount: lost, chained: true };
        }
        if (lost > 0) {
          const sounds = battle.damageSounds ??= [];
          sounds.push({ seq: battle.damageSoundSeq = (battle.damageSoundSeq ?? 0) + 1, amount: lost,
            gender: registry.heroes.get(target!.heroId)?.gender ?? 'male' });
          if (sounds.length > 64) sounds.splice(0, sounds.length - 64);
        }
        battle.impact = {
          turn: battle.turn, sourceId: event.sourceId ?? null, targetId: event.targetId, label: event.label, amount: lost,
          ...(event.nature && event.nature !== 'normal' ? { nature: event.nature } : {}),
        };
        battle.impactSeq = battle.nextId++;
        const card = findPublicCard(battle, event.originMaterialIds);
        const name = card && event.originMaterialIds?.length === 1 ? describeCard(card, registry, event.label) : `「${event.label}」`;
        const natureName = event.nature === 'thunder' ? '雷电' : event.nature === 'fire' ? '火焰' : '';
        logPlayers(battle, [`${name}结算，`, { playerId: target!.id }, natureName ? ` 受到 ${lost} 点${natureName}伤害。` : ` 失去 ${lost} 点体力。`]);
      }
      recordSkillResult(battle, frame, { kind: 'health-lost', playerId: target!.id, amount: lost, alreadyLogged: event.type === 'damage' }, registry);
      record(battle, { type: 'hp-lost', eventId: id, ids: [target!.id], amount: lost, ...(event.type === 'damage' ? { nature: event.nature ?? 'normal' } : {}) });
      if (lost) enqueueEvents(battle, [
        { type: 'health-lost', targetId: target!.id, amount: lost, previousHp: target!.hp + lost, ...(event.type === 'damage' && event.sourceId ? { sourceId: event.sourceId } : {}) },
        { type: 'sync-public-piles', targetId: target!.id },
        ...(target!.hp <= 0 ? [{ type: 'dying' as const, targetId: target!.id, ...(event.type === 'damage' ? { sourceId: event.sourceId } : {}) }] : []),
      ], id);
      break;
    }
    case 'heal': {
      if (target!.eliminated) break;
      const rescuing = target!.hp <= 0 && battle.frames.some(item => item.kind === 'rescue' && item.targetId === target!.id);
      const gain = Math.min(Math.max(0, event.amount), target!.maxHp - target!.hp);
      if (gain > 0) {
        const sounds = battle.recoverySounds ??= [];
        sounds.push({ seq: battle.recoverySoundSeq = (battle.recoverySoundSeq ?? 0) + 1 });
        if (sounds.length > 64) sounds.splice(0, sounds.length - 64);
        const origin = findPublicCard(battle, event.originMaterialIds);
        const effects = battle.recoveryEffects ??= [];
        effects.push({ seq: battle.recoveryEffectSeq = (battle.recoveryEffectSeq ?? 0) + 1, targetId: target!.id,
          label: origin ? getCard(origin.definition, registry.cards).label : event.label ?? (frame.skillCause ? registry.skills.get(frame.skillCause.skillId)?.label : undefined) ?? '回复体力', amount: gain });
        if (effects.length > 64) effects.splice(0, effects.length - 64);
      }
      if (frame.skillLogGroup && gain !== event.amount) (battle.interruptedSkillLogs ??= {})[frame.skillLogGroup] = true;
      target!.hp += gain;
      healthChange(battle, frame, target!, target!.hp - gain);
      if (target!.hp > 0) delete target!.nonPositiveSurvivalSkill;
      if (rescuing && gain > 0) logPlayers(battle, [{ playerId: target!.id }, ` 回复 ${gain} 点体力。`]);
      else if (event.label && !frame.skillCause) { const card = findPublicCard(battle, event.originMaterialIds); logPlayers(battle, [{ playerId: target!.id }, ` 使用${card ? describeCard(card, registry, event.label) : `「${event.label}」`}，回复 ${gain} 点体力。`]); }
      recordSkillResult(battle, frame, { kind: 'health-gained', playerId: target!.id, amount: gain, ...(rescuing && gain > 0 ? { alreadyLogged: true } : {}) }, registry);
      record(battle, { type: 'hp-gained', eventId: id, ids: [target!.id], amount: gain });
      if (gain) enqueueEvents(battle, [
        { type: 'health-gained', targetId: target!.id, amount: gain, previousHp: target!.hp - gain },
        { type: 'sync-public-piles', targetId: target!.id },
        ...(rescuing ? [{ type: 'report-dying' as const, targetId: target!.id }] : []),
      ], id);
      break;
    }
    case 'draw': {
      if (target!.eliminated) break;
      const ids = draw(battle, target!.id, event.amount);
      if (battle.frames.some(parent => parent.kind === 'event' && parent.id === frame.parentId && parent.event.type === 'phase-draw')) {
        logPlayers(battle, [{ playerId: target!.id }, ` 在摸牌阶段摸了 ${ids.length} 张牌。`]);
      }
      if (frame.skillLogGroup && ids.length !== event.amount) (battle.interruptedSkillLogs ??= {})[frame.skillLogGroup] = true;
      if (event.label && !frame.skillCause) { const card = findPublicCard(battle, event.originMaterialIds); logPlayers(battle, [{ playerId: target!.id }, ` 使用${card ? describeCard(card, registry, event.label) : `「${event.label}」`}，摸 ${ids.length} 张牌。`]); }
      recordSkillResult(battle, frame, { kind: 'cards-drawn', playerId: target!.id, amount: ids.length }, registry);
      record(battle, { type: 'drew', eventId: id, ids: [target!.id], amount: ids.length, cardIds: ids, visibleTo: target!.id });
      break;
    }
    case 'reveal-shared': {
      const parent = battle.frames.find(item => item.kind === 'event' && item.id === event.useCardEventId);
      if (!parent || parent.kind !== 'event') break;
      parent.sharedCardIds = [];
      for (let i = 0; i < event.amount; i++) {
        refillDeck(battle);
        const card = battle.deck[0];
        if (!card) break;
        moveCard(battle, card.id, { kind: 'processing' });
        parent.sharedCardIds.push(card.id);
      }
      record(battle, { type: 'shared-revealed', eventId: id, cardIds: [...parent.sharedCardIds] });
      break;
    }
    case 'choose-shared': {
      if (target!.eliminated) break;
      const parent = battle.frames.find(item => item.kind === 'event' && item.id === event.useCardEventId);
      if (!parent || parent.kind !== 'event') break;
      const pool = (parent.sharedCardIds ?? []).flatMap(cardId => battle.processing.filter(card => card.id === cardId));
      if (!pool.length) break;
      const cards: Record<string, string> = {};
      const suits: Record<string, string> = { spade: '♠', heart: '♥', club: '♣', diamond: '♦' };
      const options = pool.map(card => {
        const optionId = 'option-' + battle.nextId++;
        cards[optionId] = card.id;
        return { id: optionId, label: `${suits[card.suit ?? ''] ?? ''}${card.rank ?? ''} ${getCard(card.definition, registry.cards).label}`.trim() };
      });
      ask(battle, { eventId: id, playerId: target!.id, kind: 'shared-card', text: '请选择一张展示的牌获得',
        cardIds: options.map(option => option.id), options, canPass: false,
        wait: { action: '选择展示的牌', showPlayer: true, ownTitle: '请选择展示的牌' } },
      { kind: 'zone-card', sourceId: target!.id, destination: 'hand', cards });
      break;
    }
    case 'choose-forced-target': {
      const actor = target!;
      const source = seatOf(battle, event.sourceId);
      const sha = registry.cards.get('standard-sha');
      if (actor.eliminated || source.eliminated || !actor.equipment.weapon || !sha || sha.category !== 'attack') break;
      const legal = targetOptions(battle, registry, { playerId: actor.id, definitionId: sha.id, category: 'attack' }, sha.targets).ids;
      if (!legal.length) break;
      const players: Record<string, string> = {};
      const options = legal.map(playerId => {
        const optionId = 'option-' + battle.nextId++;
        players[optionId] = playerId;
        return { id: optionId, label: heroName(battle, registry, playerId) };
      });
      ask(battle, { eventId: id, playerId: source.id, kind: 'select-player', text: '选择被杀的角色',
        cardIds: options.map(option => option.id), options, canPass: false,
        wait: { action: '选择目标', showPlayer: true, ownTitle: '请选择目标' } },
      { kind: 'force-target', sourceId: source.id, actorId: actor.id, players });
      break;
    }
    case 'force-attack': {
      const actor = seatOf(battle, event.actorId);
      const source = seatOf(battle, event.sourceId);
      if (actor.eliminated || source.eliminated || !actor.equipment.weapon) break;
      const sha = registry.cards.get('standard-sha');
      if (target!.eliminated || !sha || sha.category !== 'attack' ||
          !targetOptions(battle, registry, { playerId: actor.id, definitionId: sha.id, category: 'attack' }, sha.targets).ids.includes(target!.id)) {
        enqueueEvents(battle, [{ type: 'move', cardId: actor.equipment.weapon.id, to: { kind: 'hand', playerId: source.id }, reason: 'borrowed-weapon' }], id);
        break;
      }
      const cards = usableHandCards(battle, actor).filter(card => {
        const definition = getCard(card.definition, registry.cards);
        if (definition.id !== 'standard-sha' || definition.category !== 'attack') return false;
        const options = targetOptions(battle, registry,
          { playerId: actor.id, definitionId: definition.id, category: 'attack', cardId: card.id }, definition.targets);
        return options.ids.includes(target!.id) && (definition.canUse?.(actor, battle) ?? true);
      }).map(card => card.id);
      const conversions = responseConversions(battle, registry, actor, 'sha', target!.id).map(({ owner: _owner, ...option }) => option);
      const assist = skillsInPlay(battle, registry).some(owner => owner.ownerId === actor.id &&
        registry.skills.get(owner.instance.id)?.responseAssist?.window === 'sha' && registry.skills.get(owner.instance.id)?.responseAssist?.canRequest(owner, battle));
      if (!cards.length && !conversions.length && !assist) {
        enqueueEvents(battle, [{ type: 'move', cardId: actor.equipment.weapon.id, to: { kind: 'hand', playerId: source.id }, reason: 'borrowed-weapon' }], id);
        break;
      }
      ask(battle, { eventId: id, playerId: actor.id, kind: 'forced-attack',
        text: `对 ${heroName(battle, registry, target!.id)} 使用杀，或交出武器`, cardIds: cards, conversions, canPass: true,
        wait: { action: '响应借刀杀人', showPlayer: true, ownTitle: '请响应借刀杀人' } },
      { kind: 'force-attack', sourceId: source.id, actorId: actor.id, targetId: target!.id });
      break;
    }
    case 'slash-dodged': break;
    case 'choose-followup-attack': {
      const actor = seatOf(battle, event.sourceId);
      if (actor.eliminated || target!.eliminated) break;
      const sha = registry.cards.get('standard-sha');
      if (!sha || sha.category !== 'attack') break;
      const cards = usableHandCards(battle, actor).filter(card => card.definition === sha.id &&
        targetOptions(battle, registry, { playerId: actor.id, definitionId: sha.id, category: 'attack', cardId: card.id, ignoreDistance: true }, sha.targets).ids.includes(target!.id) &&
        (sha.canUse?.(actor, battle) ?? true)).map(card => card.id);
      const conversions = responseConversions(battle, registry, actor, 'sha', target!.id, true).map(({ owner: _owner, ...option }) => option);
      const assist = skillsInPlay(battle, registry).some(owner => owner.ownerId === actor.id &&
        registry.skills.get(owner.instance.id)?.responseAssist?.window === 'sha' && registry.skills.get(owner.instance.id)?.responseAssist?.canRequest(owner, battle));
      if (!cards.length && !conversions.length && !assist) break;
      ask(battle, { eventId: id, playerId: actor.id, kind: 'forced-attack', text: `对 ${heroName(battle, registry, target!.id)} 追击使用一张杀，或放弃追击`,
        cardIds: cards, conversions, canPass: true, passLabel: '放弃追击',
        wait: { action: '决定是否追击', showPlayer: true, ownTitle: '请选择追击的杀' },
      }, { kind: 'followup-attack', actorId: actor.id, targetId: target!.id });
      break;
    }
    case 'choose-damage-cost': {
      const actor = seatOf(battle, event.sourceId);
      if (actor.eliminated || target!.eliminated) break;
      const cardIds = [...actor.hand, ...Object.values(actor.equipment).filter(card => card !== null)]
        .filter(card => !event.excludeCardIds.includes(card.id)).map(card => card.id);
      if (cardIds.length < 2) break;
      ask(battle, { eventId: id, playerId: actor.id, kind: 'discard', text: '弃置两张手牌或装备牌，令此杀造成伤害',
        count: 2, cardIds, canPass: true, passLabel: '不发动',
        wait: { action: '选择贯石斧的弃牌', showPlayer: true, ownTitle: '请选择两张牌弃置' },
      }, { kind: 'discard-for-damage', damage: event.damage });
      break;
    }
    case 'discard-hand-or-draw': {
      const source = seatOf(battle, event.sourceId);
      if (source.eliminated || target!.eliminated) break;
      if (!target!.hand.length) {
        enqueueEvents(battle, [{ type: 'draw', targetId: source.id, amount: 1, label: '雌雄双股剑' }], id);
      } else {
        ask(battle, { eventId: id, playerId: target!.id, kind: 'discard', text: `弃置一张手牌，或令 ${heroName(battle, registry, source.id)} 摸一张牌`,
          count: 1, cardIds: target!.hand.map(card => card.id), canPass: true, passLabel: '令其摸牌',
          wait: { action: '选择弃牌或令其摸牌', showPlayer: true, ownTitle: '请选择弃牌或令其摸牌' },
        }, { kind: 'discard-or-draw', sourceId: source.id });
      }
      break;
    }
    case 'choose-zone-card': {
      if (target!.eliminated || seatOf(battle, event.sourceId).eliminated) break;
      const zones = event.zones ?? ['hand', 'equipment', 'judgment'];
      const hidden = zones.includes('hand') ? [...target!.hand] : [];
      shuffle(battle, hidden);
      const candidates = [
        ...hidden.map(card => ({ card, label: '手牌' })),
        ...(zones.includes('equipment') ? Object.entries(target!.equipment).filter(([slot, card]) => card !== null && (!event.equipmentSlots || event.equipmentSlots.includes(slot as 'weapon' | 'armor' | 'accessory1' | 'accessory2'))).map(([, card]) => ({ card: card!, label: '装备 · ' + getCard(card!.definition, registry.cards).label })) : []),
        ...(zones.includes('judgment') ? target!.judgments.map(({ card }) => ({ card, label: '判定 · ' + getCard(card.definition, registry.cards).label })) : []),
      ];
      if (!candidates.length) break;
      const cards: Record<string, string> = {};
      const options = candidates.map(({ card, label }) => {
        const optionId = 'option-' + battle.nextId++;
        cards[optionId] = card.id;
        return { id: optionId, label };
      });
      ask(battle, { eventId: id, playerId: event.sourceId, kind: 'zone-card',
        text: event.destination === 'discard' ? '请选择一张牌弃置' : '请选择一张牌获得',
        cardIds: options.map(option => option.id), options, canPass: false,
        wait: { action: '选择一张牌', showPlayer: true, ownTitle: '请选择一张牌' },
      }, { kind: 'zone-card', sourceId: event.sourceId, targetId: event.targetId, destination: event.destination, cards });
      break;
    }
    case 'cards-lost':
      break;
    case 'move': {
      if (event.to.kind === 'judgment' && !registry.judgments.has(event.to.ruleId)) throw new Error('未注册的判定规则');
      const from = cardZoneOf(battle, event.cardId);
      const zoneOwner = event.zoneAction ? seatOf(battle, event.zoneAction.targetId) : null;
      const originalJudgment = zoneOwner?.judgments.find(entry => entry.card.id === event.cardId);
      const zone = zoneOwner?.hand.some(card => card.id === event.cardId) ? '手牌'
        : zoneOwner && Object.values(zoneOwner.equipment).some(card => card?.id === event.cardId) ? '装备区'
        : zoneOwner?.judgments.some(entry => entry.card.id === event.cardId) ? '判定区' : null;
      const batch = battle.frames.find(item => item.kind === 'card-loss-batch' && item.id === frame.lossBatchId);
      const losses: CardLoss[] = batch?.kind === 'card-loss-batch' ? batch.losses : [];
      const card = moveCardWithLoss(battle, event.cardId, event.to, losses);
      cardMoved(battle, frame, from);
      if (event.reason === 'shared-gain' && event.to.kind === 'hand') {
        const parent = battle.frames.findLast(item => item.kind === 'event' && item.sharedCardIds?.includes(card.id));
        if (parent?.kind === 'event') {
          (parent.sharedSelections ??= []).push({ card: { ...card }, playerId: event.to.playerId });
          const flight = battle.zoneFlights?.findLast(item => item.card.id === card.id && item.to.kind === 'hand');
          if (flight) flight.sharedGroupId = parent.id;
        }
      }
      if (!batch) enqueueCardLosses(battle, losses, id);
      if (event.reason === 'discard' && !frame.skillCause) {
        if (from && 'playerId' in from) logPlayers(battle, [{ playerId: from.playerId }, ` 弃置${describeCard(card, registry)}。`]);
        else log(battle, `弃置${describeCard(card, registry)}。`);
      }
      if (event.reason === 'equipment-spent') log(battle, `${describeCard(card, registry)}抵挡伤害后弃置。`);
      if (event.reason === 'shared-gain' && event.to.kind === 'hand') logPlayers(battle, [{ playerId: event.to.playerId }, ` 选择并获取了${describeCard(card, registry)}。`]);
      if (event.reason === 'borrowed-weapon' && from?.kind === 'equipment' && event.to.kind === 'hand') {
        logPlayers(battle, [{ playerId: from.playerId }, ` 将武器${describeCard(card, registry)}交给 `, { playerId: event.to.playerId }, '。']);
      }
      if (event.reason === 'zone-selection' && event.zoneAction && zone) {
        const actor = { playerId: event.zoneAction.actorId };
        const owner = { playerId: event.zoneAction.targetId };
        const action = event.to.kind === 'hand' ? '获得了' : '弃置了';
        const details = [actor, ` ${action} `, owner, ` 的${zone}${describeCard(card, registry, originalJudgment?.definitionId ? registry.cards.get(originalJudgment.definitionId)?.label : undefined)}。`];
        if (zone === '手牌' && event.to.kind === 'hand') {
          logPrivatePlayers(battle, [actor, ` ${action} `, owner, ' 的一张手牌。'], details, [actor.playerId, owner.playerId]);
        } else logPlayers(battle, details);
      }
      if (from && frame.skillCause) recordSkillResult(battle, frame, { kind: 'card-moved', card, from, to: event.to,
        alreadyLogged: event.reason === 'zone-selection' || event.reason === 'shared-gain' || event.reason === 'equipment-spent' || event.reason === 'borrowed-weapon' }, registry);
      if (event.to.kind === 'hand') {
        record(battle, { type: 'moved-to-hand', eventId: id, cardIds: [card.id], visibleTo: event.to.playerId });
      }
      break;
    }
    case 'equip': {
      const card = battle.processing.find(card => card.id === event.cardId);
      if (!card || target!.eliminated) break;
      const definition = getCard(card.definition, registry.cards);
      if (definition.category !== 'equipment') throw new Error('该牌无法装备');
      const previous = target!.equipment[definition.slot];
      const losses: CardLoss[] = [];
      if (previous) moveCardWithLoss(battle, previous.id, { kind: 'discard' }, losses);
      moveCard(battle, card.id, { kind: 'equipment', playerId: target!.id, slot: definition.slot });
      logPlayers(battle, [{ playerId: target!.id }, ` 装备${describeCard(card, registry)}。`]);
      record(battle, { type: 'equipped', eventId: id, ids: [target!.id], cardIds: [card.id, ...(previous ? [previous.id] : [])] });
      enqueueCardLosses(battle, losses, id);
      break;
    }
    case 'discard-excess': {
      if (mode.discard.kind !== 'hand-limit' || target!.eliminated) break;
      const count = target!.hand.length - Math.max(0, mode.discard.limit(target!, battle));
      if (count > 0) {
        ask(battle, {
          eventId: id, playerId: target!.id, kind: 'discard', text: `请选择 ${count} 张手牌弃置`, count,
          cardIds: target!.hand.map(card => card.id), canPass: false,
          wait: { action: `弃置 ${count} 张牌`, showPlayer: true, ownTitle: `请弃置 ${count} 张牌` },
        }, { kind: 'discard', targetId: target!.id });
      }
      break;
    }
    case 'dying': {
      if (target!.hp > 0 || target!.eliminated) break;
      logPlayers(battle, [{ playerId: target!.id }, ` 进入濒死状态，需要回复 ${1 - target!.hp} 点体力才能解除濒死。`]);
      const alive = seatOrder(battle, target!.id).filter(seat => !seat.eliminated);
      const responders = battle.responseWindows.includes('rescue') || alive.some(seat => responseConversions(battle, registry, seat, 'rescue').length)
        ? alive.map(seat => seat.id) : [];
      battle.frames.push({ kind: 'rescue', eventId: id, targetId: target!.id, responders, sourceId: event.sourceId });
      break;
    }
    case 'death': {
      if (target!.hp > 0 || target!.eliminated) break;
      target!.eliminated = true;
      if (battle.identityEvidence && battle.seats.every(viewer => mode.identityVisible?.(target!, viewer.id, battle) ?? true)) {
        battle.identityEvidence.revealed[target!.id] = target!.identity === '忠臣' ? 1 : target!.identity === '反贼' ? -1 : 0;
      }
      death(battle, target!.id, event.sourceId);
      const voices = battle.deathVoices ??= [];
      voices.push({ seq: battle.deathVoiceSeq = (battle.deathVoiceSeq ?? 0) + 1, playerId: target!.id, heroId: target!.heroId });
      if (voices.length > 64) voices.splice(0, voices.length - 64);
      logPlayers(battle, [{ playerId: target!.id }, ' 退场。']);
      const discarded = [
        ...target!.hand, ...Object.values(target!.equipment).filter(card => card !== null),
        ...target!.judgments.map(entry => entry.card),
        ...Object.values(battle.publicPiles ?? {}).filter(pile => pile.ownerId === target!.id).flatMap(pile => pile.cards),
      ].map(card => ({ type: 'move' as const, cardId: card.id, to: { kind: 'discard' as const } }));
      enqueueEvents(battle, [...discarded, ...(mode.deathEffects?.(battle, target!.id, event.sourceId) ?? [])], id);
      break;
    }
    case 'add-skill': {
      if (!registry.skills.has(event.skill.id)) throw new Error('未注册的技能：' + event.skill.id);
      const index = target!.skills.findIndex(skill => sameSkill(skill, event.skill));
      if (index < 0) {
        target!.skills.push(event.skill);
        recordSkillResult(battle, frame, { kind: 'skill-added', playerId: event.targetId, skillId: event.skill.id }, registry);
      }
      else target!.skills[index] = event.skill;
      enqueueEvents(battle, [{ type: 'sync-public-piles', targetId: target!.id }], id);
      break;
    }
    case 'remove-skill': {
      const existed = target!.skills.some(skill => sameSkill(skill, event.skill));
      target!.skills = target!.skills.filter(skill => !sameSkill(skill, event.skill));
      if (existed) recordSkillResult(battle, frame, { kind: 'skill-removed', playerId: event.targetId, skillId: event.skill.id }, registry);
      if (existed) enqueueEvents(battle, [{ type: 'sync-public-piles', targetId: target!.id }], id);
      break;
    }
    case 'skip-phase': {
      const parent = battle.frames.findLast(f => f.kind === 'event' && f.id === frame.parentId);
      const card = parent?.kind === 'event' && parent.event.type === 'apply-judgment-result' ? parent.event.delayedCardId : undefined;
      const actor = card && battle.journal?.delayed[card];
      battle.skipPhases.push({ playerId: event.targetId, phase: event.phase, ...(actor && card ? { control: { actor, card } } : {}) });
      recordSkillResult(battle, frame, { kind: 'phase-skip-scheduled', playerId: event.targetId, phase: event.phase }, registry);
      break;
    }
    case 'judge': {
      const rule = registry.judgments.get(event.ruleId);
      if (!rule) throw new Error('未注册的判定规则：' + event.ruleId);
      const cards: string[] = [];
      const delayedEntry = event.delayedCardId ? target!.judgments.find(entry => entry.card.id === event.delayedCardId) : undefined;
      const delayed = delayedEntry?.card;
      if (event.delayedCardId) {
        if (!target!.judgments.some(entry => entry.card.id === event.delayedCardId)) break;
        moveCard(battle, event.delayedCardId, { kind: 'processing' });
        cards.push(event.delayedCardId);
      }
      refillDeck(battle);
      const physical = battle.deck[0];
      const revealed = physical ? effectiveCard(battle, registry, physical, target!.id) : undefined;
      if (revealed) {
        moveCard(battle, revealed.id, { kind: 'processing' });
        cards.push(revealed.id);
        if (delayed) log(battle, `判定${describeCard(delayed, registry, delayedEntry?.definitionId ? registry.cards.get(delayedEntry.definitionId)?.label : undefined)}判定翻出${describeCard(revealed, registry)}。`);
        else logPlayers(battle, [{ playerId: target!.id }, ` 的判定翻出${describeCard(revealed, registry)}。`]);
        record(battle, { type: 'judgment-revealed', eventId: id, ids: [target!.id], cardIds: [revealed.id] });
      }
      battle.frames.push({ kind: 'cleanup', cardIds: cards, eventId: id });
      if (revealed) {
        enqueueEvents(battle, [{ type: 'judged', targetId: target!.id, ruleId: event.ruleId, card: revealed, delayedCardId: event.delayedCardId,
          ...(delayedEntry?.definitionId ? { delayedDefinitionId: delayedEntry.definitionId } : {}), ...(event.context ? { context: event.context } : {}), ...(event.assistFor ? { assistFor: event.assistFor } : {}) }], id);
        revealJudgmentPresentation(battle, id, revealed, rule.describeResult?.(revealed) ?? `判定结果：${judgmentSuit(revealed)}${judgmentRank(revealed)}`);
      }
      break;
    }
    case 'judged': {
      const result = { targetId: event.targetId, ruleId: event.ruleId, card: event.card,
        ...(event.delayedCardId ? { delayedCardId: event.delayedCardId } : {}),
        ...(event.delayedDefinitionId ? { delayedDefinitionId: event.delayedDefinitionId } : {}),
        ...(event.context ? { context: event.context } : {}), ...(event.assistFor ? { assistFor: event.assistFor } : {}) };
      enqueueEvents(battle, [{ type: 'judgment-finished', ...result }, { type: 'apply-judgment-result', ...result }], id);
      break;
    }
    case 'judgment-finished': break;
    case 'apply-judgment-result': {
      const rule = registry.judgments.get(event.ruleId)!;
      if (event.assistFor) {
        const assisted = event.assistFor;
        const continuation = battle.frames.findLast(frame => frame.kind === 'assist-judgment' && frame.eventId === assisted.eventId && frame.helperId === assisted.helperId);
        if (continuation?.kind === 'assist-judgment') continuation.success = rule.responseSuccess?.(event.card) === true;
        break;
      }
      const delayed = event.delayedCardId && battle.processing.find(card => card.id === event.delayedCardId);
      if (delayed && rule.isEffective) log(battle, `${describeCard(delayed, registry, event.delayedDefinitionId ? registry.cards.get(event.delayedDefinitionId)?.label : undefined)}${rule.isEffective(event.card) ? '生效' : '未生效'}。`);
      const effects = rule.resolve(event.card, event.targetId, battle, event.delayedCardId, event.context);
      const originated = event.delayedCardId ? withCardOrigin(effects, [event.delayedCardId]) : effects;
      enqueueEvents(battle, originated.map(effect => effect.type === 'move' && effect.to.kind === 'judgment' &&
        effect.cardId === event.delayedCardId && event.delayedDefinitionId
        ? { ...effect, to: { ...effect.to, definitionId: event.delayedDefinitionId } } : effect), id);
      break;
    }
    case 'use-skill': {
      const skill = registry.skills.get(event.owner.instance.id)!;
      const cause = { ownerId: event.owner.ownerId, skillId: event.owner.instance.id, source: { ...event.owner.instance.source } };
      frame.skillLogGroup = id;
      record(battle, { type: 'skill-used', eventId: id, ids: [event.owner.ownerId, ...event.targetIds] });
      skillVoice(battle, registry, skill.id);
      if (event.owner.instance.source.kind !== 'equipment') {
        (battle.skillLogStarts ??= {})[id] = battle.log.length;
        (battle.skillLogEntries ??= {})[battle.log.length] = id;
        logPlayers(battle, [{ playerId: event.owner.ownerId }, ` 发动「${skill.label}」。`]);
      }
      if (event.asCard) {
        enqueueEvents(battle, [{
          type: 'use-card', sourceId: event.owner.ownerId, targetIds: event.targetIds,
          card: { definitionId: event.asCard, materialIds: event.materialIds, skillId: skill.id, ...(event.effectiveSuits ? { effectiveSuits: event.effectiveSuits } : {}) },
        }], id, cause);
      } else if (skill.active && 'use' in skill.active) {
        enqueueEvents(battle, skill.active.use(event.owner, event.targetIds, event.materialIds, battle), id, cause);
      }
      break;
    }
  }
}
