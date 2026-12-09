import assert from 'node:assert/strict';
import test from 'node:test';
import { registry } from '../plugins/three-kingdoms-duel/registry.ts';

test('武将详情提供技能说明与准确的技能类型', () => {
  for (const hero of registry.heroes.values()) {
    for (const id of hero.defaultSkillIds ?? []) {
      const skill = registry.skills.get(id);
      assert.ok(skill?.description, `${hero.label}的技能${id}缺少说明`);
    }
  }
  assert.deepEqual(registry.skills.get('standard-paoxiao')?.types, ['锁定技']);
  assert.deepEqual(registry.skills.get('standard-hujia')?.types, ['主公技']);
  assert.equal(registry.skills.get('standard-jianxiong')?.types, undefined);
  assert.equal(registry.skills.get('standard-kurou')?.types, undefined);
});