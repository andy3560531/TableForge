import { catalog } from '../../packages/protocol/progression.ts';
import { getCard } from './cards/index.ts';
import { scoreBattle } from './settlement/scoring.ts';
import { tendency } from './identity-evidence.ts';
import { effectiveCard } from './engine/card-properties.ts';
import { cardDisplayLabel, publicCardFace } from './cards/display.ts';
import type { GameRules, Json } from '../../packages/protocol/index.ts';
import { describeEntry } from './cards/pool.ts';
import { cardPoolForPacks, heroIdsForPacks, validatePackOptions } from './content-packs.ts';
import { strike } from './cards/frontier-standard.ts';
import { playWindow } from './engine/frames.ts';
import { applyAction, createBattle, heroOptions } from './engine/game.ts';
import { availableSkills, bluffPlayOptions, cardOptions, usesLeft } from './engine/queries.ts';
import { drain, waitingChoice } from './engine/schedule.ts';
import { advanceJudgmentStage, pendingJudgmentStage } from './engine/judgment-presentation.ts';
import { advanceCardPresentation, pendingCardPresentation } from './engine/card-presentation.ts';
import { seatOf, usableHandCards } from './engine/zones.ts';
import type { Battle, BattleView, Card } from './model.ts';
import { logPlayers as appendPlayerLog } from './model.ts';
import { getMode } from './modes/index.ts';
import { registry } from './registry.ts';
import { activeAction } from './bot/active.ts';
import { choiceContext } from './bot/choice-context.ts';
import { CARD_PRESENTATION_MS } from './presentation-settings.ts';
import { waitingView } from './waiting-view.ts';
import { advanceDiscardPresentation, pendingDiscardPresentation } from './engine/discard-presentation.ts';

function timestampLogs(battle: Battle) {
  const times = battle.logTimes ??= [];
  const epochs = battle.logEpochs ??= Array(times.length).fill(null);
  const now = new Date();
  const time = [now.getHours(), now.getMinutes(), now.getSeconds()].map(value => String(value).padStart(2, '0')).join(':') +
    (battle.debugMode ? '.' + String(now.getMilliseconds()).padStart(3, '0') : '');
  while (times.length < battle.log.length) { times.push(time); epochs.push(now.getTime()); }
}

