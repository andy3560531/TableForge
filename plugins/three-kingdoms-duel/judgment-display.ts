import type { GameRoomProps } from '../../packages/protocol/index.ts';
import type { BattleView, CardZone, JudgmentPresentationView, PublicCard } from './model.ts';
import { judgmentRank, judgmentSuit } from './cards/judgment-text.ts';
import { JUDGMENT_FACE_HOLD_MS, JUDGMENT_REVEAL_MS } from './judgment-timing.ts';
import { findJudgmentIcon, zoneFlightEndScale, ZONE_FLIGHT_EASING, ZONE_FLIGHT_MS } from './zone-flight.ts';
import { appendCardAttribution } from './card-attribution.ts';

type RenderCard = (tile: HTMLElement, card: PublicCard, props: GameRoomProps) => void;

export function appendJudgmentResult(node: HTMLElement, text: string, card?: PublicCard) {
  const suit = card?.suit;
  if (!card || !suit || !['heart', 'diamond', 'spade', 'club'].includes(suit)) { node.textContent = text; return; }
  const name = judgmentSuit({ ...card, definition: card.definitionId, packId: '' });
  const rank = judgmentRank({ ...card, definition: card.definitionId, packId: '' });
  const position = text.indexOf(name);
  if (position < 0) { node.textContent = text; return; }
  const displayed = name + (rank && text.slice(position + name.length).startsWith(rank) ? rank : '');
  const face = document.createElement('span');
  face.className = 'duel-judgment-result-face ' + (suit === 'heart' || suit === 'diamond' ? 'red' : 'black');
  const symbols: Record<string, string> = { heart: '♥', diamond: '♦', spade: '♠', club: '♣' };
  face.textContent = symbols[suit] + displayed.slice(name.length);
  face.setAttribute('aria-label', displayed);
  node.replaceChildren(document.createTextNode(text.slice(0, position)), face, document.createTextNode(text.slice(position + displayed.length)));
}

