import type { BattleView } from './model.ts';

/** 只使用当前公开视角中的武将名称，不推测牌堆或判定牌的出牌者。 */
export function appendCardAttribution(parent: HTMLElement, seats: BattleView['seats'], playerId: string | undefined, action: '出牌' | '展示' | '改判' | '判定' | '弃牌') {
  const player = seats.find(seat => seat.id === playerId);
  if (!player?.hero) return null;
  const label = document.createElement('span');
  label.className = 'duel-card-actor';
  label.textContent = `${player.hero} · ${action}`;
  label.title = `${player.nickname}（${player.hero}）${action}`;
  parent.append(label);
  return label;
}
