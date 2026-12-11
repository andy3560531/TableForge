import { strike, brace, fieldDressing, scouting, frontierBlade, rivetedShield } from './frontier-standard.ts';
import type { CardPoolRules } from '../model.ts';

/** 旧一对一牌池作为可独立组合的示例牌包。 */
export const examplePool: CardPoolRules = {
  entries: [
    { id: strike.id, defaultCount: 12 }, { id: brace.id, defaultCount: 6 },
    { id: fieldDressing.id, defaultCount: 4 }, { id: scouting.id, defaultCount: 4 },
    { id: frontierBlade.id, defaultCount: 2 }, { id: rivetedShield.id, defaultCount: 2 },
  ],
  minCards: 4, maxCards: 120, requiresAttack: true,
};