/** 独立于牌桌重渲染的判定演示层；规则和时长由服务端阶段控制。 */
export function createJudgmentDisplay(layer: HTMLElement, renderCard: RenderCard, onDeparture: (eventId: string) => void) {
  let root: HTMLElement | null = null;
  let eventId: string | null = null;
  let stage: JudgmentPresentationView['stage'] | null = null;
  let delayed: HTMLElement | null = null;
  let revealed: HTMLElement | null = null;
  let revealedId: string | null = null;
  let resultLabel: HTMLElement | null = null;
  let departing = false;
  let currentTable: HTMLElement | null = null;
  let suppressMotion = false;
  const arrivedInJudgment = new Set<string>();
  let generation = 0;

  function reset() {
    const previous = eventId;
    generation++;
    root?.remove(); root = null; delayed = null; revealed = null; revealedId = null; resultLabel = null; currentTable = null; arrivedInJudgment.clear();
    eventId = null; stage = null;
    if (departing && previous) onDeparture(previous);
    departing = false;
  }
  function tile(card: PublicCard, props: GameRoomProps, back = false) {
    const node = document.createElement('div');
    node.className = 'duel-card duel-play-card' + (back ? ' back' : '');
    if (!back) renderCard(node, card, props);
    root!.append(node);
    return node;
  }
  function annotate(node: HTMLElement, view: JudgmentPresentationView, seats: BattleView['seats'], replacement = false) {
    node.querySelector(':scope > .duel-judgment-card-actors')?.remove();
    const labels = document.createElement('span');
    labels.className = 'duel-judgment-card-actors';
    appendCardAttribution(labels, seats, view.playerId, '判定');
    if (replacement && view.replacedBy) appendCardAttribution(labels, seats, view.replacedBy, '改判');
    node.classList.toggle('has-actor', labels.childElementCount > 0);
    if (labels.childElementCount) node.append(labels);
    if (replacement) {
      node.querySelector(':scope > .duel-judgment-source')?.remove();
      if (view.sourceName) {
        const source = document.createElement('span'); source.className = 'duel-judgment-source';
        source.textContent = `${view.sourceName} · 判定`; node.append(source);
      }
    }
  }
  function center(box: DOMRect) { return { x: box.left + box.width / 2, y: box.top + box.height / 2 }; }
  function transform(x: number, y: number, scale: number) {
    return `translate(${x}px, ${y}px) translate(-50%, -50%) scale(${scale})`;
  }
  function destination(table: HTMLElement, cardId: string, to: CardZone | null, fallback: DOMRect): DOMRect {
    if (!to) return fallback;
    if (to.kind === 'discard' || to.kind === 'deck') return table.querySelector<HTMLElement>('.duel-pile.' + (to.kind === 'deck' ? 'draw' : 'discard'))?.getBoundingClientRect() ?? fallback;
    if ('playerId' in to) {
      if (to.kind === 'judgment') {
        const icon = findJudgmentIcon(table, cardId);
        if (icon) return icon.getBoundingClientRect();
      }
      const panel = [...table.querySelectorAll<HTMLElement>('.duel-seat[data-player-id]')].find(node => node.dataset.playerId === to.playerId);
      if (to.kind === 'hand') return panel?.querySelector<HTMLElement>('.duel-hand-count')?.getBoundingClientRect() ?? panel?.getBoundingClientRect() ?? fallback;
      return panel?.getBoundingClientRect() ?? fallback;
    }
    return fallback;
  }
  function animate(node: HTMLElement, from: string, to: string, duration: number, easing: string, end?: () => void) {
    node.style.transform = to;
    const token = generation;
    if (suppressMotion || matchMedia('(prefers-reduced-motion: reduce)').matches) { end?.(); return; }
    const motion = node.animate([{ transform: from }, { transform: to }], { duration, easing });
    motion.onfinish = () => { if (token === generation) end?.(); };
  }
  function update(view: JudgmentPresentationView | null | undefined, table: HTMLElement, origin: DOMRect | null, props: GameRoomProps, animateInitial = false, preparing = false, visibleSeats?: BattleView['seats']) {
    suppressMotion = preparing;
    if (!view) { reset(); return; }
    const centerNode = table.querySelector<HTMLElement>('.duel-center');
    const draw = table.querySelector<HTMLElement>('.duel-pile.draw');
    if (!centerNode || !draw || !table.isConnected || !layer.isConnected) return;
    const newEvent = eventId !== view.eventId || !root?.isConnected;
    if (newEvent) {
      reset(); eventId = view.eventId;
      root = document.createElement('div'); root.className = 'duel-judgment-presentation';
      root.setAttribute('aria-hidden', 'true'); layer.append(root);
    }
    const styles = getComputedStyle(table);
    for (const name of ['--hand-card-width', '--hand-card-height', '--card-background', '--card-back-background', '--card-base-title', '--card-trick-title', '--card-equipment-title']) {
      layer.style.setProperty(name, styles.getPropertyValue(name));
    }
    currentTable = table;
    const previousStage = stage;
    const seats = visibleSeats ?? (props.room?.view as BattleView | null)?.seats ?? [];
    if (view.delayed && !delayed) delayed = tile(view.delayed, props);
    if (delayed) annotate(delayed, view, seats);
    const width = delayed?.offsetWidth || draw.offsetWidth || parseFloat(styles.getPropertyValue('--hand-card-width')) || 130;
    const height = delayed?.offsetHeight || draw.offsetHeight || parseFloat(styles.getPropertyValue('--hand-card-height')) || 180;
    const field = centerNode.getBoundingClientRect(), fieldCenter = center(field);
    // 判定始终预留两个槽位，与出牌的主、从槽位共用位置。
    const scale = matchMedia('(max-width: 360px)').matches ? .85 : 1;
    const offset = (width + 4) * scale / 2;
    const left = { x: fieldCenter.x - offset, y: fieldCenter.y - 13 * scale };
    const right = { x: fieldCenter.x + offset, y: fieldCenter.y - 13 * scale };
    const leftTransform = transform(left.x, left.y, scale);
    const rightTransform = transform(right.x, right.y, scale);
    const easing = styles.getPropertyValue('--judgment-flight-easing').trim() || 'cubic-bezier(.22,.75,.25,1)';
    const duration = (name: string, fallback: number, maximum: number) => {
      const value = styles.getPropertyValue(name).trim();
      const match = /^(\d+(?:\.\d+)?)(ms|s)$/.exec(value);
      const ms = match ? Number(match[1]) * (match[2] === 's' ? 1000 : 1) : fallback;
      return Math.max(0, Math.min(maximum, ms));
    };
    const enterMs = duration('--judgment-enter-duration', 600, 650);
    const flipMs = duration('--judgment-flip-duration', 140, 200);
    // 留出 0.6 秒正面展示；客户端动画不能超过服务端阶段时长。
    const drawMs = duration('--judgment-draw-duration', 450, JUDGMENT_REVEAL_MS - JUDGMENT_FACE_HOLD_MS - 2 * flipMs);
    const departMs = duration('--judgment-depart-duration', 550, 600);
    const changedCard = !!view.revealed && !!revealedId && view.revealed.id !== revealedId;
    if (changedCard) {
      generation++;
      revealed?.remove(); revealed = null; revealedId = null;
      resultLabel?.remove(); resultLabel = null;
      for (const label of layer.querySelectorAll<HTMLElement>('.duel-judgment-result.leaving')) {
        if (label.dataset.judgmentEventId === view.eventId) label.remove();
      }
    }
    if (revealed) annotate(revealed, view, seats, true);
    if (previousStage === view.stage && !changedCard) {
      for (const cardId of arrivedInJudgment) {
        const icon = findJudgmentIcon(table, cardId);
        if (icon) { icon.style.visibility = ''; icon.removeAttribute('aria-hidden'); }
      }
      return;
    }
    stage = view.stage;
    if (view.stage !== 'reveal' && resultLabel) {
      // 提示脱离判定动画容器，牌飞走及规则继续后仍可独立淡出。
      const fading = resultLabel;
      resultLabel = null;
      layer.append(fading);
      fading.classList.add('leaving');
      fading.addEventListener('animationend', event => {
        if (event.target === fading && event.animationName === 'duel-judgment-result-fade') fading.remove();
      });
      setTimeout(() => fading.remove(), 1800);
    }
    const showResult = () => {
      if (stage !== 'reveal' || !root?.isConnected || !view.resultText || resultLabel) return;
      resultLabel = document.createElement('div');
      resultLabel.className = 'duel-judgment-result';
      resultLabel.dataset.judgmentEventId = view.eventId;
      appendJudgmentResult(resultLabel, view.resultText, view.revealed);
      resultLabel.style.left = fieldCenter.x + 'px';
      resultLabel.style.top = (fieldCenter.y - height * scale / 2 - 12) + 'px';
      root.append(resultLabel);
    };
    if (view.stage === 'enter' && delayed) {
      const start = center(origin ?? [...table.querySelectorAll<HTMLElement>('.duel-seat[data-player-id]')].find(node => node.dataset.playerId === view.playerId)?.getBoundingClientRect() ?? field);
      const startScale = origin ? Math.max(.08, Math.min(scale, origin.width / width, origin.height / height)) : .3;
      animate(delayed, transform(start.x, start.y, startScale), leftTransform, enterMs, easing);
      return;
    }
    if (delayed) delayed.style.transform = leftTransform;
    if (view.revealed && !revealed) {
      const showFlight = !preparing && view.stage === 'reveal' && (!newEvent || animateInitial);
      const fromPlayer = !!view.replacedBy;
      revealed = tile(view.revealed, props, showFlight && !fromPlayer);
      annotate(revealed, view, seats, true);
      revealedId = view.revealed.id;
      if (showFlight) {
        const card = view.revealed;
        const element = revealed;
        const source = view.replacedBy ? [...table.querySelectorAll<HTMLElement>('.duel-seat[data-player-id]')].find(node => node.dataset.playerId === view.replacedBy) : undefined;
        const start = center((source ?? draw).getBoundingClientRect());
        animate(element, transform(start.x, start.y, Math.min(scale, draw.getBoundingClientRect().width / width)), rightTransform, drawMs, easing, () => {
          if (!root?.isConnected || stage !== 'reveal') return;
          if (fromPlayer) { showResult(); return; }
          if (matchMedia('(prefers-reduced-motion: reduce)').matches) { element.classList.remove('back'); renderCard(element, card, props); annotate(element, view, seats, true); showResult(); return; }
          const first = element.animate([{ transform: rightTransform + ' scaleX(1)' }, { transform: rightTransform + ' scaleX(0)' }], { duration: flipMs, easing: 'ease-in' });
          const token = generation;
          first.onfinish = () => {
            if (token !== generation || !root?.isConnected) return;
            element.classList.remove('back'); renderCard(element, card, props); annotate(element, view, seats, true);
            const second = element.animate([{ transform: rightTransform + ' scaleX(0)' }, { transform: rightTransform + ' scaleX(1)' }], { duration: flipMs, easing: 'ease-out' });
            second.onfinish = () => { if (token === generation) showResult(); };
          };
        });
      } else { revealed.style.transform = rightTransform; showResult(); }
    } else if (revealed) revealed.style.transform = rightTransform;
    if (view.stage !== 'depart') return;
    departing = true;
    const moves = view.destinations ?? [];
    const pieces = [...(view.delayed && delayed ? [{ card: view.delayed, node: delayed, from: leftTransform }] : []), ...(view.revealed && revealed ? [{ card: view.revealed, node: revealed, from: rightTransform }] : [])];
    let remaining = pieces.length;
    if (!remaining) { departing = false; onDeparture(view.eventId); return; }
    const done = () => {
      remaining--;
      if (!remaining && departing && eventId === view.eventId) { departing = false; onDeparture(view.eventId); }
    };
    for (const piece of pieces) {
      const to = moves.find(move => move.cardId === piece.card.id)?.to ?? null;
      const target = destination(table, piece.card.id, to, field);
      const end = center(target);
      const targetScale = to?.kind === 'judgment' ? zoneFlightEndScale(target, width, height)
        : Math.max(.12, Math.min(scale, target.width / width, target.height / height));
      animate(piece.node, piece.from, transform(end.x, end.y, targetScale),
        to?.kind === 'judgment' ? ZONE_FLIGHT_MS : departMs, to?.kind === 'judgment' ? ZONE_FLIGHT_EASING : easing, () => {
          if (to?.kind === 'judgment') {
            arrivedInJudgment.add(piece.card.id);
            const icon = findJudgmentIcon(currentTable ?? table, piece.card.id);
            if (icon) { icon.style.visibility = ''; icon.removeAttribute('aria-hidden'); piece.node.style.visibility = 'hidden'; }
          }
          done();
        });
    }
  }
  return { update, reset };
}
