import type { Player } from '../../packages/protocol/index.ts';

export type Card = { id: string; definition: string };
export type Equipment = { weapon: Card | null; armor: Card | null; accessory1: Card | null; accessory2: Card | null };
export type Seat = Player & {
  heroId: string;
  identity: '赤营' | '玄营';
  hp: number;
  maxHp: number;
  hand: Card[];
  equipment: Equipment;
  skills: string[];
};

export type Impact = { turn: number; sourceId: string; targetId: string; label: string; amount: number };

export type PendingAttack = { effect: Effect; label: string };

export type Battle = {
  modeId: string;
  seats: Seat[];
  deck: Card[];
  discard: Card[];
  activeId: string;
  turn: number;
  attacksUsed: number;
  responsesEnabled: boolean;
  pendingAttack: PendingAttack | null;
  impact: Impact | null;
  winnerId: string | null;
  log: string[];
};

export type Effect = { type: 'damage'; sourceId: string; targetId: string; amount: number };
export type CardEffect = { type: 'heal' | 'draw'; amount: number };
export type CardSource = {
  packId: string;
  packName: string;
  reference?: { project: string; cardId: string; revision?: string };
};
export type CardPoolOptions = { cardCounts: Record<string, number> };
export type CardPoolRules = { entries: { id: string; defaultCount: number }[]; minCards: number; maxCards: number; requiresAttack?: boolean };

type CardInfo = { id: string; label: string; description: string; source: CardSource };
export type CardDefinition = CardInfo & (
  | { category: 'attack'; target: 'opponent'; canUse?(source: Seat): boolean;
      play(source: Seat, target: Seat): [Effect] }
  | { category: 'tactic'; target: 'self'; canUse?(source: Seat): boolean;
      play(source: Seat, target: Seat): CardEffect[] }
  | { category: 'response'; reduction: number }
  | { category: 'equipment'; slot: keyof Equipment; attackBonus?: number; absorbOnce?: number }
);
export type SkillDefinition = {
  id: string;
  beforeDamage(owner: Seat, effect: Readonly<Effect>): Effect;
};
export type ModeDefinition = {
  id: string;
  pool: CardPoolRules;
  create(players: Player[], options?: CardPoolOptions): Battle;
  nextTurn(battle: Battle): void;
  winner(battle: Battle): string | null;
};

export function log(battle: Battle, message: string) {
  battle.log = [...battle.log.slice(-7), message];
}

export type BattleView = {
  activeId: string; turn: number; canAttack: boolean; winnerId: string | null;
  impact: Impact | null;
  pendingAttack: { sourceId: string; targetId: string; label: string; damage: number } | null;
  deckCount: number; discardCount: number; log: string[];
  seats: {
    id: string; nickname: string; hero: string; identity: Seat['identity'];
    hp: number; maxHp: number; handCount: number; hand: {
      id: string; label: string; description: string; source: CardSource;
      category: CardDefinition['category']; target: 'opponent' | 'self' | null; canUse: boolean;
    }[];
    equipment: { weapon: string | null; armor: string | null; accessory1: string | null; accessory2: string | null };
  }[];
};
