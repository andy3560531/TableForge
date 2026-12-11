import type { Json } from '../../packages/protocol/index.ts';
import type { CardPoolOptions, CardPoolRules, ModeDefinition, Registry } from './model.ts';
import { defaultPool, validatePool } from './cards/pool.ts';
import { standardPool } from './cards/standard-pool.ts';
import { examplePool } from './cards/example-pool.ts';
import { standardHeroes } from './heroes/standard.ts';
import { frontierCaptain } from './heroes/frontier-captain.ts';

/** 内容包属于游戏插件，可以被多个游戏模式组合使用。 */
export const cardPacks = [
  { id: 'standard', label: '标准手牌包', entries: standardPool.entries },
  { id: 'example', label: '示例手牌包', entries: examplePool.entries },
] as const;
export const heroPacks = [
  { id: 'standard', label: '标准武将包', heroIds: standardHeroes.map(hero => hero.id) },
  { id: 'example', label: '示例武将包', heroIds: [frontierCaptain.id] },
] as const;

function selectedIds(value: Json | undefined, available: readonly { id: string }[], fallback: readonly string[], kind: string): string[] {
  if (value === undefined) return [...fallback];
  if (!Array.isArray(value) || !value.length || value.some(id => typeof id !== 'string') || new Set(value).size !== value.length ||
      value.some(id => !available.some(pack => pack.id === id))) throw new Error(`请选择有效的${kind}，且不能重复`);
  return value as string[];
}

export function cardPoolForPacks(mode: ModeDefinition, ids: readonly string[]): CardPoolRules {
  const entries = ids.flatMap(id => {
    const pack = cardPacks.find(item => item.id === id);
    if (!pack) throw new Error('未知手牌包：' + id);
    return [...pack.entries];
  });
  if (new Set(entries.map(entry => entry.id)).size !== entries.length) throw new Error('手牌包包含重复的牌池条目');
  const total = entries.reduce((sum, entry) => sum + entry.defaultCount, 0);
  return { ...mode.pool, entries, maxCards: Math.max(mode.pool.maxCards, total) };
}

export function heroIdsForPacks(ids: readonly string[], registry: Registry): string[] {
  const heroes = [...new Set(ids.flatMap(id => {
    const pack = heroPacks.find(item => item.id === id);
    if (!pack) throw new Error('未知武将包：' + id);
    return [...pack.heroIds];
  }))];
  if (!heroes.length || heroes.some(id => !registry.heroes.has(id) ||
      (registry.heroes.get(id)!.defaultSkillIds ?? []).some(skillId => !registry.skills.has(skillId)))) {
    throw new Error('武将包包含未注册的武将或技能');
  }
  return heroes;
}

export function defaultPackOptions(mode: ModeDefinition): CardPoolOptions {
  const cardPackIds = [...(mode.defaultCardPackIds ?? ['example'])];
  const heroPackIds = [...(mode.defaultHeroPackIds ?? ['example'])];
  return { ...defaultPool(cardPoolForPacks(mode, cardPackIds)), cardPackIds, heroPackIds };
}

/** 兼容已有逐张牌数配置；显式选择牌包时，牌数由所选内容包生成。 */
export function validatePackOptions(mode: ModeDefinition, registry: Registry, value?: Json): CardPoolOptions {
  if (value === undefined) {
    const defaults = defaultPackOptions(mode);
    heroIdsForPacks(defaults.heroPackIds!, registry);
    return defaults;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('牌包配置格式无效');
  const allowed = new Set(['cardCounts', 'cardPackIds', 'heroPackIds', 'debugMode']);
  if (Object.keys(value).some(key => !allowed.has(key)) || (value.debugMode !== undefined && typeof value.debugMode !== 'boolean')) throw new Error('牌包配置格式无效');
  if (value.cardPackIds === undefined && value.heroPackIds === undefined && value.cardCounts !== undefined) return validatePool(mode.pool, registry, value);
  const cardPackIds = selectedIds(value.cardPackIds, cardPacks, mode.defaultCardPackIds ?? ['example'], '手牌包');
  const heroPackIds = selectedIds(value.heroPackIds, heroPacks, mode.defaultHeroPackIds ?? ['example'], '武将包');
  heroIdsForPacks(heroPackIds, registry);
  const pool = cardPoolForPacks(mode, cardPackIds);
  const counts = defaultPool(pool).cardCounts;
  const checked = validatePool(pool, registry, { cardCounts: value.cardCounts ?? counts, debugMode: value.debugMode ?? true });
  return { ...checked, cardPackIds, heroPackIds };
}
