import { getCard } from './cards/index.ts';
import type { GameRules, Json } from '../../packages/protocol/index.ts';
import { describeEntry, validatePool } from './cards/pool.ts';
import { strike } from './cards/frontier-standard.ts';
import { playWindow } from './engine/frames.ts';
import { applyAction, createBattle } from './engine/game.ts';
import { availableSkills, cardOptions, usesLeft } from './engine/queries.ts';
import { waitingChoice } from './engine/schedule.ts';
import { seatOf } from './engine/zones.ts';
import type { Battle, BattleView, Card } from './model.ts';
import { getMode } from './modes/index.ts';
import { registry } from './registry.ts';

const rules: GameRules = {
  configureRoom: (modeId, options) => validatePool(getMode(modeId).pool, registry, options),
  create(players, modeId, options) {
    const mode = getMode(modeId);
    return createBattle(mode, registry, players, validatePool(mode.pool, registry, options)) as unknown as Json;
  },
  apply(state, playerId, action) {
    const battle = state as unknown as Battle;
    applyAction(battle, getMode(battle.modeId), registry, playerId, action);
    return { state, finished: battle.result !== null };
  },
  view(state, playerId) {
    const battle = state as unknown as Battle;
    const label = (card: Card | null) => card ? getCard(card.definition, registry.cards).label : null;
    const mode = getMode(battle.modeId);
    const waiting = waitingChoice(battle)?.choice;
    const attack = waiting?.attack;
    const ownChoice = waiting?.playerId === playerId ? waiting : null;
    const canPlay = playWindow(battle, playerId);
    const result: BattleView = {
      activeId: battle.activeId, turn: battle.turn, phase: battle.phase,
      canAttack: !battle.result && usesLeft(battle, registry, {
        playerId: battle.activeId, definitionId: strike.id, category: strike.category,
      }, strike.usage),
      winnerId: battle.result?.winnerIds[0] ?? null, result: battle.result,
      impact: battle.impact, impactSeq: battle.impactSeq, optionalDiscard: mode.discard.kind === 'optional-one',
      deckCount: battle.deck.length, discardCount: battle.discard.length, log: battle.log,
      pendingAttack: attack ? {
        sourceId: attack.sourceId, targetId: attack.targetId, label: attack.label, damage: attack.amount,
      } : null,
      choice: waiting ? {
        kind: ownChoice?.kind ?? 'waiting',
        own: ownChoice ? {
          id: ownChoice.id, text: ownChoice.text, canPass: ownChoice.canPass, cardIds: ownChoice.cardIds,
        } : null,
      } : null,
      seats: battle.seats.map(seat => ({
        id: seat.id, nickname: seat.nickname, hero: registry.heroes.get(seat.heroId)!.label,
        identity: (mode.identityVisible?.(seat, playerId, battle) ?? true) ? seat.identity : '未知',
        hp: seat.hp, maxHp: seat.maxHp, handCount: seat.hand.length,
        hand: seat.id === playerId ? seat.hand.map(card => {
          const definition = getCard(card.definition, registry.cards);
          const options = canPlay ? cardOptions(battle, registry, seat, definition) : null;
          const entry = mode.pool.entries.find(entry => entry.id === card.poolEntryId);
          return {
            id: card.id, label: definition.label, description: definition.description,
            source: entry ? describeEntry(entry, registry.cards).source : definition.source, category: definition.category,
            target: options?.relation ?? null,
            targets: options ? { ids: options.ids, min: options.min, max: options.max } : null,
            canUse: (options?.allowed ?? false) || (ownChoice?.cardIds.includes(card.id) ?? false),
          };
        }) : [],
        equipment: {
          weapon: label(seat.equipment.weapon), armor: label(seat.equipment.armor),
          accessory1: label(seat.equipment.accessory1), accessory2: label(seat.equipment.accessory2),
        },
      })),
      skills: canPlay ? availableSkills(battle, registry, seatOf(battle, playerId)).map(({ owner, materialCount, materialIds, targets }) => ({
        id: owner.instance.id, label: registry.skills.get(owner.instance.id)!.label,
        materialCount, materialIds, targets: { ids: targets.ids, min: targets.min, max: targets.max },
      })) : [],
    };
    return result;
  },
};
export default rules;
