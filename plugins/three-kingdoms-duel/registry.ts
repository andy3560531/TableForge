import { cards } from './cards/index.ts';
import { frontierCaptain } from './heroes/frontier-captain.ts';
import { standardHeroes, kurou, paoxiao, jianxiong, hujia, jizhi, qicai, guanxing, kongcheng } from './heroes/standard.ts';
import { frontierBladeBonus, rivetedShieldAbsorb } from './skills/frontier-equipment.ts';
import { fangtianSkill, zhugeSkill, mountSkills, qilinSkill, hanbingSkill, cixiongSkill, zhangbaSkill, qinglongSkill, guanshiSkill } from './skills/standard-equipment.ts';
import { standardJudgments } from './cards/standard-delay.ts';
import { baguaJudgment } from './cards/standard-armory.ts';
import { baguaSkill, qinggangSkill, renwangSkill } from './skills/standard-armor.ts';
import type { Registry } from './model.ts';

export const registry: Registry = {
  cards,
  heroes: new Map([frontierCaptain, ...standardHeroes].map(hero => [hero.id, hero])),
  skills: new Map([frontierBladeBonus, rivetedShieldAbsorb, fangtianSkill, zhugeSkill, ...mountSkills, qilinSkill, hanbingSkill, cixiongSkill, zhangbaSkill, qinglongSkill, guanshiSkill, baguaSkill, qinggangSkill, renwangSkill, kurou, paoxiao, jianxiong, hujia, jizhi, qicai, guanxing, kongcheng].map(skill => [skill.id, skill])),
  judgments: new Map([...standardJudgments, baguaJudgment].map(rule => [rule.id, rule])),
};
