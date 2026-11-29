import type { GameRoomProps, Json } from '../../packages/protocol/index.ts';
import type { BattleView, Impact } from './model.ts';
import { arrangeOpponents } from './seat-layout.ts';

type Seat = BattleView['seats'][number];
const cardCategories = { attack: '攻击', tactic: '战术', response: '响应', equipment: '装备' };
const portraitFile = 'three-kingdoms-duel.hero.frontier-captain.portrait.jpg';
const healthFiles = {
  full: 'three-kingdoms-duel.ui.health.full.png',
  empty: 'three-kingdoms-duel.ui.health.empty.png',
};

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

function seatPanel(seat: Seat, isSelf: boolean, props: GameRoomProps, battle: BattleView) {
  const card = el('div', 'duel-seat');
  card.dataset.seat = isSelf ? 'self' : 'rival';
  card.dataset.playerId = seat.id;
  card.dataset.camp = seat.identity === '赤营' ? 'ember' : 'ink';
  if (seat.id === battle.activeId && !battle.winnerId) card.classList.add('acting');
  const portrait = el('img', 'duel-portrait');
  portrait.src = props.asset(portraitFile);
  portrait.alt = '';
  portrait.decoding = 'async';
  const health = el('div', 'duel-health');
  health.setAttribute('role', 'img');
  health.setAttribute('aria-label', `体力 ${seat.hp}/${seat.maxHp}`);
  if (seat.maxHp > 5) {
    health.classList.add('numeric');
    const value = el('span', 'duel-health-current', String(seat.hp));
    const limit = el('span', 'duel-health-max', String(seat.maxHp));
    health.append(value, limit);
  } else {
    for (let index = 0; index < seat.maxHp; index++) {
      const pip = el('img', 'duel-health-pip');
      pip.src = props.asset(index < seat.maxHp - seat.hp ? healthFiles.empty : healthFiles.full);
      pip.alt = '';
      health.append(pip);
    }
  }
  card.append(portrait, el('span', 'duel-camp', seat.identity), el('strong', 'duel-hero', seat.hero));
  if (!isSelf) {
    const count = el('span', 'duel-hand-count', String(seat.handCount));
    count.setAttribute('role', 'img');
    count.setAttribute('aria-label', `对手手牌 ${seat.handCount} 张`);
    card.append(equipmentPanel(seat, 'duel-equipment'), count);
  }
  card.append(health);
  return card;
}

function equipmentPanel(seat: Seat, className: string) {
  const equipment = el('div', className);
  equipment.setAttribute('aria-label', '装备');
  const slots = [
    ['武器', seat.equipment.weapon], ['防具', seat.equipment.armor],
    ['饰品 1', seat.equipment.accessory1], ['饰品 2', seat.equipment.accessory2],
  ] as const;
  for (const [slot, item] of slots) {
    const slotNode = el('span', 'duel-slot');
    slotNode.append(el('small', '', slot), el('span', '', item ?? '空'));
    equipment.append(slotNode);
  }
  return equipment;
}

function afterMount(node: HTMLElement, run: () => void) {
  requestAnimationFrame(() => { if (node.isConnected) run(); });
}

