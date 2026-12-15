import type { BattleView } from '../model.ts';

type Seat = BattleView['seats'][number];

/** 将胜利目标与具体卡牌策略分开；正数是倾向帮助，负数是倾向打击。 */
export function attitude(view: BattleView, playerId: string, targetId: string): number {
  if (targetId === playerId) return 1.8;
  const me = view.seats.find(seat => seat.id === playerId);
  const target = view.seats.find(seat => seat.id === targetId);
  if (!me || !target || target.eliminated) return 0;
  if (view.modeId !== 'identity') return -1;

  if (me.identity === '内奸') {
    const alive = view.seats.filter(seat => !seat.eliminated);
    if (target.identity === '主公') {
      if (alive.length <= 2) return -1.4;
      return target.hp <= 2 ? 1.1 : 0.3;
    }
    return -0.8;
  }

  const team = (seat: Seat) => seat.identity === '主公' || seat.identity === '忠臣' ? 1
    : seat.identity === '反贼' ? -1 : 0;
  const ownTeam = team(me);
  const knownTeam = team(target);
  if (knownTeam && ownTeam) return knownTeam === ownTeam ? 1 : -1.2;
  if (target.identity === '内奸') return -0.9;

  // 使用结算记录中公开的指向性行动推断倾向；不读取底层真实身份。
  let evidence = 0;
  for (let i = 0; i < view.log.length; i++) {
    const line = view.log[i];
    const players = view.logPlayers?.[i] ?? [];
    if (players.length < 2 || players[0].playerId !== targetId || !line.includes('目标为')) continue;
    if (!/(杀|决斗|过河拆桥|顺手牵羊|乐不思蜀|兵粮寸断|火攻)/.test(line)) continue;
    for (const occurrence of players.slice(1)) {
      const victim = view.seats.find(seat => seat.id === occurrence.playerId);
      if (!victim || victim.id === targetId) continue;
      if (victim.id === playerId) evidence -= 0.75;
      else if (team(victim) && ownTeam) evidence += team(victim) === ownTeam ? -0.65 : 0.65;
    }
  }
  const baseline = me.identity === '反贼' ? -0.08 : -0.4;
  return Math.max(-1.3, Math.min(1.1, baseline + evidence));
}

export function threat(seat: Seat): number {
  return 1 + Math.min(0.35, seat.handCount * 0.05) + (seat.hp <= 1 ? 0.65 : seat.hp === 2 ? 0.3 : 0);
}
