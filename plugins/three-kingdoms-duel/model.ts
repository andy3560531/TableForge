import type { Json, Player } from '../../packages/protocol/index.ts';

export type Card = {
  id: string;
  definition: string;
  packId: string;
  poolEntryId?: string;
  suit?: string;
  rank?: number;
};
export type Equipment = { weapon: Card | null; armor: Card | null; accessory1: Card | null; accessory2: Card | null };
export type JudgmentCard = { card: Card; ruleId: string };
export type Seat = Player & {
  heroId: string;
  identity: string;
  hp: number;
  maxHp: number;
  eliminated: boolean;
  hand: Card[];
  equipment: Equipment;
  judgments: JudgmentCard[];
  skills: SkillInstance[];
};

export type Phase = 'prepare' | 'judge' | 'draw' | 'play' | 'discard' | 'end';
export type ResponseWindow = 'attack' | 'rescue';
export type Result = { winnerIds: string[]; reason: string };
export type Impact = { turn: number; sourceId: string; targetId: string; label: string; amount: number };
export type CardZone =
  | { kind: 'deck' | 'discard' | 'processing' }
  | { kind: 'hand'; playerId: string }
  | { kind: 'equipment'; playerId: string; slot: keyof Equipment }
  | { kind: 'judgment'; playerId: string; ruleId: string };

export type CardSource = {
  packId: string;
  packName: string;
  reference?: { project: string; cardId: string; revision?: string };
};
export type CardPoolOptions = { cardCounts: Record<string, number> };
export type CardPoolEntry = {
  id: string;
  defaultCount: number;
  definitionId?: string;
  source?: CardSource;
  suit?: string;
  rank?: number;
};
export type CardPoolRules = {
  entries: CardPoolEntry[];
  minCards: number;
  maxCards: number;
  requiresAttack?: boolean;
};

export type TargetRule = { relation: 'self' | 'opponent' | 'any'; min: number; max: number };
export type UsageRule = { key: string; limit: number };
export type VirtualCard = { definitionId: string; materialIds: string[]; skillId?: string };
export type Play = { sourceId: string; card: VirtualCard; targetIds: string[] };

type CardInfo = { id: string; label: string; description: string; source: CardSource };
export type CardDefinition = CardInfo & (
  | { category: 'attack' | 'tactic'; targets: TargetRule; usage?: UsageRule;
      canUse?(source: ReadonlySeat, state: ReadonlyBattle): boolean;
      onUse?(source: ReadonlySeat, card: ReadonlyData<VirtualCard>, state: ReadonlyBattle): readonly Effect[];
      play?(source: ReadonlySeat, target: ReadonlySeat, card: ReadonlyData<VirtualCard>): readonly Effect[] }
  | { category: 'response'; window: ResponseWindow; amount: number }
  | { category: 'equipment'; slot: keyof Equipment; skillIds?: readonly string[] }
);

export type SkillSource = { kind: 'hero' | 'equipment' | 'effect' | 'mode'; id: string };
export type SkillInstance = { id: string; source: SkillSource; expiresAfterTurn?: number };
export type SkillRef = { ownerId: string; instance: SkillInstance };
export type Scope = 'source' | 'target' | 'owner' | 'global';
export type Timing = 'before' | 'after';
export type SkillOutcome = { cancel?: boolean; amountDelta?: number; effects?: readonly Effect[] };
export type Hook = {
  on: RuleEvent['type'];
  timing: Timing;
  scope: Scope;
  priority?: number;
  optional?: boolean;
  when?(event: ReadonlyEvent, owner: SkillRef, state: ReadonlyBattle): boolean;
  run(event: ReadonlyEvent, owner: SkillRef, state: ReadonlyBattle): SkillOutcome;
};

export type Query = {
  playerId: string;
  definitionId: string;
  category: CardDefinition['category'] | 'skill';
  targetId?: string;
  usageKey?: string;
};
export type SkillDefinition = {
  id: string;
  label: string;
  stackable?: boolean;
  modifiers?: {
    targets?(value: Readonly<TargetRule>, query: Readonly<Query>, owner: SkillRef, state: ReadonlyBattle): TargetRule;
    forbidTarget?(query: Readonly<Query>, owner: SkillRef, state: ReadonlyBattle): boolean;
    useLimit?(value: number, query: Readonly<Query>, owner: SkillRef, state: ReadonlyBattle): number;
  };
  hooks?: readonly Hook[];
  active?: {
    targets: TargetRule;
    usage?: UsageRule;
    materials?: { count: number; filter?(card: Readonly<Card>, state: ReadonlyBattle): boolean };
    canUse?(owner: SkillRef, state: ReadonlyBattle): boolean;
  } & (
    | { use(owner: SkillRef, targets: readonly string[], materials: readonly string[], state: ReadonlyBattle): readonly Effect[] }
    | { asCard: string }
  );
};

export type Damage = { type: 'damage'; sourceId: string; targetId: string; amount: number; label: string };
export type Effect =
  | Damage
  | (Omit<Damage, 'type'> & { type: 'attack' })
  | { type: 'heal' | 'draw' | 'lose-hp'; targetId: string; amount: number; label?: string }
  | { type: 'move'; cardId: string; to: CardZone; reason?: 'discard' | 'equipment-spent' }
  | { type: 'equip'; targetId: string; cardId: string }
  | { type: 'add-skill' | 'remove-skill'; targetId: string; skill: SkillInstance }
  | { type: 'skip-phase'; targetId: string; phase: Phase }
  | { type: 'judge'; targetId: string; ruleId: string; delayedCardId?: string };