function animateImpact(table: HTMLElement, impact: Impact, panels: ReadonlyMap<string, HTMLElement>) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const source = panels.get(impact.sourceId);
  const target = panels.get(impact.targetId);
  const field = table.querySelector<HTMLElement>('.duel-field');
  if (!source || !target || !field) return;
  const ground = table.getBoundingClientRect();
  const center = (node: HTMLElement) => {
    const box = node.getBoundingClientRect();
    return { x: box.left + box.width / 2 - ground.left, y: box.top + box.height / 2 - ground.top };
  };
  const from = center(source);
  const middle = center(field);
  const to = center(target);
  const flight = el('span', 'duel-flight', impact.label);
  flight.setAttribute('aria-hidden', 'true');
  table.append(flight);
  const flightFrame = (point: { x: number; y: number }, angle: number, scale: number, opacity: number) => ({
    transform: `translate(${point.x}px, ${point.y}px) translate(-50%, -50%) rotate(${angle}deg) scale(${scale})`, opacity,
  });
  const motion = flight.animate([
    { ...flightFrame(from, -15, .52, 0), offset: 0 },
    { ...flightFrame(middle, -6, 1, 1), offset: .42 },
    { ...flightFrame(middle, 3, .92, 1), offset: .59 },
    { ...flightFrame(to, 12, .55, 0), offset: 1 },
  ], { duration: 510, easing: 'cubic-bezier(.18,.72,.24,1)' });
  motion.onfinish = () => {
    flight.remove();
    if (!target.isConnected || impact.amount <= 0) return;
    target.animate([
      { transform: 'translateX(0)', filter: 'brightness(1)' },
      { transform: 'translateX(-5px)', filter: 'brightness(1.55)' },
      { transform: 'translateX(4px)', filter: 'brightness(1.12)' },
      { transform: 'translateX(0)', filter: 'brightness(1)' },
    ], 280);
    const damage = el('span', 'duel-damage', '−' + impact.amount);
    damage.setAttribute('aria-hidden', 'true');
    target.append(damage);
    damage.animate([
      { opacity: 0, transform: 'translateY(8px) scale(.8)' },
      { opacity: 1, transform: 'translateY(-6px) scale(1.18)', offset: .23 },
      { opacity: 0, transform: 'translateY(-28px) scale(.95)' },
    ], 550).onfinish = () => damage.remove();
  };
}

