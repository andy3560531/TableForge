import { getCard } from '../cards/index.ts';
import { log } from '../model.ts';
import type { Battle, EventFrame, ModeDefinition, Registry } from '../model.ts';
import { ask, enqueueEvents, record } from './frames.ts';
import { responseCards } from './queries.ts';
import { sameSkill, seatOrder } from './skills.ts';
import { draw, moveCard, refillDeck, seatOf } from './zones.ts';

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
    case 'use-card': {
      const source = seatOf(battle, event.sourceId);
      const definition = getCard(event.card.definitionId, registry.cards);
      log(battle, `${source.nickname} 使用「${definition.label}」。`);
      record(battle, { type: 'played', eventId: id, ids: [source.id, ...event.targetIds], cardIds: event.card.materialIds });
      const first = definition.category === 'attack' || definition.category === 'tactic'
        ? definition.onUse?.(source, event.card, battle) ?? [] : [];
      enqueueEvents(battle, [
        ...first,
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
        enqueueEvents(battle, definition.play?.(source, target!, event.card) ?? [], id);
      }
      break;
    }
    case 'attack': {
      if (target!.eliminated) break;
      const damage = { ...event, type: 'damage' } as const;
      if (!battle.responseWindows.includes('attack') || damage.amount <= 0) {
        enqueueEvents(battle, [damage], id);
        break;
      }
      ask(battle, {
        eventId: id, playerId: target!.id, kind: 'respond', text: '请响应攻击，或放弃响应',
        cardIds: responseCards(registry, target!, 'attack'), canPass: true, attack: damage,
      }, { kind: 'attack', damage });
      break;
    }
    case 'respond': {
      const label = getCard(event.definitionId, registry.cards).label;
      log(battle, `${seatOf(battle, event.playerId).nickname} 打出「${label}」。`);
      record(battle, { type: 'responded', eventId: id, ids: [event.playerId], cardIds: [event.cardId] });
      break;
    }
    case 'damage':
    case 'lose-hp': {
      if (target!.eliminated) break;
      const lost = Math.min(target!.hp, Math.max(0, event.amount));
      target!.hp -= lost;
      if (event.type === 'damage') {
        battle.impact = {
          turn: battle.turn, sourceId: event.sourceId, targetId: event.targetId, label: event.label, amount: lost,
        };
        battle.impactSeq = battle.nextId++;
        log(battle, `「${event.label}」结算，${target!.nickname} 失去 ${lost} 点体力。`);
      }
      record(battle, { type: 'hp-lost', eventId: id, ids: [target!.id], amount: lost });
      if (lost && target!.hp === 0) enqueueEvents(battle, [{ type: 'dying', targetId: target!.id }], id);
      break;
    }
    case 'heal': {
      if (target!.eliminated) break;
      const gain = Math.min(Math.max(0, event.amount), target!.maxHp - target!.hp);
      target!.hp += gain;
      if (event.label) log(battle, `${target!.nickname} 使用「${event.label}」，回复 ${gain} 点体力。`);
      record(battle, { type: 'hp-gained', eventId: id, ids: [target!.id], amount: gain });
      break;
    }
    case 'draw': {
      if (target!.eliminated) break;
      const ids = draw(battle, target!.id, event.amount);
      if (event.label) log(battle, `${target!.nickname} 使用「${event.label}」，摸 ${ids.length} 张牌。`);
      record(battle, { type: 'drew', eventId: id, ids: [target!.id], amount: ids.length, cardIds: ids, visibleTo: target!.id });
      break;
    }
    case 'move': {
      if (event.to.kind === 'judgment' && !registry.judgments.has(event.to.ruleId)) throw new Error('未注册的判定规则');
      const card = moveCard(battle, event.cardId, event.to);
      const label = getCard(card.definition, registry.cards).label;
      if (event.reason === 'discard') log(battle, `弃置「${label}」。`);
      if (event.reason === 'equipment-spent') log(battle, `「${label}」抵挡伤害后弃置。`);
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
      log(battle, `${target!.nickname} 装备「${definition.label}」。`);
      record(battle, { type: 'equipped', eventId: id, ids: [target!.id], cardIds: [card.id, ...(previous ? [previous.id] : [])] });
      break;
    }
    case 'discard-excess': {
      if (mode.discard.kind !== 'hand-limit' || target!.eliminated) break;
      if (target!.hand.length > Math.max(0, mode.discard.limit(target!, battle))) {
        ask(battle, {
          eventId: id, playerId: target!.id, kind: 'discard', text: '请选择一张手牌弃置',
          cardIds: target!.hand.map(card => card.id), canPass: false,
        }, { kind: 'discard', targetId: target!.id });
      }
      break;
    }
    case 'dying': {
      if (target!.hp > 0 || target!.eliminated) break;
      const responders = battle.responseWindows.includes('rescue')
        ? seatOrder(battle, target!.id).filter(seat => !seat.eliminated).map(seat => seat.id) : [];
      battle.frames.push({ kind: 'rescue', eventId: id, targetId: target!.id, responders });
      break;
    }
    case 'death': {
      if (target!.hp > 0 || target!.eliminated) break;
      target!.eliminated = true;
      log(battle, `${target!.nickname} 退场。`);
      enqueueEvents(battle, [
        ...target!.hand, ...Object.values(target!.equipment).filter(card => card !== null),
        ...target!.judgments.map(entry => entry.card),
      ].map(card => ({ type: 'move', cardId: card.id, to: { kind: 'discard' } })), id);
      break;
    }
    case 'add-skill': {
      if (!registry.skills.has(event.skill.id)) throw new Error('未注册的技能：' + event.skill.id);
      const index = target!.skills.findIndex(skill => sameSkill(skill, event.skill));
      if (index < 0) target!.skills.push(event.skill);
      else target!.skills[index] = event.skill;
      break;
    }
    case 'remove-skill':
      target!.skills = target!.skills.filter(skill => !sameSkill(skill, event.skill));
      break;
    case 'skip-phase':
      battle.skipPhases.push({ playerId: event.targetId, phase: event.phase });
      break;
    case 'judge': {
      const rule = registry.judgments.get(event.ruleId);
      if (!rule) throw new Error('未注册的判定规则：' + event.ruleId);
      const cards: string[] = [];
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
        log(battle, `${target!.nickname} 的判定翻出「${getCard(revealed.definition, registry.cards).label}」。`);
        record(battle, { type: 'judgment-revealed', eventId: id, ids: [target!.id], cardIds: [revealed.id] });
      }
      battle.frames.push({ kind: 'cleanup', cardIds: cards, eventId: id });
      if (revealed) enqueueEvents(battle, [{ type: 'judged', targetId: target!.id, ruleId: event.ruleId, card: revealed }], id);
      break;
    }
    case 'judged': {
      const rule = registry.judgments.get(event.ruleId)!;
      enqueueEvents(battle, rule.resolve(event.card, event.targetId, battle), id);
      break;
    }
    case 'use-skill': {
      const skill = registry.skills.get(event.owner.instance.id)!;
      record(battle, { type: 'skill-used', eventId: id, ids: [event.owner.ownerId, ...event.targetIds] });
      if (event.asCard) {
        enqueueEvents(battle, [{
          type: 'use-card', sourceId: event.owner.ownerId, targetIds: event.targetIds,
          card: { definitionId: event.asCard, materialIds: event.materialIds, skillId: skill.id },
        }], id);
      } else if (skill.active && 'use' in skill.active) {
        enqueueEvents(battle, skill.active.use(event.owner, event.targetIds, event.materialIds, battle), id);
      }
      break;
    }
  }
}
