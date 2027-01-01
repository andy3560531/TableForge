import type { Json } from '../../../packages/protocol/index.ts';
import type { BattleView, PublicCard } from '../model.ts';
import { attitude, isHarmfulJudgment, removalHelps } from './relations.ts';
import { benefitCounterScore } from '../identity-evidence.ts';
import { registry } from '../registry.ts';
import { cardValue, cheapest, ownCard } from './values.ts';

type OwnChoice = NonNullable<NonNullable<BattleView['choice']>['own']>;

function judgeGood(ruleId: string, card: { suit?: string; rank?: number }): boolean | null {
  switch (ruleId) {
    case 'standard-lebu': return card.suit === 'heart';
    case 'extra-bingliang': return card.suit === 'club';
    case 'standard-shandian': return !(card.suit === 'spade' && (card.rank ?? 0) >= 2 && (card.rank ?? 0) <= 9);
    case 'standard-bagua': case 'standard-tieji': return card.suit === 'heart' || card.suit === 'diamond';
    case 'standard-luoshen': return card.suit === 'spade' || card.suit === 'club';
    case 'standard-ganglie': return card.suit !== 'heart';
    case 'wind-leiji': return card.suit === 'heart' || card.suit === 'diamond';
    default: return null;
  }
}

function bestResponse(view: BattleView, playerId: string, choice: OwnChoice, forcedAttack = false): Record<string, Json> | null {
  const candidates: { cost: number; selection: Record<string, Json> }[] = choice.cardIds.map(id => ({
    cost: cardValue(ownCard(view, playerId, id), view, playerId), selection: { selection: 'card', cardId: id },
  }));
  for (const conversion of choice.conversions ?? []) {
    // 借刀等用杀响应会重新计算距离，避免把自己的武器当材料而使目标失去合法性。
    const ids = forcedAttack ? conversion.materialIds.filter(id => view.seats.find(seat => seat.id === playerId)?.hand.some(card => card.id === id)) : conversion.materialIds;
    const materials = [...ids].sort((a, b) => {
      const cost = (id: string) => {
        const card = ownCard(view, playerId, id);
        const falseDeclaration = conversion.bluff && (card?.definitionId !== conversion.definitionId ||
          (conversion.definitionId === 'standard-sha' && (card?.nature ?? 'normal') !== (conversion.nature ?? 'normal')));
        return cardValue(card, view, playerId) + (falseDeclaration ? 2 : 0);
      };
      return cost(a) - cost(b);
    }).slice(0, conversion.materialCount);
    if (materials.length !== conversion.materialCount) continue;
    candidates.push({ cost: materials.reduce((sum, id) => sum + cardValue(ownCard(view, playerId, id), view, playerId), 0),
      selection: { selection: 'conversion', skillId: conversion.skillId, materialIds: materials } });
  }
  candidates.sort((a, b) => a.cost - b.cost);
  return candidates[0]?.selection ?? null;
}

function counterUseful(view: BattleView, playerId: string, choice: OwnChoice): boolean {
  const context = choice.context;
  if (!context?.counter || !context.targetId) return false;
  const { definitionId, negated } = context.counter;
  const target = view.seats.find(seat => seat.id === context.targetId);
  if (!target) return false;
  const definition = registry.cards.get(definitionId);
  // Preserve our own chosen targets. A counter-counter restores the intended effect.
  // Global tactics are evaluated separately for every recipient.
  const ownTrick = context.sourceId === playerId;
  if (ownTrick && definition?.category === 'tactic' && !definition.targets.all) return negated;
  let relation = attitude(view, playerId, context.targetId);
  if (Math.abs(relation) < 0.3) return false;
  const massDamage = definitionId === 'standard-nanman' || definitionId === 'standard-wanjian';
  if (massDamage && target.equipmentCards?.armor?.definitionId === 'extra-tengjia') return false;
  if (ownTrick && !negated && !(massDamage && (target.hp <= 1 || (target.identity === '主公' && target.hp <= 2)))) return false;
  // Playing now flips the current chain. Help friends and deny benefits to enemies.
  if (definitionId === 'standard-wugu' && view.revealedCards?.length === 0) return false;
  const benefit = benefitCounterScore(definitionId, target, !negated);
  if (benefit !== undefined) return benefit > 0 ? relation > 0.35 : benefit < 0 && relation < -0.35;
  if (definitionId === 'standard-shandian' && target.hp > 3) return false;
  const removal = definitionId === 'standard-guohe' || definitionId === 'standard-shunshou';
  const beneficial = (definitionId === 'extra-tiesuo' && target.linked) ||
    (removal && removalHelps(target, !!context.sourceId && attitude(view, playerId, context.sourceId) > 0.25));
  if (beneficial) relation = -relation;
  // 原效果有害且目标是队友时抵消；如果已被无懈则按相反方向恢复。
  return negated ? relation < -0.35 : relation > 0.35;
}

