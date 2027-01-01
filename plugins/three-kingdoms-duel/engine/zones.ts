import type { Player } from '../../../packages/protocol/index.ts';
import type { Battle, Card, CardLoss, CardZone, Hero, Registry, Seat } from '../model.ts';
import { moveClashCard } from './clash-presentation.ts';

export function seatOf(battle: Battle, id: string): Seat {
  const seat = battle.seats.find(seat => seat.id === id);
  if (!seat) throw new Error('目标无效');
  return seat;
}

/** 操作提示优先显示武将名；尚未选将时保留玩家昵称。 */
export function heroName(battle: Battle, registry: Registry, id: string): string {
  const seat = seatOf(battle, id);
  return battle.heroSelection?.pendingIds.includes(id) ? seat.nickname : registry.heroes.get(seat.heroId)?.label ?? seat.nickname;
}

export function randomIndex(battle: Battle, length: number): number {
  if (!Number.isSafeInteger(length) || length < 1 || length > 0x100000000) throw new Error('随机范围无效');
  const ceiling = 0x100000000 - (0x100000000 % length);
  let value: number;
  do {
    battle.rngState = (battle.rngState + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(battle.rngState ^ (battle.rngState >>> 15), battle.rngState | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    value = (mixed ^ (mixed >>> 14)) >>> 0;
  } while (value >= ceiling);
  return value % length;
}

export function shuffle(battle: Battle, cards: Card[]) {
  for (let end = cards.length - 1; end > 0; end--) {
    const index = randomIndex(battle, end + 1);
    [cards[index], cards[end]] = [cards[end], cards[index]];
  }
}

function takeFrom(pile: Card[], id: string): Card | undefined {
  const index = pile.findIndex(card => card.id === id);
  if (index >= 0) return pile.splice(index, 1)[0];
}

/** Locate a card before a move so the resolved event can retain its original zone. */
export function cardZoneOf(battle: Battle, id: string): CardZone | null {
  for (const kind of ['deck', 'discard', 'processing'] as const) {
    if (battle[kind].some(card => card.id === id)) return { kind };
  }
  for (const [pileId, pile] of Object.entries(battle.privatePiles ?? {})) {
    if (pile.cards.some(card => card.id === id)) return { kind: 'private', playerId: pile.ownerId, pileId };
  }
  for (const pile of Object.values(battle.publicPiles ?? {})) {
    if (pile.cards.some(card => card.id === id)) return { kind: 'public', playerId: pile.ownerId, pileId: pile.pileId };
  }
  for (const seat of battle.seats) {
    if (seat.hand.some(card => card.id === id)) return { kind: 'hand', playerId: seat.id };
    for (const slot of Object.keys(seat.equipment) as (keyof Seat['equipment'])[]) {
      if (seat.equipment[slot]?.id === id) return { kind: 'equipment', playerId: seat.id, slot };
    }
    const judgment = seat.judgments.find(entry => entry.card.id === id);
    if (judgment) return { kind: 'judgment', playerId: seat.id, ruleId: judgment.ruleId, ...(judgment.definitionId ? { definitionId: judgment.definitionId } : {}) };
  }
  return null;
}

export function equipmentPileId(equipmentId: string) { return 'equipment:' + equipmentId; }

export function publicPileKey(playerId: string, pileId: string) { return `${playerId}:${pileId}`; }

/** 附属牌只在装备仍归该角色时可作为手牌使用或打出，不改变实际手牌数。 */
export function usableHandCards(battle: Battle, seat: Seat): Card[] {
  const equipped = new Set(Object.values(seat.equipment).flatMap(card => card ? [card.id] : []));
  return [...seat.hand, ...Object.values(battle.privatePiles ?? {}).flatMap(pile =>
    pile.ownerId === seat.id && pile.equipmentId && equipped.has(pile.equipmentId) ? pile.cards : [])];
}

export function moveCard(battle: Battle, id: string, to: CardZone): Card {
  const owner = 'playerId' in to ? seatOf(battle, to.playerId) : null;
  if (to.kind === 'equipment' && owner!.equipment[to.slot]) throw new Error('装备槽已占用');
  if (to.kind === 'private' && battle.privatePiles?.[to.pileId]?.ownerId !== to.playerId) throw new Error('私密牌区不存在');
  if (to.kind === 'public' && !battle.publicPiles?.[publicPileKey(to.playerId, to.pileId)]) throw new Error('公开牌区不存在');
  const from = cardZoneOf(battle, id);
  // Preserve a gift through its use (hand → processing → equipment), never through redistribution or recycling.
  if (battle.journal?.gifts[id] && !(from?.kind === 'hand' && to.kind === 'processing') &&
      !(from?.kind === 'processing' && to.kind === 'equipment')) delete battle.journal.gifts[id];
  if (battle.journal?.delayed[id] && to.kind !== 'processing') delete battle.journal.delayed[id];
  if (from?.kind === 'equipment') {
    delete battle.usage[`turn-mark:${from.playerId}:attached:${id}`];
    const pileId = equipmentPileId(id);
    const pile = battle.privatePiles?.[pileId];
    if (pile?.equipmentId === id) {
      if (to.kind === 'equipment') pile.ownerId = to.playerId;
      else {
        for (const attached of [...pile.cards]) moveCard(battle, attached.id, { kind: 'discard' });
        delete battle.privatePiles![pileId];
      }
    }
  }
  if (to.kind === 'judgment' && !to.definitionId && from?.kind === 'judgment' && from.definitionId) to = { ...to, definitionId: from.definitionId };
  const processingCard = to.kind === 'discard' ? battle.processing.find(card => card.id === id) : undefined;
  let card = takeFrom(battle.deck, id) ?? takeFrom(battle.discard, id) ?? takeFrom(battle.processing, id);
  if (!card) for (const pile of Object.values(battle.privatePiles ?? {})) {
    card = takeFrom(pile.cards, id);
    if (card) break;
  }
  if (!card) for (const pile of Object.values(battle.publicPiles ?? {})) {
    card = takeFrom(pile.cards, id);
    if (card) break;
  }
  for (const seat of battle.seats) {
    if (card) break;
    card = takeFrom(seat.hand, id);
    if (card) break;
    for (const slot of Object.keys(seat.equipment) as (keyof Seat['equipment'])[]) {
      if (seat.equipment[slot]?.id === id) {
        card = seat.equipment[slot]!;
        seat.equipment[slot] = null;
        break;
      }
    }
    if (card) break;
    const index = seat.judgments.findIndex(entry => entry.card.id === id);
    if (index >= 0) card = seat.judgments.splice(index, 1)[0].card;
  }
  if (!card) throw new Error('牌不在对局中');
  const clashGroupId = from?.kind === 'processing' && to.kind !== 'processing' ? moveClashCard(battle, id, to) : undefined;
  if (from?.kind === 'processing' && to.kind !== 'processing' && battle.processingCardPlayers) {
    delete battle.processingCardPlayers[id];
    if (!Object.keys(battle.processingCardPlayers).length) delete battle.processingCardPlayers;
  }
  if (from && ((from.kind === 'processing' && (to.kind === 'equipment' || to.kind === 'judgment' || to.kind === 'hand')) ||
      (to.kind === 'hand' && (from.kind === 'deck' || from.kind === 'private' || from.kind === 'equipment' || from.kind === 'judgment' ||
        (from.kind === 'hand' && from.playerId !== to.playerId))))) {
    const flights = battle.zoneFlights ??= [];
    flights.push({ seq: battle.zoneFlightSeq = (battle.zoneFlightSeq ?? 0) + 1, card: { ...card }, from: { ...from }, to: { ...to }, ...(clashGroupId ? { clashGroupId } : {}) });
    if (flights.length > 64) flights.splice(0, flights.length - 64);
  }
  if (processingCard) {
    const flights = battle.discardFlights ??= [];
    flights.push({ seq: battle.discardFlightSeq = (battle.discardFlightSeq ?? 0) + 1, card: { ...processingCard }, ...(clashGroupId ? { clashGroupId } : {}) });
    if (flights.length > 64) flights.splice(0, flights.length - 64);
  }
  switch (to.kind) {
    case 'hand': owner!.hand.push(card); break;
    case 'equipment': owner!.equipment[to.slot] = card; break;
    case 'judgment': {
      const definitionId = to.definitionId ?? (from?.kind === 'judgment' ? from.definitionId : undefined);
      owner!.judgments.push({ card, ruleId: to.ruleId, ...(definitionId ? { definitionId } : {}) });
      break;
    }
    case 'private': battle.privatePiles![to.pileId].cards.push(card); break;
    case 'public': battle.publicPiles![publicPileKey(to.playerId, to.pileId)].cards.push(card); break;
    default: battle[to.kind].push(card);
  }
  return card;
}

/** 只记录真正离开手牌区或装备区的实体牌；同一批移动按原持有者合并。 */
export function moveCardWithLoss(battle: Battle, id: string, to: CardZone, losses: CardLoss[]): Card {
  const from = cardZoneOf(battle, id);
  const card = moveCard(battle, id, to);
  if (!from || (from.kind !== 'hand' && from.kind !== 'equipment')) return card;
  if (from.kind === 'hand' && to.kind === 'hand' && from.playerId === to.playerId) return card;
  if (from.kind === 'equipment' && to.kind === 'equipment' && from.playerId === to.playerId && from.slot === to.slot) return card;
  let loss = losses.find(item => item.targetId === from.playerId);
  if (!loss) { loss = { targetId: from.playerId, handCardIds: [], equipmentCardIds: [] }; losses.push(loss); }
  (from.kind === 'hand' ? loss.handCardIds : loss.equipmentCardIds).push(card.id);
  if (from.kind === 'equipment') (loss.equipmentCards ??= []).push({ ...card });
  return card;
}

export function refillDeck(battle: Battle) {
  if (battle.deck.length === 0 && battle.discard.length) {
    battle.deck.push(...battle.discard.splice(0).filter(card=>!card.extra));
    shuffle(battle, battle.deck);
  }
}

/** 查看牌堆顶时，剩余牌不足则将弃牌洗入牌堆底。 */
export function ensureDeckCards(battle: Battle, count: number) {
  if (battle.deck.length < count && battle.discard.length) {
    const recycled = battle.discard.splice(0).filter(card=>!card.extra);
    shuffle(battle, recycled);
    battle.deck.push(...recycled);
  }
}

export function draw(battle: Battle, targetId: string, count: number): string[] {
  const ids: string[] = [];
  for (let index = 0; index < count; index++) {
    refillDeck(battle);
    const card = battle.deck[0];
    if (!card) break;
    moveCard(battle, card.id, { kind: 'hand', playerId: targetId });
    ids.push(card.id);
  }
  return ids;
}

export function createSeat(player: Player, hero: Hero, identity: string): Seat {
  return {
    ...player, identity, heroId: hero.id, hp: hero.maxHp, maxHp: hero.maxHp, eliminated: false,
    hand: [], judgments: [], equipment: { weapon: null, armor: null, accessory1: null, accessory2: null, treasure: null },
    skills: (hero.defaultSkillIds ?? []).map(id => ({ id, source: { kind: 'hero', id: hero.id } })),
  };
}
