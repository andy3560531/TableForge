import type { Json } from '../../../packages/protocol/index.ts';
import type { Battle, Card, CardPoolOptions, CardPoolRules, Seat } from '../model.ts';
import { getCard } from './index.ts';

function isRecord(value: Json | undefined): value is Record<string, Json> {
  return value !== null && value !== undefined && typeof value === 'object' && !Array.isArray(value);
}

export function defaultPool(rules: CardPoolRules): CardPoolOptions {
  return { cardCounts: Object.fromEntries(rules.entries.map(entry => [entry.id, entry.defaultCount])) };
}

export function validatePool(rules: CardPoolRules, value?: Json): CardPoolOptions {
  if (value === undefined) return defaultPool(rules);
  if (!isRecord(value) || !isRecord(value.cardCounts) || Object.keys(value).length !== 1) {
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
  if (rules.requiresAttack && !rules.entries.some(({ id }) => cardCounts[id] > 0 && getCard(id).category === 'attack')) {
    throw new Error('一对一牌池至少需要一张攻击牌');
  }
  return { cardCounts };
}

export function shuffle<T>(items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

export function createDeck(options: CardPoolOptions): Card[] {
  const cards: Card[] = [];
  for (const [id, count] of Object.entries(options.cardCounts)) {
    if (!count) continue;
    const definition = getCard(id).id;
    for (let i = 0; i < count; i++) {
      cards.push({ id: 'card-' + (cards.length + 1), definition });
    }
  }
  return shuffle(cards);
}

export function draw(battle: Battle, seat: Seat, amount: number) {
  for (let count = 0; count < amount; count++) {
    if (!battle.deck.length) battle.deck = shuffle(battle.discard.splice(0));
    const card = battle.deck.shift();
    if (!card) return;
    seat.hand.push(card);
  }
}
