import type { Json } from '../../packages/protocol/index.ts';
import type { CardPoolOptions, CardPoolRules, Hero, HeroPackYears, HeroReleaseYear, ModeDefinition, Registry } from './model.ts';
import { defaultPool, validatePool } from './cards/pool.ts';
import { standardPool } from './cards/standard-pool.ts';
import { extraPool } from './cards/extra-pool.ts';
import { examplePool } from './cards/example-pool.ts';
import { standardHeroes } from './heroes/standard.ts';
import { windHeroes } from './heroes/wind.ts';
import { frontierCaptain } from './heroes/frontier-captain.ts';
import { CARD_PRESENTATION_MS, MAX_CARD_PRESENTATION_MS, validCardPresentationMs } from './presentation-settings.ts';

/** 内容包属于游戏插件，可以被多个游戏模式组合使用。 */
export const cardPacks = [
  { id: 'standard', label: '标准手牌包', entries: standardPool.entries },
  { id: 'extra', label: '军争手牌包', entries: extraPool.entries },
  { id: 'example', label: '示例手牌包', entries: examplePool.entries },
] as const;
export const heroPacks = [
  { id: 'standard', label: '标准武将包', heroIds: standardHeroes.map(hero => hero.id) },
  { id: 'wind', label: '神话再临·风（建设中）', heroIds: windHeroes.map(hero => hero.id) },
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

/** 同一个武将包可包含多个发行年份，缺失年份单独分组。 */
export function heroPackYearGroups(id: string, registry: Registry): { year: HeroReleaseYear; heroes: Hero[] }[] {
  const pack = heroPacks.find(item => item.id === id);
  if (!pack) throw new Error('未知武将包：' + id);
  const groups = new Map<HeroReleaseYear, Hero[]>();
  for (const heroId of pack.heroIds) {
    const hero = registry.heroes.get(heroId);
    if (!hero || (hero.defaultSkillIds ?? []).some(skillId => !registry.skills.has(skillId))) throw new Error('武将包包含未注册的武将或技能');
    const year = hero.releaseYear ?? null;
    const heroes = groups.get(year) ?? [];
    heroes.push(hero); groups.set(year, heroes);
  }
  return [...groups].map(([year, heroes]) => ({ year, heroes })).sort((a, b) =>
    a.year === null ? (b.year === null ? 0 : 1) : b.year === null ? -1 : a.year - b.year);
}

function validateHeroPackYears(value: unknown, ids: readonly string[], registry: Registry): HeroPackYears | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('武将包年份配置格式无效');
  const selected: HeroPackYears = {};
  for (const [packId, years] of Object.entries(value)) {
    if (!ids.includes(packId) || !Array.isArray(years) || years.length === 0 ||
        years.some(year => year !== null && (typeof year !== 'number' || !Number.isSafeInteger(year))) || new Set(years).size !== years.length) {
      throw new Error('请选择有效的武将包发行年份，且不能重复');
    }
    const available = heroPackYearGroups(packId, registry).map(group => group.year);
    if (years.some(year => !available.includes(year))) throw new Error('武将包发行年份不存在');
    selected[packId] = [...years] as HeroReleaseYear[];
  }
  return Object.keys(selected).length ? selected : undefined;
}

export function heroIdsForPacks(ids: readonly string[], registry: Registry, years?: HeroPackYears): string[] {
  const filters = validateHeroPackYears(years, ids, registry);
  const heroes = [...new Set(ids.flatMap(id => {
    const groups = heroPackYearGroups(id, registry);
    const allowed = filters?.[id];
    const selected = new Set(groups.filter(group => !allowed || allowed.includes(group.year)).flatMap(group => group.heroes.map(hero => hero.id)));
    return heroPacks.find(pack => pack.id === id)!.heroIds.filter(heroId => selected.has(heroId));
  }))];
  if (!heroes.length) throw new Error('至少需要选择一名武将');
  return heroes;
}

export function defaultPackOptions(mode: ModeDefinition): CardPoolOptions {
  const cardPackIds = [...(mode.defaultCardPackIds ?? ['example'])];
  const heroPackIds = [...(mode.defaultHeroPackIds ?? ['example'])];
  return { ...defaultPool(cardPoolForPacks(mode, cardPackIds)), cardPackIds, heroPackIds, cardPresentationMs: CARD_PRESENTATION_MS };
}

/** 兼容已有逐张牌数配置；显式选择牌包时，牌数由所选内容包生成。 */
export function validatePackOptions(mode: ModeDefinition, registry: Registry, value?: Json): CardPoolOptions {
  if (value === undefined) {
    const defaults = defaultPackOptions(mode);
    heroIdsForPacks(defaults.heroPackIds!, registry);
    return defaults;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('牌包配置格式无效');
  const allowed = new Set(['cardCounts', 'cardPackIds', 'heroPackIds', 'heroPackYears', 'debugMode', 'cardPresentationMs']);
  if (Object.keys(value).some(key => !allowed.has(key)) || (value.debugMode !== undefined && typeof value.debugMode !== 'boolean')) throw new Error('牌包配置格式无效');
  const cardPresentationMs = value.cardPresentationMs === undefined ? CARD_PRESENTATION_MS : value.cardPresentationMs;
  if (!validCardPresentationMs(cardPresentationMs)) throw new Error(`机器人与弃牌展示等待时间须为 0–${MAX_CARD_PRESENTATION_MS} 毫秒的整数`);
  if (value.cardPackIds === undefined && value.heroPackIds === undefined && value.heroPackYears === undefined && value.cardCounts !== undefined) {
    const { cardPresentationMs: _duration, ...legacyOptions } = value;
    return { ...validatePool(mode.pool, registry, legacyOptions), cardPresentationMs };
  }
  const cardPackIds = selectedIds(value.cardPackIds, cardPacks, mode.defaultCardPackIds ?? ['example'], '手牌包');
  const heroPackIds = selectedIds(value.heroPackIds, heroPacks, mode.defaultHeroPackIds ?? ['example'], '武将包');
  const heroPackYears = validateHeroPackYears(value.heroPackYears, heroPackIds, registry);
  heroIdsForPacks(heroPackIds, registry, heroPackYears);
  const pool = cardPoolForPacks(mode, cardPackIds);
  const counts = defaultPool(pool).cardCounts;
  const checked = validatePool(pool, registry, { cardCounts: value.cardCounts ?? counts, debugMode: value.debugMode ?? true });
  return { ...checked, cardPackIds, heroPackIds, ...(heroPackYears ? { heroPackYears } : {}), cardPresentationMs };
}
