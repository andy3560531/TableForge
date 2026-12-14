import type { DamageNature } from '../model.ts';

/** 属性杀保留同一个逻辑牌名，展示时再区分牌面。 */
export function cardDisplayLabel(id: string, label: string, nature?: DamageNature) {
  return id === 'standard-sha' && nature === 'fire' ? '火杀'
    : id === 'standard-sha' && nature === 'thunder' ? '雷杀' : label;
}
