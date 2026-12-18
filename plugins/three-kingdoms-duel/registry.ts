import { cards } from './cards/index.ts';
import { frontierCaptain } from './heroes/frontier-captain.ts';
import { standardHeroes, kurou, paoxiao, jianxiong, hujia, jizhi, qicai, guanxing, kongcheng, rende, jijiang, wusheng, yingzi, fanjian, longdan, mashu, tieji, tiejiJudgment, fankui, guicai, ganglie, ganglieJudgment, luoyi, tuxi, tiandu, yiji, luoshen, luoshenJudgment, qingguo, zhiheng, jiuyuan, keji, qixi, guose, liuli, qingnang, jijiu, wushuang, lijian, biyue, qianxun, lianying, xiaoji, jieyin } from './heroes/standard.ts';
import { windHeroes, windSkills, windJudgments } from './heroes/wind.ts';
import { frontierBladeBonus, rivetedShieldAbsorb } from './skills/frontier-equipment.ts';
import { fangtianSkill, zhugeSkill, mountSkills, qilinSkill, hanbingSkill, cixiongSkill, zhangbaSkill, qinglongSkill, guanshiSkill } from './skills/standard-equipment.ts';
import { standardJudgments } from './cards/standard-delay.ts';
import { baguaJudgment } from './cards/standard-armory.ts';
import { baguaSkill, qinggangSkill, renwangSkill } from './skills/standard-armor.ts';
import { extraEquipmentSkills } from './skills/extra-equipment.ts';
import { bingliangJudgment } from './cards/extra.ts';
import type { Registry } from './model.ts';

export const registry: Registry = {
  cards,
  heroes: new Map([frontierCaptain, ...standardHeroes, ...windHeroes].map(hero => [hero.id, hero])),
  skills: new Map([frontierBladeBonus, rivetedShieldAbsorb, fangtianSkill, zhugeSkill, ...mountSkills, qilinSkill, hanbingSkill, cixiongSkill, zhangbaSkill, qinglongSkill, guanshiSkill, baguaSkill, qinggangSkill, renwangSkill, ...extraEquipmentSkills, ...windSkills, kurou, paoxiao, jianxiong, hujia, jizhi, qicai, guanxing, kongcheng, rende, jijiang, wusheng, yingzi, fanjian, longdan, mashu, tieji, fankui, guicai, ganglie, luoyi, tuxi, tiandu, yiji, luoshen, qingguo, zhiheng, jiuyuan, keji, qixi, guose, liuli, qingnang, jijiu, wushuang, lijian, biyue, qianxun, lianying, xiaoji, jieyin].map(skill => [skill.id, skill])),
  judgments: new Map([...standardJudgments, baguaJudgment, bingliangJudgment, tiejiJudgment, ganglieJudgment, luoshenJudgment, ...windJudgments].map(rule => [rule.id, rule])),
};
