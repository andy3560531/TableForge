import { judgmentRank, judgmentSuit } from './judgment-text.ts';
import type { CardDefinition, Effect, JudgmentRule, ReadonlyBattle } from '../model.ts';

const source = { packId: 'standard', packName: '标准牌包', reference: { project: 'noname', cardId: 'standard' } };
const lebuId = 'standard-lebu';
const lightningId = 'standard-shandian';

function passLightning(targetId: string, cardId: string, battle: ReadonlyBattle): readonly Effect[] {
  const start = battle.seats.findIndex(seat => seat.id === targetId);
  for (let step = 1; step < battle.seats.length; step++) {
    const next = battle.seats[(start + step) % battle.seats.length];
    if (!next.eliminated && !next.judgments.some(entry => entry.ruleId === lightningId)) {
      return [{ type: 'move', cardId, to: { kind: 'judgment', playerId: next.id, ruleId: lightningId } }];
    }
  }
  return [{ type: 'move', cardId, to: { kind: 'discard' } }];
}

export const lebu: CardDefinition = {
  id: lebuId, label: '乐不思蜀', source, category: 'tactic', counterable: true, judgmentRuleId: lebuId,
  description: '对一名其他角色使用；若判定不为红桃，跳过其出牌阶段。',
  targets: { relation: 'opponent', min: 1, max: 1 },
  filterTarget: (_, target) => !target.judgments.some(entry => entry.ruleId === lebuId),
  play: (_, target, card) => card.materialIds.length === 1
    ? [{ type: 'move', cardId: card.materialIds[0], to: { kind: 'judgment', playerId: target.id, ruleId: lebuId } }] : [],
};

export const shandian: CardDefinition = {
  id: lightningId, label: '闪电', source, category: 'tactic', counterable: true, judgmentRuleId: lightningId,
  description: '对自己使用；黑桃 2–9 判定造成 3 点雷电伤害，否则传给下家。',
  targets: { relation: 'self', min: 1, max: 1 },
  filterTarget: (_, target) => !target.judgments.some(entry => entry.ruleId === lightningId),
  play: (_, target, card) => card.materialIds.length === 1
    ? [{ type: 'move', cardId: card.materialIds[0], to: { kind: 'judgment', playerId: target.id, ruleId: lightningId } }] : [],
};

const lebuEffective = (card: { suit?: string }) => card.suit !== 'heart';
const lightningEffective = (card: { suit?: string; rank?: number }) => card.suit === 'spade' && card.rank !== undefined && card.rank >= 2 && card.rank <= 9;

export const standardJudgments: JudgmentRule[] = [
  { id: lebuId, isEffective: lebuEffective, describeResult: card => `判定结果：${judgmentSuit(card)}，${lebuEffective(card) ? '跳过出牌阶段' : '不跳过出牌阶段'}`, resolve: (card, targetId) => lebuEffective(card) ? [{ type: 'skip-phase', targetId, phase: 'play' }] : [] },
  { id: lightningId,
    isEffective: lightningEffective,
    describeResult: card => `判定结果：${judgmentSuit(card)}${judgmentRank(card)}，${lightningEffective(card) ? '结算3点雷电伤害' : '不造成雷电伤害'}`,
    resolve: (card, targetId, battle, delayedCardId) => lightningEffective(card)
      ? [{ type: 'damage', targetId, amount: 3, label: '闪电', nature: 'thunder' }]
      : delayedCardId ? passLightning(targetId, delayedCardId, battle) : [],
    onCounter: (targetId, cardId, battle) => passLightning(targetId, cardId, battle),
  },
];
export const standardDelayCards = [lebu, shandian] as const;
