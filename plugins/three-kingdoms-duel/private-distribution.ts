import type { PublicCard } from './model.ts';

export type DistributionDraft = { choiceId: string; assignments: Record<string, string> };

/** The cards supplied here are visible only to the player making the choice. */
export function createPrivateDistributionPicker(
  cards: readonly PublicCard[], players: readonly { id: string; nickname: string }[], draft: DistributionDraft,
  renderCard: (element: HTMLElement, card: PublicCard) => void,
  confirm: (assignments: { cardId: string; playerId: string }[]) => void,
) {
  const picker = document.createElement('section');
  picker.className = 'duel-shared-picker duel-zone-picker duel-arrange-picker duel-distribution-picker';
  picker.setAttribute('role', 'dialog');
  picker.setAttribute('aria-label', '选择每张牌的获得者');
  const heading = document.createElement('strong'); heading.textContent = '分配牌';
  const hint = document.createElement('p'); hint.className = 'duel-arrange-hint'; hint.textContent = '为每张牌选择一名存活角色，可以选择自己。';
  const row = document.createElement('div'); row.className = 'duel-arrange-cards';
  const selects: HTMLSelectElement[] = [];
  for (const card of cards) {
    const entry = document.createElement('div'); entry.className = 'duel-arrange-entry'; entry.dataset.cardId = card.id;
    const face = document.createElement('div'); face.className = 'duel-card duel-table-card'; face.dataset.cardId = card.id;
    renderCard(face, card);
    const select = document.createElement('select'); select.className = 'duel-distribution-select'; select.setAttribute('aria-label', `${card.label}的获得者`);
    for (const player of players) {
      const option = document.createElement('option'); option.value = player.id; option.textContent = player.nickname; select.append(option);
    }
    select.value = draft.assignments[card.id] ?? players[0]?.id ?? '';
    draft.assignments[card.id] = select.value;
    select.onchange = () => { draft.assignments[card.id] = select.value; };
    selects.push(select); entry.append(face, select); row.append(entry);
  }
  const done = document.createElement('button'); done.type = 'button'; done.className = 'duel-arrange-confirm'; done.textContent = '确认分配';
  done.onclick = () => { if (!done.disabled) confirm(cards.map(card => ({ cardId: card.id, playerId: draft.assignments[card.id] }))); };
  picker.append(heading, hint, row, done);
  return { element: picker, setDisabled(value: boolean) { done.disabled = value; for (const select of selects) select.disabled = value; } };
}
