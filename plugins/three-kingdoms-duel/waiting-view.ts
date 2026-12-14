import type { Battle, BattleView, Choice } from './model.ts';

/** Project only explicitly public context; private choices and the responder stay private by default. */
export function waitingView(choice: Choice | undefined, viewerId: string, seats: Battle['seats'], playPlayerId?: string): BattleView['waiting'] {
  if (!choice) {
    const player = playPlayerId ? seats.find(seat => seat.id === playPlayerId) : undefined;
    if (!player) return null;
    const own = player.id === viewerId;
    return { title: own ? '你的出牌阶段' : `等待 ${player.nickname} 出牌`, own, playerId: player.id, kind: 'play' };
  }
  if (choice.playerId === viewerId) return {
    title: choice.wait?.ownTitle ?? '请完成当前操作',
    detail: choice.text,
    own: true,
    ...(choice.wait?.showPlayer ? { playerId: choice.playerId } : {}),
  };
  const action = choice.wait?.action;
  if (!action) return { title: '等待玩家完成操作', own: false };
  const player = choice.wait?.showPlayer ? seats.find(seat => seat.id === choice.playerId) : undefined;
  return { title: player ? `等待 ${player.nickname} ${action}` : `等待${action}`, own: false, ...(player ? { playerId: player.id } : {}) };
}
