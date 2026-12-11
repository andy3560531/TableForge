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
export type PublicCard = { id: string; label: string; definitionId: string; description: string; category: CardDefinition['category']; suit?: string; rank?: number };
/** 判定演示只保存公开的延时锦囊及已翻开的判定牌。 */
export type JudgmentPresentation = {
  eventId: string; playerId: string; delayed?: Card;
  stage: 'enter' | 'waiting' | 'reveal' | 'resolving' | 'depart';
  revealed?: Card;
  resultText?: string;
  destinations?: { cardId: string; to: CardZone | null }[];
};
export type JudgmentPresentationView = Omit<JudgmentPresentation, 'delayed' | 'revealed'> & { delayed?: PublicCard; revealed?: PublicCard };

export type CardFlight = { seq: number; playerId: string; card: PublicCard; materialGroup?: { index: number; count: number } };
export type DiscardFlight = { seq: number; card: Card };
export type ZoneFlight = { seq: number; card: Card; from: CardZone; to: CardZone };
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
export type ResponseWindow = 'attack' | 'rescue' | 'counter' | 'sha';
export type Result = { winnerIds: string[]; reason: string };
/** 伤害进入事件队列时未指定属性视为普通伤害。 */
export type DamageNature = 'normal' | 'fire' | 'thunder';
export type Impact = { turn: number; sourceId: string | null; targetId: string; label: string; amount: number; nature?: DamageNature };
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
export type CardPoolOptions = { cardCounts: Record<string, number>; cardPackIds?: string[]; heroPackIds?: string[]; debugMode?: boolean };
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

export type TargetRule = { relation: 'self' | 'opponent' | 'any'; min: number; max: number; maxDistance?: number; all?: boolean };
export type UsageRule = { key: string; limit: number };
export type VirtualCard = { definitionId: string; materialIds: string[]; skillId?: string };
export type Play = { sourceId: string; card: VirtualCard; targetIds: string[]; ignoreUsage?: boolean };

type CardInfo = { id: string; label: string; description: string; source: CardSource };
export type CardDefinition = CardInfo & (
  | { category: 'attack' | 'tactic'; targets: TargetRule; usage?: UsageRule;
      counterable?: boolean;
      judgmentRuleId?: string;
      response?: { window: ResponseWindow; amount: number };
      canUse?(source: ReadonlySeat, state: ReadonlyBattle): boolean;
      filterTarget?(source: ReadonlySeat, target: ReadonlySeat, state: ReadonlyBattle): boolean;
      canTarget?(source: ReadonlySeat, target: ReadonlySeat, state: ReadonlyBattle, registry: Registry): boolean;
      onUse?(source: ReadonlySeat, card: ReadonlyData<VirtualCard>, state: ReadonlyBattle, context: { eventId: string; targetIds: readonly string[] }): readonly Effect[];
      play?(source: ReadonlySeat, target: ReadonlySeat, card: ReadonlyData<VirtualCard>, context: { useCardEventId: string | null }): readonly Effect[] }
  | { category: 'response'; window: ResponseWindow; amount: number; negateAttack?: boolean }
  | { category: 'equipment'; slot: keyof Equipment; skillIds?: readonly string[]; attackRange?: number }
);

export type SkillSource = { kind: 'hero' | 'equipment' | 'effect' | 'mode'; id: string };
export type SkillInstance = { id: string; source: SkillSource; expiresAfterTurn?: number };
export type SkillRef = { ownerId: string; instance: SkillInstance };
export type Scope = 'source' | 'target' | 'owner' | 'global';
export type Timing = 'before' | 'after';
export type SkillOutcome = { cancel?: boolean; amountDelta?: number; ignoreArmor?: boolean; effects?: readonly Effect[] };
export type Hook = {
  on: RuleEvent['type'];
  timing: Timing;
  scope: Scope;
  priority?: number;
  optional?: boolean;
  audioGroup?: string;
  when?(event: ReadonlyEvent, owner: SkillRef, state: ReadonlyBattle, registry: Registry): boolean;
  run(event: ReadonlyEvent, owner: SkillRef, state: ReadonlyBattle): SkillOutcome;
};

