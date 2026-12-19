import type { Battle, BattleView, Choice } from './model.ts';

/** Project only explicitly public context; private choices and the responder stay private by default. */
export function waitingView(choice: Choice | undefined, viewerId: string, seats: Battle['seats'], playPlayerId?: string, displayName: (player: Battle['seats'][number]) => string = player => player.nickname): BattleView['waiting'] {
  if (!choice) {
    const player = playPlayerId ? seats.find(seat => seat.id === playPlayerId) : undefined;
    if (!player) return null;
    const own = player.id === viewerId;
    return { title: own ? '你的出牌阶段' : `等待 ${displayName(player)} 出牌`, own, playerId: player.id, kind: 'play' };
  }
  // 响应者不公开时，所有视角收到同一个展示范围，不透露具体玩家。
  const hiddenResponse = !choice.wait?.showPlayer && (choice.wait?.hiddenResponse === true || ['respond', 'rescue', 'forced-attack'].includes(choice.kind));
  if (choice.playerId === viewerId) return {
    title: choice.wait?.ownTitle ?? '请完成当前操作',
    detail: choice.text,
    own: true,
    ...(choice.wait?.showPlayer ? { playerId: choice.playerId } : {}),
    ...(hiddenResponse ? { kind: 'hidden-response' as const } : {}),
  };
  const action = choice.wait?.action;
  if (hiddenResponse) {
    const context = action?.startsWith('对 ') ? action.replace(/ 的响应$/, '') : '';
    return { title: context ? `等待玩家响应（${context}）` : '等待玩家响应', own: false, kind: 'hidden-response' };
  }
  if (!action) return { title: '等待玩家完成操作', own: false };
  const player = choice.wait?.showPlayer ? seats.find(seat => seat.id === choice.playerId) : undefined;
  return { title: player ? `等待 ${displayName(player)} ${action}` : `等待${action}`, own: false, ...(player ? { playerId: player.id } : {}) };
}
