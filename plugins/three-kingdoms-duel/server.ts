import type { GameRules, Json } from '../../packages/protocol/index.ts';
import { getCard } from './cards/index.ts';
import { draw, validatePool } from './cards/pool.ts';
import { frontierCaptain } from './heroes/frontier-captain.ts';
import { getMode } from './modes/index.ts';
import { log } from './model.ts';
import type { Battle, BattleView, Card, CardDefinition, Seat, SkillDefinition } from './model.ts';
import { armedAttack, settleAttack } from './resolution.ts';

const heroes = new Map([[frontierCaptain.id as string, frontierCaptain.label] as const]);
const skills = new Map<string, SkillDefinition>();

function canUse(battle: Battle, seat: Seat, definition: CardDefinition): boolean {
  if (battle.winnerId) return false;
  if (battle.pendingAttack) {
    return battle.pendingAttack.effect.targetId === seat.id && definition.category === 'response';
  }
  if (battle.activeId !== seat.id || definition.category === 'response') return false;
  if (definition.category === 'equipment') return true;
  return (definition.category !== 'attack' || battle.attacksUsed < 1)
    && (definition.canUse?.(seat) ?? true);
}

function findHand(seat: Seat, cardId: Json | undefined) {
  const index = seat.hand.findIndex(card => card.id === cardId);
  if (index < 0) throw new Error('只能使用自己的手牌');
  return { index, card: seat.hand[index] };
}

function respond(battle: Battle, actor: Seat, action: Record<string, Json>) {
  const attack = battle.pendingAttack!;
  if (attack.effect.targetId !== actor.id) throw new Error('等待被攻击者响应');
  let reduction = 0;
  if (action.type === 'respond-card') {
    const { index, card } = findHand(actor, action.cardId);
    const definition = getCard(card.definition);
    if (definition.category !== 'response') throw new Error('请选择响应牌');
    battle.discard.push(...actor.hand.splice(index, 1));
    reduction = definition.reduction;
    log(battle, `${actor.nickname} 打出「${definition.label}」。`);
  } else if (action.type !== 'pass-response') {
    throw new Error('请先完成攻击响应');
  }
  battle.pendingAttack = null;
  settleAttack(battle, attack, reduction, skills);
}

function playCard(battle: Battle, actor: Seat, action: Record<string, Json>) {
  const { index, card } = findHand(actor, action.cardId);
  const definition = getCard(card.definition);
  if (!canUse(battle, actor, definition) || definition.category === 'response') {
    throw new Error('当前无法使用这张牌');
  }
  const target = battle.seats.find(seat => seat.id === action.targetId);
  const targetIsOpponent = definition.category === 'attack';
  if (!target || target.hp <= 0 || (target.id !== actor.id) !== targetIsOpponent) {
    throw new Error('目标无效');
  }
  actor.hand.splice(index, 1);
  if (definition.category === 'equipment') {
    const previous = actor.equipment[definition.slot];
    if (previous) battle.discard.push(previous);
    actor.equipment[definition.slot] = card;
    log(battle, `${actor.nickname} 装备「${definition.label}」。`);
    return;
  }
  battle.discard.push(card);
  if (definition.category === 'attack') {
    battle.attacksUsed++;
    const [effect] = definition.play(actor, target);
    const attack = { effect: armedAttack(effect, actor), label: definition.label };
    if (battle.responsesEnabled) {
      battle.pendingAttack = attack;
      log(battle, `${actor.nickname} 发起「${definition.label}」，等待 ${target.nickname} 响应。`);
    } else {
      settleAttack(battle, attack, 0, skills);
    }
    return;
  }
  for (const effect of definition.play(actor, target)) {
    if (effect.type === 'heal') {
      const gain = Math.min(effect.amount, target.maxHp - target.hp);
      target.hp += gain;
      log(battle, `${actor.nickname} 使用「${definition.label}」，回复 ${gain} 点体力。`);
    } else {
      const before = target.hand.length;
      draw(battle, target, effect.amount);
      log(battle, `${actor.nickname} 使用「${definition.label}」，摸 ${target.hand.length - before} 张牌。`);
    }
  }
}

const rules: GameRules = {
  configureRoom: (modeId, options) => validatePool(getMode(modeId).pool, options),
  create(players, modeId, options) {
    const mode = getMode(modeId);
    return mode.create(players, validatePool(mode.pool, options)) as unknown as Json;
  },
  apply(state, playerId, action) {
    const battle = state as unknown as Battle;
    if (battle.winnerId) throw new Error('本局已结束');
    if (!action || typeof action !== 'object' || Array.isArray(action) || action.turn !== battle.turn) {
      throw new Error('回合已变化，请重试');
    }
    const actor = battle.seats.find(seat => seat.id === playerId);
    if (!actor) throw new Error('你不在本局中');
    const mode = getMode(battle.modeId);
    if (battle.pendingAttack) {
      respond(battle, actor, action);
    } else {
      if (battle.activeId !== playerId) throw new Error('还没轮到你');
      if (action.type === 'play-card') {
        playCard(battle, actor, action);
      } else if (action.type === 'end-turn' || action.type === 'discard-card') {
        if (action.type === 'discard-card') {
          const { index, card } = findHand(actor, action.cardId);
          battle.discard.push(...actor.hand.splice(index, 1));
          log(battle, `${actor.nickname} 弃置「${getCard(card.definition).label}」。`);
        }
        mode.nextTurn(battle);
      } else {
        throw new Error('未知的游戏操作');
      }
    }
    battle.winnerId = mode.winner(battle);
    if (battle.winnerId) log(battle, battle.seats.find(seat => seat.id === battle.winnerId)!.nickname + ' 获胜。');
    return { state: battle as unknown as Json, finished: !!battle.winnerId };
  },
  view(state, playerId) {
    const battle = state as unknown as Battle;
    const label = (card: Card | null) => card ? getCard(card.definition).label : null;
    const pending = battle.pendingAttack;
    const result: BattleView = {
      activeId: battle.activeId, turn: battle.turn, canAttack: battle.attacksUsed < 1,
      winnerId: battle.winnerId, impact: battle.impact, deckCount: battle.deck.length, discardCount: battle.discard.length, log: battle.log,
      pendingAttack: pending ? {
        sourceId: pending.effect.sourceId, targetId: pending.effect.targetId,
        label: pending.label, damage: pending.effect.amount,
      } : null,
      seats: battle.seats.map(seat => ({
        id: seat.id, nickname: seat.nickname, hero: heroes.get(seat.heroId)!, identity: seat.identity,
        hp: seat.hp, maxHp: seat.maxHp, handCount: seat.hand.length,
        hand: seat.id === playerId ? seat.hand.map(card => {
          const definition = getCard(card.definition);
          const target = definition.category === 'response' ? null
            : definition.category === 'equipment' ? 'self' : definition.target;
          return {
            id: card.id, label: definition.label, description: definition.description,
            source: definition.source, category: definition.category, target, canUse: canUse(battle, seat, definition),
          };
        }) : [],
        equipment: {
          weapon: label(seat.equipment.weapon), armor: label(seat.equipment.armor),
          accessory1: label(seat.equipment.accessory1), accessory2: label(seat.equipment.accessory2),
        },
      })),
    };
    return result;
  },
};
export default rules;
