import { createSeat } from '../engine/zones.ts';
import type { ModeDefinition } from '../model.ts';
import { identity } from './identity.ts';

/** 乱斗复用身份局的回合和内容规则，所有角色各自争夺最后的生存席位。 */
export const brawl: ModeDefinition = {
  ...identity,
  id: 'brawl',
  setup(players, registry, initialHero) {
    if (players.length < 2 || players.length > 8 || new Set(players.map(player => player.id)).size !== players.length) {
      throw new Error('乱斗模式需要 2 至 8 位不同玩家');
    }
    const hero = initialHero ?? registry.heroes.values().next().value;
    if (!hero) throw new Error('游戏没有可用武将');
    return players.map(player => createSeat(player, hero, '反贼'));
  },
  // 没有主公：不执行身份局的身份洗牌、主公体力加成及主公先手。
  initialize: undefined,
  heroMaxHp: undefined,
  firstPlayer: undefined,
  identityVisible: () => true,
  result(battle) {
    const alive = battle.seats.filter(seat => !seat.eliminated);
    if (alive.length > 1) return null;
    // 濒死者仍有机会获救，不能在救援尚未结算时宣布胜利。
    if (alive.length === 1 && alive[0].hp <= 0 && !alive[0].nonPositiveSurvivalSkill) return null;
    if (alive.length === 1 && battle.frames.some(frame => (frame.kind === 'rescue' && frame.targetId === alive[0].id && !frame.stabilized) ||
      (frame.kind === 'event' && frame.event.type === 'dying' && frame.event.targetId === alive[0].id && !frame.cancelled))) return null;
    return { winnerIds: alive.map(seat => seat.id), reason: 'elimination' };
  },
};
