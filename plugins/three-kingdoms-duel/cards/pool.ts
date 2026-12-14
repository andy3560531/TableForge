import { getCard } from './index.ts';
import type { Json } from '../../../packages/protocol/index.ts';
import type { Card, CardPoolEntry, CardPoolOptions, CardPoolRules, Registry } from '../model.ts';

function isRecord(value: Json | undefined): value is Record<string, Json> {
  return value !== null && value !== undefined && typeof value === 'object' && !Array.isArray(value);
}

export function describeEntry(entry: CardPoolEntry, catalog?: Registry['cards']) {
  const definition = getCard(entry.definitionId ?? entry.id, catalog);
  return { definition, source: entry.source ?? definition.source };
}

export function defaultPool(rules: CardPoolRules): CardPoolOptions {
  return { cardCounts: Object.fromEntries(rules.entries.map(entry => [entry.id, entry.defaultCount])), debugMode: true };
}

export function validatePool(rules: CardPoolRules, registry: Registry, value?: Json): CardPoolOptions {
  if (value === undefined) value = defaultPool(rules);
  if (!isRecord(value) || !isRecord(value.cardCounts) || Object.keys(value).some(key => key !== 'cardCounts' && key !== 'debugMode') || (value.debugMode !== undefined && typeof value.debugMode !== 'boolean')) {
    throw new Error('牌池配置格式无效');
  }
  const allowed = new Set(rules.entries.map(entry => entry.id));
  const input = value.cardCounts;
  for (const [id, count] of Object.entries(input)) {
    if (!allowed.has(id)) throw new Error('当前模式不允许使用该牌');
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 0 || count > rules.maxCards) {
      throw new Error('卡牌张数必须为有效整数');
    }
  }
  const cardCounts = Object.fromEntries(rules.entries.map(({ id }) => [id, (input[id] ?? 0) as number]));
  const total = Object.values(cardCounts).reduce((sum, count) => sum + count, 0);
  if (total < rules.minCards || total > rules.maxCards) {
    throw new Error(`牌池总量须为 ${rules.minCards}–${rules.maxCards} 张`);
  }
  if (rules.requiresAttack && !rules.entries.some(entry =>
    cardCounts[entry.id] > 0 && describeEntry(entry, registry.cards).definition.category === 'attack',
  )) {
    throw new Error('一对一牌池至少需要一张攻击牌');
  }
  return { cardCounts, debugMode: value.debugMode !== false };
}

export function createDeck(rules: CardPoolRules, options: CardPoolOptions, registry: Registry): Card[] {
  const cards: Card[] = [];
  for (const entry of rules.entries) {
    const count = options.cardCounts[entry.id] ?? 0;
    if (!count) continue;
    const { definition, source } = describeEntry(entry, registry.cards);
    for (let index = 0; index < count; index++) {
      cards.push({
        id: 'card-' + (cards.length + 1), definition: definition.id, packId: source.packId, poolEntryId: entry.id,
        ...(entry.suit !== undefined ? { suit: entry.suit } : {}),
        ...(entry.rank !== undefined ? { rank: entry.rank } : {}),
        ...(entry.nature ? { nature: entry.nature } : {}),
      });
    }
  }
  return cards;
}