export type Query = {
  playerId: string;
  definitionId: string;
  cardId?: string;
  materialIds?: readonly string[];
  category: CardDefinition['category'] | 'skill';
  targetId?: string;
  ignoreDistance?: boolean;
  usageKey?: string;
};
export type SkillDefinition = {
  assetName?: string;
  id: string;
  label: string;
  description?: string;
  types?: readonly ('锁定技' | '限定技' | '主公技' | '觉醒技' | '转换技')[];
  audioVariants?: number;
  stackable?: boolean;
  /** 在指定响应窗口，将若干实体手牌视为一张牌。 */
  responseAsCard?: {
    window: 'sha';
    definitionId: string;
    materials: { count: number; filter?(card: Readonly<Card>, state: ReadonlyBattle): boolean };
    canUse?(owner: SkillRef, state: ReadonlyBattle): boolean;
  };
  /** 响应其他角色请求时，可用一次判定提供指定的响应牌。 */
  responseJudgment?: { window: ResponseWindow; definitionId: string; ruleId: string };
  responseAssist?: {
    window: ResponseWindow;
    canRequest(owner: SkillRef, battle: ReadonlyBattle): boolean;
    canAssist(owner: SkillRef, helper: ReadonlySeat, battle: ReadonlyBattle, registry: Registry): boolean;
    cardAllowed?(definitionId: string): boolean;
  };
  modifiers?: {
    distance?(value: number, query: Readonly<Query>, owner: SkillRef, state: ReadonlyBattle): number;
    targets?(value: Readonly<TargetRule>, query: Readonly<Query>, owner: SkillRef, state: ReadonlyBattle): TargetRule;
    forbidTarget?(query: Readonly<Query>, owner: SkillRef, state: ReadonlyBattle): boolean;
    useLimit?(value: number, query: Readonly<Query>, owner: SkillRef, state: ReadonlyBattle): number;
  };
  hooks?: readonly Hook[];
  active?: {
    targets: TargetRule;
    unlimited?: boolean;
    usage?: UsageRule;
    materials?: { count: number; filter?(card: Readonly<Card>, state: ReadonlyBattle): boolean };
    canUse?(owner: SkillRef, state: ReadonlyBattle): boolean;
  } & (
    | { use(owner: SkillRef, targets: readonly string[], materials: readonly string[], state: ReadonlyBattle): readonly Effect[] }
    | { asCard: string }
  );
};

export type Damage = { type: 'damage'; sourceId?: string; targetId: string; amount: number; label: string; nature?: DamageNature; originMaterialIds?: readonly string[]; ignoreArmor?: boolean };
export type Effect =
  | Damage
  | (Omit<Damage, 'type'> & { type: 'attack' })
  | { type: 'cancel-attack'; targetId: string; reason?: 'dodge' }
  | { type: 'slash-dodged'; sourceId: string; targetId: string; damage: Damage }
  | { type: 'choose-followup-attack'; sourceId: string; targetId: string }
  | { type: 'choose-damage-cost'; sourceId: string; targetId: string; damage: Damage; excludeCardIds: string[] }
  | (Omit<Damage, 'type'> & { type: 'respond-or-damage'; window: 'sha' | 'attack' })
  | { type: 'duel'; sourceId: string; targetId: string; originMaterialIds?: readonly string[] }
  | { type: 'heal' | 'draw' | 'lose-hp'; targetId: string; amount: number; label?: string; originMaterialIds?: readonly string[] }
  | { type: 'move'; cardId: string; to: CardZone; reason?: 'discard' | 'equipment-spent' | 'shared-gain' | 'zone-selection'; zoneAction?: { actorId: string; targetId: string } }
  | { type: 'discard-hand-or-draw'; sourceId: string; targetId: string }
  | { type: 'choose-zone-card'; sourceId: string; targetId: string; destination: 'discard' | 'hand'; zones?: readonly ('hand' | 'equipment' | 'judgment')[]; equipmentSlots?: readonly (keyof Equipment)[] }
  /** 私密查看并重新排列牌堆顶的牌。 */
  | { type: 'arrange-deck'; targetId: string; amount: number }
  | { type: 'reveal-shared'; useCardEventId: string; amount: number }
  | { type: 'choose-shared'; useCardEventId: string; targetId: string }
  | { type: 'choose-forced-target'; sourceId: string; targetId: string }
  | { type: 'force-attack'; sourceId: string; actorId: string; targetId: string }
  | { type: 'equip'; targetId: string; cardId: string }
  | { type: 'add-skill' | 'remove-skill'; targetId: string; skill: SkillInstance }
  | { type: 'skip-phase'; targetId: string; phase: Phase }
  | { type: 'judge'; targetId: string; ruleId: string; delayedCardId?: string; assistFor?: { eventId: string; helperId: string } };

