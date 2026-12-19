import { createDeckArrangementPicker } from './deck-arrangement.ts';
import type { DeckArrangementDraft } from './deck-arrangement.ts';
import { createPrivateDistributionPicker } from './private-distribution.ts';
import type { DistributionDraft } from './private-distribution.ts';
import { renderResponseHint } from './response-hint.ts';
import { findJudgmentIcon, zoneFlightEndScale, ZONE_FLIGHT_EASING, ZONE_FLIGHT_MS } from './zone-flight.ts';
import { createJudgmentDisplay } from './judgment-display.ts';
import { renderMarkdown } from './markdown.ts';
import type { GameRoomProps, Json } from '../../packages/protocol/index.ts';
import type { BattleView, Impact, JudgmentPresentationView } from './model.ts';
import { arrangeOpponents } from './seat-layout.ts';
import { cards as cardCatalog } from './cards/index.ts';
import { cardDisplayLabel } from './cards/display.ts';
import { registry } from './registry.ts';
import { elapsedLabel } from './log-time.ts';
import { healthImage } from './health-display.ts';
import { displayLogs } from './log-display.ts';
import { createFlightTracker } from './flight-tracker.ts';
import { createDiscardPresentation } from './discard-presentation.ts';
import { appendCardAttribution } from './card-attribution.ts';
import { createClashDisplay } from './clash-display.ts';
import { animateTargetLines } from './target-lines.ts';
import type { AudioSetting, AudioSettings } from './audio-settings.ts';

type Seat = BattleView['seats'][number];
type DisplayCard = NonNullable<BattleView['processingCards']>[number] | Seat['hand'][number];
type DebugCardFilter = 'all' | 'basic' | 'equipment' | 'trick' | 'delayed';
const phases = { prepare: '准备', judge: '判定', draw: '摸牌', play: '出牌', discard: '弃牌', end: '结束' };
const portraitFile = 'three-kingdoms-duel.hero.frontier-captain.portrait.jpg';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function control(text: string, click: () => void, disabled = false, className = '') {
  const node = el('button', className, text);
  node.type = 'button';
  node.onclick = click;
  node.disabled = disabled;
  return node;
}

export function judgmentCards(seat: Seat, props: GameRoomProps, own: boolean, presentation?: JudgmentPresentationView | null) {
  const pending = presentation?.stage === 'depart' && presentation.delayed && presentation.destinations?.some(move =>
    move.cardId === presentation.delayed?.id && move.to?.kind === 'judgment' && move.to.playerId === seat.id)
    ? presentation.delayed : null;
  const cards = [...(seat.judgmentCards ?? [])];
  if (pending && !cards.some(card => card.id === pending.id)) cards.push(pending);
  if (!cards.length) return null;
  const zone = el('div', `duel-judgments ${own ? 'own' : 'rival'}`);
  zone.setAttribute('aria-label', '判定区');
  for (const card of cards) {
    const icon = el('span', 'duel-judgment-card');
    icon.dataset.cardId = card.id;
    if (pending?.id === card.id) { icon.style.visibility = 'hidden'; icon.setAttribute('aria-hidden', 'true'); }
    icon.title = card.label;
    icon.setAttribute('aria-label', card.label);
    const image = el('img');
    image.alt = card.label;
    image.src = props.asset(`three-kingdoms-duel.card.${card.definitionId}.image.png`);
    image.onerror = () => { image.remove(); icon.textContent = card.label; };
    icon.append(image);
    zone.append(icon);
  }
  return zone;
}

function cardFaceType(card: DisplayCard): 'basic' | 'equipment' | 'trick' {
  return card.category === 'equipment' ? 'equipment'
    : card.displayType ? card.displayType
    : card.category === 'tactic' && card.definitionId !== 'standard-tao' ? 'trick'
    : card.category === 'response' && card.definitionId === 'standard-wuxie' ? 'trick' : 'basic';
}

function debugCardType(card: DisplayCard): Exclude<DebugCardFilter, 'all'> {
  const definition = card.definitionId && cardCatalog.get(card.definitionId);
  if (definition && (definition.category === 'attack' || definition.category === 'tactic') && definition.judgmentRuleId) return 'delayed';
  return cardFaceType(card);
}

function renderCardFace(tile: HTMLElement, card: DisplayCard, props: GameRoomProps) {
  tile.dataset.cardType = cardFaceType(card);
  const title = el('span', 'duel-card-title');
  const text = el('span', 'duel-card-title-text');
  text.setAttribute('aria-label', card.label);
  for (const character of Array.from(card.label)) {
    const letter = el('span', '', character);
    letter.setAttribute('aria-hidden', 'true');
    text.append(letter);
  }
  title.append(text);
  const artArea = el('span', 'duel-card-art-area');
  if (card.nature && card.nature !== 'normal') tile.dataset.cardNature = card.nature;
  if (card.definitionId?.startsWith('standard-') || card.definitionId?.startsWith('extra-')) {
    const art = el('img', 'duel-card-art');
    art.alt = '';
    art.onerror = () => { art.remove(); };
    art.src = props.asset(`three-kingdoms-duel.card.${card.definitionId}.image.png`);
    artArea.append(art);
  }
  tile.append(title, artArea, el('span', 'duel-card-description', card.description));
  if (card.suit && card.rank !== undefined) {
    const suits: Record<string, string> = { spade: '♠', heart: '♥', club: '♣', diamond: '♦' };
    const ranks: Record<number, string> = { 1: 'A', 11: 'J', 12: 'Q', 13: 'K' };
    const face = el('span', 'duel-card-face');
    face.append(document.createTextNode(suits[card.suit] ?? card.suit), el('span', 'duel-card-rank', String(ranks[card.rank] ?? card.rank)));
    if (card.suit === 'heart' || card.suit === 'diamond') face.classList.add('red');
    tile.append(face);
  }
  tile.setAttribute('aria-label', card.label);
}

function seatPanel(seat: Seat, isSelf: boolean, props: GameRoomProps, battle: BattleView, openHero: (id: string) => void, showWaiting = false, pilePopup?: { current: string | null }) {
  const card = el('div', 'duel-seat');
  const pendingHero = seat.heroPending === true;
  if (pendingHero) card.classList.add('awaiting-hero');
  card.dataset.seat = isSelf ? 'self' : 'rival';
  card.dataset.playerId = seat.id;
  card.dataset.camp = seat.identity === '赤营' ? 'ember' : 'ink';
  if (seat.eliminated) card.classList.add('eliminated');
  if (seat.faceDown) card.classList.add('face-down');
  if (seat.linked) {
    card.classList.add('linked');
    const chain = el('img', 'duel-chain-indicator'); chain.src = props.asset('tiesuo_mark.png'); chain.alt = '连环状态';
    card.append(chain);
  }
  const dying = !pendingHero && !seat.eliminated && (seat.dying ?? seat.hp <= 0);
  if (dying) card.classList.add('dying');
  if (seat.id === battle.activeId && !battle.winnerId && !battle.heroSelection) card.classList.add('acting');
  const portrait = el('img', 'duel-portrait');
  const portraitName = pendingHero ? 'hero_back.png' : seat.heroId === 'frontier-captain' || (!seat.heroId && seat.hero === '烽台校尉')
    ? portraitFile : seat.heroId ? `three-kingdoms-duel.hero.${seat.heroId}.portrait.jpg` : null;
  if (portraitName) {
    portrait.onerror = () => { portrait.hidden = true; };
    portrait.src = props.asset(portraitName);
  } else portrait.hidden = true;
  portrait.alt = pendingHero ? '尚未选择武将' : '';
  portrait.decoding = 'async';
  const health = el('div', 'duel-health');
  health.setAttribute('role', 'img');
  health.setAttribute('aria-label', `体力 ${seat.hp}/${seat.maxHp}`);
  if (seat.maxHp > 5 && seat.hp > 0) {
    health.classList.add('numeric');
    const value = el('span', 'duel-health-current', String(seat.hp));
    const limit = el('span', 'duel-health-max', String(seat.maxHp));
    health.append(value, limit);
  } else {
    for (let index = 0; index < seat.maxHp; index++) {
      const pip = el('img', 'duel-health-pip');
      pip.src = props.asset(index < seat.maxHp - seat.hp ? 'h4.png' : healthImage(seat.hp, seat.maxHp));
      pip.alt = '';
      health.append(pip);
    }
  }
  const nickname = el('span', 'duel-nickname');
  nickname.append(el('span', 'duel-nickname-text', seat.nickname));
  if (showWaiting) {
    nickname.classList.add('waiting');
    const icon = el('img', 'duel-waiting-icon'); icon.src = props.asset('waiting.gif'); icon.alt = '等待中'; nickname.append(icon);
  }
  nickname.title = seat.nickname;
  const member = props.room.members?.find(player => player.id === seat.id);
  if (member && !member.online) {
    const status = el('span', 'duel-connection-status', member.botTakeover ? '托管' : '断线');
    status.title = member.botTakeover ? '玩家已断线，机器人正在托管' : '玩家已断线，等待重连';
    status.setAttribute('aria-label', status.title);
    card.append(status);
  }
  const identityAssets: Record<string, string> = { '主公': 'identity_zhu.jpg', '忠臣': 'identity_zhong.jpg', '内奸': 'identity_nei.jpg', '反贼': 'identity_fan.jpg', '未知': 'identity_hidden.png' };
  const identity = el('span', 'duel-camp');
  const image = identityAssets[seat.identity];
  if (image) {
    identity.classList.add('duel-identity-image');
    const badge = el('img');
    badge.alt = seat.identity;
    badge.src = props.asset(image);
    badge.onerror = () => { identity.classList.remove('duel-identity-image'); identity.textContent = seat.identity; };
    identity.title = seat.identity;
    identity.append(badge);
  } else identity.textContent = seat.identity;
  if (seat.id === battle.activeId && !battle.winnerId && !seat.eliminated && !battle.heroSelection) {
    const turnIndicator = el('img', 'duel-turn-indicator');
    turnIndicator.src = props.asset('turn_indicator.gif');
    turnIndicator.alt = '当前回合';
    turnIndicator.title = '当前回合';
    turnIndicator.onerror = () => { turnIndicator.remove(); };
    card.append(turnIndicator);
  }
  card.append(portrait);
  if (!pendingHero) {
    const details = control('…', () => openHero(seat.id), false, 'duel-hero-detail-trigger');
    details.setAttribute('aria-label', '查看' + seat.hero + '的武将详情');
    details.title = '武将详情';
    card.append(el('span', 'duel-seat-frame'), el('strong', 'duel-hero', seat.hero), details);
  }
  card.append(identity, nickname);
  const decision = battle.bluffPresentation?.decisions.find(item => item.playerId === seat.id);
  if (decision) card.append(el('span', `duel-bluff-vote ${decision.challenged ? 'challenge' : 'trust'}`, decision.challenged ? '质疑！' : '不质疑'));
  if (seat.marks?.length) {
    const marks = el('div', 'duel-seat-skill-marks');
    for (const mark of seat.marks) { const badge = el('span', 'duel-seat-skill-mark', mark.label); badge.title = mark.description ?? mark.label; marks.append(badge); }
    card.append(marks);
  }
  if (seat.publicPiles?.length) {
    const piles = el('div', 'duel-seat-public-piles');
    for (const pile of seat.publicPiles) {
      const pileKey = `${seat.id}:${pile.id}`;
      const dialog = document.createElement('dialog');
      dialog.className = 'duel-discard-dialog';
      dialog.setAttribute('aria-label', `${seat.hero}的${pile.label}`);
      const heading = el('div', 'duel-discard-dialog-heading');
      heading.append(el('strong', '', `${seat.hero}的${pile.label}（${pile.cards.length}）`), control('关闭', () => dialog.close(), false, 'quiet'));
      const list = el('div', 'duel-revealed duel-discard-list');
      for (const face of pile.cards) { const tile = el('div', 'duel-card duel-table-card'); renderCardFace(tile, face, props); list.append(tile); }
      dialog.append(heading, list);
      dialog.addEventListener('close', () => { if (pilePopup?.current === pileKey) pilePopup.current = null; });
      if (pilePopup?.current === pileKey) afterMount(dialog, () => dialog.showModal());
      const badge = control(`${pile.label} ${pile.cards.length}`, () => { if (pilePopup) pilePopup.current = pileKey; dialog.showModal(); }, false, 'duel-seat-public-pile');
      badge.title = `查看${seat.hero}的${pile.label}`;
      badge.addEventListener('click', event => event.stopPropagation());
      piles.append(badge, dialog);
    }
    card.append(piles);
  }
  if (seat.faceDown) card.append(el('span', 'duel-face-down-label', '翻面'));
  const cardTargets = battle.orderedCardTargets;
  const role = cardTargets && (seat.id === cardTargets.primaryId ? cardTargets.labels[0] : seat.id === cardTargets.secondaryId ? cardTargets.labels[1] : null);
  if (role) card.append(el('span', 'duel-card-target-role', role));
  if (dying) { const label = el('span', 'duel-dying-label', '濒死'); label.setAttribute('role', 'status'); card.append(label); }
  if (seat.eliminated) card.append(el('span', 'duel-eliminated', '已退场'));
  if (!isSelf && !pendingHero) {
    const count = el('span', 'duel-hand-count', String(seat.handCount));
    count.setAttribute('role', 'img');
    count.setAttribute('aria-label', `对手手牌 ${seat.handCount} 张`);
    card.append(equipmentPanel(seat, 'duel-equipment', props), count);
    const judgments = judgmentCards(seat, props, false, battle.judgmentPresentation);
    if (judgments) card.append(judgments);
  }
  if (!pendingHero) card.append(health);
  return card;
}

function equipmentPanel(seat: Seat, className: string, props: GameRoomProps) {
  const equipment = el('div', className);
  equipment.setAttribute('aria-label', '装备');
  equipment.dataset.equipmentPlayer = seat.id;
  const slots: ReadonlyArray<readonly [string, 'weapon' | 'armor' | 'accessory1' | 'accessory2' | 'treasure']> = [
    ['武器', 'weapon'], ['防具', 'armor'], ['饰品 1', 'accessory1'], ['饰品 2', 'accessory2'],
    ...('treasure' in seat.equipment ? [['宝物', 'treasure'] as const] : []),
  ];
  equipment.classList.toggle('has-treasure', slots.length === 5);
  const suits: Record<string, string> = { spade: '♠', heart: '♥', club: '♣', diamond: '♦' };
  const ranks: Record<number, string> = { 1: 'A', 11: 'J', 12: 'Q', 13: 'K' };
  for (const [slot, key] of slots) {
    const slotNode = el('span', 'duel-slot');
    slotNode.dataset.equipmentSlot = key;
    const card = seat.equipmentCards?.[key];
    if (card) slotNode.dataset.cardId = card.id;
    const definition = card && cardCatalog.get(card.definitionId);
    const suffix = key === 'weapon' && card?.attackRange !== undefined ? `+${card.attackRange}`
      : key === 'accessory1' && definition?.description.includes('距离+1') ? '+1'
      : key === 'accessory2' && definition?.description.includes('距离-1') ? '-1' : '';
    if (className === 'duel-own-equipment' && card) {
      const face = el('span', 'duel-equipment-face', card.suit && card.rank !== undefined ? (suits[card.suit] ?? card.suit) + (ranks[card.rank] ?? card.rank) : '—');
      if (card.suit === 'heart' || card.suit === 'diamond') face.classList.add('red');
      const name = el('span', 'duel-equipment-name', card.label + suffix);
      const image = el('img', 'duel-equipment-art');
      image.alt = ''; image.src = props.asset('three-kingdoms-duel.card.' + card.definitionId + '.image.png');
      image.onerror = () => { image.hidden = true; };
      slotNode.title = slot + ' · ' + card.label + (key === 'weapon' && card.attackRange !== undefined ? ` · 攻击范围 ${card.attackRange}` : '');
      slotNode.append(face, name, image);
    } else if (className === 'duel-own-equipment') {
      slotNode.append(el('small', '', slot), el('span', '', seat.equipment[key] ?? '空'));
    } else if (card) {
      const face = el('span', 'duel-equipment-face', card.suit && card.rank !== undefined ? (suits[card.suit] ?? card.suit) + (ranks[card.rank] ?? card.rank) : '—');
      if (card.suit === 'heart' || card.suit === 'diamond') face.classList.add('red');
      slotNode.title = slot + ' · ' + card.label + (key === 'weapon' && suffix ? ` · 攻击范围 ${card.attackRange}` : '');
      slotNode.append(face, el('span', 'duel-equipment-name', card.label + suffix));
    }
    equipment.append(slotNode);
  }
  return equipment;
}

