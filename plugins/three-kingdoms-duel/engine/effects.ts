import { getCard } from '../cards/index.ts';
import { judgmentRank, judgmentSuit } from '../cards/judgment-text.ts';
import { log, logPlayers, logPrivatePlayers } from '../model.ts';
import type { Battle, Effect, EventFrame, ModeDefinition, Registry } from '../model.ts';
import { ask, describeCard, enqueueEvents, findPublicCard, record } from './frames.ts';
import { responseCards, responseConversions, targetOptions } from './queries.ts';
import { recordSkillResult } from './skill-results.ts';
import { sameSkill, seatOrder, skillsInPlay } from './skills.ts';
import { cardZoneOf, draw, ensureDeckCards, moveCard, refillDeck, seatOf, shuffle } from './zones.ts';
import { skillVoice } from './skill-voice.ts';
import { revealJudgmentPresentation } from './judgment-presentation.ts';

function withCardOrigin(effects: readonly Effect[], materialIds: readonly string[]): Effect[] {
  return effects.map(effect => effect.type === 'attack' || effect.type === 'damage' || effect.type === 'respond-or-damage' || effect.type === 'heal' || effect.type === 'draw' || effect.type === 'lose-hp'
    ? { ...effect, originMaterialIds: [...materialIds] } : effect);
}

function cardVoice(battle: Battle, registry: Registry, playerId: string, definitionId: string) {
  const hero = registry.heroes.get(seatOf(battle, playerId).heroId);
  const voices = battle.cardVoices ??= [];
  voices.push({ seq: battle.cardVoiceSeq = (battle.cardVoiceSeq ?? 0) + 1, definitionId, gender: hero?.gender ?? 'male' });
  if (voices.length > 64) voices.splice(0, voices.length - 64);
}

function cardFlight(battle: Battle, registry: Registry, playerId: string, definitionId: string, materialIds: readonly string[], eventId: string, skillId?: string) {
  const definition = getCard(definitionId, registry.cards);
  const flights = battle.cardFlights ??= [];
  if (skillId === 'standard-zhangba' && materialIds.length > 1) {
    const materials = materialIds.flatMap(id => { const card = findPublicCard(battle, [id]); return card ? [card] : []; });
    for (const [index, card] of materials.entries()) {
      const original = getCard(card.definition, registry.cards);
      flights.push({ seq: battle.cardFlightSeq = (battle.cardFlightSeq ?? 0) + 1, playerId,
        materialGroup: { index, count: materials.length },
        card: { id: card.id, label: original.label, definitionId: original.id, description: original.description, category: original.category,
          ...(card.suit ? { suit: card.suit } : {}), ...(card.rank !== undefined ? { rank: card.rank } : {}) } });
    }
    if (flights.length > 64) flights.splice(0, flights.length - 64);
    return;
  }
  const material = findPublicCard(battle, materialIds);
  flights.push({ seq: battle.cardFlightSeq = (battle.cardFlightSeq ?? 0) + 1, playerId, card: {
    id: material?.id ?? eventId, label: definition.label, definitionId, description: definition.description, category: definition.category,
    ...(materialIds.length === 1 && material?.suit ? { suit: material.suit } : {}), ...(materialIds.length === 1 && material?.rank !== undefined ? { rank: material.rank } : {}),
  } });
  if (flights.length > 64) flights.splice(0, flights.length - 64);
}