export type ResponseContinuation = { kind: 'attack'; damage: Damage } | { kind: 'respond-or-damage'; damage: Damage } | { kind: 'rescue'; targetId: string }
  | { kind: 'counter'; targetId: string; counterId: string } | { kind: 'duel'; targetId: string; duelId: string };

export type RuleEvent = Effect
  | ({ type: 'use-card' } & Play)
  | { type: 'card-target'; sourceId: string; targetId: string; card: VirtualCard }
  | { type: 'phase'; playerId: string; phase: Phase; skipped?: boolean }
  | { type: 'turn-start' | 'turn-end'; playerId: string }
  | { type: 'discard-excess'; targetId: string }
  | { type: 'dying' | 'death'; targetId: string; sourceId?: string }
  | { type: 'judged'; targetId: string; ruleId: string; card: Card; delayedCardId?: string; assistFor?: { eventId: string; helperId: string } }
  | { type: 'use-skill'; owner: SkillRef; targetIds: string[]; materialIds: string[]; asCard?: string }
  | { type: 'respond'; playerId: string; targetId: string; cardId?: string; materialIds?: string[]; skillId?: string; definitionId: string; amount: number; negatesAttack?: boolean; continuation: ResponseContinuation };

export type JudgmentRule = {
  id: string;
  isEffective?(card: Readonly<Card>): boolean;
  responseSuccess?(card: Readonly<Card>): boolean;
  describeResult?(card: Readonly<Card>): string;
  resolve(card: Readonly<Card>, targetId: string, state: ReadonlyBattle, delayedCardId?: string): readonly Effect[];
  onCounter?(targetId: string, delayedCardId: string, state: ReadonlyBattle): readonly Effect[];
};
export type Gender = 'male' | 'female';
export type Hero = { id: string; label: string; maxHp: number; gender?: Gender; faction?: string; description?: string; defaultSkillIds?: readonly string[] };
export type Registry = {
  cards: ReadonlyMap<string, CardDefinition>;
  skills: ReadonlyMap<string, SkillDefinition>;
  heroes: ReadonlyMap<string, Hero>;
  judgments: ReadonlyMap<string, JudgmentRule>;
};
export type ModeDefinition = {
  id: string;
  /** 旧逐张配置的默认牌池；新对局可选择并组合独立牌包。 */
  pool: CardPoolRules;
  defaultCardPackIds?: readonly string[];
  defaultHeroPackIds?: readonly string[];
  phases: readonly Phase[];
  setup(players: Player[], registry: Registry, initialHero?: Hero): Seat[];
  initialize?(battle: Battle): void;
  chooseHeroes?: boolean;
  heroMaxHp?(seat: ReadonlySeat, hero: Readonly<Hero>, battle: ReadonlyBattle): number;
  deathEffects?(battle: ReadonlyBattle, targetId: string, sourceId?: string): readonly Effect[];
  openingHand: number;
  drawPerTurn: number;
  firstTurnDraw: number;
  discard: { kind: 'optional-one' } | { kind: 'hand-limit'; limit(seat: ReadonlySeat, battle: ReadonlyBattle): number };
  firstPlayer?(battle: ReadonlyBattle): string;
  nextPlayer?(battle: ReadonlyBattle): string | null;
  identityVisible?(seat: ReadonlySeat, viewerId: string, battle: ReadonlyBattle): boolean;
  result(battle: ReadonlyBattle): Result | null;
};

