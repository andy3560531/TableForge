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
const baguaIsRed = (card: { suit?: string }) => card.suit === 'heart' || card.suit === 'diamond';
export const baguaJudgment: JudgmentRule = {
  id: 'standard-bagua', responseSuccess: baguaIsRed,
  describeResult: card => `判定结果：${judgmentSuit(card)}，${baguaIsRed(card) ? '视为打出闪' : '不能视为打出闪'}`,
  resolve: (card, targetId) => baguaIsRed(card) ? [{ type: 'cancel-attack', targetId, reason: 'dodge' }] : [],
};
export const renwang: CardDefinition = { id: 'standard-renwang', label: '仁王盾', description: '锁定技，黑色的杀对你无效。', source, category: 'equipment', slot: 'armor', skillIds: ['standard-renwang'] };
export const qilin: CardDefinition = { id: 'standard-qilin', label: '麒麟弓', description: '攻击范围 5；当你使用杀对目标造成伤害后，可弃置其一张坐骑。', source, category: 'equipment', slot: 'weapon', attackRange: 5, skillIds: ['standard-qilin'] };
export const hanbing: CardDefinition = { id: 'standard-hanbing', label: '寒冰剑', description: '攻击范围 2；杀造成伤害时，可防止此伤害并依次弃置目标两张手牌或装备牌。', source, category: 'equipment', slot: 'weapon', attackRange: 2, skillIds: ['standard-hanbing'] };
export const cixiong: CardDefinition = { id: 'standard-cixiong', label: '雌雄双股剑', description: '攻击范围 2；使用杀指定异性目标后，可令其弃置一张手牌，否则你摸一张牌。', source, category: 'equipment', slot: 'weapon', attackRange: 2, skillIds: ['standard-cixiong'] };
export const zhangba: CardDefinition = { id: 'standard-zhangba', label: '丈八蛇矛', description: '攻击范围 3；你可以将两张手牌当杀使用或打出。', source, category: 'equipment', slot: 'weapon', attackRange: 3, skillIds: ['standard-zhangba'] };
export const qinglong: CardDefinition = { id: 'standard-qinglong', label: '青龙偃月刀', description: '攻击范围 3；你使用的杀被闪抵消后，可以对该角色再使用一张杀。', source, category: 'equipment', slot: 'weapon', attackRange: 3, skillIds: ['standard-qinglong'] };
export const guanshi: CardDefinition = { id: 'standard-guanshi', label: '贯石斧', description: '攻击范围 3；你使用的杀被闪抵消后，可以弃置两张牌，令此杀仍然造成伤害。', source, category: 'equipment', slot: 'weapon', attackRange: 3, skillIds: ['standard-guanshi'] };
const mounts: CardDefinition[] = [
  ['jueying', '绝影', 'accessory1'], ['dilu', '的卢', 'accessory1'], ['zhuahuang', '爪黄飞电', 'accessory1'],
  ['chitu', '赤兔', 'accessory2'], ['dawan', '大宛', 'accessory2'], ['zixin', '紫骍', 'accessory2'],
].map(([id, label, slot]) => ({ id: `standard-${id}`, label, source, category: 'equipment' as const,
  slot: slot as 'accessory1' | 'accessory2', skillIds: [`standard-${id}`],
  description: slot === 'accessory1' ? '锁定技，其他角色计算与你的距离+1。' : '锁定技，你计算与其他角色的距离-1。' }));
export const standardArmory = [bagua, qinggang, renwang, qilin, hanbing, cixiong, zhangba, qinglong, guanshi, ...mounts] as const;
