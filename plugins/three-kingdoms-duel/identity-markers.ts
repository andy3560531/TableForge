import type { BattleView } from './model.ts';

type Seat = BattleView['seats'][number];
const roles = { 忠臣: '忠', 反贼: '反', 内奸: '内', 未知: '？' };
type Role = keyof typeof roles;
const storageKey = 'three-kingdoms-duel.identity-marks';

function prediction(score: number) {
  const role: Role = score >= 25 ? '忠臣' : score <= -25 ? '反贼' : '未知';
  const weak = role !== '未知' && Math.abs(score) < 60;
  return { role, weak, label: weak ? '偏' + roles[role] : role };
}

export function createIdentityMarkers() {
  let scope = '';
  let opened: string | null = null;
  const manual = new Map<string, Role>();

  function save() {
    try {
      if (manual.size) window.sessionStorage.setItem(storageKey, JSON.stringify({ scope, marks: [...manual] }));
      else window.sessionStorage.removeItem(storageKey);
    } catch { /* In-memory marks still work when storage is disabled. */ }
  }

  function prepare(matchId: string | null, viewer: string, battle: BattleView) {
    const next = battle.modeId === 'identity' && !battle.result && matchId ? JSON.stringify([matchId, viewer]) : '';
    if (next !== scope) {
      scope = next;
      manual.clear();
      opened = null;
      try {
        const saved = JSON.parse(window.sessionStorage.getItem(storageKey) ?? 'null');
        if (scope && scope === saved?.scope) {
          for (const [id, role] of saved.marks) {
            if (typeof id === 'string' && typeof role === 'string' && Object.hasOwn(roles, role)) manual.set(id, role as Role);
          }
        } else save();
      } catch { /* Ignore unavailable or malformed storage. */ }
    }
    const eligible = (id: string) => battle.seats.some(s => s.id === id && s.id !== viewer && s.identity === '未知' && !s.eliminated);
    if (opened && !eligible(opened)) opened = null;
    const previous = manual.size;
    for (const id of manual.keys()) if (!eligible(id)) manual.delete(id);
    if (manual.size !== previous) save();
  }

  function badge(seat: Seat, table: HTMLElement) {
    if (!scope || seat.identity !== '未知' || seat.eliminated || seat.heroPending) return;
    const score = seat.identityTendency ?? 0;
    const auto = prediction(score);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'duel-camp duel-identity-mark';
    button.setAttribute('aria-haspopup', 'dialog');
    button.oncontextmenu = event => event.stopPropagation();
    function refresh() {
      const fixed = manual.get(seat.id);
      const role = fixed ?? auto.role;
      button.dataset.role = role;
      button.classList.toggle('manual', !!fixed);
      button.classList.toggle('weak', !fixed && auto.weak);
      button.textContent = roles[role] + (!fixed && auto.weak ? '？' : '');
      button.title = seat.nickname + ' · ' + (fixed ? '手动标记为' + fixed : '自动推测为' + auto.label) + '，点击修改';
      button.setAttribute('aria-label', button.title);
    }
    refresh();

    function show() {
      if (!button.isConnected || table.querySelector('.duel-mark-dialog')) return;
      opened = seat.id;
      const dialog = document.createElement('dialog');
      dialog.className = 'duel-mark-dialog';
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-label', seat.nickname + '的身份标记');
      dialog.onkeydown = event => event.stopPropagation();
      const close = () => {
        opened = null;
        dialog.close();
        dialog.remove();
        button.focus({ preventScroll: true });
      };
      dialog.oncancel = event => { event.preventDefault(); close(); };
      dialog.onclick = event => { if (event.target === dialog) close(); };
      const content = document.createElement('div');
      const title = document.createElement('strong');
      title.textContent = seat.nickname + ' · 身份标记';
      const dismiss = document.createElement('button');
      dismiss.type = 'button';
      dismiss.textContent = '×';
      dismiss.setAttribute('aria-label', '关闭');
      dismiss.onclick = close;
      const info = document.createElement('p');
      info.textContent = '自动推测 · ' + auto.label + '（' + (score > 0 ? '+' : '') + score + '）';
      const choices = document.createElement('div');
      choices.className = 'duel-mark-choices';
      for (const role of [...Object.keys(roles) as Role[], null]) {
        const option = document.createElement('button');
        option.type = 'button';
        option.textContent = role ?? '恢复自动';
        if (role) option.dataset.role = role;
        option.setAttribute('aria-pressed', String((manual.get(seat.id) ?? null) === role));
        option.onclick = () => {
          if (!dialog.isConnected) return;
          if (role) manual.set(seat.id, role);
          else manual.delete(seat.id);
          save();
          refresh();
          close();
        };
        choices.append(option);
      }
      const note = document.createElement('small');
      note.textContent = '手动标记仅自己可见，本局有效。';
      content.append(dismiss, title, info, choices, note);
      dialog.append(content);
      table.append(dialog);
      dialog.showModal();
    }
    button.onclick = show;
    if (opened === seat.id) requestAnimationFrame(() => { if (opened === seat.id) show(); });
    return button;
  }
  return { prepare, badge, reset() { scope = ''; opened = null; manual.clear(); } };
}