export type ResponseConversionOption = {
  skillId: string; label: string; definitionId: string; materialCount: number; materialIds: string[];
};

export type Choice = {
  id: string;
  eventId: string;
  playerId: string;
  kind: 'respond' | 'rescue' | 'discard' | 'trigger' | 'zone-card' | 'shared-card' | 'select-player' | 'forced-attack' | 'debug-card' | 'arrange-deck';
  text: string;
  cardIds: string[];
  conversions?: ResponseConversionOption[];
  count?: number;
  options?: { id: string; label: string }[];
  canPass: boolean;
  passLabel?: string;
  attack?: Damage;
  /** Public wording is independent of the private choice and may hide the actor. */
  wait?: { action: string; showPlayer?: boolean; ownTitle?: string };
};
export type Selection = { kind: 'arrange-deck'; topIds: string[]; bottomIds: string[] } | { kind: 'card'; cardId: string } | { kind: 'cards'; cardIds: string[] } | { kind: 'conversion'; skillId: string; materialIds: string[] } | { kind: 'accept' } | { kind: 'pass' };
export type HookRef = SkillRef & { hookIndex: number };
/** Serializable provenance shared by effects produced by any skill. */
export type SkillCause = { ownerId: string; skillId: string; source: SkillSource };
export type EventFrame = {
  kind: 'event';
  id: string;
  parentId: string | null;
  event: RuleEvent;
  step: 'before' | 'counter' | 'resolve' | 'after' | 'finish';
  cancelled: boolean;
  skillCause?: SkillCause;
  skillLogGroup?: string;
  audioGroups?: string[];
  sharedCardIds?: string[];
};
export type RescueFrame = { kind: 'rescue'; eventId: string; targetId: string; responders: string[]; sourceId?: string };
export type Frame =
  | EventFrame
  | { kind: 'turn'; nextPhase: number }
  | { kind: 'play'; playerId: string }
  | { kind: 'hooks'; eventId: string; remaining: HookRef[] }
  | { kind: 'assist'; eventId: string; playerIds: string[]; skillId: string; skillCause?: SkillCause; original: Extract<ResponseContinuation, { kind: 'attack' | 'respond-or-damage' }> }
  | { kind: 'assist-judgment'; eventId: string; helperId: string; skill: SkillRef; success: boolean }
  | { kind: 'counter'; eventId: string; targetId: string; order: string[]; cursor: number; passes: number; negated: boolean; lastResponseId: string | null }
  | { kind: 'duel'; eventId: string; currentId: string; opponentId: string; originMaterialIds?: readonly string[] }
  | RescueFrame
  | { kind: 'choice'; choice: Choice; selection: Selection | null; resume: ResponseContinuation
      | { kind: 'ask-assist'; owner: SkillRef; playerIds: string[]; original: Extract<ResponseContinuation, { kind: 'attack' | 'respond-or-damage' }> }
      | { kind: 'assist-response'; original: Extract<ResponseContinuation, { kind: 'attack' | 'respond-or-damage' }> }
      | { kind: 'assist-judgment-offer'; skill: SkillRef }
      | { kind: 'discard'; targetId: string }
      | { kind: 'discard-or-draw'; sourceId: string }
      | { kind: 'zone-card'; sourceId: string; targetId?: string; destination: 'discard' | 'hand'; cards: Record<string, string> }
      | { kind: 'debug-card'; playerId: string }
      | { kind: 'arrange-deck' }
      | { kind: 'force-target'; sourceId: string; actorId: string; players: Record<string, string> }
      | { kind: 'force-attack'; sourceId: string; actorId: string; targetId: string }
      | { kind: 'followup-attack'; actorId: string; targetId: string }
      | { kind: 'discard-for-damage'; damage: Damage }
      | { kind: 'trigger'; hook: HookRef } }
  | { kind: 'cleanup'; cardIds: string[]; eventId: string };

