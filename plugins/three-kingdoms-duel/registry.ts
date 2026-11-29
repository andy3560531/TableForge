import { cards } from './cards/index.ts';
import { frontierCaptain } from './heroes/frontier-captain.ts';
import { frontierBladeBonus, rivetedShieldAbsorb } from './skills/frontier-equipment.ts';
import type { Registry } from './model.ts';

export const registry: Registry = {
  cards,
  heroes: new Map([[frontierCaptain.id, frontierCaptain]]),
  skills: new Map([frontierBladeBonus, rivetedShieldAbsorb].map(skill => [skill.id, skill])),
  judgments: new Map(),
};