function afterMount(node: HTMLElement, run: () => void) {
  requestAnimationFrame(() => { if (node.isConnected) run(); });
}

function animateEffect(table: HTMLElement, impact: Pick<Impact, 'targetId' | 'label' | 'amount'> & Partial<Pick<Impact, 'nature'>>, kind: 'damage' | 'recovery', panels: ReadonlyMap<string, HTMLElement>, props: GameRoomProps, playLayer: HTMLElement, currentTarget: () => HTMLElement | undefined) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const target = panels.get(impact.targetId);
  const field = table.querySelector<HTMLElement>('.duel-center');
  if (!target || !field || !playLayer.isConnected) return;
  const ground = playLayer.getBoundingClientRect();
  const center = (node: HTMLElement) => {
    const box = node.getBoundingClientRect();
    return { x: box.left + box.width / 2 - ground.left, y: box.top + box.height / 2 - ground.top };
  };

  const middle = center(field);
  const to = center(target);
  const flight = el('span', 'duel-flight');
  flight.setAttribute('aria-hidden', 'true');
  const card = (impact.label === '杀' && impact.nature && impact.nature !== 'normal' ? cardCatalog.get('standard-sha') : undefined)
    ?? [...cardCatalog.values()].find(definition => definition.label === impact.label);
  const face = el('span', 'duel-card duel-impact-card');
  renderCardFace(face, { id: 'impact', label: cardDisplayLabel(card?.id ?? '', impact.label, impact.nature), definitionId: card?.id ?? '',
    description: card?.description ?? '', category: card?.category ?? 'attack', ...(impact.nature ? { nature: impact.nature } : {}) }, props);
  flight.append(face);
  const styles = getComputedStyle(table);
  for (const name of ['--hand-card-width', '--hand-card-height', '--card-background', '--card-base-title', '--card-trick-title', '--card-equipment-title']) {
    flight.style.setProperty(name, styles.getPropertyValue(name));
  }
  playLayer.append(flight);
  const box = face.getBoundingClientRect();
  face.style.transform = 'scale(' + (40 / (box.width || 130)) + ',' + (51 / (box.height || 180)) + ')';
  const flightFrame = (point: { x: number; y: number }, angle: number, scale: number, opacity: number) => ({
    transform: `translate(${point.x}px, ${point.y}px) translate(-50%, -50%) rotate(${angle}deg) scale(${scale})`, opacity,
  });
  const durationText = styles.getPropertyValue('--effect-flight-duration').trim();
  const durationMatch = /^(\d+(?:\.\d+)?)(ms|s)$/.exec(durationText);
  const duration = durationMatch ? Math.max(1, Number(durationMatch[1]) * (durationMatch[2] === 's' ? 1000 : 1)) : 1200;
  const easingText = styles.getPropertyValue('--effect-flight-easing').trim();
  const easing = easingText && CSS.supports('animation-timing-function', easingText) ? easingText : 'cubic-bezier(.25,.5,.6,.76)';
  const fadeText = styles.getPropertyValue('--effect-flight-fade-start').trim();
  const fadeStart = fadeText && Number.isFinite(Number(fadeText)) ? Math.max(0, Math.min(1, Number(fadeText))) : .9;
  const motion = flight.animate([
    { transform: flightFrame(middle, 0, 1, 1).transform },
    { transform: flightFrame(to, 12, .55, 0).transform },
  ], { duration, easing });
  flight.animate([{ opacity: 1, offset: 0 }, { opacity: 1, offset: fadeStart }, { opacity: 0, offset: 1 }],
    { duration, easing: 'linear' });
  motion.onfinish = () => {
    flight.remove();
    const liveTarget = currentTarget();
    if (!liveTarget?.isConnected || impact.amount <= 0) return;
    liveTarget.animate([
      { transform: 'translateX(0)', filter: 'brightness(1)' },
      { transform: kind === 'recovery' ? 'translateX(0)' : 'translateX(-5px)', filter: 'brightness(1.55)' },
      { transform: kind === 'recovery' ? 'translateX(0)' : 'translateX(4px)', filter: 'brightness(1.12)' },
      { transform: 'translateX(0)', filter: 'brightness(1)' },
    ], 280);
    const damage = el('span', 'duel-damage' + (kind === 'recovery' ? ' recovery' : ''), (kind === 'recovery' ? '+' : '−') + impact.amount);
    damage.setAttribute('aria-hidden', 'true');
    liveTarget.append(damage);
    damage.animate([
      { opacity: .65, transform: 'translateY(8px) scale(.8)' },
      { opacity: 1, transform: 'translateY(-6px) scale(1.18)', offset: .23 },
      { opacity: 0, transform: 'translateY(-28px) scale(.95)' },
    ], 550).onfinish = () => damage.remove();
  };
}

