import { judgmentSuit } from './judgment-text.ts';
import type { CardDefinition, JudgmentRule } from '../model.ts';

const source = { packId: 'standard', packName: '标准牌包', reference: { project: 'noname', cardId: 'standard' } };
export const bagua: CardDefinition = {
  id: 'standard-bagua', label: '八卦阵', description: '受到杀时可进行判定，若结果为红色，视为打出闪。',
  source, category: 'equipment', slot: 'armor', skillIds: ['standard-bagua'],
};
export const qinggang: CardDefinition = {
  id: 'standard-qinggang', label: '青釭剑', description: '攻击范围 2；你使用杀时，目标防具无效。',
  source, category: 'equipment', slot: 'weapon', attackRange: 2, skillIds: ['standard-qinggang'],
};
export const baguaJudgment: JudgmentRule = {
  id: 'standard-bagua', describeResult: card => `判定结果：${judgmentSuit(card)}，${card.suit === 'heart' || card.suit === 'diamond' ? '视为打出闪' : '不能视为打出闪'}`, resolve: (card, targetId) => card.suit === 'heart' || card.suit === 'diamond'
    ? [{ type: 'cancel-attack', targetId }] : [],
};
export const renwang: CardDefinition = { id: 'standard-renwang', label: '仁王盾', description: '锁定技，黑色的杀对你无效。', source, category: 'equipment', slot: 'armor', skillIds: ['standard-renwang'] };
const mounts: CardDefinition[] = [
  ['jueying', '绝影', 'accessory1'], ['dilu', '的卢', 'accessory1'], ['zhuahuang', '爪黄飞电', 'accessory1'],
  ['chitu', '赤兔', 'accessory2'], ['dawan', '大宛', 'accessory2'], ['zixin', '紫骍', 'accessory2'],
].map(([id, label, slot]) => ({ id: `standard-${id}`, label, source, category: 'equipment' as const,
  slot: slot as 'accessory1' | 'accessory2', skillIds: [`standard-${id}`],
  description: slot === 'accessory1' ? '锁定技，其他角色计算与你的距离+1。' : '锁定技，你计算与其他角色的距离-1。' }));
export const standardArmory = [bagua, qinggang, renwang, ...mounts] as const;