function triggerUseful(view: BattleView, playerId: string, choice: OwnChoice): boolean {
  const context = choice.context;
  if (context?.kind === 'ask-assist') return true;
  if (context?.kind === 'assist-judgment-offer') return !!context.targetId && attitude(view, playerId, context.targetId) > 0.3;
  const skill = context?.skillId ?? '';
  if (['standard-jianxiong', 'standard-jizhi', 'standard-guanxing', 'standard-yingzi', 'standard-tiandu', 'standard-yiji',
    'standard-luoshen', 'standard-biyue', 'standard-lianying', 'standard-xiaoji', 'standard-keji', 'standard-bagua', 'wind-jushou', 'wind-buqu'].includes(skill)) return true;
  if (skill === 'standard-luoyi') return view.seats.find(seat => seat.id === playerId)!.hand.some(card => card.category === 'attack' || card.definitionId === 'standard-juedou');
  if (skill === 'standard-fankui' || skill === 'standard-ganglie') return !!context?.sourceId && attitude(view, playerId, context.sourceId) < -0.2;
  if (['standard-tieji', 'standard-cixiong', 'standard-qilin', 'standard-qinglong', 'standard-guanshi', 'extra-zhuque', 'wind-liegong'].includes(skill)) {
    return !!context?.targetId && attitude(view, playerId, context.targetId) < -0.2;
  }
  if (skill === 'standard-hanbing') {
    const target = view.seats.find(seat => seat.id === context?.targetId);
    return !!target && attitude(view, playerId, target.id) < -0.2 && target.hp > 1 && target.handCount >= 2;
  }
  return false;
}

