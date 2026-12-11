import type { PublicCard } from './model.ts';

/** Both arrays are ordered from the first card drawn toward the last. */
export type DeckArrangementDraft = { choiceId: string; topIds: string[]; bottomIds: string[]; selectedId?: string | null };

type Pile = 'top' | 'bottom';

export function createDeckArrangementPicker(
  cards: readonly PublicCard[], draft: DeckArrangementDraft,
  renderCard: (element: HTMLElement, card: PublicCard) => void,
  confirm: (topIds: string[], bottomIds: string[]) => void,
) {
  const picker = document.createElement('section');
  picker.className = 'duel-shared-picker duel-zone-picker duel-arrange-picker';
  picker.setAttribute('role', 'dialog');
  picker.setAttribute('aria-label', '观星：排列牌堆');
  const heading = document.createElement('strong'); heading.textContent = '观星 · 排列牌堆';
  const hint = document.createElement('p'); hint.className = 'duel-arrange-hint';
  hint.textContent = '点击两张牌交换，再次点击可取消选择；点击另一牌区的空白处可将选中牌移至该区末尾。每排从左到右为摸牌顺序。';
  const groups = document.createElement('div'); groups.className = 'duel-arrange-groups';
  const done = document.createElement('button'); done.type = 'button'; done.className = 'duel-arrange-confirm'; done.textContent = '确认排列';
  const byId = new Map(cards.map(card => [card.id, card]));
  let disabled = false;
  if (draft.selectedId && ![...draft.topIds, ...draft.bottomIds].includes(draft.selectedId)) draft.selectedId = null;
  const idsFor = (side: Pile) => side === 'top' ? draft.topIds : draft.bottomIds;
  const sideOf = (id: string): Pile | null => draft.topIds.includes(id) ? 'top' : draft.bottomIds.includes(id) ? 'bottom' : null;
  done.onclick = () => { if (!disabled) confirm([...draft.topIds], [...draft.bottomIds]); };

  function syncSelection() {
    for (const button of groups.querySelectorAll<HTMLButtonElement>('.duel-arrange-card')) {
      button.disabled = disabled;
      button.setAttribute('aria-pressed', String(button.dataset.cardId === draft.selectedId));
    }
    for (const group of groups.querySelectorAll<HTMLElement>('.duel-arrange-group')) {
      const movable = !disabled && !!draft.selectedId && sideOf(draft.selectedId) !== group.dataset.pile;
      group.classList.toggle('accepts-card', movable);
      const row = group.querySelector<HTMLElement>('.duel-arrange-cards')!;
      row.tabIndex = movable ? 0 : -1;
      row.setAttribute('aria-label', (group.dataset.pile === 'top' ? '牌堆顶' : '牌堆底') + (movable ? '，按回车可将选中的牌移到此处' : ''));
    }
    done.disabled = disabled;
  }

  type Position = { rect: DOMRect; entry: HTMLElement };
  const activeAnimations = new Set<{ ghost: HTMLElement; entry: HTMLElement; animation: Animation }>();
  function clearAnimations() {
    for (const current of [...activeAnimations]) {
      current.animation.cancel();
      current.ghost.remove();
      current.entry.style.visibility = '';
      activeAnimations.delete(current);
    }
  }
  function positions() {
    clearAnimations();
    return new Map<string, Position>([...groups.querySelectorAll<HTMLElement>('.duel-arrange-entry')]
      .map(entry => [entry.dataset.cardId!, { rect: entry.getBoundingClientRect(), entry }]));
  }
  function animateMovement(before: Map<string, Position>) {
    const win = picker.ownerDocument.defaultView;
    if (!picker.isConnected || win?.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const styles = win?.getComputedStyle(picker);
    const value = styles?.getPropertyValue('--arrange-swap-duration').trim() ?? '';
    const parsed = /^(\d+(?:\.\d+)?)(ms|s)$/.exec(value);
    const duration = parsed ? Math.max(0, Number(parsed[1]) * (parsed[2] === 's' ? 1000 : 1)) : 280;
    const easing = styles?.getPropertyValue('--arrange-swap-easing').trim() || 'cubic-bezier(.2,.7,.2,1)';
    if (!duration) return;
    const container = picker.getBoundingClientRect();
    for (const entry of groups.querySelectorAll<HTMLElement>('.duel-arrange-entry')) {
      const old = before.get(entry.dataset.cardId!);
      if (!old || typeof entry.animate !== 'function') continue;
      const now = entry.getBoundingClientRect();
      const dx = now.left - old.rect.left, dy = now.top - old.rect.top;
      if (!dx && !dy) continue;
      // Clones travel above both scrollable rows, so cross-row motion is not clipped.
      const ghost = old.entry.cloneNode(true) as HTMLElement;
      ghost.classList.add('duel-arrange-ghost');
      ghost.setAttribute('aria-hidden', 'true');
      ghost.querySelector('button')?.setAttribute('aria-pressed', 'false');
      ghost.style.left = (old.rect.left - container.left + picker.scrollLeft - picker.clientLeft) + 'px';
      ghost.style.top = (old.rect.top - container.top + picker.scrollTop - picker.clientTop) + 'px';
      ghost.style.width = old.rect.width + 'px';
      ghost.style.height = old.rect.height + 'px';
      picker.append(ghost);
      try {
        const animation = ghost.animate([{ transform: 'translate(0, 0)' }, { transform: 'translate(' + dx + 'px, ' + dy + 'px)' }], { duration, easing });
        const current = { ghost, entry, animation };
        activeAnimations.add(current);
        entry.style.visibility = 'hidden';
        const finish = () => { ghost.remove(); entry.style.visibility = ''; activeAnimations.delete(current); };
        animation.onfinish = finish;
        animation.oncancel = finish;
      } catch { ghost.remove(); }
    }
  }
  function changeCards(change: () => void) {
    const before = positions();
    change(); draft.selectedId = null;
    paint(); animateMovement(before);
  }
  function selectCard(id: string) {
    if (disabled) return;
    if (!draft.selectedId) { draft.selectedId = id; syncSelection(); return; }
    if (draft.selectedId === id) { draft.selectedId = null; syncSelection(); return; }
    const from = sideOf(draft.selectedId), to = sideOf(id);
    if (!from || !to) return;
    const source = idsFor(from), target = idsFor(to);
    const sourceIndex = source.indexOf(draft.selectedId), targetIndex = target.indexOf(id);
    changeCards(() => { [source[sourceIndex], target[targetIndex]] = [target[targetIndex], source[sourceIndex]]; });
  }
  function moveTo(side: Pile) {
    if (disabled || !draft.selectedId) return;
    const from = sideOf(draft.selectedId);
    if (!from || from === side) return;
    const source = idsFor(from), target = idsFor(side), index = source.indexOf(draft.selectedId);
    changeCards(() => { target.push(...source.splice(index, 1)); });
  }
  function paint() {
    const scrollLeft = new Map([...groups.querySelectorAll<HTMLElement>('.duel-arrange-group')].map(group => [group.dataset.pile, group.querySelector<HTMLElement>('.duel-arrange-cards')!.scrollLeft]));
    groups.replaceChildren();
    for (const side of ['top', 'bottom'] as const) {
      const group = document.createElement('div'); group.className = 'duel-arrange-group'; group.dataset.pile = side;
      const title = document.createElement('strong'); title.textContent = side === 'top' ? '牌堆顶（先摸）' : '牌堆底（后摸）';
      const row = document.createElement('div'); row.className = 'duel-arrange-cards';
      row.setAttribute('role', 'group');
      row.onkeydown = event => { if (event.target === row && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); moveTo(side); } };
      group.onclick = event => { if (!(event.target as Element).closest('.duel-arrange-card')) moveTo(side); };
      const ids = idsFor(side);
      if (!ids.length) { const empty = document.createElement('span'); empty.className = 'duel-arrange-empty'; empty.textContent = '没有牌'; row.append(empty); }
      ids.forEach(id => {
        const card = byId.get(id); if (!card) return;
        const entry = document.createElement('div'); entry.className = 'duel-arrange-entry'; entry.dataset.cardId = id;
        const face = document.createElement('button'); face.type = 'button'; face.className = 'duel-card duel-table-card duel-arrange-card'; face.dataset.cardId = id;
        renderCard(face, card);
        face.onclick = () => selectCard(id);
        entry.append(face); row.append(entry);
      });
      group.append(title, row); groups.append(group);
      row.scrollLeft = scrollLeft.get(side) ?? 0;
    }
    syncSelection();
  }
  picker.append(heading, hint, groups, done); paint();
  return { element: picker, setDisabled(value: boolean) { if (disabled !== value) { disabled = value; syncSelection(); } } };
}
