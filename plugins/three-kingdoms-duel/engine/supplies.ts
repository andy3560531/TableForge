import type { Battle, Card, Seat } from '../model.ts';
import { draw, moveCard, randomIndex, shuffle } from './zones.ts';
import { record } from './frames.ts';

function use(b: Battle, id: string, sku: string) {
  const s = b.supplies!;
  if (!s.items[id]?.includes(sku) || s.used[id]?.includes(sku)) throw new Error('该道具不可用');
  (s.used[id] ??= []).push(sku);
}

// Generate once per picker. Merely viewing a seat never spends an item or advances the RNG.
export function offerHeroes(b: Battle, pool: string[], refresh = false) {
  const s = b.supplies;
  if (!s?.draft || !b.heroSelection) return;
  const id = b.heroSelection.pendingIds[0];
  const gear = s.items[id] ?? [];
  const previous = new Set(s.offer);
  const available = pool.filter((key) => !refresh || !previous.has(key));
  const picks: string[] = [];
  if (refresh) {
    if (!s.canRefresh || !available.length) throw new Error('不能再换将');
    use(b, id, 'refresh');
  }
  let count = 4;
  if (!refresh && pool.length > 4) {
    if (gear.includes('pick')) {
      count = pool.length;
      use(b, id, 'pick');
    }
    if (gear.includes('expand')) {
      count = 6;
      use(b, id, 'expand');
    }
  }
  while (picks.length < count && available.length) picks.push(...available.splice(randomIndex(b, available.length), 1));
  if (refresh) picks.push(...[...previous].slice(0, Math.max(0, count - picks.length)));
  s.offer = picks;
  s.canRefresh = !refresh && gear.includes('refresh') && pool.length > 4;
}

export function openingChoice(b: Battle, actor: Seat, redraw: boolean) {
  const s = b.supplies!;
  if (s.waiting[0] !== actor.id) throw new Error('等待其他玩家换手气');
  if (redraw) {
    const old = actor.hand.map((c) => c.id);
    if (b.deck.length < old.length) throw new Error('牌堆不足，无法换手气');
    use(b, actor.id, 'redraw');
    const ids = draw(b, actor.id, old.length);
    for (const id of old) moveCard(b, id, { kind: 'deck' });
    shuffle(b, b.deck);
    record(b, { type: 'opening-hand', eventId: 'redraw', ids: [actor.id], cardIds: ids, visibleTo: actor.id });
  }
  s.waiting.shift();
}

export function grantCards(b: Battle) {
  const s = b.supplies;
  if (!s) return;
  for (const seat of b.seats) {
    for (const sku of s.items[seat.id] ?? []) {
      const template = s.templates[sku];
      if (!template) continue;
      use(b, seat.id, sku);
      const card: Card = { ...template, id: 'supply-' + b.nextId++, extra: true };
      seat.hand.push(card);
      record(b, { type: 'opening-hand', eventId: 'supply', ids: [seat.id], cardIds: [card.id], visibleTo: seat.id });
    }
  }
}