const rules: GameRules = {
  botAction: activeAction,
  recordWait(state, delayMs, context) {
    const battle = state as unknown as Battle;
    if (battle.debugMode) {
      let reason = '自动阶段等待';
      let playerId: string | undefined;
      if (context.kind === 'bot') { playerId = context.playerId; reason = context.key.startsWith('hero:') ? '选将前思考' : context.key.startsWith('play:') ? '出牌前思考' : '响应或选择前思考'; }
      else if (pendingCardPresentation(battle)?.key === context.key) reason = ({ use: '使用牌后展示', respond: '响应牌展示', reveal: '展示牌面' })[battle.cardPresentation!.kind];
      else if (pendingJudgmentStage(battle)?.key === context.key) {
        const judgment = battle.judgmentPresentation!;
        playerId = judgment.playerId;
        const source = judgment.sourceName ?? '判定';
        reason = judgment.stage === 'enter' ? `${source}进入交锋区` : judgment.stage === 'reveal' ? `${source}判定牌翻面与展示` : `${source}判定牌离场`;
      } else if (pendingDiscardPresentation(battle)?.key === context.key) { playerId = battle.discardPresentation!.playerId; reason = ({ enter: '弃牌进入槽位', hold: '弃牌槽位展示', depart: '弃牌离开槽位' })[battle.discardPresentation!.stage]; }
      appendPlayerLog(battle, [`服务器等待（${delayMs}毫秒）：`, ...(playerId && battle.seats.some(seat => seat.id === playerId) ? [{ playerId }, ' '] : []), `${reason} 🐞`]); timestampLogs(battle);
    }
    return state;
  },
  botTiming(state, playerId) {
    const battle = state as unknown as Battle;
    if (battle.result || pendingCardPresentation(battle) || pendingJudgmentStage(battle) || pendingDiscardPresentation(battle)) return null;
    if (battle.supplies?.waiting.length) return battle.supplies.waiting[0]===playerId ? { key:'opening:'+playerId, delayMs:100 } : null;
    if (battle.heroSelection) return battle.heroSelection.pendingIds[0] === playerId ? { key: 'hero:' + playerId, delayMs: 100 } : null;
    const choice = waitingChoice(battle)?.choice;
    const delayMs = battle.cardPresentationMs ?? CARD_PRESENTATION_MS;
    if (choice) return choice.playerId === playerId ? { key: 'choice:' + choice.id, delayMs } : null;
    return playWindow(battle, playerId) ? { key: `play:${battle.turn}:${playerId}`, delayMs } : null;
  },
  botProgressKey: state => String((state as unknown as Battle).turn),
  configureRoom: (modeId, options) => validatePackOptions(getMode(modeId), registry, options),
  consumedItems: state => (state as unknown as Battle).supplies?.used ?? {},
  unavailableItems(modeId,options) {
    const mode=getMode(modeId);
    const pool=validatePackOptions(mode,registry,options);
    const entries=pool.cardPackIds ? cardPoolForPacks(mode,pool.cardPackIds).entries : mode.pool.entries;
    const cards=new Set(entries.filter(e=>pool.cardCounts[e.id]>0).map(e=>e.definitionId??e.id));
    const random=(pool.heroPackIds ? heroIdsForPacks(pool.heroPackIds,registry,pool.heroPackYears) : [...registry.heroes.keys()]).length>4;
    return catalog.filter(i=>i.group==='选将' ? !random : i.id!=='redraw' && !cards.has(i.id)).map(i=>i.id);
  },
  create(players, modeId, options, supplies) {
    const mode = getMode(modeId);
    const battle = createBattle(mode, registry, players, validatePackOptions(mode, registry, options), undefined, true, false, true, supplies);
    timestampLogs(battle);
    return battle as unknown as Json;
  },
  apply(state, playerId, action) {
    const battle = state as unknown as Battle;
    applyAction(battle, getMode(battle.modeId), registry, playerId, action);
    timestampLogs(battle);
    return { state, finished: battle.result !== null && !battle.judgmentPresentation && !battle.cardPresentation };
  },
  nextAutomatic(state) {
    const battle = state as unknown as Battle;
    return pendingCardPresentation(battle) ?? pendingJudgmentStage(battle) ?? pendingDiscardPresentation(battle);
  },
  advanceAutomatic(state, key) {
    const battle = state as unknown as Battle;
    if (pendingCardPresentation(battle)) advanceCardPresentation(battle, key);
    else if (pendingJudgmentStage(battle)) advanceJudgmentStage(battle, key);
    else if (pendingDiscardPresentation(battle)) advanceDiscardPresentation(battle, key);
    else throw new Error('没有待推进的自动阶段');
    drain(battle, getMode(battle.modeId), registry);
    timestampLogs(battle);
    return { state, finished: battle.result !== null && !battle.judgmentPresentation && !battle.cardPresentation };
  },
  view(state, playerId) {
    const battle = state as unknown as Battle;
    const label = (card: Card | null) => card ? getCard(card.definition, registry.cards).label : null;
    const mode = getMode(battle.modeId);
    const cardPool = battle.cardPackIds ? cardPoolForPacks(mode, battle.cardPackIds) : mode.pool;
    const cardPending = pendingCardPresentation(battle);
    const visibleResult = battle.judgmentPresentation || cardPending ? null : battle.result;
    const waitingFrame = cardPending ? null : waitingChoice(battle);
    const waiting = waitingFrame?.choice;
    const attack = waiting?.attack;
    const ownChoice = waiting?.playerId === playerId ? waiting : null;
    const resume = waitingFrame?.resume;
    const sharedIds = new Set(battle.frames.flatMap(frame => frame.kind === 'event' ? (frame.sharedCardIds ?? []) : []));
    const sharedTarget = battle.frames.findLast(frame => frame.kind === 'event' && !frame.cancelled &&
      frame.event.type === 'card-target' && frame.event.card.definitionId === 'standard-wugu');
    const orderedCard = battle.frames.findLast(frame => frame.kind === 'event' && !frame.cancelled &&
      frame.event.type === 'use-card' && !!frame.event.addedTargetIds?.length);
    const orderedEvent = orderedCard?.kind === 'event' && orderedCard.event.type === 'use-card' ? orderedCard.event : undefined;
    const orderedDefinition = orderedEvent && registry.cards.get(orderedEvent.card.definitionId);
    // 根据正在结算的逻辑牌识别群体和多目标用牌，实体牌可能是技能转换的材料。
    const groupUseIds = new Set(battle.frames.flatMap(frame => {
      if (frame.kind !== 'event' || frame.event.type !== 'use-card') return [];
      const definition = getCard(frame.event.card.definitionId, registry.cards);
      return (definition.category === 'attack' || definition.category === 'tactic') && (definition.targets.all || frame.event.targetIds.length > 1)
        ? frame.event.card.materialIds : [];
    }));
    const sharedOptions = ownChoice?.kind === 'shared-card' && resume?.kind === 'zone-card' ? resume.cards : {};
    const publicCard = (card: Card) => publicCardFace(card, getCard(card.definition, registry.cards));
    const judgmentCard = (card: Card, definitionId?: string) => publicCard(definitionId ? { ...card, definition: definitionId } : card);
    const responseTarget = resume?.kind === 'suit-card' && ownChoice?.kind === 'zone-card' ? resume.sourceId
      : resume?.kind === 'zone-card' && ownChoice?.kind === 'zone-card' ? resume.targetId
      : resume && (resume.kind === 'rescue' || resume.kind === 'counter' || resume.kind === 'duel' || resume.kind === 'force-attack' || resume.kind === 'followup-attack') ? resume.targetId
      : resume && (resume.kind === 'attack' || resume.kind === 'respond-or-damage') ? resume.damage.targetId
      : resume && (resume.kind === 'assist-response' || resume.kind === 'ask-assist') ?
        (resume.original.kind === 'attack' || resume.original.kind === 'respond-or-damage' ? resume.original.damage.targetId
          : resume.original.kind === 'use-card-assist' ? resume.original.targetIds[0] : resume.original.targetId) : undefined;
    const judgmentPending = pendingJudgmentStage(battle);
    const canPlay = !judgmentPending && !cardPending && playWindow(battle, playerId);
    // 只在引擎真正等待出牌阶段的玩家操作时公开行动者。
    const playPlayerId = !judgmentPending && !cardPending && !battle.heroSelection && playWindow(battle, battle.activeId) ? battle.activeId : undefined;
    const logs = battle.log.map((message, index) => {
      const variant = battle.logVariants?.[index];
      return variant?.viewers.includes(playerId) ? variant.message : message;
    });
    const logPlayers = battle.log.map((_, index) => {
      const variant = battle.logVariants?.[index];
      return variant?.viewers.includes(playerId) ? variant.players : battle.logPlayers?.[index] ?? [];
    });
    const activeLogGroups = new Set(battle.frames.flatMap(frame => frame.kind === 'event' && frame.skillLogGroup ? [frame.skillLogGroup] : []));
    const logGroups = battle.log.map((_, index) => {
      const group = battle.skillLogEntries?.[index];
      return group && !battle.interruptedSkillLogs?.[group] && !activeLogGroups.has(group) ? group : '';
    });
    for (const group of new Set(logGroups.filter(Boolean))) {
      const indices = logGroups.flatMap((value, index) => value === group ? [index] : []);
      if (indices.length < 2 || battle.skillLogStarts?.[group] !== indices[0] || indices.at(-1)! - indices[0] + 1 !== indices.length) {
        for (const index of indices) logGroups[index] = '';
      }
    }
    const result: BattleView = {
      discardPresentation: battle.discardPresentation ? { ...battle.discardPresentation, cards: battle.discardPresentation.cards.map(publicCard) } : null,
      ...(battle.supplies?.waiting.length ? { openingChoice: battle.supplies.waiting[0] === playerId ? 'choose' : 'waiting' } : {}),
      heroSelection: battle.heroSelection ? {
        ...(battle.heroSelection.pendingIds[0]===playerId && battle.supplies?.canRefresh ? {canRefresh:true} : {}),
        playerId: battle.heroSelection.pendingIds[0],
        options: battle.heroSelection.pendingIds[0] === playerId ? heroOptions(battle, registry).map(hero => ({ id: hero.id, label: hero.label, ...(hero.releaseYear !== undefined ? { releaseYear: hero.releaseYear } : {}) })) : [],
      } : null,
      modeId: battle.modeId, activeId: battle.activeId, turn: battle.turn, phase: battle.phase,
      canAttack: !battle.result && usesLeft(battle, registry, {
        playerId: battle.activeId, definitionId: strike.id, category: strike.category,
      }, strike.usage),
      winnerId: visibleResult?.winnerIds[0] ?? null, result: visibleResult,
      ...(visibleResult ? { settlement: scoreBattle(battle, visibleResult) } : {}),
      impact: battle.impact, impactSeq: battle.impactSeq, optionalDiscard: mode.discard.kind === 'optional-one',
      deckCount: battle.deck.length, discardCount: battle.discard.length, discardCards: battle.discard.map(publicCard), discardTop: battle.discard.length ? publicCard(battle.discard[battle.discard.length - 1]) : null, log: logs, logTimes: battle.logTimes ?? [], logEpochs: battle.logEpochs ?? [], logIdentities: battle.logIdentities ?? {}, logPlayers, logGroups,
      judgmentPresentation: battle.judgmentPresentation ? {
        eventId: battle.judgmentPresentation.eventId,
        playerId: battle.judgmentPresentation.playerId,
        ...(battle.judgmentPresentation.sourceName ? { sourceName: battle.judgmentPresentation.sourceName } : {}),
        stage: battle.judgmentPresentation.stage,
        ...(battle.judgmentPresentation.replacedBy ? { replacedBy: battle.judgmentPresentation.replacedBy } : {}),
        ...(battle.judgmentPresentation.resultText ? { resultText: battle.judgmentPresentation.resultText } : {}),
        ...(battle.judgmentPresentation.destinations ? { destinations: battle.judgmentPresentation.destinations } : {}),
        ...(battle.judgmentPresentation.delayed ? { delayed: publicCard(battle.judgmentPresentation.delayed) } : {}),
        ...(battle.judgmentPresentation.revealed ? { revealed: publicCard(battle.judgmentPresentation.revealed) } : {}),
      } : null,
      cardPresentation: battle.cardPresentation ?? null,
      bluffPresentation: battle.bluffPresentation ? {
        eventId: battle.bluffPresentation.eventId, playerId: battle.bluffPresentation.playerId,
        definitionId: battle.bluffPresentation.definitionId,
        label: cardDisplayLabel(battle.bluffPresentation.definitionId, getCard(battle.bluffPresentation.definitionId, registry.cards).label, battle.bluffPresentation.nature),
        ...(battle.bluffPresentation.nature ? { nature: battle.bluffPresentation.nature } : {}), targetIds: battle.bluffPresentation.targetIds,
        stage: battle.bluffPresentation.stage, decisions: battle.bluffPresentation.decisions,
        ...(battle.bluffPresentation.stage === 'reveal' && battle.bluffPresentation.revealed ? { revealed: publicCard(battle.bluffPresentation.revealed) } : {}),
      } : null,
      clash: battle.clash ? { events: battle.clash.events, active: battle.clash.contexts[battle.clash.order.at(-1) ?? ''] ?? null } : undefined,
      cardVoices: battle.cardVoices ?? [],
      cardFlights: battle.cardFlights ?? [],
      targetLines: battle.targetLines ?? [],
      discardFlights: (battle.discardFlights ?? []).map(flight => ({ seq: flight.seq, card: publicCard(flight.card), ...(flight.clashGroupId ? { clashGroupId: flight.clashGroupId } : {}) })),
      zoneFlights: (battle.zoneFlights ?? []).map(flight => ({ seq: flight.seq, from: flight.from, to: flight.to,
        ...(flight.sharedGroupId ? { sharedGroupId: flight.sharedGroupId } : {}),
        ...(flight.clashGroupId ? { clashGroupId: flight.clashGroupId } : {}),
        ...((flight.from.kind === 'processing' || flight.from.kind === 'equipment' || flight.from.kind === 'judgment' ||
          ((flight.from.kind === 'hand' || flight.from.kind === 'private') && flight.from.playerId === playerId) ||
          (flight.to.kind === 'hand' && flight.to.playerId === playerId)) ? { card: flight.to.kind === 'judgment' ? judgmentCard(flight.card, flight.to.definitionId) : publicCard(flight.card) } : {}),
      })),
      skillVoices: battle.skillVoices ?? [],
      deathVoices: battle.deathVoices ?? [],
      damageSounds: battle.damageSounds ?? [],
      recoverySounds: battle.recoverySounds ?? [],
      recoveryEffects: battle.recoveryEffects ?? [],
      logCatalog: { cards: [...new Set([...registry.cards.values()].map(card => card.label))], skills: [...new Set([...registry.skills.values()].map(skill => skill.label))] },
      processingCards: battle.processing.filter(card => !sharedIds.has(card.id)).map(card => {
        const use = battle.frames.findLast(frame => frame.kind === 'event' && frame.event.type === 'use-card' && frame.event.card.materialIds.includes(card.id));
        const logical = use?.kind === 'event' && use.event.type === 'use-card' ? use.event.card : undefined;
        const index = logical?.materialIds.indexOf(card.id) ?? -1;
        const player = battle.processingCardPlayers?.[card.id];
        const visible = logical?.effectiveSuits && index >= 0 ? { ...card, suit: logical.effectiveSuits[index] ?? undefined }
          : player ? effectiveCard(battle, registry, card, player) : card;
        return { ...publicCard(visible), ...(player ? { playedBy: player } : {}),
        ...(battle.clash?.cardGroups[card.id] ? { clashGroupId: battle.clash.cardGroups[card.id] } : {}),
        ...(groupUseIds.has(card.id) ? { groupUse: true } : {}),
        };
      }),
      ...(ownChoice?.kind === 'zone-card' && (resume?.kind === 'zone-card' || resume?.kind === 'suit-card' || resume?.kind === 'public-pile-card') ? {
        zoneCards: (ownChoice.options ?? []).flatMap<NonNullable<BattleView['zoneCards']>[number]>(option => {
          const cardId = resume.cards[option.id];
          for (const pile of Object.values(battle.publicPiles ?? {})) {
            const card = pile.cards.find(item => item.id === cardId);
            if (card) return [{ optionId: option.id, zone: 'public' as const, card: publicCard(card) }];
          }
          for (const seat of battle.seats) {
            if (seat.hand.some(card => card.id === cardId)) return [{ optionId: option.id, zone: 'hand' as const }];
            const equipment = Object.values(seat.equipment).find(card => card?.id === cardId);
            if (equipment) return [{ optionId: option.id, zone: 'equipment' as const, card: publicCard(equipment) }];
            const judgment = seat.judgments.find(entry => entry.card.id === cardId);
            if (judgment) return [{ optionId: option.id, zone: 'judgment' as const, card: judgmentCard(judgment.card, judgment.definitionId) }];
          }
          return [];
        }),
      } : {}),
      sharedCards: battle.frames.flatMap(frame => frame.kind === 'event' ? (frame.sharedCardIds ?? []).flatMap(id => {
        const picked = frame.sharedSelections?.find(item => item.card.id === id);
        const card = picked?.card ?? battle.processing.find(item => item.id === id);
        if (!card) return [];
        const optionId = Object.entries(sharedOptions).find(([, id]) => id === card.id)?.[0];
        return [{ ...publicCard(card), ...(optionId ? { optionId } : {}), ...(picked ? { selectedBy: picked.playerId } : {}) }];
      }) : []),
      sharedBatches: (battle.sharedBatches ?? []).map(batch => ({ seq: batch.seq, selections: batch.selections.map(item => ({ playerId: item.playerId, card: publicCard(item.card) })) })),
      ...(waiting?.kind === 'shared-card' ? { sharedChooserId: waiting.playerId } : {}),
      ...(sharedTarget?.kind === 'event' && sharedTarget.event.type === 'card-target' ? { sharedTargetId: sharedTarget.event.targetId } : {}),
      ...(orderedEvent?.targetIds[0] && orderedEvent.addedTargetIds?.[0] && orderedDefinition &&
        orderedDefinition.category !== 'response' && orderedDefinition.category !== 'equipment' && orderedDefinition.orderedTargets
        ? { orderedCardTargets: { primaryId: orderedEvent.targetIds[0], secondaryId: orderedEvent.addedTargetIds[0],
          labels: [...orderedDefinition.orderedTargets.labels] as [string, string] } } : {}),
      ...(ownChoice?.kind === 'arrange-deck' ? { arrangeDeckCards: ownChoice.cardIds.flatMap(id => { const card = battle.deck.find(item => item.id === id); return card ? [publicCard(card)] : []; }) } : {}),
      ...(ownChoice?.kind === 'distribute-private' && resume?.kind === 'distribute-private' ? { distributionCards: (battle.privatePiles?.[resume.pileId]?.cards ?? []).map(publicCard) } : {}),
      ...(ownChoice?.kind === 'debug-card' && battle.debugMode ? { debugCards: [...battle.deck.map(card => ({ zone: 'deck' as const, card: publicCard(card) })), ...battle.discard.map(card => ({ zone: 'discard' as const, card: publicCard(card) }))] } : {}),
      revealedCards: battle.frames.flatMap(frame => frame.kind === 'event' ? (frame.sharedCardIds ?? []) : [])
        .flatMap(id => battle.processing.filter(card => card.id === id))
        .map(card => ({ label: getCard(card.definition, registry.cards).label, suit: card.suit, rank: card.rank })),
      revealedHandCard: battle.revealedHandCard ? { playerId: battle.revealedHandCard.playerId, card: publicCard(battle.revealedHandCard.card) } : null,
      pendingAttack: attack ? {
        sourceId: attack.sourceId ?? null, targetId: attack.targetId, label: attack.label, damage: attack.amount,
      } : null,
      choice: waiting ? {
        kind: ownChoice?.kind ?? 'waiting',
        own: ownChoice ? {
          id: ownChoice.id, text: ownChoice.text, canPass: ownChoice.canPass, cardIds: ownChoice.cardIds, ...(ownChoice.count === undefined ? {} : { count: ownChoice.count }),
          ...(ownChoice.playerIds ? { playerIds: ownChoice.playerIds } : {}),
          ...(ownChoice.cardTargets ? { cardTargets: ownChoice.cardTargets } : {}),
          ...(ownChoice.min === undefined ? {} : { min: ownChoice.min }),
          ...(ownChoice.max === undefined ? {} : { max: ownChoice.max }),
          ...(responseTarget && responseTarget !== playerId ? { targetId: responseTarget } : {}),
          ...(ownChoice.options ? { options: ownChoice.options } : {}),
          ...(ownChoice.conversions?.length ? { conversions: ownChoice.conversions } : {}),
          ...(ownChoice.passLabel ? { passLabel: ownChoice.passLabel } : {}),
          ...(ownChoice.confirmLabel ? { confirmLabel: ownChoice.confirmLabel } : {}),
          ...(waitingFrame ? { context: choiceContext(battle, waitingFrame, registry) } : {}),
        } : null,
      } : null,
      waiting: battle.heroSelection ? {
        title: battle.heroSelection.pendingIds[0] === playerId ? '请选择武将'
          : `等待 ${battle.seats.find(seat => seat.id === battle.heroSelection!.pendingIds[0])?.nickname ?? '玩家'} 选择武将`,
        own: battle.heroSelection.pendingIds[0] === playerId,
        ...(battle.seats.some(seat => seat.id === battle.heroSelection!.pendingIds[0]) ? { playerId: battle.heroSelection.pendingIds[0] } : {}),
      } : pendingDiscardPresentation(battle) ? { title: '正在展示弃牌', own: false }
      : judgmentPending ? { title: '正在展示判定', own: false }
        : cardPending ? { title: '正在展示卡牌', own: false } : waitingView(waiting, playerId, battle.seats, playPlayerId, seat => registry.heroes.get(seat.heroId)?.label ?? seat.nickname),
      seats: battle.seats.map(seat => ({
        id: seat.id, nickname: seat.nickname,
        ...(battle.heroSelection?.pendingIds.includes(seat.id) ? { hero: '待选武将', heroPending: true }
          : { hero: registry.heroes.get(seat.heroId)!.label, heroId: seat.heroId,
            ...(registry.heroes.get(seat.heroId)!.releaseYear !== undefined ? { heroReleaseYear: registry.heroes.get(seat.heroId)!.releaseYear } : {}) }),
        ...((mode.identityVisible?.(seat, playerId, battle) ?? true) ? { identity: seat.identity }
          : { identity: '未知', ...(battle.identityEvidence ? { identityTendency: tendency(battle.identityEvidence, seat.id) } : {}) }),
        hp: seat.hp, maxHp: seat.maxHp, eliminated: seat.eliminated,
        dying: battle.frames.some(frame => frame.kind === 'rescue' && frame.targetId === seat.id && !frame.stabilized),
        publicPiles: Object.values(battle.publicPiles ?? {}).filter(pile => pile.ownerId === seat.id && pile.cards.length).map(pile => ({ id: pile.pileId, label: pile.label, cards: pile.cards.map(publicCard) })),
        linked: seat.linked === true, faceDown: seat.faceDown === true, handCount: seat.hand.length - (battle.discardPresentation?.playerId === seat.id ? battle.discardPresentation.cards.length : 0),
        marks: seat.skills.flatMap(instance => { const skill = registry.skills.get(instance.id); return skill?.mark ? [{ id: skill.id, label: skill.label, ...(skill.description ? { description: skill.description } : {}) }] : []; }),
        ...(seat.equipment.treasure ? { treasureCount: Math.max(0, usableHandCards(battle, seat).length - seat.hand.length) } : {}),
        hand: seat.id === playerId ? usableHandCards(battle, seat).filter(card => !battle.discardPresentation?.cards.some(item => item.id === card.id)).map(card => {
          const definition = getCard(card.definition, registry.cards);
          const options = canPlay ? cardOptions(battle, registry, seat, definition, card.id) : null;
          const entry = cardPool.entries.find(entry => entry.id === card.poolEntryId);
          const stored = !seat.hand.some(item => item.id === card.id);
          return {
            id: card.id, label: cardDisplayLabel(definition.id, definition.label, card.nature), definitionId: definition.id, description: definition.description, suit: stored ? card.suit : effectiveCard(battle, registry, card, seat.id).suit, rank: card.rank,
            ...(card.nature ? { nature: card.nature } : {}), ...(definition.displayType ? { displayType: definition.displayType } : {}),
            ...((definition.category === 'attack' || definition.category === 'tactic') && definition.recastable && canPlay && !stored ? { canRecast: true } : {}),
            ...(stored ? { stored: true } : {}),
            source: entry ? describeEntry(entry, registry.cards).source : definition.source, category: definition.category,
            target: options?.relation ?? null,
            targets: options ? { ids: options.ids, min: options.min, max: options.max, ...(options.all ? { all: true } : {}) } : null,
            ...(options?.orderedTargets ? { orderedTargets: options.orderedTargets } : {}),
            canUse: (options?.allowed ?? false) || ((definition.category === 'attack' || definition.category === 'tactic') && definition.recastable && canPlay && !stored) || (ownChoice?.cardIds.includes(card.id) ?? false),
          };
        }) : [],
        equipment: {
          weapon: label(seat.equipment.weapon), armor: label(seat.equipment.armor),
          accessory1: label(seat.equipment.accessory1), accessory2: label(seat.equipment.accessory2),
          ...(battle.cardPackIds?.includes('extra') || seat.equipment.treasure ? { treasure: label(seat.equipment.treasure ?? null) } : {}),
        },
        equipmentCards: {
          weapon: seat.equipment.weapon ? publicCard(effectiveCard(battle, registry, seat.equipment.weapon, seat.id)) : null,
          armor: seat.equipment.armor ? publicCard(effectiveCard(battle, registry, seat.equipment.armor, seat.id)) : null,
          accessory1: seat.equipment.accessory1 ? publicCard(effectiveCard(battle, registry, seat.equipment.accessory1, seat.id)) : null,
          accessory2: seat.equipment.accessory2 ? publicCard(effectiveCard(battle, registry, seat.equipment.accessory2, seat.id)) : null,
          ...(battle.cardPackIds?.includes('extra') || seat.equipment.treasure ? { treasure: seat.equipment.treasure ? publicCard(effectiveCard(battle, registry, seat.equipment.treasure, seat.id)) : null } : {}),
        },
        judgmentCards: seat.judgments.filter(entry => entry.card.id !== battle.judgmentPresentation?.delayed?.id).map(entry => judgmentCard(effectiveCard(battle, registry, entry.card, seat.id), entry.definitionId)),
      })),
      skills: canPlay ? [...availableSkills(battle, registry, seatOf(battle, playerId)).map(({ owner, materialCount, materialMax, materialIds, targets, orderedTargets }) => ({
        id: owner.instance.id, label: registry.skills.get(owner.instance.id)!.label,
        materialCount, ...(materialMax !== materialCount ? { materialMax } : {}), materialIds, targets: { ids: targets.ids, min: targets.min, max: targets.max, relation: targets.relation }, ...(orderedTargets ? { orderedTargets } : {}),
      })), ...bluffPlayOptions(battle, registry, seatOf(battle, playerId)).map(({ owner, declarations }) => ({
        id: owner.instance.id, label: registry.skills.get(owner.instance.id)!.label, materialCount: 1,
        materialIds: usableHandCards(battle, seatOf(battle, playerId)).map(card => card.id), targets: { ids: [], min: 1, max: 1 }, declarations,
      })), ...(battle.debugMode ? [{ id: 'debug-take-card', label: '调试取牌', materialCount: 0, materialIds: [], targets: { ids: [], min: 0, max: 0 } }] : [])] : [],
    };
    return result;
  },
};
export default rules;