export type HistoryEntry = {
  turn: number;
  type: string;
  eventId: string;
  parentId?: string | null;
  ids?: string[];
  amount?: number;
  nature?: DamageNature;
  cardIds?: string[];
  visibleTo?: string;
  skillCause?: SkillCause;
  cardMove?: { card: Card; from: CardZone; to: CardZone; cardViewers: 'public' | string[] };
  phase?: Phase;
  skillAdjustment?: { eventType: RuleEvent['type']; targetId?: string; amountBefore?: number; amountAfter?: number; cancelled?: boolean; armorIgnored?: boolean };
};
export type Battle = {
  modeId: string;
  cardPackIds?: string[];
  heroPoolIds?: string[];
  debugMode?: boolean;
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
  pendingResultAnnouncement?: string;
  log: string[];
  logTimes?: string[];
  logEpochs?: (number | null)[];
  logIdentities?: Record<string, string>;
  logPlayers?: { start: number; length: number; playerId: string }[][];
  logVariants?: Record<string, { viewers: string[]; message: string; players: { start: number; length: number; playerId: string }[] }>;
  skillLogEntries?: Record<string, string>;
  skillLogStarts?: Record<string, number>;
  interruptedSkillLogs?: Record<string, true>;
  cardVoices?: { seq: number; definitionId: string; gender: 'male' | 'female' }[];
  cardVoiceSeq?: number;
  skillVoices?: { seq: number; skillId: string; variants: number }[];
  skillVoiceSeq?: number;
  damageSounds?: { seq: number; amount: number; gender: 'male' | 'female' }[];
  damageSoundSeq?: number;
  recoverySounds?: { seq: number }[];
  recoverySoundSeq?: number;
  recoveryEffects?: { seq: number; targetId: string; label: string; amount: number }[];
  recoveryEffectSeq?: number;
  judgmentPresentationEnabled?: boolean;
  judgmentPresentation?: JudgmentPresentation | null;
  judgmentPresentationStack?: JudgmentPresentation[];
  cardFlights?: CardFlight[];
  cardFlightSeq?: number;
  discardFlights?: DiscardFlight[];
  discardFlightSeq?: number;
  zoneFlights?: ZoneFlight[];
  zoneFlightSeq?: number;
  shaUseTurn?: number;
  shaUseCount?: number;
  history: HistoryEntry[];
  frames: Frame[];
  nextId: number;
  rngState: number;
  heroSelection?: { pendingIds: string[]; chosenIds: string[] } | null;
};

type ReadonlyData<T> = T extends object ? { readonly [K in keyof T]: ReadonlyData<T[K]> } : T;
export type ReadonlyBattle = ReadonlyData<Battle>;
export type ReadonlySeat = ReadonlyData<Seat>;
export type ReadonlyEvent = ReadonlyData<RuleEvent>;