/** 响应、救援、判定改判和选牌均根据当前玩家可见的信息作决定。 */
export function chooseChoice(view: BattleView, playerId: string, choice: OwnChoice): Json {
  const kind = view.choice!.kind;
  const context = choice.context;
  const target = context?.targetId ?? choice.targetId;
  const relation = target ? attitude(view, playerId, target) : 0;
  const base = { type: 'choose', turn: view.turn, choiceId: choice.id };
  const pass = () => ({ ...base, selection: 'pass' });
  const selectCard = (cardId: string) => ({ ...base, selection: 'card', cardId });
  if (kind === 'trigger') return { ...base, selection: triggerUseful(view, playerId, choice) ? 'accept' : 'pass' };
  if (kind === 'arrange-deck') {
    // 先满足自己依次将要进行的判定，再把有用牌留给自己摸取。
    const pool = [...(view.arrangeDeckCards ?? [])];
    const own = view.seats.find(seat => seat.id === playerId)!;
    const top: string[] = [];
    for (const judgment of own.judgmentCards ?? []) {
      const good = pool.findIndex(card => judgeGood(judgment.definitionId, card) === true);
      const index = good < 0 ? 0 : good;
      if (pool[index]) top.push(pool.splice(index, 1)[0].id);
    }
    pool.sort((a, b) => cardValue(b, view, playerId) - cardValue(a, view, playerId));
    const draw = pool.splice(0, 2).map(card => card.id);
    return { ...base, selection: 'arrange-deck', topIds: [...top, ...draw], bottomIds: pool.map(card => card.id) };
  }
  if (kind === 'distribute-private') return { ...base, selection: 'distribution', assignments: choice.cardIds.map(cardId => ({ cardId, playerId })) };
  if (kind === 'select-players') {
    if (context?.kind === 'transfer-equipment') return pass();
    if (context?.skillId === 'wind-shensu') {
      const me = view.seats.find(seat => seat.id === playerId)!;
      const dangerousJudgment = me.judgmentCards?.some(card => ['standard-lebu', 'extra-bingliang', 'standard-shandian'].includes(card.definitionId));
      if (context.phase === 'judge' && me.handCount <= 2 && !dangerousJudgment) return pass();
      if (context.phase === 'discard' && me.handCount <= Math.max(0, me.hp) && !me.faceDown) return pass();
    }
    const ids = [...(choice.playerIds ?? [])].sort((a, b) => attitude(view, playerId, a) - attitude(view, playerId, b))
      .filter(id => attitude(view, playerId, id) < -0.25).slice(0, choice.max ?? 1);
    if (ids.length < (choice.min ?? 1)) return choice.canPass ? pass() : { ...base, selection: 'players', playerIds: (choice.playerIds ?? []).slice(0, choice.min ?? 1) };
    return { ...base, selection: 'players', playerIds: ids };
  }
  if (kind === 'select-card-target') {
    if (context?.skillId === 'wind-shensu') {
      const me = view.seats.find(seat => seat.id === playerId)!;
      if (me.handCount >= 4 && me.hand.some(card => card.category !== 'equipment')) return pass();
    }
    const pairs = Object.entries(choice.cardTargets ?? {}).flatMap(([cardId, ids]) => ids.map(id => ({ cardId, id,
      score: -attitude(view, playerId, id) * 3 - cardValue(ownCard(view, playerId, cardId), view, playerId) * 0.25 })));
    pairs.sort((a, b) => b.score - a.score);
    return pairs[0] && pairs[0].score > 0.3 ? { ...base, selection: 'card-target', cardId: pairs[0].cardId, playerId: pairs[0].id } : pass();
  }
  if (kind === 'discard') {
    if (context?.kind === 'hook-card' && context.judgment) {
      const judgment = context.judgment;
      const current = judgeGood(judgment.ruleId, judgment.card);
      const desired = attitude(view, playerId, judgment.targetId) > 0.25;
      if (current === null || current === desired) return pass();
      const candidate = cheapest(view, playerId, choice.cardIds).find(id => {
        const card = ownCard(view, playerId, id);
        return !!card && judgeGood(judgment.ruleId, card) === desired && cardValue(card, view, playerId) < 5.5;
      });
      return candidate ? { ...base, selection: 'cards', cardIds: [candidate] } : pass();
    }
    const ids = cheapest(view, playerId, choice.cardIds).slice(0, choice.count ?? 1);
    if (ids.length < (choice.count ?? 1)) return pass();
    const cost = ids.reduce((sum, id) => sum + cardValue(ownCard(view, playerId, id), view, playerId), 0);
    const own = view.seats.find(seat => seat.id === playerId)!;
    if (choice.canPass && context?.kind === 'discard-for-damage' && (relation >= -0.2 || cost > (view.seats.find(seat => seat.id === target)?.hp === 1 ? 9 : 5))) return pass();
    if (choice.canPass && context?.kind === 'discard-or-damage' && own.hp > 2 && cost > 6) return pass();
    if (choice.canPass && context?.kind === 'discard-or-draw' && (attitude(view, playerId, context.sourceId ?? '') > 0 || cost > 3.6)) return pass();
    return { ...base, selection: 'cards', cardIds: ids };
  }
  if (kind === 'shared-card') {
    const cards = [...(view.sharedCards ?? [])].filter(card => card.optionId);
    cards.sort((a, b) => cardValue(b as PublicCard, view, playerId) - cardValue(a as PublicCard, view, playerId));
    return selectCard(cards[0]?.optionId ?? choice.options?.[0]?.id ?? choice.cardIds[0]);
  }
  if (kind === 'zone-card') {
    const cards = [...(view.zoneCards ?? [])];
    if (context?.kind === 'public-pile-card') {
      const ranks = cards.map(item => item.card?.rank);
      const duplicate = cards.find(item => ranks.filter(rank => rank === item.card?.rank).length > 1);
      return selectCard(duplicate?.optionId ?? cards[0]?.optionId ?? choice.cardIds[0]);
    }
    const friendly = relation > 0.25;
    cards.sort((a, b) => {
      const value = (item: typeof a) => item.zone === 'judgment' ? (friendly && isHarmfulJudgment(item.card?.definitionId) ? 10 : -5)
        : item.zone === 'equipment' ? (friendly ? -2 : 4 + cardValue(item.card, view, playerId) * 0.2) : 3;
      return value(b) - value(a);
    });
    return selectCard(cards[0]?.optionId ?? choice.options?.[0]?.id ?? choice.cardIds[0]);
  }
  if (kind === 'select-player') {
    const options = choice.options ?? [];
    if (context?.kind === 'bluff-question' && context.declaredCard) {
      const me = view.seats.find(seat => seat.id === playerId);
      const hostile = attitude(view, playerId, context.declaredCard.sourceId) < -0.25;
      const threatening = context.declaredCard.targetIds.some(id => attitude(view, playerId, id) > 0.25) ||
        ['standard-wuzhong', 'standard-tao', 'standard-wuxie'].includes(context.declaredCard.definitionId);
      return selectCard(hostile && threatening && (me?.hp ?? 0) > 1 ? 'challenge' : 'trust');
    }
    if (context?.skillId === 'wind-tianxiang' && target) {
      const wanted = attitude(view, playerId, target) > 0 ? 'tianxiang-damage' : 'tianxiang-lose-hp';
      return selectCard(options.find(option => option.id === wanted)?.id ?? options[0]?.id ?? choice.cardIds[0]);
    }
    const ids = context?.optionPlayers;
    const best = ids ? [...options].sort((a, b) => attitude(view, playerId, ids[a.id]) - attitude(view, playerId, ids[b.id]))[0] : options[0];
    return selectCard(best?.id ?? choice.cardIds[0]);
  }
  if (context?.kind === 'hook-card' && context.judgment) {
    const judgment = context.judgment;
    const current = judgeGood(judgment.ruleId, judgment.card);
    const desired = attitude(view, playerId, judgment.targetId) > 0.25;
    if (current === null || current === desired) return pass();
    const candidate = cheapest(view, playerId, choice.cardIds).find(id => {
      const card = ownCard(view, playerId, id);
      return !!card && judgeGood(judgment.ruleId, card) === desired && cardValue(card, view, playerId) < 5.5;
    });
    return candidate ? selectCard(candidate) : pass();
  }
  if (context?.kind === 'reveal-hand') {
    const id = cheapest(view, playerId, choice.cardIds)[0];
    return selectCard(id);
  }
  if (kind === 'rescue' && relation <= 0.3) return pass();
  if (context?.kind === 'counter' && !counterUseful(view, playerId, choice)) return pass();
  if (context?.kind === 'assist-response' && relation <= 0.3) return pass();
  if ((context?.kind === 'fire-attack-cost' || context?.kind === 'followup-attack') && relation >= -0.2) return pass();
  if (context?.kind === 'force-attack' && relation > 0.3 && attitude(view, playerId, context.sourceId ?? '') > -0.3) return pass();
  const response = bestResponse(view, playerId, choice, kind === 'forced-attack');
  if (response) return { ...base, ...response };
  return choice.canPass ? pass() : selectCard(choice.options?.[0]?.id ?? choice.cardIds[0]);
}
