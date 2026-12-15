import { examplePool } from '../cards/example-pool.ts';
import { createSeat } from '../engine/zones.ts';
import type { ModeDefinition } from '../model.ts';

export const duel: ModeDefinition = {
  id: 'duel',
  pool: examplePool,
  defaultCardPackIds: ['example', 'extra'], defaultHeroPackIds: ['example'],
  phases: ['prepare', 'judge', 'draw', 'play', 'discard', 'end'],
  openingHand: 2,
  drawPerTurn: 1,
  firstTurnDraw: 0,
  discard: { kind: 'optional-one' },
  setup(players, registry, initialHero) {
    if (players.length !== 2 || players[0].id === players[1].id) throw new Error('一对一需要两位不同玩家');
    const hero = initialHero ?? registry.heroes.values().next().value;
    if (!hero) throw new Error('游戏没有可用武将');
    return players.map((player, index) => createSeat(player, hero, index === 0 ? '赤营' : '玄营'));
  },
  result(battle) {
    const survivors = battle.seats.filter(seat => !seat.eliminated);
    if (survivors.length > 1) return null;
    return { winnerIds: survivors.map(seat => seat.id), reason: 'elimination' };
  },
};
