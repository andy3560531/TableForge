import type { BattleView } from '../model.ts';
import { identityLean } from '../identity-evidence.ts';

type Seat = BattleView['seats'][number];

/** 将胜利目标与具体卡牌策略分开；正数是倾向帮助，负数是倾向打击。 */
export function attitude(view: BattleView, playerId: string, targetId: string): number {
  if (targetId === playerId) return 1.8;
  const me = view.seats.find(seat => seat.id === playerId);
  const target = view.seats.find(seat => seat.id === targetId);
  if (!me || !target || target.eliminated) return 0;
  if (view.modeId !== 'identity') return -1;

  const alive = view.seats.filter(seat => !seat.eliminated);
  // An unfinished two-player endgame always pits the lord against an opponent.
  if (alive.length === 2) return -1.4;
  const score = target.identityTendency;
  const lean = identityLean(score ?? 0);
  if (me.identity === '内奸') {
    if (target.identity === '主公') {
      return target.hp <= 2 ? 1.1 : 0.3;
    }
    if (lean.role === '未知') return -0.8;
    const lord = alive.find(seat => seat.identity === '主公');
    const priority = lord && lord.hp <= 2 ? '反贼' : '忠臣';
    return -0.8 + (lean.role === priority ? -1 : 1) * (lean.weak ? 0.15 : 0.35);
  }

  const team = (seat: Seat) => seat.identity === '主公' || seat.identity === '忠臣' ? 1
    : seat.identity === '反贼' ? -1 : 0;
  const ownTeam = team(me);
  const knownTeam = team(target);
  if (knownTeam && ownTeam) return knownTeam === ownTeam ? 1 : -1.2;
  if (target.identity === '内奸') return -0.9;

  const baseline = me.identity === '反贼' ? -0.08 : -0.4;
  if (score !== undefined) {
    // Re-read the current public score after every action, including death reveals.
    // Zero is meaningful: a revealed spy may have cancelled the previous inference.
    const alignment = ownTeam * score;
    if (lean.role === '未知') return baseline * (1 - Math.max(0, alignment) / 25) + Math.min(0, alignment) / 100;
    const confidence = (lean.weak ? 0.45 : 0.7) + Math.abs(score) / 200;
    return alignment > 0 ? confidence : -confidence - 0.1;
  }

  // Older snapshots lack structured evidence. Never count their logs on top of a score.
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
  return Math.max(-1.3, Math.min(1.1, baseline + evidence));
}

export function threat(seat: Seat): number {
  return 1 + (seat.handCount === 0 ? 0.35 : seat.handCount === 1 ? 0.15 : 0) +
    (seat.hp <= 1 ? 0.8 : seat.hp === 2 ? 0.3 : 0);
}

export function isHarmfulJudgment(id?: string) {
  return id === 'standard-lebu' || id === 'extra-bingliang';
}

/** A friendly remover can clear a skip. If that's the only option, even an opponent must clear it. */
export function removalHelps(target: Seat, friendlySource: boolean) {
  const judgments = target.judgmentCards ?? [];
  if (!judgments.some(card => isHarmfulJudgment(card.definitionId))) return false;
  return friendlySource || (target.handCount === 0 && !Object.values(target.equipmentCards ?? target.equipment).some(Boolean) &&
    judgments.every(card => isHarmfulJudgment(card.definitionId)));
}