export type ResponseContinuation = { kind: 'attack'; damage: Damage } | { kind: 'rescue'; targetId: string };

export type RuleEvent = Effect
  | ({ type: 'use-card' } & Play)
  | { type: 'card-target'; sourceId: string; targetId: string; card: VirtualCard }
  | { type: 'phase'; playerId: string; phase: Phase; skipped?: boolean }
  | { type: 'discard-excess' | 'dying' | 'death'; targetId: string }
  | { type: 'judged'; targetId: string; ruleId: string; card: Card }
  | { type: 'use-skill'; owner: SkillRef; targetIds: string[]; materialIds: string[]; asCard?: string }
  | { type: 'respond'; playerId: string; targetId: string; cardId: string; definitionId: string; amount: number; continuation: ResponseContinuation };

export type JudgmentRule = {
  id: string;
  resolve(card: Readonly<Card>, targetId: string, state: ReadonlyBattle): readonly Effect[];
};
export type Hero = { id: string; label: string; maxHp: number; defaultSkillIds?: readonly string[] };
export type Registry = {
  cards: ReadonlyMap<string, CardDefinition>;
  skills: ReadonlyMap<string, SkillDefinition>;
  heroes: ReadonlyMap<string, Hero>;
  judgments: ReadonlyMap<string, JudgmentRule>;
};
export type ModeDefinition = {
  id: string;
  pool: CardPoolRules;
  phases: readonly Phase[];
  setup(players: Player[], registry: Registry): Seat[];
  openingHand: number;
  drawPerTurn: number;
  firstTurnDraw: number;
  discard: { kind: 'optional-one' } | { kind: 'hand-limit'; limit(seat: ReadonlySeat, battle: ReadonlyBattle): number };
  firstPlayer?(battle: ReadonlyBattle): string;
  nextPlayer?(battle: ReadonlyBattle): string | null;
  identityVisible?(seat: ReadonlySeat, viewerId: string, battle: ReadonlyBattle): boolean;
  result(battle: ReadonlyBattle): Result | null;
};

export type Choice = {
  id: string;
  eventId: string;
  playerId: string;
  kind: 'respond' | 'rescue' | 'discard' | 'trigger';
  text: string;
  cardIds: string[];
  canPass: boolean;
  attack?: Damage;
};
export type Selection = { kind: 'card'; cardId: string } | { kind: 'accept' } | { kind: 'pass' };
export type HookRef = SkillRef & { hookIndex: number };
export type EventFrame = {
  kind: 'event';
  id: string;
  parentId: string | null;
  event: RuleEvent;
  step: 'before' | 'resolve' | 'after' | 'finish';
  cancelled: boolean;
};
export type RescueFrame = { kind: 'rescue'; eventId: string; targetId: string; responders: string[] };
export type Frame =
  | EventFrame
  | { kind: 'turn'; nextPhase: number }
  | { kind: 'play'; playerId: string }
  | { kind: 'hooks'; eventId: string; remaining: HookRef[] }
  | RescueFrame
  | { kind: 'choice'; choice: Choice; selection: Selection | null; resume: ResponseContinuation
      | { kind: 'discard'; targetId: string }
      | { kind: 'trigger'; hook: HookRef } }
  | { kind: 'cleanup'; cardIds: string[]; eventId: string };

export type HistoryEntry = {
  turn: number;
  type: string;
  eventId: string;
  parentId?: string | null;
  ids?: string[];
  amount?: number;
  cardIds?: string[];
  visibleTo?: string;
};
export type Battle = {
  modeId: string;
  seats: Seat[];
  deck: Card[];
  discard: Card[];
  processing: Card[];
  activeId: string;
  turn: number;
  phase: Phase;
  usage: Record<string, number>;
  skipPhases: { playerId: string; phase: Phase }[];
  responseWindows: ResponseWindow[];
  impact: Impact | null;
  impactSeq: number | null;
  result: Result | null;
  log: string[];
  history: HistoryEntry[];
  frames: Frame[];
  nextId: number;
  rngState: number;
};

type ReadonlyData<T> = T extends object ? { readonly [K in keyof T]: ReadonlyData<T[K]> } : T;
export type ReadonlyBattle = ReadonlyData<Battle>;
export type ReadonlySeat = ReadonlyData<Seat>;
export type ReadonlyEvent = ReadonlyData<RuleEvent>;

export type BattleView = {
  activeId: string; turn: number; phase: Phase; canAttack: boolean; winnerId: string | null; result: Result | null;
  impact: Impact | null; impactSeq: number | null; optionalDiscard: boolean;
  pendingAttack: { sourceId: string; targetId: string; label: string; damage: number } | null;
  choice: {
    kind: Choice['kind'] | 'waiting';
    own: Pick<Choice, 'id' | 'text' | 'cardIds' | 'canPass'> | null;
  } | null;
  deckCount: number; discardCount: number; log: string[];
  seats: {
    id: string; nickname: string; hero: string; identity: string;
    hp: number; maxHp: number; handCount: number; hand: {
      id: string; label: string; description: string; source: CardSource;
      category: CardDefinition['category']; target: TargetRule['relation'] | null; canUse: boolean;
      targets: { ids: string[]; min: number; max: number } | null;
    }[];
    equipment: { weapon: string | null; armor: string | null; accessory1: string | null; accessory2: string | null };
  }[];
  skills: { id: string; label: string; materialCount: number; materialIds: string[]; targets: { ids: string[]; min: number; max: number } }[];
};

export type ActionInput = Record<string, Json>;

export function log(battle: Battle, message: string) {
  battle.log = [...battle.log.slice(-7), message];
}