export function createBattleTable(audio: { get(): AudioSettings; set(name: AudioSetting, value: number): void }, playLayer: HTMLElement) {
  let menuOpen = false;
  let discardOpen = false;
  const pilePopup: { current: string | null } = { current: null };
  let logOpen = false;
  let heroDetailId: string | null = null;
  let skillDetail: string | null = null;
  let skillDetailScroll = 0;
  let skillImageOpen = false;
  let logScroll = 0;
  let logCount = 0;
  let logShowHero = true;
  let logRect: { x: number; y: number; width: number; height: number } | null = null;
  let matchId: string | null = null;
  let turn = 0;
  let animatedImpact: number | null = null;
  const flightTracker = createFlightTracker();
  const recoveryTracker = createFlightTracker<NonNullable<BattleView['recoveryEffects']>[number]>();
  const discardTracker = createFlightTracker<NonNullable<BattleView['discardFlights']>[number]>();
  const zoneTracker = createFlightTracker<NonNullable<BattleView['zoneFlights']>[number]>();
  const targetLineTracker = createFlightTracker<NonNullable<BattleView['targetLines']>[number]>();
  const discardPresentation = createDiscardPresentation();
  let lastTable: HTMLElement | null = null;
  let lastHandCards = new Map<string, HTMLElement>();
  let lastPanels = new Map<string, HTMLElement>();
  let turnFlight: { playerId: string; from: DOMRect; started: boolean; image?: HTMLImageElement; animation?: Animation } | null = null;
  function clearTurnFlight() {
    const previous = turnFlight;
    turnFlight = null;
    previous?.animation?.cancel();
    previous?.image?.remove();
    lastTable?.querySelector<HTMLElement>('.duel-turn-indicator')?.style.removeProperty('visibility');
  }
  let discardStageKey = '';
  let heldJudgmentDiscard: string | null = null;
  let lastJudgmentDiscardHeldId: string | null = null;
  const judgmentDisplay = createJudgmentDisplay(playLayer, renderCardFace, eventId => {
    if (heldJudgmentDiscard !== eventId) return;
    heldJudgmentDiscard = null;
    const { visible, settled } = discardPresentation.finish();
    if (!settled) return;
    const pile = lastTable?.querySelector<HTMLElement>('.duel-pile.discard');
    pile?.querySelector('.duel-discard-card')?.remove();
    if (pile && visible && lastProps) {
      const tile = el('div', 'duel-card duel-discard-card');
      renderCardFace(tile, visible, lastProps); pile.prepend(tile);
    }
  });
  let lastProps: GameRoomProps | null = null;
  const activeFlights = new Map<string, Set<HTMLElement>>();
  const flightDestinations = new Map<string, DOMRect>();
  const materialFlights = new Set<string>();
  const activeDiscards = new Map<string, Set<HTMLElement>>();
  const activeZones = new Map<string, Set<HTMLElement>>();
  const priorEquipment = new Map<string, HTMLElement>();
  let chosenZoneOrigin: DOMRect | null = null;
  let chosenZoneChoiceId: string | null = null;
  const delayedPickers = new Set<HTMLElement>();
  let animatedZoneChoice: string | null = null;
  function revealPicker(picker: HTMLElement, preparing = false) {
    picker.hidden = false;
    const id = picker.dataset.zoneChoice;
    const targetId = picker.dataset.zoneTarget;
    if (!id) return;
    const table = picker.closest<HTMLElement>('.duel-table');
    const target = [...(table?.querySelectorAll<HTMLElement>('.duel-seat[data-player-id]') ?? [])].find(node => node.dataset.playerId === targetId);
    const field = table?.querySelector<HTMLElement>('.duel-center');
    if (!table || !target || !field || !picker.isConnected) return;
    const from = target.getBoundingClientRect(), to = field.getBoundingClientRect();
    const x = to.left + to.width / 2, y = to.top + to.height / 2;
    picker.style.left = x + 'px'; picker.style.top = y + 'px';
    if (preparing) { animatedZoneChoice = id; return; }
    if (animatedZoneChoice === id || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const dx = from.left + from.width / 2 - x, dy = from.top + from.height / 2 - y;
    animatedZoneChoice = id;
    const flight = el('span', 'duel-card duel-zone-flight');
    flight.setAttribute('aria-hidden', 'true');
    flight.style.left = x + 'px'; flight.style.top = y + 'px';
    flight.style.setProperty('--zone-origin-x', dx + 'px');
    flight.style.setProperty('--zone-origin-y', dy + 'px');
    flight.style.setProperty('--card-back-background', getComputedStyle(table).getPropertyValue('--card-back-background'));
    flight.addEventListener('animationend', () => flight.remove(), { once: true });
    flight.addEventListener('animationcancel', () => flight.remove(), { once: true });
    playLayer.append(flight);
    picker.classList.add('duel-zone-opening');
  }
  let pendingMotions = 0;
  let motionGeneration = 0;
  function deferPicker(picker: HTMLElement) {
    if (pendingMotions > 0) { picker.hidden = true; delayedPickers.add(picker); }
  }
  function motionDone(generation: number) {
    if (generation !== motionGeneration) return;
    pendingMotions = Math.max(0, pendingMotions - 1);
    if (!pendingMotions) {
      for (const picker of delayedPickers) if (picker.isConnected) revealPicker(picker);
      delayedPickers.clear();
    }
  }
  const clashDisplay = createClashDisplay(playLayer, renderCardFace, {
    origin(group, card) {
      const source = group.playerId === lastProps?.player.id ? lastHandCards.get(card.id) ?? lastTable?.querySelector<HTMLElement>('.duel-hand')
        : lastPanels.get(group.playerId)?.querySelector<HTMLElement>('.duel-hand-count') ?? lastPanels.get(group.playerId);
      return source?.isConnected ? source.getBoundingClientRect() : undefined;
    },
    motionStarted(group) {
      pendingMotions++;
      for (const card of group.cards) if (!activeFlights.has(card.id)) activeFlights.set(card.id, new Set());
    },
    motionFinished(group) {
      for (const card of group.cards) {
        const hidden = activeFlights.get(card.id); activeFlights.delete(card.id);
        hidden?.forEach(tile => { tile.style.visibility = ''; });
      }
      motionDone(motionGeneration);
    },
    discardFinished() {
      const { visible, settled } = discardPresentation.finish();
      if (!settled) return;
      const pile = lastTable?.querySelector<HTMLElement>('.duel-pile.discard');
      pile?.querySelector('.duel-discard-card')?.remove();
      if (pile && visible && lastProps) { const tile = el('div', 'duel-card duel-discard-card'); renderCardFace(tile, visible, lastProps); pile.prepend(tile); }
    },
    zoneFinished(cardId) {
      const hidden = activeZones.get(cardId); activeZones.delete(cardId); priorEquipment.delete(cardId);
      hidden?.forEach(target => { target.querySelectorAll(':scope > .duel-slot').forEach(overlay => overlay.remove()); target.style.visibility = ''; });
    },
    hideFlight(cardId, node) { const hidden = activeFlights.get(cardId); if (hidden) { node.style.visibility = 'hidden'; hidden.add(node); } },
  });
  let handScroll = 0;
  let shown = false;
  let selectedCard: string | null = null;
  let selectedSkill: string | null = null;
  let selectedDeclaration: string | null = null;
  let declarationPicker: HTMLElement | null = null;
  let bluffMotionKey: string | null = null;
  let selectedResponseSkill: string | null = null;
  const selectedTargets = new Set<string>();
  const selectedMaterials = new Set<string>();
  const selectedDiscards = new Set<string>();
  const selectedDebugCards = new Set<string>();
  let choiceId: string | null = null;
  let debugCardFilter: DebugCardFilter = 'all';
  let deckArrangement: DeckArrangementDraft | null = null;
  let distributionDraft: DistributionDraft | null = null;
  let actionSerial = 0;
  let refreshControls: (() => void) | null = null;
  let pending = false;
  let discarding = false;

  function clearSelection() {
    selectedCard = null;
    selectedSkill = null;
    selectedDeclaration = null;
    declarationPicker?.remove(); declarationPicker = null;
    selectedResponseSkill = null;
    selectedTargets.clear();
    selectedMaterials.clear();
    selectedDiscards.clear();
    selectedDebugCards.clear();
  }

  return {
    reset() {
      logOpen = false;
      pilePopup.current = null;
      skillDetail = null;
      skillDetailScroll = 0;
      skillImageOpen = false;
      logScroll = 0;
      logCount = 0;
      logRect = null;
      matchId = null;
      heroDetailId = null;
      animatedZoneChoice = null;
      turn = 0;
      animatedImpact = null;
      flightTracker.reset();
      clashDisplay.reset();
      recoveryTracker.reset();
      discardTracker.reset();
      zoneTracker.reset();
      targetLineTracker.reset();
      judgmentDisplay.reset(); heldJudgmentDiscard = null; lastJudgmentDiscardHeldId = null; lastProps = null;
      discardPresentation.reset();
      lastTable = null;
      lastHandCards.clear();
      lastPanels.clear();
      clearTurnFlight();
      activeFlights.clear();
      flightDestinations.clear();
      materialFlights.clear();
      activeDiscards.clear();
      activeZones.clear();
      priorEquipment.clear();
      chosenZoneOrigin = null;
      chosenZoneChoiceId = null;
      delayedPickers.clear();
      pendingMotions = 0;
      motionGeneration++;
      playLayer.replaceChildren();
      handScroll = 0;
      shown = false;
      bluffMotionKey = null;
      choiceId = null;
      debugCardFilter = 'all';
      deckArrangement = null;
      distributionDraft = null;
      actionSerial++;
      refreshControls = null;
      pending = false;
      discarding = false;
      clearSelection();
    },
    render(props: GameRoomProps, battle: BattleView, preparing = false) {
      const self = battle.seats.find(seat => seat.id === props.player.id)!;
      const placement = arrangeOpponents(battle.seats, self.id);
      const active = battle.seats.find(seat => seat.id === battle.activeId)!;
      const finished = battle.result !== null;
      const paused = !props.connected || props.room.phase === 'paused';
      const response = battle.pendingAttack;
      const choice = battle.choice;
      const waitingInfo = paused ? { title: '对局暂停，等待玩家重连', own: false }
        : finished ? null : battle.waiting;
      const ownPlayWaiting = !!waitingInfo && waitingInfo.own && 'kind' in waitingInfo && waitingInfo.kind === 'play';
      const hiddenResponse = !!waitingInfo && 'kind' in waitingInfo && waitingInfo.kind === 'hidden-response';
      const showWaitingFor = (seat: Seat) => !seat.eliminated && (hiddenResponse || (!!waitingInfo && 'playerId' in waitingInfo && waitingInfo.playerId === seat.id));
      const ownChoice = !finished && !paused ? choice?.own ?? null : null;
      const judgmentBusy = !!battle.judgmentPresentation && ['enter', 'reveal', 'depart'].includes(battle.judgmentPresentation.stage);
      const cardBusy = !!battle.cardPresentation;
      const isMyTurn = !finished && !paused && !choice && !battle.heroSelection && !judgmentBusy && !cardBusy && battle.phase === 'play' && active.id === self.id;
      const nextChoiceId = ownChoice?.id ?? null;
      const nextMatch = !!props.room.matchId && matchId !== props.room.matchId;
      if (pilePopup.current && !battle.seats.some(seat => seat.publicPiles?.some(pile => `${seat.id}:${pile.id}` === pilePopup.current))) pilePopup.current = null;
      if (nextMatch || nextChoiceId !== choiceId) debugCardFilter = 'all';
      if (nextMatch) { pilePopup.current = null; targetLineTracker.reset(); judgmentDisplay.reset(); clashDisplay.reset(); heldJudgmentDiscard = null; lastJudgmentDiscardHeldId = null; heroDetailId = null; animatedZoneChoice = null; motionGeneration++; pendingMotions = 0; activeFlights.clear(); flightDestinations.clear(); materialFlights.clear(); activeDiscards.clear(); activeZones.clear(); priorEquipment.clear(); chosenZoneOrigin = null; chosenZoneChoiceId = null; delayedPickers.clear(); discardPresentation.reset(); playLayer.replaceChildren(); }
      const flights = battle.cardFlights ?? [];
      const animateFlights = !preparing && shown && !nextMatch && props.connected && !matchMedia('(prefers-reduced-motion: reduce)').matches;
      const bluff = battle.bluffPresentation;
      const bluffKey = bluff ? `${bluff.eventId}:${bluff.stage}` : null;
      const animateBluff = !!bluff && animateFlights && bluffKey !== bluffMotionKey;
      const bluffOriginNode = bluff?.stage === 'hidden' && animateBluff
        ? (bluff.playerId === self.id ? lastTable?.querySelector<HTMLElement>('.duel-hand')
          : lastPanels.get(bluff.playerId)?.querySelector<HTMLElement>('.duel-hand-count') ?? lastPanels.get(bluff.playerId)) : undefined;
      const bluffOrigin = bluffOriginNode?.isConnected ? bluffOriginNode.getBoundingClientRect() : undefined;
      bluffMotionKey = bluffKey;
      const newTargetLines = targetLineTracker.update(battle.targetLines ?? [], animateFlights);
      const allNewFlights = flightTracker.update(flights, animateFlights);
      const newFlights = allNewFlights.filter(flight => !flight.clashGroupId);
      const newRecoveries = recoveryTracker.update(battle.recoveryEffects ?? [], animateFlights);
      const presentation = battle.judgmentPresentation;
      const discardStage = battle.discardPresentation;
      const discardKey = discardStage ? `${discardStage.id}:${discardStage.stage}` : '';
      const animateDiscardStage = animateFlights && discardKey !== discardStageKey && (discardStage?.stage === 'enter' || discardStage?.stage === 'depart');
      const phaseDiscardOrigins = new Map<string, DOMRect>();
      const phaseDiscardLabelOrigin = discardStage?.stage === 'depart' ? lastTable?.querySelector<HTMLElement>('.duel-discard-slot > .duel-card-actor')?.getBoundingClientRect() : undefined;
      if (animateDiscardStage && discardStage) for (const card of discardStage.cards) {
        const origin = discardStage.stage === 'enter'
          ? (discardStage.playerId === self.id ? lastHandCards.get(card.id) : lastPanels.get(discardStage.playerId)?.querySelector<HTMLElement>('.duel-hand-count'))
          : [...(lastTable?.querySelectorAll<HTMLElement>('.duel-discard-slot [data-card-id]') ?? [])].find(node => node.dataset.cardId === card.id);
        if (origin?.isConnected) phaseDiscardOrigins.set(card.id, origin.getBoundingClientRect());
      }
      discardStageKey = discardKey;
      const judgmentIds = new Set(presentation ? [...(presentation.delayed ? [presentation.delayed.id] : []), ...(presentation.revealed ? [presentation.revealed.id] : [])] : []);
      const allNewDiscards = discardTracker.update(battle.discardFlights ?? [], animateFlights).filter(flight => !judgmentIds.has(flight.card.id));
      const allNewZones = zoneTracker.update(battle.zoneFlights ?? [], animateFlights).filter(flight => !flight.card || !judgmentIds.has(flight.card.id));
      const newDiscards = allNewDiscards.filter(flight => !flight.clashGroupId);
      const newZones = allNewZones.filter(flight => !flight.clashGroupId);
      clashDisplay.update(battle.clash?.events ?? [], battle.clash?.active ?? null, animateFlights);
      const holdDiscard = !!presentation && presentation.stage === 'depart' && lastJudgmentDiscardHeldId !== presentation.eventId &&
        !!presentation.destinations?.some(move => move.to?.kind === 'discard');
      if (holdDiscard) heldJudgmentDiscard = lastJudgmentDiscardHeldId = presentation!.eventId;
      const visibleDiscard = discardPresentation.update(battle.discardTop, allNewDiscards.length + (holdDiscard ? 1 : 0));
      const previousJudgmentIcon = presentation?.delayed && [...(lastTable?.querySelectorAll<HTMLElement>('.duel-judgment-card[data-card-id]') ?? [])]
        .find(node => node.dataset.cardId === presentation.delayed?.id);
      const judgmentOrigin = previousJudgmentIcon?.isConnected ? previousJudgmentIcon.getBoundingClientRect() : null;
      const generation = motionGeneration;
      pendingMotions += newFlights.length + newDiscards.length + newZones.length;
      const flightOrigins = new Map<number, DOMRect>();
      for (const flight of newFlights) {
        const origin = flight.playerId === self.id ? lastHandCards.get(flight.card.id) ?? lastTable?.querySelector<HTMLElement>('.duel-hand')
          : lastPanels.get(flight.playerId)?.querySelector<HTMLElement>('.duel-hand-count') ?? lastPanels.get(flight.playerId);
        if (origin?.isConnected) flightOrigins.set(flight.seq, origin.getBoundingClientRect());
        if (flight.materialGroup) materialFlights.add(flight.card.id); else materialFlights.delete(flight.card.id);
        if (!activeFlights.has(flight.card.id)) activeFlights.set(flight.card.id, new Set());
      }
      const discardOrigins = new Map<number, DOMRect>();
      const delayedDiscards = new Set<number>();
      for (const flight of newDiscards) {
        if (activeFlights.has(flight.card.id)) delayedDiscards.add(flight.seq);
        const origin = [...(lastTable?.querySelectorAll<HTMLElement>('.duel-center [data-card-id]') ?? [])].find(tile => tile.dataset.cardId === flight.card.id);
        if (origin?.isConnected) discardOrigins.set(flight.seq, origin.getBoundingClientRect());
        if (!activeDiscards.has(flight.card.id)) activeDiscards.set(flight.card.id, new Set());
      }
      const zoneOrigins = new Map<number, DOMRect>();
      const delayedZones = new Set<number>();
      for (const flight of allNewZones) {
        if (flight.card && flight.to.kind === 'equipment') {
          const destination = flight.to;
          const equipment = [...(lastTable?.querySelectorAll<HTMLElement>('[data-equipment-player]') ?? [])].find(node => node.dataset.equipmentPlayer === destination.playerId);
          const previous = [...(equipment?.querySelectorAll<HTMLElement>('[data-equipment-slot]') ?? [])].find(node => node.dataset.equipmentSlot === destination.slot);
          if (previous) priorEquipment.set(flight.card.id, previous.cloneNode(true) as HTMLElement);
        }
        if ((flight.card && activeFlights.has(flight.card.id)) || (flight.from.kind === 'deck' && activeFlights.size > 0)) delayedZones.add(flight.seq);
        let origin: HTMLElement | null | undefined;
        if (flight.from.kind === 'deck') origin = lastTable?.querySelector<HTMLElement>('.duel-pile.draw');
        else if (flight.from.kind === 'processing') {
          if (!delayedZones.has(flight.seq)) {
            origin = [...(lastTable?.querySelectorAll<HTMLElement>('.duel-center [data-card-id], .duel-shared-picker .duel-shared-card[data-card-id]') ?? [])].find(tile => tile.dataset.cardId === flight.card?.id);
          }
        } else if (flight.from.kind === 'hand' || flight.from.kind === 'private' || flight.from.kind === 'equipment' || flight.from.kind === 'judgment') {
          if (flight.to.kind === 'hand' && flight.to.playerId === self.id && chosenZoneOrigin) {
            zoneOrigins.set(flight.seq, chosenZoneOrigin); chosenZoneOrigin = null;
          } else {
            origin = flight.card ? [...(lastTable?.querySelectorAll<HTMLElement>('[data-card-id]') ?? [])].find(tile => tile.dataset.cardId === flight.card!.id) : undefined;
            origin ??= lastPanels.get(flight.from.playerId)?.querySelector<HTMLElement>('.duel-hand-count') ?? lastPanels.get(flight.from.playerId);
          }
        }
        if (!zoneOrigins.has(flight.seq) && origin?.isConnected) zoneOrigins.set(flight.seq, origin.getBoundingClientRect());
        if (flight.card && !flight.sharedGroupId && !activeZones.has(flight.card.id)) activeZones.set(flight.card.id, new Set());
      }
      if (chosenZoneChoiceId && chosenZoneChoiceId !== nextChoiceId) { chosenZoneOrigin = null; chosenZoneChoiceId = null; }
      const nextTurn = !nextMatch && shown && turn !== battle.turn;
      if (nextMatch) clearTurnFlight();
      if (nextTurn) {
        const previous = turnFlight?.image?.getBoundingClientRect() ?? lastTable?.querySelector<HTMLElement>('.duel-turn-indicator')?.getBoundingClientRect();
        clearTurnFlight();
        if (animateFlights && !paused && previous && battle.activeId && !battle.result) {
          turnFlight = { playerId: battle.activeId, from: previous, started: false };
        }
      }
      const impact = battle.impact;
      const newImpact = !preparing && shown && !nextMatch && impact && animatedImpact !== battle.impactSeq ? impact : null;
      if (nextMatch || nextTurn || nextChoiceId !== choiceId || (!isMyTurn && !ownChoice)) {
        discarding = false;
        pending = false;
        actionSerial++;
        clearSelection();
      } else if ((selectedCard && !self.hand.some(card => card.id === selectedCard && (discarding || card.canUse))) ||
                 (selectedSkill && !battle.skills.some(skill => skill.id === selectedSkill))) {
        clearSelection();
      }
      if (ownChoice && choice?.kind === 'debug-card') {
        const available = new Set((battle.debugCards ?? []).map(item => item.card.id));
        for (const id of selectedDebugCards) if (!available.has(id) || !ownChoice.cardIds.includes(id)) selectedDebugCards.delete(id);
      }
      choiceId = nextChoiceId;
      if (props.room.matchId) matchId = props.room.matchId;
      if (nextMatch) {
        animatedImpact = null;
        handScroll = 0;
      }
      animatedImpact = battle.impactSeq;
      turn = battle.turn;
      shown = true;

      const table = el('section', 'duel-table');
      table.classList.toggle('duel-harvest-active', !!battle.sharedCards?.length);
      table.setAttribute('aria-label', '边烽牌桌');
      const heroOverlay = el('div', 'duel-hero-detail-overlay');
      heroOverlay.hidden = true;
      heroOverlay.onclick = event => { if (event.target === heroOverlay) showHero(null); };
      const showHero = (id: string | null) => {
        heroDetailId = id;
        heroOverlay.replaceChildren();
        const seat = battle.seats.find(item => item.id === id);
        heroOverlay.hidden = !seat;
        if (!seat) return;
        const hero = seat.heroId ? registry.heroes.get(seat.heroId) : undefined;
        const dialog = el('section', 'duel-hero-detail');
        dialog.setAttribute('role', 'dialog'); dialog.setAttribute('aria-modal', 'true'); dialog.setAttribute('aria-label', seat.hero + '武将详情');
        const close = control('×', () => showHero(null), false, 'duel-hero-detail-close');
        close.setAttribute('aria-label', '关闭武将详情');
        const portrait = el('img', 'duel-hero-detail-portrait');
        portrait.alt = seat.hero + '立绘';
        portrait.src = props.asset(seat.heroId === 'frontier-captain' ? portraitFile : 'three-kingdoms-duel.hero.' + seat.heroId + '.portrait.jpg');
        portrait.onerror = () => { portrait.hidden = true; };
        const imageBox = el('div', 'duel-hero-detail-image');
        const portraitFrame = el('span', 'duel-seat-frame');
        portraitFrame.setAttribute('aria-hidden', 'true');
        imageBox.append(portrait, portraitFrame);
        const body = el('div', 'duel-hero-detail-content');
        const heading = el('div', 'duel-hero-detail-name'); heading.append(el('h2', '', seat.hero));
        const factions: Record<string, string> = { wei: '魏', shu: '蜀', wu: '吴', qun: '群', shen: '神' };
        if (hero?.faction) {
          const factionName = factions[hero.faction] ?? hero.faction;
          const badge = el('span', 'duel-hero-detail-faction');
          badge.title = factionName; badge.setAttribute('aria-label', '势力：' + factionName);
          if (['wei', 'shu', 'wu', 'qun'].includes(hero.faction)) {
            const icon = el('img'); icon.alt = factionName; icon.src = props.asset(hero.faction + '.png');
            icon.onerror = () => { badge.textContent = factionName; };
            badge.append(icon);
          } else badge.textContent = factionName;
          heading.append(badge);
        }
        const health = el('div', 'duel-hero-detail-health');
        for (let i = 0; i < (hero?.maxHp ?? seat.maxHp); i++) { const pip = el('img'); pip.src = props.asset('h1.png'); pip.alt = ''; health.append(pip); }
        health.setAttribute('aria-label', '武将体力上限 ' + (hero?.maxHp ?? seat.maxHp));
        heading.append(health);
        body.append(heading, el('h3', 'duel-hero-detail-section-title', '武将技能'));
        const skills = el('div', 'duel-hero-detail-skills');
        const heroSkills = (hero?.defaultSkillIds ?? []).flatMap(id => { const skill = registry.skills.get(id); return skill ? [skill] : []; });
        for (const skillId of hero?.defaultSkillIds ?? []) {
          const skill = registry.skills.get(skillId); if (!skill) continue;
          const row = el('div', 'duel-hero-detail-skill');
          const skillTitle = el('div', 'duel-hero-detail-skill-heading'); skillTitle.append(el('strong', '', skill.label));
          const storyUrl = props.asset(`three-kingdoms-duel.skill.${skill.assetName ?? skill.id}.image.png`);
          const storyButton = control('', () => {
            const overlay = el('div', 'duel-hero-story-overlay');
            overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true');
            overlay.setAttribute('aria-label', skill.label + '技能漫画');
            const viewer = el('div', 'duel-hero-story-viewer');
            const closeStory = () => { overlay.remove(); storyButton.focus(); };
            const closeButton = control('×', closeStory, false, 'duel-hero-story-close');
            closeButton.setAttribute('aria-label', '关闭技能漫画');
            const scroll = el('div', 'duel-hero-story-scroll');
            const image = el('img'); image.src = storyUrl; image.alt = skill.label + '技能漫画';
            scroll.append(image); viewer.append(scroll, closeButton); overlay.append(viewer);
            overlay.onclick = event => { if (event.target === overlay) closeStory(); };
            heroOverlay.append(overlay);
            viewer.querySelector<HTMLButtonElement>('button')?.focus();
          }, false, 'duel-hero-story-trigger');
          storyButton.hidden = true;
          storyButton.setAttribute('aria-label', '查看' + skill.label + '技能漫画');
          storyButton.title = '查看技能漫画';
          skillTitle.append(storyButton);
          const storyProbe = new Image();
          storyProbe.onload = () => { storyButton.hidden = false; };
          storyProbe.src = storyUrl;
          for (const type of skill.types ?? []) skillTitle.append(el('span', 'duel-hero-detail-skill-type', type));
          row.append(skillTitle, el('p', '', skill.description ?? '暂无技能说明。')); skills.append(row);
        }
        if (!skills.childElementCount) skills.append(el('p', '', '暂无武将技能。'));
        const biography = el('div', 'duel-hero-detail-bio', hero?.description ?? '暂无武将简介。');
        body.append(skills, el('h3', 'duel-hero-detail-section-title', '武将简介'), biography);
        if (hero) void fetch(props.asset(`three-kingdoms-duel.hero.${hero.id}.bio.txt`)).then(response => {
          if (!response.ok || !response.headers.get('content-type')?.includes('text/plain')) return null;
          return response.text();
        }).then(text => { if (text?.trim()) biography.innerHTML = renderMarkdown(text.trim()); }).catch(() => {});
        const faqSection = el('section', 'duel-hero-detail-faq');
        faqSection.hidden = true;
        body.append(faqSection);
        void Promise.all(heroSkills.map(async skill => {
          try {
            const response = await fetch(props.asset(`three-kingdoms-duel.skill.${skill.assetName ?? skill.id}.faq.txt`));
            if (!response.ok || !response.headers.get('content-type')?.includes('text/plain')) return null;
            const text = (await response.text()).trim();
            return text ? { label: skill.label, text } : null;
          } catch { return null; }
        })).then(entries => {
          const available = entries.filter(entry => entry !== null);
          if (!available.length) return;
          faqSection.append(el('h3', 'duel-hero-detail-section-title', '技能 FQA'));
          for (const entry of available) {
            const row = el('div', 'duel-hero-detail-skill');
            const faqText = el('div', 'duel-hero-detail-faq-text');
            faqText.innerHTML = renderMarkdown(entry.text);
            row.append(el('strong', 'duel-hero-detail-skill-heading', entry.label), faqText);
            faqSection.append(row);
          }
          faqSection.hidden = false;
        });
        const done = control('关闭', () => showHero(null), false, 'duel-hero-detail-done');
        const right = el('div', 'duel-hero-detail-right'); right.append(body, done);
        dialog.append(close, imageBox, right); heroOverlay.append(dialog);
      };
      table.append(heroOverlay);
      if (heroDetailId) showHero(heroDetailId);
      const banner = el('header', 'duel-topbar');
      const winners = battle.seats.filter(seat => battle.result?.winnerIds.includes(seat.id));
      const status = finished ? (winners.some(seat => seat.id === self.id) ? '你赢了'
        : winners.length ? winners.map(seat => seat.nickname).join('、') + ' 获胜' : '本局平局')
        : paused ? '对局暂停，等待玩家重连'
        : battle.heroSelection ? (battle.heroSelection.playerId === self.id ? '请选择武将' : '等待玩家选择武将')
        : judgmentBusy ? '正在展示判定' : cardBusy ? '正在展示卡牌' : ownChoice ? ownChoice.text : choice ? '等待玩家完成选择' : isMyTurn ? '你的回合' : (active.heroPending ? active.nickname : active.hero || active.nickname) + ' 的回合';
      const info = el('div', 'duel-top-info');
      const title = el('strong', 'duel-room-name', props.room.name);
      const mode = props.game.modes.find(mode => mode.id === props.room.modeId);
      title.title = props.room.name;
      const round = el('span', 'duel-round-number', `${mode?.label ?? props.game.name} · 第 ${battle.turn} 回合 · ${phases[battle.phase]}阶段`);
      const statusLabel = el('strong', 'duel-turn-status', status);
      if (finished || paused) statusLabel.setAttribute('role', 'status');
      info.append(title, round, statusLabel);
      banner.append(info);
      table.append(banner);

      const heroButtons: HTMLButtonElement[] = [];
      let syncDebugSelection = () => {};
      let deckPicker: ReturnType<typeof createDeckArrangementPicker> | null = null;
      if (choice?.kind === 'arrange-deck' && ownChoice && battle.arrangeDeckCards) {
        if (!deckArrangement || deckArrangement.choiceId !== ownChoice.id) {
          deckArrangement = { choiceId: ownChoice.id, topIds: battle.arrangeDeckCards.map(card => card.id), bottomIds: [] };
        }
        deckPicker = createDeckArrangementPicker(battle.arrangeDeckCards, deckArrangement,
          (element, card) => renderCardFace(element, card, props), (topIds, bottomIds) => {
            if (!pending && !paused) void submit({ type: 'choose', turn: battle.turn, choiceId: ownChoice.id,
              selection: 'arrange-deck', topIds, bottomIds });
          });
        table.append(deckPicker.element);
      } else deckArrangement = null;
      let distributionPicker: ReturnType<typeof createPrivateDistributionPicker> | null = null;
      if (choice?.kind === 'distribute-private' && ownChoice && battle.distributionCards) {
        if (!distributionDraft || distributionDraft.choiceId !== ownChoice.id) {
          distributionDraft = { choiceId: ownChoice.id, assignments: Object.fromEntries(battle.distributionCards.map(card => [card.id, self.id])) };
        }
        const players = battle.seats.filter(seat => ownChoice.playerIds?.includes(seat.id)).map(seat => ({ id: seat.id, nickname: seat.nickname }));
        distributionPicker = createPrivateDistributionPicker(battle.distributionCards, players, distributionDraft,
          (element, card) => renderCardFace(element, card, props), assignments => {
            if (!pending && !paused) void submit({ type: 'choose', turn: battle.turn, choiceId: ownChoice.id, selection: 'distribution', assignments });
          });
        table.append(distributionPicker.element);
      } else distributionDraft = null;
      if (battle.heroSelection) {
        const picker = el('div', 'duel-hero-picker duel-hero-selection');
        const chooser = battle.seats.find(seat => seat.id === battle.heroSelection!.playerId);
        picker.append(el('strong', '', chooser?.id === self.id ? '选择武将' : `等待 ${chooser?.nickname ?? '玩家'} 选择武将`));
        for (const hero of battle.heroSelection.options) {
          const button = control('', () => { if (!pending) void submit({ type: 'choose-hero', turn: battle.turn, heroId: hero.id }); }, paused || pending, 'duel-seat duel-hero-option');
          button.setAttribute('aria-label', '选择武将' + hero.label);
          const portrait = el('img', 'duel-portrait');
          portrait.alt = ''; portrait.decoding = 'async';
          portrait.onerror = () => { portrait.hidden = true; };
          portrait.src = props.asset(hero.id === 'frontier-captain' ? portraitFile : `three-kingdoms-duel.hero.${hero.id}.portrait.jpg`);
          button.append(portrait, el('span', 'duel-hero', hero.label));
          const definition = registry.heroes.get(hero.id);
          if (definition) {
            const health = el('span', 'duel-health');
            health.setAttribute('aria-label', '体力上限 ' + definition.maxHp);
            for (let i = 0; i < definition.maxHp; i++) {
              const pip = el('img', 'duel-health-pip'); pip.src = props.asset(healthImage(definition.maxHp, definition.maxHp)); pip.alt = '';
              health.append(pip);
            }
            button.append(health);
          }
          heroButtons.push(button);
          picker.append(button);
        }
        table.append(picker);
      }
      if (choice?.kind === 'select-player' && ownChoice?.options) {
        const picker = el('div', 'duel-hero-picker');
        const bluffQuestion = ownChoice.context?.kind === 'bluff-question';
        if (bluffQuestion) picker.classList.add('duel-bluff-challenge-picker');
        deferPicker(picker);
        picker.append(el('strong', '', ownChoice.text));
        for (const option of ownChoice.options) {
          const button = control(option.label, () => {
            if (!pending) void submit({ type: 'choose', turn: battle.turn, choiceId: ownChoice.id, selection: 'card', cardId: option.id });
          }, paused || pending);
          if (bluffQuestion) {
            button.className = `duel-bluff-decision ${option.id}`;
            button.replaceChildren(el('strong', '', option.id === 'challenge' ? '假' : '真'), el('span', '', option.label));
          }
          heroButtons.push(button);
          picker.append(button);
        }
        if (ownChoice.canPass) {
          const pass = control(ownChoice.passLabel ?? '不发动', () => {
            if (!pending) void submit({ type: 'choose', turn: battle.turn, choiceId: ownChoice.id, selection: 'pass' });
          }, paused || pending);
          heroButtons.push(pass);
          picker.append(pass);
        }
        table.append(picker);
      }
      if (choice?.kind === 'zone-card' && ownChoice && battle.zoneCards) {
        const picker = el('section', 'duel-shared-picker duel-zone-picker');
        deferPicker(picker);
        picker.setAttribute('role', 'dialog');
        picker.setAttribute('aria-label', ownChoice.text);
        picker.dataset.zoneChoice = ownChoice.id;
        if (ownChoice.targetId) picker.dataset.zoneTarget = ownChoice.targetId;
        afterMount(picker, () => { if (!picker.hidden) revealPicker(picker, preparing); });
        picker.dataset.zoneCount = String(new Set(battle.zoneCards.map(card => card.zone)).size);
        picker.append(el('strong', '', ownChoice.text));
        for (const [zone, label] of [['hand', '手牌'], ['equipment', '装备'], ['judgment', '判定牌'], ['public', '创']] as const) {
          const cards = battle.zoneCards.filter(card => card.zone === zone);
          if (!cards.length) continue;
          const group = el('div', 'duel-zone-group');
          group.append(el('strong', '', label));
          const list = el('div', 'duel-revealed duel-zone-cards');
          for (const option of cards) {
            const tile = control('', () => {
              if (!pending) { chosenZoneOrigin = tile.getBoundingClientRect(); chosenZoneChoiceId = ownChoice.id; void submit({ type: 'choose', turn: battle.turn, choiceId: ownChoice.id, selection: 'card', cardId: option.optionId }); }
            }, paused || pending, option.card ? 'duel-card duel-table-card' : 'duel-card duel-table-card duel-zone-card-back');
            if (option.card) renderCardFace(tile, option.card, props);
            else tile.setAttribute('aria-label', '选择一张手牌');
            heroButtons.push(tile);
            list.append(tile);
          }
          group.append(list);
          picker.append(group);
        }
        table.append(picker);
      }
      if (choice?.kind === 'debug-card' && ownChoice && battle.debugCards) {
        const picker = el('section', 'duel-shared-picker duel-zone-picker duel-debug-picker');
        picker.setAttribute('role', 'dialog'); picker.setAttribute('aria-label', ownChoice.text);
        const filterBar = el('div', 'duel-debug-filters');
        filterBar.setAttribute('role', 'group'); filterBar.setAttribute('aria-label', '筛选卡牌类型');
        const filters: { type: DebugCardFilter; button: HTMLButtonElement }[] = [];
        const groups: { label: string; heading: HTMLElement; empty: HTMLElement; cards: { type: Exclude<DebugCardFilter, 'all'>; tile: HTMLButtonElement }[] }[] = [];
        const selectedCount = el('span', 'duel-debug-selected-count');
        selectedCount.setAttribute('aria-live', 'polite');
        const take = control('确认取牌', () => {
          if (!pending && selectedDebugCards.size) void submit({ type: 'choose', turn: battle.turn, choiceId: ownChoice.id,
            selection: 'cards', cardIds: [...selectedDebugCards] });
        }, true);
        syncDebugSelection = () => {
          for (const group of groups) for (const card of group.cards) card.tile.setAttribute('aria-pressed', String(selectedDebugCards.has(card.tile.dataset.cardId!)));
          selectedCount.textContent = `已选择 ${selectedDebugCards.size} 张`;
          take.disabled = paused || pending || finished || selectedDebugCards.size === 0;
        };
        function updateDebugFilter() {
          for (const filter of filters) filter.button.setAttribute('aria-pressed', String(filter.type === debugCardFilter));
          for (const group of groups) {
            let count = 0;
            for (const card of group.cards) {
              const visible = debugCardFilter === 'all' || card.type === debugCardFilter;
              card.tile.style.display = visible ? '' : 'none';
              if (visible) count++;
            }
            group.heading.textContent = `${group.label}（${count}）`;
            group.empty.style.display = count ? 'none' : '';
          }
        }
        for (const [type, label] of [['all', '全部'], ['basic', '基本牌'], ['equipment', '装备牌'], ['trick', '锦囊（非延时）'], ['delayed', '延时锦囊']] as const) {
          const button = control(label, () => { debugCardFilter = type; updateDebugFilter(); }, paused || pending, 'duel-debug-filter');
          filters.push({ type, button }); heroButtons.push(button); filterBar.append(button);
        }
        picker.append(filterBar);
        for (const [zone, label] of [['deck', '牌堆'], ['discard', '弃牌堆']] as const) {
          const cards = battle.debugCards.filter(item => item.zone === zone);
          const group = el('div', 'duel-zone-group'); const heading = el('strong'); group.append(heading);
          const list = el('div', 'duel-revealed duel-zone-cards');
          const entries: { type: Exclude<DebugCardFilter, 'all'>; tile: HTMLButtonElement }[] = [];
          for (const { card } of cards) {
            const tile = control('', () => {
              if (pending) return;
              if (selectedDebugCards.has(card.id)) selectedDebugCards.delete(card.id); else selectedDebugCards.add(card.id);
              syncDebugSelection();
            }, paused || pending, 'duel-card duel-table-card');
            renderCardFace(tile, card, props); tile.dataset.cardId = card.id;
            entries.push({ type: debugCardType(card), tile }); heroButtons.push(tile); list.append(tile);
          }
          const empty = el('span', 'duel-debug-empty', '没有符合条件的牌'); list.append(empty);
          groups.push({ label, heading, empty, cards: entries });
          group.append(list); picker.append(group);
        }
        updateDebugFilter();
        const close = control('取消', () => { if (!pending) void submit({ type: 'choose', turn: battle.turn, choiceId: ownChoice.id, selection: 'pass' }); }, paused || pending, 'quiet');
        const actions = el('div', 'duel-toolbar duel-debug-actions');
        actions.append(selectedCount, take, close);
        heroButtons.push(take, close); picker.append(actions); syncDebugSelection(); table.append(picker);
      }
      if (battle.sharedCards?.length) {
        const picker = el('section', 'duel-shared-picker duel-zone-picker duel-harvest-picker');
        picker.dataset.zoneCount = '1';
        const previousPicker = lastTable?.querySelector<HTMLElement>('.duel-harvest-picker');
        if (!previousPicker?.isConnected || previousPicker.hidden) deferPicker(picker);
        picker.setAttribute('role', 'dialog');
        picker.setAttribute('aria-label', '五谷丰登待选牌');
        const chooser = battle.seats.find(seat => seat.id === battle.sharedChooserId);
        picker.append(el('strong', '', ownChoice && choice?.kind === 'shared-card' ? ownChoice.text : chooser ? `等待 ${chooser.hero || chooser.nickname} 选择牌` : '五谷丰登'));
        const cards = el('div', 'duel-revealed duel-zone-cards duel-shared-cards');
        for (const card of battle.sharedCards) {
          const tile = card.optionId && ownChoice ? control('', () => {
            if (!pending) void submit({ type: 'choose', turn: battle.turn, choiceId: ownChoice.id, selection: 'card', cardId: card.optionId! });
          }, paused || pending, 'duel-card duel-table-card duel-shared-card') : el('div', 'duel-card duel-table-card duel-shared-card');
          renderCardFace(tile, card, props);
          tile.dataset.cardId = card.id;
          if (card.selectedBy) {
            tile.classList.add('duel-shared-selected');
            const selected = battle.seats.find(seat => seat.id === card.selectedBy);
            tile.append(el('span', 'duel-shared-owner', selected?.hero || selected?.nickname || '玩家'));
          }
          if (tile instanceof HTMLButtonElement) heroButtons.push(tile);
          cards.append(tile);
        }
        picker.append(cards);
        table.append(picker);
      }

      const stage = el('div', 'duel-stage');
      stage.classList.toggle('has-sides', placement.west.length > 0 || placement.east.length > 0);
      const panels = new Map<string, HTMLElement>();
      const targets = new Map<string, HTMLButtonElement>();
      for (const edge of ['west', 'north', 'east'] as const) {
        const rail = el('div', 'duel-rail ' + edge);
        for (const seat of placement[edge]) {
          const panel = seatPanel(seat, false, props, battle, showHero, showWaitingFor(seat), pilePopup);
          const target = control('', () => {
            toggleTarget(seat.id);
            syncControls();
          }, true, 'duel-target duel-target-overlay');
          target.setAttribute('aria-label', '选择目标：' + (seat.hero || seat.nickname));
          panel.append(target);
          panels.set(seat.id, panel);
          targets.set(seat.id, target);
          rail.append(panel);
        }
        if (placement[edge].length) stage.append(rail);
      }

      const discardDialog = document.createElement('dialog');
      discardDialog.className = 'duel-discard-dialog';
      discardDialog.setAttribute('aria-label', '弃牌堆');
      const heading = el('div', 'duel-discard-dialog-heading');
      heading.append(el('strong', '', '弃牌堆（由早到晚）'), control('关闭', () => discardDialog.close(), false, 'quiet'));
      const discardList = el('div', 'duel-revealed duel-discard-list');
      for (const card of battle.discardCards ?? []) {
        const tile = el('div', 'duel-card duel-table-card');
        renderCardFace(tile, card, props);
        discardList.append(tile);
      }
      if (!battle.discardCards?.length) discardList.append(el('span', '', '暂无弃牌'));
      discardDialog.append(heading, discardList);
      discardDialog.addEventListener('close', () => { discardOpen = false; });
      table.append(discardDialog);
      if (discardOpen) afterMount(discardDialog, () => discardDialog.showModal());
      const field = el('div', 'duel-field');
      function pile(label: string, count: number, kind: string) {
        const node = el(kind === 'discard' ? 'button' : 'div', 'duel-pile ' + kind);
        if (node instanceof HTMLButtonElement) {
          node.type = 'button';
          node.setAttribute('aria-label', '查看弃牌堆');
          node.onclick = () => { discardOpen = true; discardDialog.showModal(); };
        }
        if (kind === 'discard' && visibleDiscard) {
          const tile = el('div', 'duel-card duel-discard-card');
          renderCardFace(tile, visibleDiscard, props);
          node.append(tile);
        }
        const caption = el('div', 'duel-pile-caption');
        caption.append(el('strong', '', String(count)), el('span', '', label));
        node.append(caption);
        return node;
      }
      const center = el('div', 'duel-center');
      const processingCards = (battle.processingCards ?? []).filter(card => !judgmentIds.has(card.id) && !card.clashGroupId);
      const shownHand = battle.revealedHandCard;
      const hasClash = clashDisplay.hasContent();
      if (hasClash) {
        const slots = el('div', 'duel-clash-slots');
        for (const name of ['main', 'secondary']) {
          const slot = el('div', 'duel-clash-slot'); slot.dataset.clashSlot = name;
          slot.setAttribute('aria-label', name === 'main' ? '主槽位' : '从槽位'); slots.append(slot);
        }
        center.append(slots);
      }
      if (discardStage) {
        const slot = el('div', 'duel-discard-slot');
        slot.setAttribute('aria-label', '弃牌槽位');
        const count = discardStage.cards.length;
        const scale = count <= 2 ? 1 : 2 / (1 + (count - 1) * .8);
        slot.style.setProperty('--discard-card-scale', String(scale));
        discardStage.cards.forEach((card, index) => {
          const entry = el('div', 'duel-center-card duel-clash-card');
          entry.style.left = `${count <= 1 ? 50 : 25 * scale + index * (100 - 50 * scale) / (count - 1)}%`;
          entry.style.transform = `translateX(-50%) scale(${scale})`;
          const tile = el('div', 'duel-card duel-table-card'); tile.dataset.cardId = card.id;
          renderCardFace(tile, card, props); entry.append(tile);
          if (animateDiscardStage) tile.style.visibility = 'hidden';
          slot.append(entry);
        });
        const label = appendCardAttribution(slot, battle.seats, discardStage.playerId, '弃牌');
        if (label && animateDiscardStage) label.style.visibility = 'hidden';
        center.append(slot);
      }
      if (processingCards.length || (shownHand && !hasClash)) {
        const revealed = el('div', 'duel-revealed');
        const count = processingCards.length + (shownHand && !hasClash ? 1 : 0);
        const groupUse = processingCards.some(card => card.groupUse);
        if (groupUse) revealed.classList.add('group-use');
        if (count > 3 && !groupUse) {
          revealed.classList.add('many');
          revealed.style.setProperty('--card-columns', String(Math.ceil(count / 2)));
        }
        for (const card of processingCards) {
          const entry = el('div', 'duel-center-card');
          const tile = el('div', 'duel-card duel-table-card');
          renderCardFace(tile, card, props);
          tile.dataset.cardId = card.id;
          entry.append(tile);
          const label = appendCardAttribution(entry, battle.seats, card.playedBy, '出牌');
          const hidden = activeFlights.get(card.id);
          if (hidden) { tile.style.visibility = 'hidden'; hidden.add(tile); if (label) { label.style.visibility = 'hidden'; hidden.add(label); } }
          revealed.append(entry);
        }
        if (shownHand && !hasClash) {
          const entry = el('div', 'duel-center-card');
          const tile = el('div', 'duel-card duel-table-card');
          renderCardFace(tile, shownHand.card, props);
          tile.dataset.cardId = shownHand.card.id;
          tile.dataset.revealedHandCardId = shownHand.card.id;
          entry.append(tile);
          const label = appendCardAttribution(entry, battle.seats, shownHand.playerId, '展示');
          const hidden = activeFlights.get(shownHand.card.id);
          if (hidden) { tile.style.visibility = 'hidden'; hidden.add(tile); if (label) { label.style.visibility = 'hidden'; hidden.add(label); } }
          revealed.append(entry);
        }
        center.append(revealed);
        if (shownHand && !hasClash) {
          const owner = battle.seats.find(seat => seat.id === shownHand.playerId);
          center.append(el('span', 'duel-fire-reveal', `${owner?.nickname ?? '角色'}展示的手牌`));
        }
      } else if (!hasClash && response) center.append(el('div', 'duel-last-card', response.label),
        el('span', '', `待结算伤害 ${response.damage}`));
      else if (!hasClash && !presentation) center.append(el('span', 'duel-center-mark', '烽'), el('span', '', '交锋区'));
      if (shownHand && hasClash) {
        const owner = battle.seats.find(seat => seat.id === shownHand.playerId);
        center.append(el('span', 'duel-fire-reveal', `${owner?.nickname ?? '角色'}展示的手牌`));
      }
      if (bluff) {
        const item = el('div', 'duel-bluff-presentation'); item.dataset.bluffId = bluff.eventId;
        item.setAttribute('aria-label', `${bluff.label}，${bluff.stage === 'hidden' ? '牌面未公开' : '已翻开'}`);
        const flip = el('div', `duel-bluff-flip ${bluff.stage === 'reveal' ? 'is-revealed' : 'is-hidden'}${bluff.stage === 'reveal' && animateBluff ? ' is-animating' : ''}`);
        const back = el('div', 'duel-bluff-back'); back.style.backgroundImage = `url("${props.asset('card_back_bg.png')}")`;
        flip.append(back);
        if (bluff.revealed) {
          const face = el('div', 'duel-card duel-table-card duel-bluff-front'); face.dataset.cardId = bluff.revealed.id;
          renderCardFace(face, bluff.revealed, props); flip.append(face);
        }
        const owner = battle.seats.find(seat => seat.id === bluff.playerId);
        item.append(flip, el('span', 'duel-bluff-label', `${owner?.hero ?? owner?.nickname ?? '角色'}·声明${bluff.label}`));
        center.append(item);
        if (bluffOrigin && animateBluff && bluff.stage === 'hidden') afterMount(flip, () => {
          if (typeof flip.animate !== 'function') return;
          const destination = flip.getBoundingClientRect();
          const dx = bluffOrigin.left + bluffOrigin.width / 2 - destination.left - destination.width / 2;
          const dy = bluffOrigin.top + bluffOrigin.height / 2 - destination.top - destination.height / 2;
          const scale = Math.min(1, bluffOrigin.width / (destination.width || 130), bluffOrigin.height / (destination.height || 180));
          flip.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${scale})` }, { transform: 'translate(0, 0) scale(1)' }],
            { duration: 450, easing: 'cubic-bezier(.22,.75,.25,1)' });
        });
      }
      field.append(pile('牌堆', battle.deckCount, 'draw'), center, pile('弃牌', battle.discardCount, 'discard'));
      stage.append(field);
      table.append(stage);

      const south = el('div', 'duel-south');
      const own = seatPanel(self, true, props, battle, showHero, showWaitingFor(self), pilePopup);
      panels.set(self.id, own);
      const ownTarget = control('', () => { toggleTarget(self.id); syncControls(); }, true, 'duel-target duel-target-overlay');
      ownTarget.setAttribute('aria-label', '选择目标：' + (self.hero || self.nickname));
      targets.set(self.id, ownTarget);
      own.append(ownTarget);
      const equipment = equipmentPanel(self, 'duel-own-equipment', props);
      const ownJudgments = judgmentCards(self, props, true, battle.judgmentPresentation);
      if (ownJudgments) equipment.append(ownJudgments);

      const toolbar = el('div', 'duel-toolbar');
      const hint = el('span', 'duel-hint');
      hint.setAttribute('aria-live', 'polite');
      hint.classList.toggle('own', waitingInfo?.own === true && !ownPlayWaiting);
      const handArea = el('div', 'duel-hand-area');
      const hand = el('div', 'duel-hand');
      hand.setAttribute('aria-label', '我的手牌');
      hand.onscroll = () => { handScroll = hand.scrollLeft; };
      handArea.append(hint, toolbar, hand);
      south.append(equipment, handArea, own);
      afterMount(hand, () => { hand.scrollLeft = handScroll; });
      table.append(south);
      const toggleDiscard = (cardId: string) => {
        if (!ownChoice || choice?.kind !== 'discard' || !ownChoice.cardIds.includes(cardId) || pending) return;
        if (selectedDiscards.has(cardId)) selectedDiscards.delete(cardId);
        else {
          const count = ownChoice.count ?? 1;
          if (count === 1) selectedDiscards.clear();
          if (selectedDiscards.size < count) selectedDiscards.add(cardId);
        }
        syncControls();
      };
      const equipmentChoices = [...equipment.querySelectorAll<HTMLElement>('.duel-slot[data-card-id]')];
      function toggleCardTargetMaterial(cardId: string) {
        if (!ownChoice || choice?.kind !== 'select-card-target' || !ownChoice.cardIds.includes(cardId) || pending) return;
        const selected = selectedMaterials.has(cardId);
        selectedMaterials.clear();
        if (!selected) selectedMaterials.add(cardId);
        selectedTargets.clear();
        syncControls();
      }
      function toggleEquipment(cardId: string) {
        if (ownChoice && choice?.kind === 'discard' && ownChoice.cardIds.includes(cardId)) return toggleDiscard(cardId);
        if (ownChoice && choice?.kind === 'select-card-target') return toggleCardTargetMaterial(cardId);
        const option = responseSelection() ?? skillSelection();
        if (!option?.materialIds.includes(cardId)) return;
        if (selectedMaterials.has(cardId)) selectedMaterials.delete(cardId);
        else if (selectedMaterials.size < ('materialMax' in option ? option.materialMax ?? option.materialCount : option.materialCount)) selectedMaterials.add(cardId);
        syncControls();
      }
      for (const slot of equipmentChoices) {
        slot.onclick = () => toggleEquipment(slot.dataset.cardId!);
        slot.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggleEquipment(slot.dataset.cardId!); } };
      }
      const cardButtons = new Map<string, HTMLButtonElement>();
      for (const card of self.hand) {
        const tile = control('', () => {
          if (ownChoice && choice?.kind === 'select-card-target') {
            toggleCardTargetMaterial(card.id);
          } else if (ownChoice && choice?.kind === 'discard') {
            toggleDiscard(card.id);
          } else if (selectedResponseSkill) {
            const conversion = responseSelection();
            if (selectedMaterials.has(card.id)) selectedMaterials.delete(card.id);
            else if (conversion?.materialIds.includes(card.id) && selectedMaterials.size < conversion.materialCount) selectedMaterials.add(card.id);
          } else if (selectedSkill) {
            const skill = skillSelection();
            if (selectedMaterials.has(card.id)) selectedMaterials.delete(card.id);
            else if (skill?.materialIds.includes(card.id) && selectedMaterials.size < (skill.materialMax ?? skill.materialCount)) selectedMaterials.add(card.id);
          } else {
            selectedCard = selectedCard === card.id ? null : card.id;
            selectedTargets.clear();
          }
          syncControls();
        }, !card.canUse, 'duel-card');
        renderCardFace(tile, card, props);
        if (card.stored) { tile.classList.add('stored'); tile.append(el('span', 'duel-stored-mark', '木牛')); }
        tile.dataset.cardId = card.id;
        tile.title = `${card.description}
来源：${card.source.packName}`;
        tile.dataset.card = card.id;
        cardButtons.set(card.id, tile);
        hand.append(tile);
      }
      if (!self.hand.length) hand.append(el('span', 'duel-empty', '无手牌'));

      async function submit(action: Json) {
        const serial = ++actionSerial;
        pending = true;
        syncControls();
        const accepted = await props.controls.play(action);
        if (serial !== actionSerial) return;
        pending = false;
        if (accepted) clearSelection();
        refreshControls?.();
      }
      const selection = () => self.hand.find(card => card.id === selectedCard);
      const selectedDeclarationOption = () => battle.skills.find(skill => skill.id === selectedSkill)?.declarations?.find(item =>
        `${item.definitionId}#${item.nature ?? 'normal'}` === selectedDeclaration);
      const skillSelection = () => {
        const skill = battle.skills.find(item => item.id === selectedSkill);
        if (!skill?.declarations) return skill;
        const declaration = selectedDeclarationOption();
        const material = [...selectedMaterials][0];
        const options = material ? declaration?.materials[material] : undefined;
        return { ...skill, materialIds: declaration ? Object.keys(declaration.materials) : [],
          targets: options ? options.targets : { ids: [], min: 1, max: 1 }, orderedTargets: options?.orderedTargets };
      };
      const responseSelection = () => ownChoice?.conversions?.find(option => option.skillId === selectedResponseSkill);
      const orderedSelection = () => skillSelection()?.orderedTargets ?? selection()?.orderedTargets;
      const targetSpec = () => {
        if (choice?.kind === 'select-card-target' && ownChoice) return { ids: ownChoice.cardTargets?.[[...selectedMaterials][0]] ?? [], min: 1, max: 1 };
        if (choice?.kind === 'select-players' && ownChoice) return { ids: ownChoice.playerIds ?? [], min: ownChoice.min ?? 1, max: ownChoice.max ?? 1 };
        const skill = skillSelection();
        const ordered = skill?.orderedTargets ?? selection()?.orderedTargets;
        if (ordered) {
          const first = [...selectedTargets][0];
          const ids = first ? [first, ...(ordered.pairs[first] ?? [])] : Object.keys(ordered.pairs);
          return { ...(skill?.targets ?? selection()!.targets!), ids };
        }
        return skill?.targets ?? selection()?.targets ?? null;
      };
      function autoTargetSelf(spec: ReturnType<typeof targetSpec>) {
        if (ownChoice || !spec || ('all' in spec && spec.all) || spec.ids.length !== 1 || spec.ids[0] !== self.id || spec.min !== 1) return false;
        const relation = skillSelection()?.targets.relation ?? selection()?.target;
        return relation === 'self' || relation == null;
      }
      function currentTargets() {
        const spec = targetSpec();
        if (spec && 'all' in spec && spec.all === true) return [...spec.ids];
        return autoTargetSelf(spec)
          ? [self.id] : [...selectedTargets].filter(id => spec?.ids.includes(id));
      }
      function toggleTarget(id: string) {
        const spec = targetSpec();
        if (!spec?.ids.includes(id)) return;
        if (selectedTargets.has(id)) {
          if (orderedSelection() && [...selectedTargets][0] === id) selectedTargets.clear();
          else selectedTargets.delete(id);
        } else {
          if (spec.max === 1) selectedTargets.clear();
          if (selectedTargets.size < spec.max) selectedTargets.add(id);
        }
      }
      function choose(selection: 'accept' | 'pass' | 'card', cardId?: string) {
        if (!ownChoice) return;
        void submit({ type: 'choose', turn: battle.turn, choiceId: ownChoice.id, selection, ...(cardId ? { cardId } : {}) });
      }
      const confirm = control('确认出牌', () => {
        const card = selection();
        const skill = skillSelection();
        if (pending) return;
        if (ownChoice) {
          const conversion = responseSelection();
          if (choice?.kind === 'select-players') {
            void submit({ type: 'choose', turn: battle.turn, choiceId: ownChoice.id, selection: 'players', playerIds: currentTargets() });
          } else if (choice?.kind === 'select-card-target' && selectedMaterials.size === 1 && currentTargets().length === 1) {
            void submit({ type: 'choose', turn: battle.turn, choiceId: ownChoice.id, selection: 'card-target', cardId: [...selectedMaterials][0], playerId: currentTargets()[0] });
          } else if (conversion && selectedMaterials.size === conversion.materialCount) {
            void submit({ type: 'choose', turn: battle.turn, choiceId: ownChoice.id, selection: 'conversion', skillId: conversion.skillId, materialIds: [...selectedMaterials] });
          } else if (choice?.kind === 'discard' && selectedDiscards.size === (ownChoice.count ?? 1)) {
            void submit({ type: 'choose', turn: battle.turn, choiceId: ownChoice.id, selection: 'cards', cardIds: [...selectedDiscards] });
          } else if (choice?.kind === 'trigger') choose('accept');
          else if (card?.canUse) choose('card', card.id);
        } else if (discarding && card) {
          void submit({ type: 'discard-card', turn: battle.turn, cardId: card.id });
        } else if (isMyTurn && skill) {
          const declaration = selectedDeclarationOption();
          void submit({
            type: 'use-skill', turn: battle.turn, skillId: skill.id,
            ...(declaration ? { declaredCardId: declaration.definitionId, ...(declaration.nature ? { declaredNature: declaration.nature } : {}) } : {}),
            materialIds: [...selectedMaterials], targetIds: currentTargets(),
          });
        } else if (isMyTurn && card?.canUse) {
          void submit({ type: 'play-card', turn: battle.turn, cardId: card.id, targetIds: currentTargets() });
        }
      }, true);
      const cancel = control('取消', () => {
        discarding = false;
        clearSelection();
        syncControls();
      }, true, 'quiet');
      const discard = control('弃牌', () => {
        if (pending) return;
        if (ownChoice) {
          if (ownChoice.canPass) choose('pass');
        } else if (isMyTurn) {
          if (discarding || !self.hand.some(card => !card.stored) || !battle.optionalDiscard) {
            void submit({ type: 'end-turn', turn: battle.turn });
          } else {
            discarding = true;
            clearSelection();
            syncControls();
          }
        }
      }, true, 'quiet');
      const recast = control('重铸', () => {
        const card = selection();
        if (card?.canRecast && isMyTurn && !ownChoice && !pending) void submit({ type: 'recast-card', turn: battle.turn, cardId: card.id });
      }, true, 'quiet');
      const skills = battle.skills.map(skill => control(skill.label, () => {
        if (skill.id === 'debug-take-card' && isMyTurn && !pending) {
          clearSelection();
          void submit({ type: 'use-skill', turn: battle.turn, skillId: skill.id, materialIds: [], targetIds: [] });
          return;
        }
        const toggle = selectedSkill !== skill.id;
        discarding = false;
        clearSelection();
        if (toggle) {
          selectedSkill = skill.id;
          if (skill.declarations) {
            const picker = el('div', 'duel-hero-picker duel-bluff-picker'); declarationPicker = picker;
            picker.setAttribute('role', 'dialog'); picker.setAttribute('aria-label', '选择声明的牌');
            picker.append(el('strong', '', '蛊惑：选择要声明的牌'));
            const list = el('div', 'duel-bluff-options');
            for (const declaration of skill.declarations) {
              const definition = cardCatalog.get(declaration.definitionId);
              if (!definition) continue;
              const button = control('', () => {
                selectedDeclaration = `${declaration.definitionId}#${declaration.nature ?? 'normal'}`;
                selectedMaterials.clear(); selectedTargets.clear(); picker.remove(); declarationPicker = null; syncControls();
              }, false, 'duel-card duel-table-card');
              renderCardFace(button, { id: `declaration-${declaration.definitionId}-${declaration.nature ?? 'normal'}`,
                definitionId: declaration.definitionId, label: declaration.label, description: definition.description, category: definition.category,
                ...(definition.displayType ? { displayType: definition.displayType } : {}), ...(declaration.nature ? { nature: declaration.nature } : {}) }, props);
              list.append(button);
            }
            picker.append(list, control('取消', () => { clearSelection(); syncControls(); }, false, 'quiet'));
            table.append(picker);
          }
        }
        syncControls();
      }, true, 'quiet'));
      const responseSkills = (ownChoice?.conversions ?? []).map(option => control(option.label, () => {
        const toggle = selectedResponseSkill !== option.skillId;
        clearSelection();
        if (toggle) selectedResponseSkill = option.skillId;
        syncControls();
      }, true, 'quiet'));
      function syncControls() {
        deckPicker?.setDisabled(paused || pending || finished);
        distributionPicker?.setDisabled(paused || pending || finished);
        for (const button of heroButtons) button.disabled = paused || pending || finished;
        syncDebugSelection();
        const card = selection();
        const skill = skillSelection();
        const ordered = skill?.orderedTargets ?? card?.orderedTargets;
        const conversion = responseSelection();
        const canAct = (isMyTurn || !!ownChoice) && !pending;
        const spec = targetSpec();
        const chosen = currentTargets();
        const selectingPlayers = !!ownChoice && choice?.kind === 'select-players';
        const selectingCardTarget = !!ownChoice && choice?.kind === 'select-card-target';
        const canTarget = !discarding && !pending && !!spec && (selectingPlayers || selectingCardTarget || (isMyTurn && !!(skill || card?.canUse))) &&
          !('all' in spec && spec.all === true) &&
          !autoTargetSelf(spec);
        const autoSelf = isMyTurn && !discarding && !pending && autoTargetSelf(spec);
        table.classList.toggle('choosing', !!canTarget);
        for (const [id, target] of targets) {
          panels.get(id)!.classList.toggle('targeted', ((!!canTarget || autoSelf) && chosen.includes(id)) || (!hiddenResponse && !!ownChoice && ownChoice.targetId === id) || (!canTarget && !!waitingInfo && 'playerId' in waitingInfo && waitingInfo.playerId === id) || (!paused && !finished && battle.sharedTargetId === id));
          target.disabled = !canTarget || !spec?.ids.includes(id);
          target.setAttribute('aria-pressed', String(chosen.includes(id)));
          const order = ordered ? chosen.indexOf(id) : -1;
          if (order >= 0 && ordered) target.dataset.targetLabel = ordered.labels[order];
          else delete target.dataset.targetLabel;
        }
        const trigger = choice?.kind === 'trigger';
        const selectingDiscard = discarding || choice?.kind === 'discard';
        const responseLabel = conversion ? registry.cards.get(conversion.definitionId)?.label ?? '牌' : '';
        confirm.textContent = ownChoice?.confirmLabel ?? (trigger ? '发动' : selectingCardTarget ? '确认发动' : selectingPlayers ? '确认目标' : selectingDiscard ? '确认弃牌' : conversion ? `确认以${conversion.materialCount}张牌出${responseLabel}` : ownChoice ? '确认响应'
          : skill ? '确认发动' : '确认出牌');
        const enoughTargets = !!spec && chosen.length >= spec.min && chosen.length <= spec.max;
        const valid = ownChoice ? (selectingCardTarget ? selectedMaterials.size === 1 && enoughTargets : selectingPlayers ? enoughTargets : conversion ? selectedMaterials.size === conversion.materialCount : choice?.kind === 'discard' ? selectedDiscards.size === (ownChoice.count ?? 1) : trigger || card?.canUse) : discarding ? !!card
          : enoughTargets && (skill ? selectedMaterials.size >= skill.materialCount && selectedMaterials.size <= (skill.materialMax ?? skill.materialCount) : card?.canUse);
        confirm.disabled = !canAct || !valid;
        cancel.disabled = (!card && !discarding && !skill && !conversion && !selectedMaterials.size && !selectedDiscards.size && !selectedTargets.size) || pending;
        discard.textContent = ownChoice ? (ownChoice.passLabel ?? (trigger ? '不发动' : choice?.kind === 'forced-attack' ? '交出武器' : '放弃响应'))
          : !battle.optionalDiscard ? '结束出牌' : discarding ? '跳过弃牌' : '弃牌';
        discard.hidden = !!ownChoice && !ownChoice.canPass;
        discard.disabled = !canAct || (!!ownChoice && !ownChoice.canPass);
        recast.hidden = !!ownChoice || !isMyTurn || !card?.canRecast || discarding || !!skill;
        recast.disabled = recast.hidden || pending;
        for (const [index, button] of skills.entries()) {
          button.disabled = !isMyTurn || pending;
          button.setAttribute('aria-pressed', String(battle.skills[index].id === selectedSkill));
        }
        for (const [index, button] of responseSkills.entries()) {
          button.disabled = !ownChoice || pending;
          button.setAttribute('aria-pressed', String(ownChoice?.conversions?.[index].skillId === selectedResponseSkill));
        }
        for (const slot of equipmentChoices) {
          const cardId = slot.dataset.cardId!;
          const selectable = !!(ownChoice && (choice?.kind === 'discard' || choice?.kind === 'select-card-target') && ownChoice.cardIds.includes(cardId) || conversion?.materialIds.includes(cardId) || skill?.materialIds.includes(cardId));
          slot.classList.toggle('selectable', selectable);
          if (selectable) slot.setAttribute('role', 'button'); else slot.removeAttribute('role');
          slot.setAttribute('aria-pressed', String(selectedDiscards.has(cardId) || selectedMaterials.has(cardId)));
          slot.setAttribute('aria-disabled', String(!canAct || !selectable));
          slot.tabIndex = canAct && selectable ? 0 : -1;
        }
        for (const handCard of self.hand) {
          const tile = cardButtons.get(handCard.id)!;
          tile.disabled = !canAct || (discarding && !!handCard.stored) || (!discarding && !(selectingCardTarget ? ownChoice!.cardIds.includes(handCard.id) : conversion ? conversion.materialIds.includes(handCard.id) : skill ? skill.materialIds.includes(handCard.id) : handCard.canUse));
          tile.setAttribute('aria-pressed', String(handCard.id === selectedCard || selectedMaterials.has(handCard.id) || selectedDiscards.has(handCard.id)));
        }
        const hintText = props.message || (finished ? status : paused ? '等待连接恢复' : pending ? '正在结算…' :
          conversion ? `请选择 ${conversion.materialCount} 张牌当${responseLabel}使用或打出（已选 ${selectedMaterials.size} 张）` :
          waitingInfo && !ownPlayWaiting ? (('detail' in waitingInfo && waitingInfo.detail) || waitingInfo.title) : ownChoice ? ownChoice.text : choice ? '等待玩家完成选择' : !isMyTurn ? '等待对手行动' :
          discarding ? '选择一张牌弃掉，或跳过弃牌' : skill && selectedMaterials.size < skill.materialCount ? '请选择技能材料' :
          ordered && !enoughTargets ? `请选择${ordered.labels[chosen.length]}的角色` :
          canTarget && !enoughTargets ? `请选择 ${spec.min}–${spec.max} 个目标` :
          card?.description ?? '选一张手牌，或结束出牌');
        renderResponseHint(hint, hintText);
        if (waitingInfo && !waitingInfo.own && 'playerId' in waitingInfo && waitingInfo.playerId && hintText === waitingInfo.title) {
          const waitingSeat = battle.seats.find(seat => seat.id === waitingInfo.playerId);
          const name = waitingSeat && (waitingSeat.heroPending ? waitingSeat.nickname : waitingSeat.hero || waitingSeat.nickname);
          const prefix = name ? `等待 ${name}` : '';
          if (prefix && hintText.startsWith(prefix)) {
            renderResponseHint(hint, prefix);
            const icon = el('img', 'duel-waiting-icon'); icon.src = props.asset('waiting.gif'); icon.alt = '等待中'; hint.append(icon);
            const rest = el('span'); renderResponseHint(rest, hintText.slice(prefix.length)); hint.append(...rest.childNodes);
          }
        }
      }
      refreshControls = syncControls;
      toolbar.append(confirm, cancel, discard, recast, ...skills, ...responseSkills);
      const menu = el('details', 'duel-menu');
      menu.append(el('summary', '', '菜单'));
      menu.open = menuOpen;
      menu.ontoggle = () => { menuOpen = menu.open; };
      const menuPanel = el('div', 'duel-menu-panel');
      const audioSettings = el('fieldset', 'duel-audio-settings');
      audioSettings.append(el('legend', '', '声音设置'));
      for (const [name, label] of [['bgm', '背景音乐'], ['effects', '游戏音效']] as const) {
        const row = el('label', 'duel-audio-setting');
        const text = el('span', '', label);
        const amount = el('output', '', audio.get()[name] + '%');
        const slider = el('input');
        slider.type = 'range'; slider.min = '0'; slider.max = '100'; slider.step = '1';
        slider.value = String(audio.get()[name]);
        slider.setAttribute('aria-label', label + '音量');
        slider.oninput = () => { audio.set(name, slider.valueAsNumber); amount.textContent = slider.value + '%'; };
        row.append(text, amount, slider);
        audioSettings.append(row);
      }
      menuPanel.append(audioSettings);
      if (!finished && props.room.hostId === self.id) {
        menuPanel.append(control('结束本局', props.controls.finish, paused, 'quiet'));
      }
      menuPanel.append(control(props.room.hostId === self.id ? '解散房间' : '退出房间',
        props.controls.leave, !props.connected, 'quiet'));
      menu.append(menuPanel);
      const logDialog = el('section', 'duel-log-dialog');
      const newLogEntries = nextMatch || battle.log.length > logCount;
      logCount = battle.log.length;
      logDialog.setAttribute('role', 'dialog');
      logDialog.setAttribute('aria-label', '结算记录');
      logDialog.hidden = !logOpen;
      const logHeading = el('div', 'duel-log-heading');
      const logControls = el('div', 'duel-log-controls');
      const heroLabel = el('label', 'duel-log-hero-toggle');
      const heroToggle = el('input');
      heroToggle.type = 'checkbox';
      heroToggle.checked = logShowHero;
      heroLabel.append(heroToggle, document.createTextNode('显示武将名称'));
      logControls.append(heroLabel, control('关闭', () => { logOpen = false; logDialog.hidden = true; }, false, 'quiet'));
      logHeading.append(el('strong', '', '结算记录'), logControls);
      const list = el('ol', 'duel-log-list');
      const skillAssets: Record<string, string> = Object.fromEntries([...registry.skills.values()].map(skill => [skill.label, skill.assetName ?? skill.id]));
      const detail = el('section', 'duel-skill-detail');
      const imageViewer = el('section', 'duel-skill-image-viewer');
      imageViewer.setAttribute('role', 'dialog');
      imageViewer.setAttribute('aria-label', '技能立绘原图');
      const closeImage = () => { skillImageOpen = false; imageViewer.hidden = true; };
      imageViewer.hidden = !skillImageOpen;
      detail.setAttribute('role', 'dialog');
      detail.setAttribute('aria-label', '技能详情');
      const showSkillDetail = (label: string | null, animate = false) => {
        if (label !== skillDetail) { skillDetailScroll = 0; closeImage(); }
        skillDetail = label;
        detail.replaceChildren();
        detail.hidden = !label;
        detail.classList.toggle('opening', animate && !!label);
        if (!label || !skillAssets[label]) return;
        const id = skillAssets[label];
        const heading = el('div', 'duel-skill-detail-heading');
        heading.append(el('strong', '', label), control('关闭', () => showSkillDetail(null), false, 'quiet'));
        const body = el('div', 'duel-skill-detail-body');
        const image = el('img', 'duel-skill-detail-image');
        image.alt = label + '技能立绘';
        image.src = props.asset(`three-kingdoms-duel.skill.${id}.image.png`);
        const imageButton = el('button', 'duel-skill-detail-image-button');
        imageButton.type = 'button';
        imageButton.setAttribute('aria-label', '查看' + label + '技能立绘原图');
        imageButton.title = '点击查看原图';
        imageButton.append(image);
        image.onerror = () => { imageButton.hidden = true; };
        const imageHeading = el('div', 'duel-skill-image-heading');
        imageHeading.append(el('strong', '', label + ' · 原图'), control('关闭', closeImage, false, 'quiet'));
        const imageScroll = el('div', 'duel-skill-image-scroll');
        const original = el('img', 'duel-skill-image-original');
        original.src = image.src;
        original.alt = image.alt;
        imageScroll.append(original);
        imageViewer.replaceChildren(imageHeading, imageScroll);
        imageButton.onclick = () => { skillImageOpen = true; imageViewer.hidden = false; };
        const faq = el('div', 'duel-skill-detail-faq', '正在加载常见问题…');
        body.onscroll = () => { skillDetailScroll = body.scrollTop; };
        body.append(imageButton, faq);
        detail.append(heading, body);
        void fetch(props.asset(`three-kingdoms-duel.skill.${id}.faq.txt`)).then(response => {
          if (!response.ok) throw new Error('素材不可用');
          return response.text();
        }).then(text => { faq.textContent = text.trim() || '暂无常见问题。'; body.scrollTop = skillDetailScroll; })
          .catch(() => { faq.textContent = '暂无法加载常见问题。'; });
      };
      showSkillDetail(skillDetail);
      const names = [...new Set(battle.seats.map(seat => seat.nickname).filter(Boolean))].sort((a, b) => b.length - a.length);
      const cardLabels = [...(battle.logCatalog?.cards ?? [])].filter(Boolean).sort((a, b) => b.length - a.length);
      const skillLabels = [...(battle.logCatalog?.skills ?? [])].filter(Boolean).sort((a, b) => b.length - a.length);
      const seatsById = new Map(battle.seats.map(seat => [seat.id, seat]));
      heroToggle.onchange = () => {
        logShowHero = heroToggle.checked;
        for (const player of list.querySelectorAll<HTMLElement>('.duel-log-player[data-player-id]')) {
          const seat = seatsById.get(player.dataset.playerId!);
          if (seat) player.textContent = logShowHero ? seat.hero : seat.nickname;
        }
      };
      for (const { index, event, players } of displayLogs(battle)) {
        const item = el('li');
        const time = el('time', 'duel-log-time', battle.logTimes?.[index] ?? '--:--:--');
        const elapsed = elapsedLabel(battle.logEpochs?.[index - 1], battle.logEpochs?.[index]);
        if (elapsed) time.append(el('span', 'duel-log-elapsed', elapsed));
        item.append(time);
        let position = 0;
        let quoted = false;
        while (position < event.length) {
          const identity = battle.logIdentities?.[String(index)];
          const identityImages: Record<string, string> = { '主公': 'identity_zhu.jpg', '忠臣': 'identity_zhong.jpg', '内奸': 'identity_nei.jpg', '反贼': 'identity_fan.jpg' };
          if (identity && event.startsWith('身份是' + identity, position) && identityImages[identity]) {
            item.append(document.createTextNode('身份是'));
            const image = el('img', 'duel-log-identity');
            image.alt = identity;
            image.title = identity;
            image.src = props.asset(identityImages[identity]);
            image.onerror = () => { image.replaceWith(document.createTextNode(identity)); };
            item.append(image);
            position += '身份是'.length + identity.length;
            continue;
          }
          const healthChange = /(?:失去|回复|恢复)\s*\d+\s*$/.exec(event.slice(0, position));
          if (event.startsWith('点体力', position) && healthChange) {
            item.append(document.createTextNode('点'));
            const health = el('img', 'duel-log-health');
            const lost = healthChange[0].startsWith('失去');
            health.src = props.asset(lost ? 'h3.png' : 'h1.png');
            health.onerror = () => {
              health.onerror = null;
              if (lost) health.style.filter = 'hue-rotate(240deg) saturate(1.5)';
              health.src = props.asset('three-kingdoms-duel.ui.health.full.png');
            };
            health.alt = '体力';
            item.append(health);
            position += '点体力'.length;
            continue;
          }
          if (!quoted && event[position] === '牌' && /(?:摸了?|获得(?:了)?)\s*(?:\d+|[一二三四五六七八九十]+)\s*张$/.test(event.slice(0, position))) {
            const cardBack = el('span', 'duel-pile draw duel-log-card-back');
            cardBack.setAttribute('role', 'img');
            cardBack.setAttribute('aria-label', '牌');
            item.append(cardBack);
            position++;
            continue;
          }
          const ref = players.find(entry => entry.start === position);
          if (ref) {
            const seat = seatsById.get(ref.playerId);
            const player = seat ? control(logShowHero ? seat.hero : seat.nickname, () => showHero(seat.id), false, 'duel-log-player') : el('span', 'duel-log-player', event.slice(position, position + ref.length));
            player.dataset.playerId = ref.playerId;
            player.title = seat ? '玩家：' + seat.nickname : '玩家';
            item.append(player);
            position += ref.length;
            continue;
          }
          const preceding = event.slice(0, position);
          const isSkill = /(?:发动|获得技能|失去技能)「$/.test(preceding);
          const isCard = /(?:「|」|使用|打出|弃置|装备|获取了|判定|的)$/.test(preceding);
          const label = (isSkill ? skillLabels : isCard ? cardLabels : []).find(value => event.startsWith(value, position));
          if (label) {
            const entity = isSkill && skillAssets[label] ? el('button', 'duel-log-skill', label) : el('span', isSkill ? 'duel-log-skill' : 'duel-log-card', label);
            if (entity instanceof HTMLButtonElement) { entity.type = 'button'; entity.onclick = () => showSkillDetail(label, true); }
            entity.title = (isSkill ? '技能：' : '牌：') + label;
            item.append(entity);
            position += label.length;
            continue;
          }
          const char = event[position];
          if (char === '「' || char === '【') quoted = true;
          const name = !quoted && !battle.logPlayers?.[index] ? names.find(value => event.startsWith(value, position)) : undefined;
          if (name) {
            const matches = battle.seats.filter(seat => seat.nickname === name);
            const seat = matches.length === 1 ? matches[0] : undefined;
            const player = seat ? control(logShowHero ? seat.hero : name, () => showHero(seat.id), false, 'duel-log-player') : el('span', 'duel-log-player', name);
            if (seat) player.dataset.playerId = seat.id;
            player.title = '玩家：' + name;
            item.append(player);
            position += name.length;
          } else {
            if ('♥♦♠♣'.includes(char)) item.append(el('span', 'duel-log-suit ' + ('♥♦'.includes(char) ? 'red' : 'black'), char));
            else item.append(document.createTextNode(char));
            if (char === '」' || char === '】') quoted = false;
            position++;
          }
        }
        list.append(item);
      }
      const content = el('div', 'duel-log-content');
      content.append(list);
      content.onscroll = () => { logScroll = content.scrollTop; };
      const resize = el('div', 'duel-log-resize');
      resize.setAttribute('aria-hidden', 'true');
      logDialog.append(logHeading, content, resize);
      const applyRect = () => {
        if (!logRect) return;
        const maxWidth = Math.max(1, window.innerWidth - 16);
        const maxHeight = Math.max(1, window.innerHeight - 16);
        logRect.width = Math.min(logRect.width, maxWidth);
        logRect.height = Math.min(logRect.height, maxHeight);
        // Keep a usable part of the heading visible, even after the viewport shrinks.
        const visible = Math.min(120, logRect.width / 2, window.innerWidth / 2);
        logRect.x = Math.max(visible - logRect.width, Math.min(logRect.x, window.innerWidth - visible));
        logRect.y = Math.max(-16, Math.min(logRect.y, window.innerHeight - 32));
        Object.assign(logDialog.style, {
          left: `clamp(calc(${visible}px - min(${logRect.width}px, 100vw - 16px)), ${logRect.x}px, calc(100vw - ${visible}px))`,
          top: `clamp(-16px, ${logRect.y}px, calc(100dvh - 32px))`,
          width: `${logRect.width}px`, height: `${logRect.height}px`, right: 'auto',
        });
      };
      const startDrag = (event: PointerEvent, resizing: boolean) => {
        if (event.button !== 0 || (event.target as Element).closest('button, input, label')) return;
        event.preventDefault();
        const box = logDialog.getBoundingClientRect();
        const initial = { x: box.left, y: box.top, width: box.width, height: box.height };
        const startX = event.clientX, startY = event.clientY;
        const handle = event.currentTarget as HTMLElement;
        handle.setPointerCapture(event.pointerId);
        handle.onpointermove = move => {
          const dx = move.clientX - startX, dy = move.clientY - startY;
          logRect = resizing
            ? { ...initial, width: Math.max(240, initial.width + dx), height: Math.max(150, initial.height + dy) }
            : { ...initial, x: initial.x + dx, y: initial.y + dy };
          applyRect();
        };
        handle.onpointerup = handle.onpointercancel = () => { handle.onpointermove = null; };
      };
      logHeading.onpointerdown = event => startDrag(event, false);
      resize.onpointerdown = event => startDrag(event, true);
      applyRect();
      table.append(logDialog, detail, imageViewer);
      if (logOpen) afterMount(content, () => { content.scrollTop = newLogEntries ? content.scrollHeight : logScroll; logScroll = content.scrollTop; });
      const logButton = control('结算记录', () => { logOpen = !logOpen; logDialog.hidden = !logOpen; if (logOpen) { content.scrollTop = content.scrollHeight; logScroll = content.scrollTop; } }, false, 'duel-log-button');
      banner.append(logButton, menu);
      table.oncontextmenu = event => {
        // 只确认已经选好的牌，保留弹窗和输入控件的右键菜单。
        const target = event.target as Element | null;
        if (event.button !== 2 || confirm.disabled || !(selectedCard || selectedMaterials.size || selectedDiscards.size) ||
            heroDetailId || skillDetail || skillImageOpen || target?.closest('[role="dialog"], input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
        event.preventDefault();
        confirm.click();
      };
      table.onkeydown = event => {
        if (event.key === 'Escape' && heroDetailId) { const story = heroOverlay.querySelector<HTMLElement>('.duel-hero-story-overlay'); if (story) story.remove(); else showHero(null); event.stopPropagation(); return; }
        if (event.key === 'Escape' && skillImageOpen) { closeImage(); event.stopPropagation(); return; }
        if (event.key === 'Escape' && skillDetail) { showSkillDetail(null); event.stopPropagation(); return; }
        if (event.key === 'Escape' && !discardOpen && !logOpen && !pilePopup.current && !cancel.disabled) {
          cancel.click();
          event.stopPropagation();
        }
      };
      syncControls();
      for (const target of table.querySelectorAll<HTMLElement>('.duel-hand [data-card-id], .duel-slot[data-card-id], .duel-judgment-card[data-card-id]')) {
        if (judgmentIds.has(target.dataset.cardId!)) target.style.visibility = 'hidden';
        const hidden = activeZones.get(target.dataset.cardId!);
        if (hidden) {
          const previous = priorEquipment.get(target.dataset.cardId!);
          if (previous && target.classList.contains('duel-slot')) {
            const overlay = previous.cloneNode(true) as HTMLElement;
            overlay.removeAttribute('data-card-id'); overlay.removeAttribute('data-equipment-slot');
            Object.assign(overlay.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', visibility: 'visible', pointerEvents: 'none' });
            target.style.position = 'relative'; target.append(overlay);
          }
          target.style.visibility = 'hidden'; hidden.add(target);
        }
      }
      lastTable = table;
      lastProps = props;
      if (turnFlight?.playerId === battle.activeId) {
        const indicator = table.querySelector<HTMLImageElement>('.duel-turn-indicator');
        if (indicator) indicator.style.visibility = 'hidden';
        const flight = turnFlight;
        if (!flight.started) afterMount(table, () => {
          if (turnFlight !== flight || flight.started || !table.isConnected || !playLayer.isConnected) return;
          const target = table.querySelector<HTMLImageElement>('.duel-turn-indicator');
          if (!target) { clearTurnFlight(); return; }
          const to = target.getBoundingClientRect();
          const image = target.cloneNode(true) as HTMLImageElement;
          image.className = 'duel-turn-flight';
          image.removeAttribute('style'); image.alt = ''; image.setAttribute('aria-hidden', 'true');
          Object.assign(image.style, { position: 'fixed', left: '0', top: '0', width: `${flight.from.width}px`, height: `${flight.from.height}px`,
            objectFit: 'contain', maxWidth: 'none', margin: '0', pointerEvents: 'none' });
          playLayer.append(image);
          flight.started = true; flight.image = image;
          const point = (box: DOMRect) => `translate(${box.left}px, ${box.top}px)`;
          const animation = image.animate([
            { transform: point(flight.from), width: `${flight.from.width}px`, height: `${flight.from.height}px` },
            { transform: point(to), width: `${to.width}px`, height: `${to.height}px` },
          ],
            { duration: 650, easing: 'cubic-bezier(.22,.75,.25,1)', fill: 'forwards' });
          flight.animation = animation;
          animation.onfinish = animation.oncancel = () => { if (turnFlight === flight) clearTurnFlight(); else image.remove(); };
        });
      }
      afterMount(table, () => judgmentDisplay.update(presentation, table, judgmentOrigin, props, animateFlights, preparing, battle.seats));
      lastHandCards = new Map(cardButtons);
      lastPanels = new Map(panels);
      if (!paused) for (const line of newTargetLines) {
        const run = () => requestAnimationFrame(() => {
          if (generation === motionGeneration && lastTable?.isConnected) animateTargetLines(playLayer, lastPanels, [line]);
        });
        if (line.delayMs) setTimeout(run, line.delayMs); else run();
      }
      clashDisplay.mount(table, props, battle.seats, shownHand);
      if (animateDiscardStage && discardStage) afterMount(table, () => {
        if (!table.isConnected || !playLayer.isConnected) return;
        const styles = getComputedStyle(table);
        for (const name of ['--hand-card-width', '--hand-card-height', '--card-background', '--card-base-title', '--card-trick-title', '--card-equipment-title']) playLayer.style.setProperty(name, styles.getPropertyValue(name));
        for (const card of discardStage.cards) {
          const target = [...table.querySelectorAll<HTMLElement>('.duel-discard-slot [data-card-id]')].find(node => node.dataset.cardId === card.id);
          const pile = table.querySelector<HTMLElement>('.duel-pile.discard');
          if (!target || !pile) continue;
          const slotBox = target.getBoundingClientRect();
          const from = phaseDiscardOrigins.get(card.id) ?? slotBox;
          const to = discardStage.stage === 'depart' ? pile.getBoundingClientRect() : slotBox;
          const tile = el('div', 'duel-card duel-play-card'); renderCardFace(tile, card, props); playLayer.append(tile);
          const width = tile.getBoundingClientRect().width || 130, height = tile.getBoundingClientRect().height || 180;
          const point = (box: DOMRect) => `translate(${box.left + box.width / 2}px, ${box.top + box.height / 2}px) translate(-50%, -50%) scale(${Math.min(1, box.width / width, box.height / height)})`;
          const animation = tile.animate([{ transform: point(from) }, { transform: point(to) }], { duration: 500, easing: 'cubic-bezier(.22,.75,.25,1)', fill: 'forwards' });
          const finish = () => { tile.remove(); if (discardStage.stage === 'enter') target.style.visibility = ''; };
          animation.onfinish = finish; animation.oncancel = finish;
        }
        const label = table.querySelector<HTMLElement>('.duel-discard-slot > .duel-card-actor');
        const pile = table.querySelector<HTMLElement>('.duel-pile.discard');
        if (label && pile) {
          const target = label.getBoundingClientRect();
          const origins = [...phaseDiscardOrigins.values()];
          const fromX = origins.length ? origins.reduce((sum, box) => sum + box.left + box.width / 2, 0) / origins.length : target.left + target.width / 2;
          const fromY = origins.length ? origins.reduce((sum, box) => sum + box.bottom, 0) / origins.length + 3 : target.top;
          const oldLabel = phaseDiscardLabelOrigin;
          const pileBox = pile.getBoundingClientRect();
          const floating = label.cloneNode(true) as HTMLElement;
          Object.assign(floating.style, { visibility: 'visible', top: '0', left: '0', right: 'auto', margin: '0' });
          playLayer.append(floating);
          const point = (x: number, y: number) => `translate(${x}px, ${y}px) translateX(-50%)`;
          const from = discardStage.stage === 'enter' ? point(fromX, fromY) : point((oldLabel ?? target).left + (oldLabel ?? target).width / 2, (oldLabel ?? target).top);
          const to = discardStage.stage === 'enter' ? point(target.left + target.width / 2, target.top) : point(pileBox.left + pileBox.width / 2, pileBox.bottom);
          const animation = floating.animate([{ transform: from, opacity: 1 }, { transform: to, opacity: discardStage.stage === 'enter' ? 1 : 0 }], { duration: 500, easing: 'cubic-bezier(.22,.75,.25,1)', fill: 'forwards' });
          const finish = () => { floating.remove(); if (discardStage.stage === 'enter') label.style.visibility = ''; };
          animation.onfinish = finish; animation.oncancel = finish;
        }
      });
      for (const flight of newFlights) {
        requestAnimationFrame(() => {
          const finish = () => {
            if (generation !== motionGeneration) return;
            const hidden = activeFlights.get(flight.card.id);
            activeFlights.delete(flight.card.id);
            hidden?.forEach(tile => { tile.style.visibility = ''; });
            motionDone(generation);
          };
          const current = lastTable;
          if (!current?.isConnected || !playLayer.isConnected) { finish(); return; }
          const center = current.querySelector<HTMLElement>('.duel-center');
          if (!center) { finish(); return; }
          const target = [...center.querySelectorAll<HTMLElement>('[data-card-id]')].find(tile => tile.dataset.cardId === flight.card.id);
          const fallbackSlot = shownHand?.card.id === flight.card.id ? center.querySelector<HTMLElement>('[data-clash-slot="secondary"]') : null;
          const targetBox = (target ?? fallbackSlot ?? center).getBoundingClientRect();
          const fallback = lastPanels.get(flight.playerId)?.getBoundingClientRect() ?? targetBox;
          const from = flightOrigins.get(flight.seq) ?? fallback;
          const styles = getComputedStyle(current);
          for (const name of ['--hand-card-width', '--hand-card-height', '--card-background', '--card-base-title', '--card-trick-title', '--card-equipment-title']) {
            playLayer.style.setProperty(name, styles.getPropertyValue(name));
          }
          const tile = el('div', 'duel-card duel-play-card');
          renderCardFace(tile, flight.card, props);
          const action = shownHand?.card.id === flight.card.id && shownHand.playerId === flight.playerId ? '展示' : '出牌';
          if (appendCardAttribution(tile, battle.seats, flight.playerId, action)) tile.classList.add('has-actor');
          playLayer.append(tile);
          const width = tile.getBoundingClientRect().width || 130;
          const height = tile.getBoundingClientRect().height || 180;
          // 牌已结算而处理区没有实体节点时，仍让同组牌分别落在交锋区两侧。
          const spacing = targetBox.width > 0 ? Math.min(width + 4, targetBox.width / (flight.materialGroup?.count ?? 1)) : width + 4;
          const offset = !target && flight.materialGroup ? (flight.materialGroup.index - (flight.materialGroup.count - 1) / 2) * spacing : 0;
          const destination = !target && flight.materialGroup ? {
            left: targetBox.left + targetBox.width / 2 + offset - width / 2,
            top: targetBox.top + targetBox.height / 2 - height / 2, width, height,
          } as DOMRect : targetBox;
          flightDestinations.set(flight.card.id, destination);
          if (flightDestinations.size > 128) flightDestinations.delete(flightDestinations.keys().next().value!);
          const point = (box: DOMRect, scale: number) => `translate(${box.left + box.width / 2}px, ${box.top + box.height / 2}px) translate(-50%, -50%) scale(${scale})`;
          const startScale = flight.playerId === self.id ? Math.min(1, from.width / width) : .55;
          const endScale = target ? Math.min(destination.width / width, destination.height / height) : 1;
          const animation = tile.animate([{ transform: point(from, startScale), opacity: .9 }, { transform: point(destination, endScale), opacity: 1 }],
            { duration: 500, easing: 'cubic-bezier(.22,.75,.25,1)', fill: 'forwards' });
          animation.onfinish = () => { tile.remove(); finish(); };
          animation.oncancel = () => { tile.remove(); finish(); };
        });
      }
      for (const flight of newDiscards) {
        const run = () => requestAnimationFrame(() => {
          if (generation !== motionGeneration) return;
          const finish = () => {
            if (generation !== motionGeneration) return;
            activeDiscards.delete(flight.card.id);
            const { visible, settled } = discardPresentation.finish();
            if (settled) {
              const pile = lastTable?.querySelector<HTMLElement>('.duel-pile.discard');
              pile?.querySelector('.duel-discard-card')?.remove();
              if (pile && visible) {
                const tile = el('div', 'duel-card duel-discard-card');
                renderCardFace(tile, visible, props);
                pile.prepend(tile);
              }
            }
            motionDone(generation);
          };
          const current = lastTable;
          const center = current?.querySelector<HTMLElement>('.duel-center');
          const pile = current?.querySelector<HTMLElement>('.duel-pile.discard');
          if (!current?.isConnected || !playLayer.isConnected || !center || !pile) { finish(); return; }
          const arrived = delayedDiscards.has(flight.seq) && materialFlights.has(flight.card.id) ? flightDestinations.get(flight.card.id) : undefined;
          const from = discardOrigins.get(flight.seq) ?? arrived ?? center.getBoundingClientRect();
          if (arrived) { flightDestinations.delete(flight.card.id); materialFlights.delete(flight.card.id); }
          const destination = pile.getBoundingClientRect();
          const styles = getComputedStyle(current);
          for (const name of ['--hand-card-width', '--hand-card-height', '--card-background', '--card-base-title', '--card-trick-title', '--card-equipment-title']) {
            playLayer.style.setProperty(name, styles.getPropertyValue(name));
          }
          const tile = el('div', 'duel-card duel-play-card');
          renderCardFace(tile, flight.card, props);
          playLayer.append(tile);
          const width = tile.getBoundingClientRect().width || 130;
          const height = tile.getBoundingClientRect().height || 180;
          const point = (box: DOMRect, scale: number) => `translate(${box.left + box.width / 2}px, ${box.top + box.height / 2}px) translate(-50%, -50%) scale(${scale})`;
          const startScale = discardOrigins.has(flight.seq) || arrived ? Math.min(from.width / width, from.height / height) : 1;
          const endScale = Math.min(destination.width / width, destination.height / height);
          const animation = tile.animate([{ transform: point(from, startScale), opacity: 1 }, { transform: point(destination, endScale), opacity: 1 }],
            { duration: 500, easing: 'cubic-bezier(.22,.75,.25,1)', fill: 'forwards' });
          animation.onfinish = () => { tile.remove(); finish(); };
          animation.oncancel = () => { tile.remove(); finish(); };
        });
        if (delayedDiscards.has(flight.seq)) setTimeout(run, 500); else run();
      }
      for (const flight of newZones) {
        const run = () => requestAnimationFrame(() => {
          if (generation !== motionGeneration) return;
          const finish = () => {
            if (generation !== motionGeneration) return;
            if (flight.card) {
              const hidden = activeZones.get(flight.card.id);
              activeZones.delete(flight.card.id);
              priorEquipment.delete(flight.card.id);
              hidden?.forEach(target => { target.querySelectorAll(':scope > .duel-slot').forEach(overlay => overlay.remove()); target.style.visibility = ''; });
            }
            motionDone(generation);
          };
          const current = lastTable;
          if (!current?.isConnected || !playLayer.isConnected) { finish(); return; }
          const to = flight.to;
          const playerId = 'playerId' in to ? to.playerId : '';
          let target: HTMLElement | null | undefined;
          if (to.kind === 'hand' && playerId !== self.id) target = lastPanels.get(playerId)?.querySelector<HTMLElement>('.duel-hand-count') ?? lastPanels.get(playerId);
          else if (to.kind === 'judgment' && flight.card) target = findJudgmentIcon(current, flight.card.id);
          else if (flight.card) target = [...current.querySelectorAll<HTMLElement>('.duel-hand [data-card-id], .duel-slot[data-card-id], .duel-judgment-card[data-card-id]')].find(node => node.dataset.cardId === flight.card!.id);
          target ??= to.kind === 'hand' && playerId === self.id ? current.querySelector<HTMLElement>('.duel-hand') : lastPanels.get(playerId);
          if (!target) { finish(); return; }
          const destination = target.getBoundingClientRect();
          const fallback = flight.from.kind === 'deck' ? current.querySelector<HTMLElement>('.duel-pile.draw') : current.querySelector<HTMLElement>('.duel-center');
          const from = zoneOrigins.get(flight.seq) ?? (flight.from.kind === 'processing' && flight.card ? flightDestinations.get(flight.card.id) : undefined) ?? fallback?.getBoundingClientRect() ?? destination;
          if (flight.from.kind === 'processing' && flight.card) flightDestinations.delete(flight.card.id);
          const styles = getComputedStyle(current);
          for (const name of ['--hand-card-width', '--hand-card-height', '--card-background', '--card-back-background', '--card-base-title', '--card-trick-title', '--card-equipment-title']) {
            playLayer.style.setProperty(name, styles.getPropertyValue(name));
          }
          const hiddenFace = !flight.card || flight.from.kind === 'deck' || flight.from.kind === 'hand';
          const tile = el('div', 'duel-card duel-play-card' + (hiddenFace ? ' back' : ''));
          if (flight.card && !hiddenFace) renderCardFace(tile, flight.card, props);
          playLayer.append(tile);
          const width = tile.getBoundingClientRect().width || 130;
          const height = tile.getBoundingClientRect().height || 180;
          const point = (box: DOMRect, scale: number) => `translate(${box.left + box.width / 2}px, ${box.top + box.height / 2}px) translate(-50%, -50%) scale(${scale})`;
          const startScale = flight.from.kind === 'processing' && !zoneOrigins.has(flight.seq) ? 1 : Math.min(1, from.width / width, from.height / height);
          const endScale = zoneFlightEndScale(destination, width, height);
          const animation = tile.animate([{ transform: point(from, startScale), opacity: 1 }, { transform: point(destination, endScale), opacity: 1 }],
            { duration: ZONE_FLIGHT_MS, easing: ZONE_FLIGHT_EASING, fill: 'forwards' });
          animation.onfinish = () => { tile.remove(); finish(); };
          animation.oncancel = () => { tile.remove(); finish(); };
        });
        if (delayedZones.has(flight.seq)) setTimeout(run, 500); else run();
      }
      if (newImpact && !paused) requestAnimationFrame(() => {
        if (generation !== motionGeneration || !lastTable?.isConnected) return;
        animateEffect(lastTable, newImpact, 'damage', lastPanels, props, playLayer, () => generation === motionGeneration ? lastPanels.get(newImpact.targetId) : undefined);
      });
      for (const recovery of newRecoveries) if (!paused) requestAnimationFrame(() => {
        if (generation !== motionGeneration || !lastTable?.isConnected) return;
        animateEffect(lastTable, recovery, 'recovery', lastPanels, props, playLayer, () => generation === motionGeneration ? lastPanels.get(recovery.targetId) : undefined);
      });
      if (nextTurn && !paused && !preparing) banner.classList.add('entered');
      if (finished && newImpact) banner.classList.add('conclusion');
      return table;
    },
  };
}
