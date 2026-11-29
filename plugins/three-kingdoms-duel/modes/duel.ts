import { frontierCaptain } from '../heroes/frontier-captain.ts';
import { strike, brace, fieldDressing, scouting, frontierBlade, rivetedShield } from '../cards/frontier-standard.ts';
import { createSeat } from '../engine/zones.ts';
import type { ModeDefinition } from '../model.ts';

export const duel: ModeDefinition = {
  id: 'duel',
  pool: {
    entries: [
      { id: strike.id, defaultCount: 12 },
      { id: brace.id, defaultCount: 6 },
      { id: fieldDressing.id, defaultCount: 4 },
      { id: scouting.id, defaultCount: 4 },
      { id: frontierBlade.id, defaultCount: 2 },
      { id: rivetedShield.id, defaultCount: 2 },
    ],
    minCards: 4, maxCards: 120, requiresAttack: true,
  },
  phases: ['prepare', 'judge', 'draw', 'play', 'discard', 'end'],
  openingHand: 2,
  drawPerTurn: 1,
  firstTurnDraw: 0,
  discard: { kind: 'optional-one' },
  setup(players, registry) {
    if (players.length !== 2 || players[0].id === players[1].id) throw new Error('一对一需要两位不同玩家');
    const hero = registry.heroes.get(frontierCaptain.id)!;
    return players.map((player, index) => createSeat(player, hero, index === 0 ? '赤营' : '玄营'));
  },
  result(battle) {
    const survivors = battle.seats.filter(seat => !seat.eliminated);
    if (survivors.length > 1) return null;
    return { winnerIds: survivors.map(seat => seat.id), reason: 'elimination' };
  },
};
