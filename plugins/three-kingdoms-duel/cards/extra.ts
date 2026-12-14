import type { CardDefinition, CardSource, JudgmentRule } from '../model.ts';
import { judgmentSuit } from './judgment-text.ts';

const source: CardSource = { packId: 'extra', packName: '军争牌包', reference: { project: 'noname', cardId: 'extra' } };

export const jiu: CardDefinition = {
  id: 'extra-jiu', label: '酒', source, displayType: 'basic', category: 'tactic',
  description: '出牌阶段限一次，你使用的下一张杀伤害+1；濒死时可对自己使用，回复1点体力。',
  targets: { relation: 'self', min: 1, max: 1 }, usage: { key: 'wine', limit: 1 },
  response: { window: 'rescue', amount: 1, canRespond: (source, target) => source.id === target.id },
  play: (_source, target) => [{ type: 'set-turn-mark', targetId: target.id, mark: 'wine' }],
};
export const tiesuo: CardDefinition = {
  id: 'extra-tiesuo', label: '铁索连环', source, category: 'tactic', counterable: true, recastable: true,
  description: '选择一至两名角色，分别横置或重置；你也可以重铸此牌。',
  targets: { relation: 'any', min: 1, max: 2 },
  play: (_source, target) => [{ type: 'toggle-link', targetId: target.id }],
};
export const huogong: CardDefinition = {
  id: 'extra-huogong', label: '火攻', source, category: 'tactic', counterable: true,
  description: '选择一名有手牌的角色，其展示一张手牌；你可以弃置一张相同花色的手牌，对其造成1点火焰伤害。',
  targets: { relation: 'any', min: 1, max: 1 },
  filterTarget: (_source, target, _state, materials) => target.hand.some(card => !materials?.includes(card.id)),
  play: (source, target) => [{ type: 'reveal-hand', sourceId: source.id, targetId: target.id }],
};
export const bingliang: CardDefinition = {
  id: 'extra-bingliang', label: '兵粮寸断', source, category: 'tactic', counterable: true, judgmentRuleId: 'extra-bingliang',
  description: '对距离为1的其他角色使用；判定结果不为梅花时，跳过其摸牌阶段。',
  targets: { relation: 'opponent', min: 1, max: 1, maxDistance: 1 },
  filterTarget: (_source, target) => !target.judgments.some(item => item.ruleId === 'extra-bingliang'),
  play: (_source, target, card) => card.materialIds.length === 1
    ? [{ type: 'move', cardId: card.materialIds[0], to: { kind: 'judgment', playerId: target.id, ruleId: 'extra-bingliang' } }] : [],
};
export const bingliangJudgment: JudgmentRule = {
  id: 'extra-bingliang', isEffective: card => card.suit !== 'club',
  describeResult: card => `判定结果：${judgmentSuit(card)}，${card.suit === 'club' ? '不跳过摸牌阶段' : '跳过摸牌阶段'}`,
  resolve: (card, targetId) => card.suit === 'club' ? [] : [{ type: 'skip-phase', targetId, phase: 'draw' }],
};
export const hualiu: CardDefinition = { id: 'extra-hualiu', label: '骅骝', source, category: 'equipment', slot: 'accessory1',
  description: '锁定技，其他角色计算与你的距离+1。', skillIds: ['extra-hualiu'] };
export const baiyin: CardDefinition = { id: 'extra-baiyin', label: '白银狮子', source, category: 'equipment', slot: 'armor',
  description: '锁定技，你受到大于1点的伤害时将伤害减至1点；当此牌离开你的装备区后，你回复1点体力。', skillIds: ['extra-baiyin'] };
export const tengjia: CardDefinition = { id: 'extra-tengjia', label: '藤甲', source, category: 'equipment', slot: 'armor',
  description: '锁定技，南蛮入侵、万箭齐发和普通杀对你无效；你受到火焰伤害时，此伤害+1。', skillIds: ['extra-tengjia'] };
export const guding: CardDefinition = { id: 'extra-guding', label: '古锭刀', source, category: 'equipment', slot: 'weapon', attackRange: 2,
  description: '攻击范围2；锁定技，你使用杀对没有手牌的目标造成的伤害+1。', skillIds: ['extra-guding'] };
export const zhuque: CardDefinition = { id: 'extra-zhuque', label: '朱雀羽扇', source, category: 'equipment', slot: 'weapon', attackRange: 4,
  description: '攻击范围4；使用普通杀时，你可以将此杀改为火杀。', skillIds: ['extra-zhuque'] };
export const muniu: CardDefinition = { id: 'extra-muniu', label: '木牛流马', source, category: 'equipment', slot: 'treasure',
  description: '出牌阶段限一次，你可以将一张手牌置于此牌下，然后可以将此牌移入其他角色的装备区；此牌下的牌可如手牌般使用或打出。', skillIds: ['extra-muniu'] };

export const extraCards = [jiu, tiesuo, huogong, bingliang, hualiu, baiyin, tengjia, guding, zhuque, muniu] as const;
