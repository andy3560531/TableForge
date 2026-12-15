import { createSeat, randomIndex } from '../engine/zones.ts';
import type { Effect, ModeDefinition } from '../model.ts';
import { standardPool } from '../cards/standard-pool.ts';

const roles: Record<number, string[]> = {
  4: ['主公', '忠臣', '反贼', '内奸'],
  5: ['主公', '忠臣', '反贼', '反贼', '内奸'],
  6: ['主公', '忠臣', '反贼', '反贼', '反贼', '内奸'],
  7: ['主公', '忠臣', '忠臣', '反贼', '反贼', '反贼', '内奸'],
  8: ['主公', '忠臣', '忠臣', '反贼', '反贼', '反贼', '反贼', '内奸'],
};

/** 身份、胜负和回合规则与所选内容包分开。 */
export const identity: ModeDefinition = {
  id: 'identity', pool: standardPool, defaultCardPackIds: ['standard', 'extra'], defaultHeroPackIds: ['standard'], chooseHeroes: true,
  heroMaxHp: (seat, hero, battle) => hero.maxHp + (seat.identity === '主公' && battle.seats.length >= 5 ? 1 : 0),
  phases: ['prepare', 'judge', 'draw', 'play', 'discard', 'end'],
  openingHand: 4, drawPerTurn: 2, firstTurnDraw: 2,
  discard: { kind: 'hand-limit', limit: seat => seat.hp },
  setup(players, registry, initialHero) {
    if (!roles[players.length] || new Set(players.map(p => p.id)).size !== players.length) throw new Error('身份局需要 4 至 8 位不同玩家');
    const hero = initialHero ?? registry.heroes.values().next().value;
    if (!hero) throw new Error('游戏没有可用武将');
    return players.map(player => createSeat(player, hero, ''));
  },
  initialize(battle) {
    const identities = [...roles[battle.seats.length]];
    for (let i = identities.length - 1; i > 0; i--) {
      const j = randomIndex(battle, i + 1);
      [identities[i], identities[j]] = [identities[j], identities[i]];
    }
    battle.seats.forEach((seat, index) => {
      seat.identity = identities[index];
      if (seat.identity === '主公' && battle.seats.length >= 5) { seat.maxHp++; seat.hp++; }
    });
  },
  firstPlayer: battle => battle.seats.find(seat => seat.identity === '主公')!.id,
  identityVisible: (seat, viewerId, battle) => seat.identity === '主公' || seat.id === viewerId || seat.eliminated || battle.result !== null,
  result(battle) {
    const alive = battle.seats.filter(seat => !seat.eliminated);
    const lord = battle.seats.find(seat => seat.identity === '主公')!;
    if (lord.eliminated) {
      if (alive.length === 1 && alive[0].identity === '内奸') return { winnerIds: [alive[0].id], reason: 'traitor' };
      return { winnerIds: battle.seats.filter(seat => seat.identity === '反贼').map(seat => seat.id), reason: 'rebels' };
    }
    if (!alive.some(seat => seat.identity === '反贼' || seat.identity === '内奸')) {
      return { winnerIds: battle.seats.filter(seat => seat.identity === '主公' || seat.identity === '忠臣').map(seat => seat.id), reason: 'lord' };
    }
    return null;
  },
  deathEffects(battle, targetId, sourceId) {
    const target = battle.seats.find(seat => seat.id === targetId)!;
    const killer = battle.seats.find(seat => seat.id === sourceId && !seat.eliminated);
    if (!killer) return [];
    if (target.identity === '反贼') return [{ type: 'draw', targetId: killer.id, amount: 3 }];
    if (target.identity === '忠臣' && killer.identity === '主公') {
      return [...killer.hand, ...Object.values(killer.equipment).filter(card => card !== null)].map(card =>
        ({ type: 'move', cardId: card.id, to: { kind: 'discard' }, reason: 'discard' } satisfies Effect));
    }
    return [];
  },
};