export type BattleView = {
  heroSelection?: { playerId: string; options: { id: string; label: string }[] } | null;
  activeId: string; turn: number; phase: Phase; canAttack: boolean; winnerId: string | null; result: Result | null;
  impact: Impact | null; impactSeq: number | null; optionalDiscard: boolean;
  pendingAttack: { sourceId: string | null; targetId: string; label: string; damage: number } | null;
  choice: {
    kind: Choice['kind'] | 'waiting';
    own: (Pick<Choice, 'id' | 'text' | 'cardIds' | 'canPass' | 'options' | 'count' | 'conversions' | 'passLabel'> & { targetId?: string }) | null;
  } | null;
  waiting?: { title: string; detail?: string; own: boolean } | null;
  deckCount: number; discardCount: number; log: string[]; logTimes?: string[]; logEpochs?: (number | null)[]; logIdentities?: Record<string, string>; logPlayers?: { start: number; length: number; playerId: string }[][]; logGroups?: string[]; logCatalog?: { cards: string[]; skills: string[] };
  cardVoices?: { seq: number; definitionId: string; gender: 'male' | 'female' }[];
  skillVoices?: { seq: number; skillId: string; variants: number }[];
  damageSounds?: { seq: number; amount: number; gender: 'male' | 'female' }[];
  recoverySounds?: { seq: number }[];
  recoveryEffects?: { seq: number; targetId: string; label: string; amount: number }[];
  judgmentPresentation?: JudgmentPresentationView | null;
  cardFlights?: CardFlight[];
  discardFlights?: { seq: number; card: PublicCard }[];
  zoneFlights?: { seq: number; from: CardZone; to: CardZone; card?: PublicCard }[];
  discardTop?: NonNullable<BattleView['processingCards']>[number] | null;
  discardCards?: NonNullable<BattleView['processingCards']>;
  revealedCards?: { label: string; suit?: string; rank?: number }[];
  processingCards?: PublicCard[];
  sharedCards?: { id: string; label: string; definitionId: string; description: string; category: CardDefinition['category']; suit?: string; rank?: number; optionId?: string }[];
  zoneCards?: { optionId: string; zone: 'hand' | 'equipment' | 'judgment'; card?: NonNullable<BattleView['processingCards']>[number] }[];
  debugCards?: { zone: 'deck' | 'discard'; card: NonNullable<BattleView['processingCards']>[number] }[];
  /** 仅查看者可见的牌堆排序候选牌。 */
  arrangeDeckCards?: PublicCard[];
  sharedChooserId?: string;
  seats: {
    id: string; nickname: string; hero: string; heroId?: string; identity: string;
    hp: number; maxHp: number; eliminated: boolean; handCount: number; hand: {
      id: string; label: string; definitionId?: string; description: string; source: CardSource;
      suit?: string; rank?: number;
      category: CardDefinition['category']; target: TargetRule['relation'] | null; canUse: boolean;
      targets: { ids: string[]; min: number; max: number; all?: boolean } | null;
    }[];
    equipment: { weapon: string | null; armor: string | null; accessory1: string | null; accessory2: string | null };
    judgmentCards?: NonNullable<BattleView['processingCards']>;
    equipmentCards?: Record<'weapon' | 'armor' | 'accessory1' | 'accessory2', (NonNullable<BattleView['processingCards']>[number] & { attackRange?: number }) | null>;
  }[];
  skills: { id: string; label: string; materialCount: number; materialIds: string[]; targets: { ids: string[]; min: number; max: number } }[];
};

export type ActionInput = Record<string, Json>;

export function log(battle: Battle, message: string) {
  battle.log.push(message);
  const entries = battle.logPlayers ??= [];
  while (entries.length < battle.log.length) entries.push([]);
}

function formatLogPlayers(battle: Battle, parts: (string | { playerId: string })[]) {
  let message = '';
  const refs: { start: number; length: number; playerId: string }[] = [];
  for (const part of parts) {
    if (typeof part === 'string') { message += part; continue; }
    const seat = battle.seats.find(player => player.id === part.playerId);
    if (!seat) throw new Error('记录中的玩家不存在');
    refs.push({ start: message.length, length: seat.nickname.length, playerId: seat.id });
    message += seat.nickname;
  }
  return { message, players: refs };
}

export function logPlayers(battle: Battle, parts: (string | { playerId: string })[]) {
  const { message, players } = formatLogPlayers(battle, parts);
  battle.log.push(message);
  const entries = battle.logPlayers ??= [];
  while (entries.length < battle.log.length - 1) entries.push([]);
  entries.push(players);
}

export function logPrivatePlayers(battle: Battle, publicParts: (string | { playerId: string })[], privateParts: (string | { playerId: string })[], viewers: string[]) {
  const index = battle.log.length;
  logPlayers(battle, publicParts);
  (battle.logVariants ??= {})[index] = { ...formatLogPlayers(battle, privateParts), viewers: [...new Set(viewers)] };
}
