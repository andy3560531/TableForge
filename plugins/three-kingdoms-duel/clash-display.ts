import type { GameRoomProps } from '../../packages/protocol/index.ts';
import type { BattleView, CardZone, ClashContext, ClashEvent, ClashGroup, PublicCard } from './model.ts';
import { appendCardAttribution } from './card-attribution.ts';

type VisualGroup = { group: ClashGroup; destinations: Record<string, CardZone>; entering: boolean; leaving: boolean };
type VisualContext = { main: VisualGroup; secondary?: VisualGroup };
type Queued = { event: ClashEvent; origins?: Map<string, DOMRect> };
type Hooks = {
  origin(group: ClashGroup, card: PublicCard): DOMRect | undefined;
  motionStarted(group: ClashGroup): void;
  motionFinished(group: ClashGroup): void;
  discardFinished(): void;
  zoneFinished(cardId: string): void;
  hideFlight(cardId: string, node: HTMLElement): void;
};

/** 客户端只按公开事件播放，游戏结算及玩家操作不等待动画。 */
export function createClashDisplay(layer: HTMLElement, renderFace: (node: HTMLElement, card: PublicCard, props: GameRoomProps) => void, hooks: Hooks) {
  let lastSeq = 0, generation = 0;
  let table: HTMLElement | null = null;
  let props: GameRoomProps | null = null;
  let seats: BattleView['seats'] = [];
  let shownHand: BattleView['revealedHandCard'] = null;
  let busy = false;
  const contexts = new Map<string, VisualContext>();
  const order: string[] = [];
  const queue: Queued[] = [];
  const running = new Set<HTMLElement>();
  const pendingMoves = new Map<string, { cardId: string; to: CardZone }>();
  const reserved = new Map<string, ClashGroup>();

  function finishEntry(group: ClashGroup) {
    if (reserved.delete(group.id)) hooks.motionFinished(group);
  }
  function cancelEntries() { for (const group of reserved.values()) finishEntry(group); }
  function finishMove(groupId: string, cardId: string) {
    const key = `${groupId}:${cardId}`;
    const move = pendingMoves.get(key);
    if (!move) return;
    pendingMoves.delete(key);
    if (move.to.kind === 'discard') hooks.discardFinished(); else hooks.zoneFinished(move.cardId);
  }
  function cancelMoves() {
    for (const [key, move] of pendingMoves) {
      pendingMoves.delete(key);
      if (move.to.kind === 'discard') hooks.discardFinished(); else hooks.zoneFinished(move.cardId);
    }
  }

  const visual = (group: ClashGroup, destinations: Record<string, CardZone> = {}): VisualGroup => ({ group, destinations: { ...destinations }, entering: false, leaving: false });
  const current = () => contexts.get(order.at(-1) ?? '');
  function seed(active: ClashContext | null) {
    contexts.clear(); order.length = 0; queue.length = 0; busy = false;
    if (!active) return;
    contexts.set(active.main.contextId, { main: visual(active.main, active.destinations),
      ...(active.secondary ? { secondary: visual(active.secondary, active.destinations) } : {}) });
    order.push(active.main.contextId);
  }
  function sync() {
    if (!table || !props) return;
    const visible = current();
    for (const [slot, item] of [['main', visible?.main], ['secondary', visible?.secondary]] as const) {
      const container = table.querySelector<HTMLElement>(`.duel-clash-slot[data-clash-slot="${slot}"]`);
      if (!container) continue;
      container.replaceChildren();
      if (!item && slot === 'secondary' && shownHand) {
        const entry = document.createElement('div'); entry.className = 'duel-center-card duel-clash-card';
        entry.style.left = '50%'; entry.style.transform = 'translateX(-50%)';
        const tile = document.createElement('div'); tile.className = 'duel-card duel-table-card';
        tile.dataset.cardId = shownHand.card.id; tile.dataset.revealedHandCardId = shownHand.card.id;
        renderFace(tile, shownHand.card, props); entry.append(tile);
        const label = appendCardAttribution(entry, seats, shownHand.playerId, '展示');
        hooks.hideFlight(shownHand.card.id, tile); if (label) hooks.hideFlight(shownHand.card.id, label);
        container.append(entry); continue;
      }
      if (!item) continue;
      const count = item.group.cards.length;
      const scale = count <= 1 ? 1 : Math.max(.4, 1 / (1 + (count - 1) * .4));
      item.group.cards.forEach((card, index) => {
        const entry = document.createElement('div'); entry.className = 'duel-center-card duel-clash-card';
        entry.style.left = `${count <= 1 ? 50 : 50 + (index - (count - 1) / 2) * (100 * (1 - scale) / (count - 1))}%`;
        entry.style.transform = `translateX(-50%) scale(${scale})`;
        const tile = document.createElement('div'); tile.className = 'duel-card duel-table-card'; tile.dataset.cardId = card.id;
        renderFace(tile, card, props!); entry.append(tile);
        const label = appendCardAttribution(entry, seats, item.group.playerId, '出牌');
        if (item.entering || item.leaving) { tile.style.visibility = 'hidden'; if (label) label.style.visibility = 'hidden'; }
        container.append(entry);
      });
    }
  }
  function finishGroup(item: VisualGroup) {
    for (const card of item.group.cards) {
      if (item.destinations[card.id]) finishMove(item.group.id, card.id);
    }
  }
  function destination(card: PublicCard, zone: CardZone): HTMLElement | null {
    if (!table) return null;
    if (zone.kind === 'discard') return table.querySelector('.duel-pile.discard');
    if (zone.kind === 'deck') return table.querySelector('.duel-pile.draw');
    if (zone.kind === 'hand' && props?.player.id === zone.playerId) return table.querySelector('.duel-hand');
    if (zone.kind === 'equipment' || zone.kind === 'judgment') {
      const target = [...table.querySelectorAll<HTMLElement>('[data-card-id]')].find(node => node.dataset.cardId === card.id &&
        (zone.kind === 'equipment' ? node.classList.contains('duel-slot') : node.classList.contains('duel-judgment-card')));
      if (target) return target;
    }
    if ('playerId' in zone) {
      const panel = [...table.querySelectorAll<HTMLElement>('.duel-seat[data-player-id]')].find(node => node.dataset.playerId === zone.playerId);
      return panel?.querySelector<HTMLElement>('.duel-hand-count') ?? panel ?? null;
    }
    return null;
  }
  function animate(items: VisualGroup[], mode: 'enter' | 'leave', origins: Map<string, DOMRect> | undefined, done: () => void) {
    const token = generation;
    for (const item of items) item[mode === 'enter' ? 'entering' : 'leaving'] = true;
    sync();
    requestAnimationFrame(() => {
      if (token !== generation) return;
      const motions: { card: PublicCard; playerId: string; from: DOMRect; to: DOMRect; entering: boolean }[] = [];
      if (table?.isConnected && props && layer.isConnected) for (const item of items) for (const card of item.group.cards) {
        const slot = table.querySelector<HTMLElement>(`.duel-clash-slot[data-clash-slot="${item.group.slot}"]`);
        const node = [...(slot?.querySelectorAll<HTMLElement>('[data-card-id]') ?? [])].find(candidate => candidate.dataset.cardId === card.id);
        const slotBox = node?.getBoundingClientRect() ?? slot?.getBoundingClientRect();
        if (!slotBox) continue;
        if (mode === 'enter') {
          const from = origins?.get(card.id) ?? slotBox;
          motions.push({ card, playerId: item.group.playerId, from, to: slotBox, entering: true });
        } else {
          const zone = item.destinations[card.id];
          const target = zone && destination(card, zone);
          if (target) motions.push({ card, playerId: item.group.playerId, from: slotBox, to: target.getBoundingClientRect(), entering: false });
        }
      }
      let left = motions.length;
      const complete = () => {
        if (token !== generation) return;
        for (const item of items) item[mode === 'enter' ? 'entering' : 'leaving'] = false;
        done(); sync(); pump();
      };
      if (!left) { complete(); return; }
      const styles = getComputedStyle(table!);
      for (const name of ['--hand-card-width', '--hand-card-height', '--card-background', '--card-base-title', '--card-trick-title', '--card-equipment-title']) layer.style.setProperty(name, styles.getPropertyValue(name));
      for (const motion of motions) {
        const tile = document.createElement('div'); tile.className = 'duel-card duel-play-card';
        renderFace(tile, motion.card, props!);
        if (motion.entering && appendCardAttribution(tile, seats, motion.playerId, '出牌')) tile.classList.add('has-actor');
        layer.append(tile); running.add(tile);
        const width = tile.getBoundingClientRect().width || 130, height = tile.getBoundingClientRect().height || 180;
        const point = (box: DOMRect, scale: number) => `translate(${box.left + box.width / 2}px, ${box.top + box.height / 2}px) translate(-50%, -50%) scale(${scale})`;
        const fromScale = Math.min(1, motion.from.width / width, motion.from.height / height);
        const toScale = Math.min(1, motion.to.width / width, motion.to.height / height);
        const animation = tile.animate([{ transform: point(motion.from, fromScale), opacity: motion.entering ? .9 : 1 },
          { transform: point(motion.to, toScale), opacity: 1 }], { duration: 500, easing: 'cubic-bezier(.22,.75,.25,1)', fill: 'forwards' });
        let finished = false;
        const finish = () => { if (finished) return; finished = true; tile.remove(); running.delete(tile); if (--left === 0) complete(); };
        animation.onfinish = finish; animation.oncancel = finish;
      }
    });
  }
  function readyToLeave(item: VisualGroup) {
    return item.group.materialIds.length > 0 && item.group.materialIds.every(id => !!item.destinations[id]);
  }
  function removeContext(id: string) {
    contexts.delete(id);
    const index = order.indexOf(id); if (index >= 0) order.splice(index, 1);
  }
  function pump() {
    if (busy || !table || !props) return;
    while (queue.length && !busy) {
      const next = queue[0], event = next.event;
      if (event.kind === 'enter') {
        if (event.group.slot === 'secondary') {
          const context = contexts.get(event.group.contextId);
          if (!context) { queue.shift(); finishEntry(event.group); continue; }
          if (context.secondary) {
            const previous = context.secondary; busy = true;
            animate([previous], 'leave', undefined, () => { finishGroup(previous); if (context.secondary === previous) delete context.secondary; busy = false; });
            return;
          }
          queue.shift(); context.secondary = visual(event.group);
          if (event.group.alreadyPlaced) { sync(); finishEntry(event.group); continue; }
          busy = true;
          animate([context.secondary], 'enter', next.origins, () => { busy = false; finishEntry(event.group); });
        } else {
          queue.shift(); const context: VisualContext = { main: visual(event.group) };
          contexts.set(event.group.contextId, context); order.push(event.group.contextId);
          if (event.group.alreadyPlaced) { sync(); finishEntry(event.group); continue; }
          busy = true;
          animate([context.main], 'enter', next.origins, () => { busy = false; finishEntry(event.group); });
        }
      } else if (event.kind === 'move') {
        queue.shift();
        const context = contexts.get(event.contextId);
        const item = context?.main.group.id === event.groupId ? context.main : context?.secondary?.group.id === event.groupId ? context.secondary : undefined;
        if (!context || !item) { finishMove(event.groupId, event.cardId); continue; }
        item.destinations[event.cardId] = event.to;
        if (!readyToLeave(item)) continue;
        if (item === context.secondary && context.main.group.multiTarget && item.group.responseKind !== 'counter') {
          busy = true; animate([item], 'leave', undefined, () => { finishGroup(item); if (context.secondary === item) delete context.secondary; busy = false; });
        } else if (item === context.main) {
          const leaving = [item, ...(context.secondary && readyToLeave(context.secondary) ? [context.secondary] : [])];
          busy = true; animate(leaving, 'leave', undefined, () => {
            for (const group of leaving) finishGroup(group);
            if (context.secondary && leaving.includes(context.secondary)) delete context.secondary;
            removeContext(event.contextId); busy = false;
          });
        }
      } else if (event.kind === 'release') {
        queue.shift();
        const context = contexts.get(event.contextId);
        const secondary = context?.secondary?.group.id === event.groupId ? context.secondary : undefined;
        const mainLeaving = context && queue.some(item => item.event.kind !== 'enter' && item.event.contextId === event.contextId &&
          (item.event.kind === 'end' || (item.event.kind === 'move' && item.event.groupId === context.main.group.id)));
        if (context && secondary && readyToLeave(secondary) && !mainLeaving) {
          busy = true; animate([secondary], 'leave', undefined, () => {
            finishGroup(secondary); if (context.secondary === secondary) delete context.secondary; busy = false;
          });
        }
      } else {
        queue.shift();
        const context = contexts.get(event.contextId);
        if (!context) continue;
        const leaving = [context.main, ...(context.secondary ? [context.secondary] : [])];
        busy = true; animate(leaving, 'leave', undefined, () => { for (const item of leaving) finishGroup(item); removeContext(event.contextId); busy = false; });
      }
    }
    sync();
  }
  return {
    update(events: readonly ClashEvent[], active: ClashContext | null, animateEvents: boolean) {
      if (!animateEvents) {
        generation++; for (const node of running) node.remove(); running.clear(); cancelEntries(); cancelMoves(); seed(active);
        lastSeq = events.at(-1)?.seq ?? 0; sync(); return;
      }
      for (const event of events) if (event.seq > lastSeq) {
        const origins = event.kind === 'enter' ? new Map(event.group.cards.flatMap(card => {
          const origin = hooks.origin(event.group, card); return origin ? [[card.id, origin] as const] : [];
        })) : undefined;
        if (event.kind === 'enter') { reserved.set(event.group.id, event.group); hooks.motionStarted(event.group); }
        if (event.kind === 'move') pendingMoves.set(`${event.groupId}:${event.cardId}`, { cardId: event.cardId, to: event.to });
        queue.push({ event, origins });
      }
      lastSeq = events.at(-1)?.seq ?? lastSeq;
    },
    mount(nextTable: HTMLElement, nextProps: GameRoomProps, nextSeats: BattleView['seats'], fallback?: BattleView['revealedHandCard']) { table = nextTable; props = nextProps; seats = nextSeats; shownHand = fallback; sync(); pump(); },
    hasContent() { return contexts.size > 0 || queue.length > 0; },
    reset() { generation++; for (const node of running) node.remove(); running.clear(); cancelEntries(); cancelMoves(); contexts.clear(); order.length = 0; queue.length = 0; table = null; props = null; busy = false; lastSeq = 0; },
  };
}