export function createBattleTable() {
  let menuOpen = false;
  let matchId: string | null = null;
  let turn = 0;
  let animatedImpact: number | null = null;
  let previousHand = new Set<string>();
  let handScroll = 0;
  let shown = false;
  let selectedCard: string | null = null;
  let selectedTarget: string | null = null;
  let pending = false;
  let discarding = false;

  function clearSelection() {
    selectedCard = null;
    selectedTarget = null;
  }

  return {
    reset() {
      matchId = null;
      turn = 0;
      animatedImpact = null;
      previousHand.clear();
      handScroll = 0;
      shown = false;
      pending = false;
      discarding = false;
      clearSelection();
    },
    render(props: GameRoomProps, battle: BattleView) {
      const self = battle.seats.find(seat => seat.id === props.player.id)!;
      const placement = arrangeOpponents(battle.seats, self.id);
      const winningSeat = battle.seats.find(seat => seat.id === battle.winnerId);
      const active = battle.seats.find(seat => seat.id === battle.activeId)!;
      const finished = !!battle.winnerId;
      const paused = !props.connected || props.room.phase === 'paused';
      const response = battle.pendingAttack;
      const responding = !finished && !paused && response?.targetId === self.id;
      const isMyTurn = !finished && !paused && !response && active.id === self.id;
      const nextMatch = !!props.room.matchId && matchId !== props.room.matchId;
      const nextTurn = !nextMatch && shown && turn !== battle.turn;
      const previousTurn = turn;
      const impact = battle.impact;
      const newImpact = shown && !nextMatch && impact && animatedImpact !== impact.turn ? impact : null;
      if (nextMatch || nextTurn || (!isMyTurn && !responding)) {
        discarding = false;
        pending = false;
        clearSelection();
      } else if (!self.hand.some(card => card.id === selectedCard && (discarding || card.canUse))) {
        clearSelection();
      }
      const drawn = nextTurn && battle.turn === previousTurn + 1
        ? new Set(self.hand.filter(card => !previousHand.has(card.id)).map(card => card.id)) : new Set<string>();
      if (props.room.matchId) matchId = props.room.matchId;
      if (nextMatch) {
        animatedImpact = null;
        handScroll = 0;
      }
      if (impact) animatedImpact = impact.turn;
      previousHand = new Set(self.hand.map(card => card.id));
      turn = battle.turn;
      shown = true;

      const table = el('section', 'duel-table');
      table.setAttribute('aria-label', '边烽牌桌');
      const banner = el('header', 'duel-topbar');
      const status = finished ? (battle.winnerId === self.id ? '你赢了' : (winningSeat?.nickname ?? '') + ' 获胜')
        : paused ? '对局暂停，等待玩家重连'
        : responding ? '请响应攻击' : response ? '等待对手响应' : isMyTurn ? '你的回合' : active.nickname + ' 的回合';
      const info = el('div', 'duel-top-info');
      const title = el('strong', 'duel-room-name', props.room.name);
      const mode = props.game.modes.find(mode => mode.id === props.room.modeId);
      title.title = props.room.name;
      const round = el('span', 'duel-round-number', `${mode?.label ?? props.game.name} · 第 ${battle.turn} 回合`);
      const statusLabel = el('strong', 'duel-turn-status', status);
      if (finished || paused) statusLabel.setAttribute('role', 'status');
      info.append(title, round, statusLabel);
      banner.append(info);
      table.append(banner);

      const stage = el('div', 'duel-stage');
      stage.classList.toggle('has-sides', placement.west.length > 0 || placement.east.length > 0);
      const panels = new Map<string, HTMLElement>();
      const targets = new Map<string, HTMLButtonElement>();
      for (const edge of ['west', 'north', 'east'] as const) {
        const rail = el('div', 'duel-rail ' + edge);
        for (const seat of placement[edge]) {
          const panel = seatPanel(seat, false, props, battle);
          const target = control('选择对手', () => {
            selectedTarget = selectedTarget === seat.id ? null : seat.id;
            syncControls();
          }, true, 'duel-target');
          target.setAttribute('aria-label', '选择目标：' + seat.nickname);
          panel.append(target);
          panels.set(seat.id, panel);
          targets.set(seat.id, target);
          rail.append(panel);
        }
        if (placement[edge].length) stage.append(rail);
      }

      const field = el('div', 'duel-field');
      function pile(label: string, count: number, kind: string) {
        const node = el('div', 'duel-pile ' + kind);
        node.append(el('strong', '', String(count)), el('span', '', label));
        return node;
      }
      const center = el('div', 'duel-center');
      if (response) center.append(el('div', 'duel-last-card', response.label),
        el('span', '', `待结算伤害 ${response.damage}`));
      else if (impact) center.append(el('div', 'duel-last-card', impact.label), el('span', '', `伤害 ${impact.amount}`));
      else center.append(el('span', 'duel-center-mark', '烽'), el('span', '', '交锋区'));
      field.append(pile('牌堆', battle.deckCount, 'draw'), center, pile('弃牌', battle.discardCount, 'discard'));
      stage.append(field);
      table.append(stage);

      const south = el('div', 'duel-south');
      const own = seatPanel(self, true, props, battle);
      panels.set(self.id, own);
      const equipment = equipmentPanel(self, 'duel-own-equipment');

      const toolbar = el('div', 'duel-toolbar');
      const hint = el('span', 'duel-hint');
      hint.setAttribute('aria-live', 'polite');
      const handArea = el('div', 'duel-hand-area');
      const hand = el('div', 'duel-hand');
      hand.setAttribute('aria-label', '我的手牌');
      hand.onscroll = () => { handScroll = hand.scrollLeft; };
      handArea.append(toolbar, hand);
      south.append(equipment, handArea, own);
      afterMount(hand, () => { hand.scrollLeft = handScroll; });
      table.append(south);
      const cardButtons = new Map<string, HTMLButtonElement>();
      for (const card of self.hand) {
        const tile = control(card.label, () => {
          selectedCard = selectedCard === card.id ? null : card.id;
          selectedTarget = null;
          syncControls();
        }, !card.canUse, 'duel-card');
        tile.prepend(el('small', '', cardCategories[card.category]));
        tile.setAttribute('aria-label', card.label);
        tile.title = `${card.description}
来源：${card.source.packName}`;
        tile.dataset.card = card.id;
        if (drawn.has(card.id)) tile.classList.add('dealt');
        cardButtons.set(card.id, tile);
        hand.append(tile);
      }
      if (!self.hand.length) hand.append(el('span', 'duel-empty', '无手牌'));

      async function submit(action: Json) {
        pending = true;
        syncControls();
        const accepted = await props.controls.play(action);
        if (matchId !== props.room.matchId || turn !== battle.turn) return;
        pending = false;
        if (accepted) clearSelection();
        if (table.isConnected) syncControls();
      }
      const selection = () => self.hand.find(card => card.id === selectedCard);
      const confirm = control('确认出牌', () => {
        const card = selection();
        if (pending || !card) return;
        if (responding && card.canUse) {
          void submit({ type: 'respond-card', turn: battle.turn, cardId: card.id });
        } else if (discarding && isMyTurn) {
          void submit({ type: 'discard-card', turn: battle.turn, cardId: card.id });
        } else if (isMyTurn && card.canUse) {
          const targetId = card.target === 'self' ? self.id : selectedTarget;
          if (targetId) void submit({ type: 'play-card', turn: battle.turn, cardId: card.id, targetId });
        }
      }, true);
      const cancel = control('取消', () => {
        discarding = false;
        clearSelection();
        syncControls();
      }, true, 'quiet');
      const discard = control('弃牌', () => {
        if (pending) return;
        if (responding) {
          void submit({ type: 'pass-response', turn: battle.turn });
          return;
        }
        if (!isMyTurn) return;
        if (discarding || !self.hand.length) {
          void submit({ type: 'end-turn', turn: battle.turn });
          return;
        }
        discarding = true;
        clearSelection();
        syncControls();
      }, !isMyTurn, 'quiet');
      function syncControls() {
        const card = selection();
        const canAct = (isMyTurn || responding) && !pending;
        const canTarget = isMyTurn && !discarding && !pending && card?.canUse && card.target === 'opponent';
        table.classList.toggle('choosing', !!canTarget);
        for (const [id, target] of targets) {
          panels.get(id)!.classList.toggle('targeted', selectedTarget === id);
          target.disabled = !canTarget;
          target.setAttribute('aria-pressed', String(selectedTarget === id));
        }
        confirm.textContent = responding ? '确认响应' : discarding ? '确认弃牌' : '确认出牌';
        confirm.disabled = !canAct || !card || (!discarding && (!card.canUse ||
          (!responding && card.target !== 'self' && !selectedTarget)));
        cancel.disabled = (!card && !discarding) || pending;
        discard.textContent = responding ? '放弃响应' : discarding ? '跳过弃牌' : '弃牌';
        discard.disabled = !canAct;
        for (const handCard of self.hand) {
          const tile = cardButtons.get(handCard.id)!;
          tile.disabled = !canAct || (!discarding && !handCard.canUse);
          tile.setAttribute('aria-pressed', String(handCard.id === selectedCard));
        }
        hint.textContent = props.message || (finished ? status : paused ? '等待连接恢复' : pending ? '正在结算…' :
          responding ? card?.description ?? '选择响应牌，或放弃响应' : response ? '等待被攻击者完成选择' :
          !isMyTurn ? '等待对手行动' : discarding ? '选择一张牌弃掉，或跳过弃牌' :
          canTarget && !selectedTarget ? '请选择对手' : card?.description ?? '选一张手牌，或进入弃牌');
      }
      toolbar.append(confirm, cancel, discard);
      const menu = el('details', 'duel-menu');
      menu.append(el('summary', '', '菜单'));
      menu.open = menuOpen;
      menu.ontoggle = () => { menuOpen = menu.open; };
      const menuPanel = el('div', 'duel-menu-panel');
      menuPanel.append(el('strong', '', '结算记录'));
      const list = el('ol');
      for (const event of battle.log) list.append(el('li', '', event));
      menuPanel.append(list);
      if (!finished && props.room.hostId === self.id) {
        menuPanel.append(control('结束本局', props.controls.finish, paused, 'quiet'));
      }
      menuPanel.append(control(props.room.hostId === self.id ? '解散房间' : '退出房间',
        props.controls.leave, !props.connected, 'quiet'));
      menu.append(menuPanel);
      banner.append(menu, hint);
      table.onkeydown = event => {
        if (event.key === 'Escape' && !cancel.disabled) {
          cancel.click();
          event.stopPropagation();
        }
      };
      syncControls();
      if (newImpact && !paused) afterMount(table, () => animateImpact(table, newImpact, panels));
      if (nextTurn && !paused) banner.classList.add('entered');
      if (finished && newImpact) banner.classList.add('conclusion');
      return table;
    },
  };
}
