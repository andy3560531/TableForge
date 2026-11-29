import { frontierCaptain } from '../heroes/frontier-captain.ts';
import { strike, brace, fieldDressing, scouting, frontierBlade, rivetedShield } from '../cards/frontier-standard.ts';
import { createDeck, defaultPool, draw } from '../cards/pool.ts';
import { log } from '../model.ts';
import type { Battle, CardPoolRules, ModeDefinition, Seat } from '../model.ts';
import type { Player } from '../../../packages/protocol/index.ts';

const duelPool: CardPoolRules = {
  entries: [
    { id: strike.id, defaultCount: 12 },
    { id: brace.id, defaultCount: 6 },
    { id: fieldDressing.id, defaultCount: 4 },
    { id: scouting.id, defaultCount: 4 },
    { id: frontierBlade.id, defaultCount: 2 },
    { id: rivetedShield.id, defaultCount: 2 },
  ],
  minCards: 4, maxCards: 120, requiresAttack: true,
};

export const duel: ModeDefinition = {
  id: 'duel',
  pool: duelPool,
  create(players: Player[], options = defaultPool(duelPool)) {
    if (players.length !== 2 || players[0].id === players[1].id) throw new Error('一对一需要两位不同玩家');
    const seats: Seat[] = players.map((player, index) => ({
      ...player, identity: index === 0 ? '赤营' : '玄营', heroId: frontierCaptain.id,
      hp: frontierCaptain.maxHp, maxHp: frontierCaptain.maxHp, hand: [],
      equipment: { weapon: null, armor: null, accessory1: null, accessory2: null }, skills: [],
    }));
    const starter = seats[Math.floor(Math.random() * seats.length)];
    const battle: Battle = {
      modeId: 'duel', seats, activeId: starter.id, turn: 1, attacksUsed: 0, impact: null, winnerId: null,
      responsesEnabled: (options.cardCounts[brace.id] ?? 0) > 0, pendingAttack: null,
      deck: createDeck(options),
      discard: [], log: [starter.nickname + ' 获得先手。'],
    };
    for (const seat of seats) draw(battle, seat, 2);
    return battle;
  },
  nextTurn(battle) {
    const next = battle.seats.find(seat => seat.id !== battle.activeId)!;
    battle.activeId = next.id;
    battle.turn++;
    battle.attacksUsed = 0;
    battle.impact = null;
    draw(battle, next, 1);
    log(battle, next.nickname + ' 开始回合。');
  },
  winner(battle) {
    const alive = battle.seats.filter(seat => seat.hp > 0);
    return alive.length === 1 ? alive[0].id : null;
  },
};