export function resolveEvent(battle: Battle, mode: ModeDefinition, registry: Registry, frame: EventFrame) {
  const { event, id } = frame;
  const target = 'targetId' in event ? seatOf(battle, event.targetId) : null;
  switch (event.type) {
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
          if (amount > 0) enqueueEvents(battle, [{ type: 'draw', targetId: owner.id, amount }], id);
          break;
        }
        case 'play': battle.frames.push({ kind: 'play', playerId: owner.id }); break;
        case 'discard':
          if (mode.discard.kind === 'hand-limit') enqueueEvents(battle, [{ type: 'discard-excess', targetId: owner.id }], id);
          break;
      }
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
    case 'use-card': {
      const source = seatOf(battle, event.sourceId);
      const definition = getCard(event.card.definitionId, registry.cards);
      const material = findPublicCard(battle, event.card.materialIds);
      const targetIds = definition.category !== 'response' && definition.category !== 'equipment' && !definition.targets.all
        ? event.targetIds : [];
      const parts: (string | { playerId: string })[] = [{ playerId: source.id }, ` 使用${material && event.card.materialIds.length === 1 ? describeCard(material, registry, definition.label) : `「${definition.label}」`}`];
      if (targetIds.length) {
        parts.push('，目标为 ');
        targetIds.forEach((targetId, index) => { if (index) parts.push('、'); parts.push({ playerId: targetId }); });
      }
      parts.push('。');
      logPlayers(battle, parts);
      cardVoice(battle, registry, source.id, event.card.definitionId);
      cardFlight(battle, registry, source.id, event.card.definitionId, event.card.materialIds, id, event.card.skillId);
      if (!event.ignoreUsage && event.card.definitionId === 'standard-sha' && battle.phase === 'play' && battle.activeId === source.id) {
        if (battle.shaUseTurn !== battle.turn) { battle.shaUseTurn = battle.turn; battle.shaUseCount = 0; }
        battle.shaUseCount = (battle.shaUseCount ?? 0) + 1;
      }
      record(battle, { type: 'played', eventId: id, ids: [source.id, ...event.targetIds], cardIds: event.card.materialIds });
      const first = definition.category === 'attack' || definition.category === 'tactic'
        ? definition.onUse?.(source, event.card, battle, { eventId: id, targetIds: event.targetIds }) ?? [] : [];
      enqueueEvents(battle, [
        ...withCardOrigin(first, event.card.materialIds),
        ...event.targetIds.map(targetId => ({
          type: 'card-target' as const, sourceId: source.id, targetId, card: event.card,
        })),
      ], id);
      break;
    }
    case 'card-target': {
      if (target!.eliminated) break;
      const source = seatOf(battle, event.sourceId);
      const definition = getCard(event.card.definitionId, registry.cards);
      if (definition.category === 'equipment') {
        enqueueEvents(battle, [{ type: 'equip', targetId: target!.id, cardId: event.card.materialIds[0] }], id);
      } else if (definition.category !== 'response') {
        enqueueEvents(battle, withCardOrigin(definition.play?.(source, target!, event.card, { useCardEventId: frame.parentId }) ?? [], event.card.materialIds), id);
      }
      break;
    }
    case 'duel': {
      if (!target!.eliminated && !seatOf(battle, event.sourceId).eliminated) {
        battle.frames.push({ kind: 'duel', eventId: id, currentId: target!.id, opponentId: event.sourceId,
          originMaterialIds: event.originMaterialIds });
      }
      break;
    }
    case 'respond-or-damage': {
      if (target!.eliminated || event.amount <= 0) break;
      const { sourceId, targetId, amount, label, window, originMaterialIds, nature, ignoreArmor } = event;
      const damage = { type: 'damage' as const, sourceId, targetId, amount, label, originMaterialIds, nature, ignoreArmor };
      const cards = responseCards(registry, target!, window);
      const conversions = responseConversions(battle, registry, target!, window).map(({ owner: _owner, ...option }) => option);
      const assist = window === 'attack' && skillsInPlay(battle, registry).some(owner =>
        owner.ownerId === target!.id && registry.skills.get(owner.instance.id)?.responseAssist?.canRequest(owner, battle));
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
      const canRequestAssist = skillsInPlay(battle, registry).some(owner => owner.ownerId === target!.id &&
        registry.skills.get(owner.instance.id)?.responseAssist?.window === 'attack' &&
        registry.skills.get(owner.instance.id)?.responseAssist?.canRequest(owner, battle));
      if (!battle.responseWindows.includes('attack') && !canRequestAssist) {
        enqueueEvents(battle, [damage], id);
        break;
      }
      ask(battle, {
        eventId: id, playerId: target!.id, kind: 'respond', text: '请响应攻击，或放弃响应',
        cardIds: responseCards(registry, target!, 'attack'), canPass: true, attack: damage,
        wait: { action: `响应「${event.label}」`, showPlayer: true, ownTitle: `请响应「${event.label}」` },
      }, { kind: 'attack', damage });
      break;
    }
    case 'cancel-attack': {
      const attack = battle.frames.findLast(item => item.kind === 'event' && (item.event.type === 'attack' || item.event.type === 'respond-or-damage') && item.event.targetId === event.targetId);
      if (attack?.kind === 'event' && (attack.event.type === 'attack' || attack.event.type === 'respond-or-damage')) {
        const changed = attack.event.amount > 0;
        const missed = attack.event.type === 'attack' && event.reason === 'dodge' && attack.event.label === '杀' && attack.event.sourceId
          ? { ...attack.event, type: 'damage' as const } : null;
        attack.event.amount = 0;
        if (changed && missed?.sourceId) enqueueEvents(battle, [{ type: 'slash-dodged', sourceId: missed.sourceId, targetId: missed.targetId, damage: missed }], id);
        if (changed) recordSkillResult(battle, frame, { kind: 'attack-cancelled', playerId: event.targetId }, registry);
      }
      break;
    }
    case 'respond': {
      const label = getCard(event.definitionId, registry.cards).label;
      const materialIds = event.materialIds ?? (event.cardId ? [event.cardId] : []);
      const card = findPublicCard(battle, materialIds);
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
        const originalLabel = original?.type === 'card-target' ? getCard(original.card.definitionId, registry.cards).label : undefined;
        const affected = previous ? findPublicCard(battle, previous.cardIds) : originalCard;
        const affectedLabel = previous ? (affected ? describeCard(affected, registry) : '无懈可击')
          : affected ? describeCard(affected, registry, originalLabel) : originalLabel ?? '锦囊';
        const affectedPlayer = previous?.ids?.[0] ?? event.targetId;
        logPlayers(battle, [{ playerId: event.playerId }, ` 打出${responseName}，解除 `, { playerId: affectedPlayer }, ` 的${affectedLabel}效果。`]);
      } else logPlayers(battle, [{ playerId: event.playerId }, ` 打出${responseName}。`]);
      cardVoice(battle, registry, event.playerId, event.definitionId);
      cardFlight(battle, registry, event.playerId, event.definitionId, materialIds, id, event.skillId);
      record(battle, { type: 'responded', eventId: id, ids: [event.playerId], cardIds: materialIds });
      break;
    }
    case 'damage':
    case 'lose-hp': {
      if (target!.eliminated) break;
      const lost = Math.max(0, event.amount);
      target!.hp -= lost;
      if (event.type === 'damage') {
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
      if (lost && target!.hp <= 0) enqueueEvents(battle, [{ type: 'dying', targetId: target!.id, ...(event.type === 'damage' ? { sourceId: event.sourceId } : {}) }], id);
      break;
    }
    case 'heal': {
      if (target!.eliminated) break;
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
      if (event.label && !frame.skillCause) { const card = findPublicCard(battle, event.originMaterialIds); logPlayers(battle, [{ playerId: target!.id }, ` 使用${card ? describeCard(card, registry, event.label) : `「${event.label}」`}，回复 ${gain} 点体力。`]); }
      recordSkillResult(battle, frame, { kind: 'health-gained', playerId: target!.id, amount: gain }, registry);
      record(battle, { type: 'hp-gained', eventId: id, ids: [target!.id], amount: gain });
      break;
    }
    case 'draw': {
      if (target!.eliminated) break;
      const ids = draw(battle, target!.id, event.amount);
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
        return { id: optionId, label: seatOf(battle, playerId).nickname };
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
      if (actor.eliminated || source.eliminated || target!.eliminated || !actor.equipment.weapon) break;
      const cards = actor.hand.filter(card => {
        const definition = getCard(card.definition, registry.cards);
        if (definition.id !== 'standard-sha' || definition.category !== 'attack') return false;
        const options = targetOptions(battle, registry,
          { playerId: actor.id, definitionId: definition.id, category: 'attack', cardId: card.id }, definition.targets);
        return options.ids.includes(target!.id) && (definition.canUse?.(actor, battle) ?? true);
      }).map(card => card.id);
      const conversions = responseConversions(battle, registry, actor, 'sha', target!.id).map(({ owner: _owner, ...option }) => option);
      if (!cards.length && !conversions.length) {
        enqueueEvents(battle, [{ type: 'move', cardId: actor.equipment.weapon.id, to: { kind: 'hand', playerId: source.id } }], id);
        break;
      }
      ask(battle, { eventId: id, playerId: actor.id, kind: 'forced-attack',
        text: `对 ${target!.nickname} 使用杀，或交出武器`, cardIds: cards, conversions, canPass: true,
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
      const cards = actor.hand.filter(card => card.definition === sha.id &&
        targetOptions(battle, registry, { playerId: actor.id, definitionId: sha.id, category: 'attack', cardId: card.id, ignoreDistance: true }, sha.targets).ids.includes(target!.id) &&
        (sha.canUse?.(actor, battle) ?? true)).map(card => card.id);
      const conversions = responseConversions(battle, registry, actor, 'sha', target!.id, true).map(({ owner: _owner, ...option }) => option);
      if (!cards.length && !conversions.length) break;
      ask(battle, { eventId: id, playerId: actor.id, kind: 'forced-attack', text: `对 ${target!.nickname} 追击使用一张杀，或放弃追击`,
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
        ask(battle, { eventId: id, playerId: target!.id, kind: 'discard', text: `弃置一张手牌，或令 ${source.nickname} 摸一张牌`,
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
    case 'move': {
      if (event.to.kind === 'judgment' && !registry.judgments.has(event.to.ruleId)) throw new Error('未注册的判定规则');
      const from = frame.skillCause ? cardZoneOf(battle, event.cardId) : null;
      const zoneOwner = event.zoneAction ? seatOf(battle, event.zoneAction.targetId) : null;
      const zone = zoneOwner?.hand.some(card => card.id === event.cardId) ? '手牌'
        : zoneOwner && Object.values(zoneOwner.equipment).some(card => card?.id === event.cardId) ? '装备区'
        : zoneOwner?.judgments.some(entry => entry.card.id === event.cardId) ? '判定区' : null;
      const card = moveCard(battle, event.cardId, event.to);
      if (event.reason === 'discard' && !frame.skillCause) log(battle, `弃置${describeCard(card, registry)}。`);
      if (event.reason === 'equipment-spent') log(battle, `${describeCard(card, registry)}抵挡伤害后弃置。`);
      if (event.reason === 'shared-gain' && event.to.kind === 'hand') logPlayers(battle, [{ playerId: event.to.playerId }, ` 选择并获取了${describeCard(card, registry)}。`]);
      if (event.reason === 'zone-selection' && event.zoneAction && zone) {
        const actor = { playerId: event.zoneAction.actorId };
        const owner = { playerId: event.zoneAction.targetId };
        const action = event.to.kind === 'hand' ? '获得了' : '弃置了';
        const details = [actor, ` ${action} `, owner, ` 的${zone}${describeCard(card, registry)}。`];
        if (zone === '手牌' && event.to.kind === 'hand') {
          logPrivatePlayers(battle, [actor, ` ${action} `, owner, ' 的一张手牌。'], details, [actor.playerId, owner.playerId]);
        } else logPlayers(battle, details);
      }
      if (from) recordSkillResult(battle, frame, { kind: 'card-moved', card, from, to: event.to,
        alreadyLogged: event.reason === 'zone-selection' || event.reason === 'shared-gain' || event.reason === 'equipment-spent' }, registry);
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
      if (previous) moveCard(battle, previous.id, { kind: 'discard' });
      moveCard(battle, card.id, { kind: 'equipment', playerId: target!.id, slot: definition.slot });
      logPlayers(battle, [{ playerId: target!.id }, ` 装备${describeCard(card, registry)}。`]);
      record(battle, { type: 'equipped', eventId: id, ids: [target!.id], cardIds: [card.id, ...(previous ? [previous.id] : [])] });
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
      const responders = battle.responseWindows.includes('rescue')
        ? seatOrder(battle, target!.id).filter(seat => !seat.eliminated).map(seat => seat.id) : [];
      battle.frames.push({ kind: 'rescue', eventId: id, targetId: target!.id, responders, sourceId: event.sourceId });
      break;
    }
    case 'death': {
      if (target!.hp > 0 || target!.eliminated) break;
      target!.eliminated = true;
      logPlayers(battle, [{ playerId: target!.id }, ' 退场。']);
      const discarded = [
        ...target!.hand, ...Object.values(target!.equipment).filter(card => card !== null),
        ...target!.judgments.map(entry => entry.card),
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
      break;
    }
    case 'remove-skill': {
      const existed = target!.skills.some(skill => sameSkill(skill, event.skill));
      target!.skills = target!.skills.filter(skill => !sameSkill(skill, event.skill));
      if (existed) recordSkillResult(battle, frame, { kind: 'skill-removed', playerId: event.targetId, skillId: event.skill.id }, registry);
      break;
    }
    case 'skip-phase':
      battle.skipPhases.push({ playerId: event.targetId, phase: event.phase });
      recordSkillResult(battle, frame, { kind: 'phase-skip-scheduled', playerId: event.targetId, phase: event.phase }, registry);
      break;
    case 'judge': {
      const rule = registry.judgments.get(event.ruleId);
      if (!rule) throw new Error('未注册的判定规则：' + event.ruleId);
      const cards: string[] = [];
      const delayed = event.delayedCardId ? target!.judgments.find(entry => entry.card.id === event.delayedCardId)?.card : undefined;
      if (event.delayedCardId) {
        if (!target!.judgments.some(entry => entry.card.id === event.delayedCardId)) break;
        moveCard(battle, event.delayedCardId, { kind: 'processing' });
        cards.push(event.delayedCardId);
      }
      refillDeck(battle);
      const revealed = battle.deck[0];
      if (revealed) {
        moveCard(battle, revealed.id, { kind: 'processing' });
        cards.push(revealed.id);
        if (delayed) log(battle, `判定${describeCard(delayed, registry)}判定翻出${describeCard(revealed, registry)}。`);
        else logPlayers(battle, [{ playerId: target!.id }, ` 的判定翻出${describeCard(revealed, registry)}。`]);
        record(battle, { type: 'judgment-revealed', eventId: id, ids: [target!.id], cardIds: [revealed.id] });
      }
      battle.frames.push({ kind: 'cleanup', cardIds: cards, eventId: id });
      if (revealed) {
        enqueueEvents(battle, [{ type: 'judged', targetId: target!.id, ruleId: event.ruleId, card: revealed, delayedCardId: event.delayedCardId, ...(event.assistFor ? { assistFor: event.assistFor } : {}) }], id);
        revealJudgmentPresentation(battle, id, revealed, rule.describeResult?.(revealed) ?? `判定结果：${judgmentSuit(revealed)}${judgmentRank(revealed)}`);
      }
      break;
    }
    case 'judged': {
      const rule = registry.judgments.get(event.ruleId)!;
      if (event.assistFor) {
        const assisted = event.assistFor;
        const continuation = battle.frames.findLast(frame => frame.kind === 'assist-judgment' && frame.eventId === assisted.eventId && frame.helperId === assisted.helperId);
        if (continuation?.kind === 'assist-judgment') continuation.success = rule.responseSuccess?.(event.card) === true;
        break;
      }
      const delayed = event.delayedCardId && battle.processing.find(card => card.id === event.delayedCardId);
      if (delayed && rule.isEffective) log(battle, `${describeCard(delayed, registry)}${rule.isEffective(event.card) ? '生效' : '未生效'}。`);
      const effects = rule.resolve(event.card, event.targetId, battle, event.delayedCardId);
      enqueueEvents(battle, event.delayedCardId ? withCardOrigin(effects, [event.delayedCardId]) : effects, id);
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
          card: { definitionId: event.asCard, materialIds: event.materialIds, skillId: skill.id },
        }], id, cause);
      } else if (skill.active && 'use' in skill.active) {
        enqueueEvents(battle, skill.active.use(event.owner, event.targetIds, event.materialIds, battle), id, cause);
      }
      break;
    }
  }
}
