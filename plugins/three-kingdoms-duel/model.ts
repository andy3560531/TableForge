import type { Json, Player } from '../../packages/protocol/index.ts';

export type Card = {
  extra?: boolean;
  id: string;
  definition: string;
  packId: string;
  poolEntryId?: string;
  suit?: string;
  rank?: number;
  nature?: DamageNature;
};
export type Equipment = { weapon: Card | null; armor: Card | null; accessory1: Card | null; accessory2: Card | null; treasure?: Card | null };
/** 判定区保留实体牌，并在视为延时锦囊时单独记录逻辑牌。 */
export type JudgmentCard = { card: Card; ruleId: string; definitionId?: string };
export type PublicCard = { id: string; label: string; definitionId: string; description: string; category: CardDefinition['category']; displayType?: 'basic' | 'trick'; suit?: string; rank?: number; nature?: DamageNature };
/** 判定演示只保存公开的延时锦囊及已翻开的判定牌。 */
export type JudgmentPresentation = {
  eventId: string; playerId: string; delayed?: Card;
  sourceName?: string;
  stage: 'enter' | 'waiting' | 'reveal' | 'resolving' | 'depart';
  revealed?: Card;
  replacedBy?: string;
  resultText?: string;
  destinations?: { cardId: string; to: CardZone | null }[];
};
export type JudgmentPresentationView = Omit<JudgmentPresentation, 'delayed' | 'revealed'> & { delayed?: PublicCard; revealed?: PublicCard };

export type ClashSlot = 'main' | 'secondary';
/** 同一张逻辑牌对应的一组公开实体牌；无实体牌时只用于视觉展示。 */
export type ClashGroup = { id: string; contextId: string; slot: ClashSlot; playerId: string; cards: PublicCard[]; materialIds: string[]; multiTarget: boolean; responseKind?: string; alreadyPlaced?: boolean };
export type ClashEvent =
  | { seq: number; kind: 'enter'; group: ClashGroup }
  | { seq: number; kind: 'move'; contextId: string; groupId: string; cardId: string; to: CardZone }
  | { seq: number; kind: 'release'; contextId: string; groupId: string }
  | { seq: number; kind: 'end'; contextId: string };
export type ClashContext = { main: ClashGroup; secondary?: ClashGroup; destinations: Record<string, CardZone> };
export type ClashJournal = { seq: number; events: ClashEvent[]; contexts: Record<string, ClashContext>; order: string[]; cardGroups: Record<string, string>; eventContexts: Record<string, string> };
export type CardFlight = { seq: number; playerId: string; card: PublicCard; materialGroup?: { index: number; count: number }; clashGroupId?: string };
/** 已公开的用牌指向，独立于规则结算和实体牌飞行。 */
export type TargetLine = { seq: number; sourceId: string; targetIds: string[]; delayMs?: number };
export type CardPresentation = { eventId: string; kind: 'use' | 'respond' | 'reveal' };
export type DiscardFlight = { seq: number; card: Card; clashGroupId?: string };
export type ZoneFlight = { seq: number; card: Card; from: CardZone; to: CardZone; clashGroupId?: string; sharedGroupId?: string };
export type Seat = Player & {
  heroId: string;
  identity: string;
  hp: number;
  maxHp: number;
  eliminated: boolean;
  /** 体力不大于零但已由某个技能阻止本次濒死。 */
  nonPositiveSurvivalSkill?: string;
  linked?: boolean;
  faceDown?: boolean;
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
  | { kind: 'private'; playerId: string; pileId: string }
  | { kind: 'public'; playerId: string; pileId: string }
  | { kind: 'hand'; playerId: string }
  | { kind: 'equipment'; playerId: string; slot: keyof Equipment }
  | { kind: 'judgment'; playerId: string; ruleId: string; definitionId?: string };

export type CardSource = {
  packId: string;
  packName: string;
  reference?: { project: string; cardId: string; revision?: string };
};
/** 不限制的武将包无需列入年份筛选；null 表示未标注发行年份。 */
export type HeroReleaseYear = number | null;
export type HeroPackYears = Record<string, HeroReleaseYear[]>;
export type CardPoolOptions = { cardCounts: Record<string, number>; cardPackIds?: string[]; heroPackIds?: string[]; heroPackYears?: HeroPackYears; debugMode?: boolean; cardPresentationMs?: number };
export type CardPoolEntry = {
  id: string;
  defaultCount: number;
  definitionId?: string;
  source?: CardSource;
  suit?: string;
  rank?: number;
  nature?: DamageNature;
};
export type CardPoolRules = {
  entries: CardPoolEntry[];
  minCards: number;
  maxCards: number;
  requiresAttack?: boolean;
};

export type TargetRule = { relation: 'self' | 'opponent' | 'any'; min: number; max: number; maxDistance?: number; all?: boolean };
export type UsageRule = { key: string; limit: number };
export type VirtualCard = { definitionId: string; materialIds: string[]; effectiveSuits?: (string | null)[]; skillId?: string; nature?: DamageNature; damageBonus?: number };
export type Play = { sourceId: string; card: VirtualCard; targetIds: string[]; addedTargetIds?: string[]; ignoreUsage?: boolean; uncounterable?: boolean; presentationAlreadyPlaced?: boolean };

/** 有顺序的两名角色：首名为牌的作用目标，次名是附加指向。 */
export type OrderedTargetOptions = { labels: [string, string]; pairs: Record<string, string[]> };

type CardInfo = { id: string; label: string; description: string; source: CardSource; displayType?: 'basic' | 'trick' };
export type CardDefinition = CardInfo & (
  | { category: 'attack' | 'tactic'; targets: TargetRule; usage?: UsageRule;
      counterable?: boolean;
      judgmentRuleId?: string;
      response?: { window: ResponseWindow; amount: number; canRespond?(source: ReadonlySeat, target: ReadonlySeat, state: ReadonlyBattle): boolean };
      recastable?: boolean;
      canUse?(source: ReadonlySeat, state: ReadonlyBattle): boolean;
      filterTarget?(source: ReadonlySeat, target: ReadonlySeat, state: ReadonlyBattle, materialIds?: readonly string[]): boolean;
      canTarget?(source: ReadonlySeat, target: ReadonlySeat, state: ReadonlyBattle, registry: Registry): boolean;
      orderedTargets?: { labels: readonly [string, string];
        options(source: ReadonlySeat, state: ReadonlyBattle, registry: Registry, materials: readonly string[]): Record<string, string[]> };
      onUse?(source: ReadonlySeat, card: ReadonlyData<VirtualCard>, state: ReadonlyBattle, context: { eventId: string; targetIds: readonly string[] }): readonly Effect[];
      play?(source: ReadonlySeat, target: ReadonlySeat, card: ReadonlyData<VirtualCard>, context: { useCardEventId: string | null; addedTargetId?: string }): readonly Effect[] }
  | { category: 'response'; window: ResponseWindow; amount: number; negateAttack?: boolean }
  | { category: 'equipment'; slot: keyof Equipment; skillIds?: readonly string[]; attackRange?: number }
);

export type SkillSource = { kind: 'hero' | 'equipment' | 'effect' | 'mode'; id: string };
export type SkillInstance = { id: string; source: SkillSource; expiresAfterTurn?: number };
export type SkillRef = { ownerId: string; instance: SkillInstance };
export type Scope = 'source' | 'target' | 'owner' | 'global';
export type Timing = 'before' | 'after';
export type SkillOutcome = { cancel?: boolean; amountDelta?: number; amountSet?: number; cardNature?: DamageNature; ignoreArmor?: boolean; effects?: readonly Effect[] };
export type Hook = {
  on: RuleEvent['type'];
  timing: Timing;
  scope: Scope;
  priority?: number;
  optional?: boolean;
  /** 装备离开后仍可处理此次失去装备事件。 */
  activeOnLoss?: boolean;
  /** 一次事件可按数值提供多次独立的技能触发机会。 */
  repeat?(event: ReadonlyEvent, owner: SkillRef, state: ReadonlyBattle): number;
  /** 被动修正不重复播放技能语音及发动提示。 */
  silent?: boolean;
  /** 可选择一张手牌发动；放弃不会触发技能。 */
  selectHandCard?: { prompt: string };
  selectCard?: { prompt: string; confirmLabel?: string; options(event: ReadonlyEvent, owner: SkillRef, state: ReadonlyBattle, registry: Registry): string[] };
  /** 先选角色，确认后才发动技能；放弃则保留原事件。 */
  selectPlayers?: { prompt: string; min: number; max: number;
    canSelect(target: ReadonlySeat, owner: SkillRef, state: ReadonlyBattle, registry: Registry): boolean };
  /** 按所选牌计算可选目标；用于需要同时支付牌与指定角色的触发技。 */
  selectCardTarget?: { prompt: string;
    options(event: ReadonlyEvent, owner: SkillRef, state: ReadonlyBattle, registry: Registry): Record<string, string[]> };
  /** 在发动技能时直接选择一项，放弃不会触发技能。 */
  selectOption?: { prompt: string; options(event: ReadonlyEvent, owner: SkillRef, state: ReadonlyBattle, registry: Registry): { id: string; label: string }[] };
  audioGroup?: string;
  when?(event: ReadonlyEvent, owner: SkillRef, state: ReadonlyBattle, registry: Registry): boolean;
  run(event: ReadonlyEvent, owner: SkillRef, state: ReadonlyBattle, selectedCardId?: string, selectedPlayerIds?: readonly string[], selectedOption?: string): SkillOutcome;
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
export type ResponseAsCard = {
  window: ResponseWindow;
  definitionId: string;
  materials: { count: number; zones?: readonly ('hand' | 'equipment')[]; filter?(card: Readonly<Card>, state: ReadonlyBattle): boolean };
  canUse?(owner: SkillRef, state: ReadonlyBattle): boolean;
};
export type SkillDefinition = {
  assetName?: string;
  id: string;
  label: string;
  description?: string;
  types?: readonly ('锁定技' | '限定技' | '主公技' | '觉醒技' | '转换技')[];
  audioVariants?: number;
  stackable?: boolean;
  mark?: boolean;
  /** 声明一张牌并接受其他角色质疑，具体处罚由内容定义提供。 */
  bluff?: { challengePenaltySkillId: string };
  /** 技能屏蔽器不删除原技能，条件消失后自然恢复。 */
  blocksSkill?(candidate: SkillInstance, owner: SkillRef, state: ReadonlyBattle): boolean;
  /** 判断公开技能牌区是否可以阻止本次濒死或结束救援。 */
  preventsDying?(owner: SkillRef, state: ReadonlyBattle): boolean;
  /** 允许其他玩家在自己的出牌阶段使用该角色授予的主动技能。 */
  activeGrantedTo?(owner: SkillRef, actor: ReadonlySeat, state: ReadonlyBattle, registry: Registry): boolean;
  /** 在一个或多个响应窗口，将实体牌视为另一张牌。 */
  responseAsCard?: ResponseAsCard | readonly ResponseAsCard[];
  /** 响应其他角色请求时，可用一次判定提供指定的响应牌。 */
  responseJudgment?: { window: ResponseWindow; definitionId: string; ruleId: string };
  responseAssist?: {
    window: ResponseWindow;
    canRequest(owner: SkillRef, battle: ReadonlyBattle): boolean;
    canAssist(owner: SkillRef, helper: ReadonlySeat, battle: ReadonlyBattle, registry: Registry): boolean;
    cardAllowed?(definitionId: string): boolean;
  };
  modifiers?: {
    suit?(value: string | undefined, card: Readonly<Card>, playerId: string, owner: SkillRef, state: ReadonlyBattle): string | undefined;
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
    materials?: { count: number; max?: 'all'; zones?: readonly ('hand' | 'equipment')[]; retain?: boolean; filter?(card: Readonly<Card>, state: ReadonlyBattle): boolean };
    canUse?(owner: SkillRef, state: ReadonlyBattle, registry: Registry): boolean;
    canTarget?(owner: SkillRef, target: ReadonlySeat, state: ReadonlyBattle, registry: Registry): boolean;
    /** 依次选择两个角色，后一个目标的合法性可依赖前一个目标。 */
    orderedTargets?: { labels: readonly [string, string];
      options(owner: SkillRef, state: ReadonlyBattle, registry: Registry, materials: readonly string[]): Record<string, string[]> };
    validationAsCard?: string;
  } & (
    | { use(owner: SkillRef, targets: readonly string[], materials: readonly string[], state: ReadonlyBattle): readonly Effect[] }
    | { asCard: string }
  );
};

/** 逻辑牌及其使用者独立于实体材料与实际伤害来源。 */
export type CardOrigin = { definitionId: string; playerId: string; useEventId?: string; nature?: DamageNature };
export type Damage = { type: 'damage'; sourceId?: string; targetId: string; amount: number; label: string; nature?: DamageNature; originMaterialIds?: readonly string[]; originCard?: CardOrigin; originSuits?: readonly (string | null)[]; sourceDistanceAtDamage?: number; ignoreArmor?: boolean; chained?: boolean; redirectedFrom?: string };
export type Effect =
  | Damage
  | (Omit<Damage, 'type'> & { type: 'attack'; directHit?: boolean; responseRequired?: number })
  | { type: 'attack-response'; targetId: string; damage: Damage; remaining: number; attackEventId?: string; supplied?: boolean; ignoreArmor?: boolean }
  | { type: 'adjust-response-requirement'; targetId: string; delta: number }
  | { type: 'set-direct-hit'; targetId: string }
  | { type: 'increase-card-target-damage'; targetId: string; amount: number }
  | { type: 'redirect-card-target'; sourceId: string; targetId: string }
  | { type: 'replace-judgment'; sourceId: string; cardId: string; gainOriginal?: boolean }
  | { type: 'cancel-attack'; targetId: string; reason?: 'dodge' }
  | { type: 'slash-dodged'; sourceId: string; targetId: string; damage: Damage }
  | { type: 'phase-draw'; targetId: string; amount: number }
  | { type: 'set-turn-mark'; targetId: string; mark: string; amount?: number }
  | { type: 'set-limited-skill'; targetId: string; skillId: string }
  | { type: 'choose-effect'; targetId: string; prompt: string; options: { id: string; label: string; effects: readonly Effect[] }[]; canPass?: boolean }
  | { type: 'after-damage-draw-lost-hp'; targetId: string; max: number }
  | { type: 'gain-if-in-pile'; targetId: string; cardId: string }
  | { type: 'toggle-link'; targetId: string }
  | { type: 'turn-over'; targetId: string }
  | { type: 'chain-damage'; targetId: string; damage: Damage }
  | { type: 'recast'; playerId: string; cardId: string }
  | { type: 'reveal-hand'; sourceId: string; targetId: string; originMaterialIds?: readonly string[]; originCard?: CardOrigin }
  | { type: 'store-on-equipment'; sourceId: string; equipmentId: string; cardId: string }
  | { type: 'offer-equipment-transfer'; sourceId: string; equipmentId: string }
  | { type: 'discard-or-damage'; sourceId: string; targetId: string; count: number; label: string }
  | { type: 'choose-suit-from-hand'; sourceId: string; targetId: string }
  | { type: 'request-card-assist'; sourceId: string; targetIds: string[]; definitionId: string; skillId: string }
  | { type: 'choose-followup-attack'; sourceId: string; targetId: string }
  | { type: 'choose-damage-cost'; sourceId: string; targetId: string; damage: Damage; excludeCardIds: string[] }
  | (Omit<Damage, 'type'> & { type: 'respond-or-damage'; window: 'sha' | 'attack' })
  | { type: 'duel'; sourceId: string; targetId: string; originMaterialIds?: readonly string[]; originCard?: CardOrigin; responseRequirements?: Record<string, number> }
  | { type: 'use-virtual-card'; sourceId: string; targetIds: string[]; definitionId: string; uncounterable?: boolean; ignoreDistance?: boolean; ignoreUsage?: boolean }
  | { type: 'heal' | 'draw' | 'lose-hp'; targetId: string; amount: number; label?: string; originMaterialIds?: readonly string[]; healerId?: string }
  | { type: 'add-public-pile'; targetId: string; pileId: string; label: string; skillId: string; count: number }
  | { type: 'remove-public-pile'; targetId: string; pileId: string; count: number; minRemaining: number }
  | { type: 'prevent-dying' | 'stabilize-rescue'; targetId: string; skillId: string }
  | { type: 'sync-public-piles' | 'report-dying'; targetId: string }
  | { type: 'move'; cardId: string; to: CardZone; reason?: 'discard' | 'equipment-spent' | 'shared-gain' | 'zone-selection' | 'borrowed-weapon'; zoneAction?: { actorId: string; targetId: string } }
  | { type: 'discard-hand-or-draw'; sourceId: string; targetId: string }
  | { type: 'choose-zone-card'; sourceId: string; targetId: string; destination: 'discard' | 'hand'; zones?: readonly ('hand' | 'equipment' | 'judgment')[]; equipmentSlots?: readonly (keyof Equipment)[] }
  /** 私密查看并重新排列牌堆顶的牌。 */
  | { type: 'arrange-deck'; targetId: string; amount: number }
  /** 私密查看牌堆顶的牌并分配给存活角色。 */
  | { type: 'distribute-private'; targetId: string; amount: number }
  | { type: 'close-private-pile'; targetId: string; pileId: string }
  | { type: 'reveal-shared'; useCardEventId: string; amount: number }
  | { type: 'choose-shared'; useCardEventId: string; targetId: string }
  | { type: 'choose-forced-target'; sourceId: string; targetId: string }
  | { type: 'force-attack'; sourceId: string; actorId: string; targetId: string }
  | { type: 'equip'; targetId: string; cardId: string }
  | { type: 'add-skill' | 'remove-skill'; targetId: string; skill: SkillInstance }
  | { type: 'skip-phase'; targetId: string; phase: Phase }
  | { type: 'judge'; targetId: string; ruleId: string; delayedCardId?: string; context?: { targetId: string }; assistFor?: { eventId: string; helperId: string } };

export type OrdinaryResponseContinuation = { kind: 'attack'; damage: Damage; remaining?: number; attackEventId?: string } | { kind: 'respond-or-damage'; damage: Damage } | { kind: 'rescue'; targetId: string }
  | { kind: 'counter'; targetId: string; counterId: string } | { kind: 'duel'; targetId: string; duelId: string };
export type AssistUseContinuation = { kind: 'use-card-assist'; sourceId: string; targetIds: string[]; definitionId: string }
  | { kind: 'force-attack'; sourceId: string; actorId: string; targetId: string }
  | { kind: 'followup-attack'; actorId: string; targetId: string };
export type AssistContinuation = Extract<OrdinaryResponseContinuation, { kind: 'attack' | 'respond-or-damage' | 'duel' }> | AssistUseContinuation;
export type ResponseContinuation = OrdinaryResponseContinuation | { kind: 'assist-result'; original: AssistContinuation; definitionId: string; materialIds: string[]; skillId?: string; nature?: DamageNature; assistEventId: string }
  | { kind: 'judgment-replacement'; judgedEventId: string; gainOriginal?: boolean };

export type RuleEvent = Effect
  | { type: 'health-lost' | 'health-gained'; targetId: string; amount: number; previousHp: number; sourceId?: string }
  /** 一次移动中同一角色失去的手牌和装备牌；每个实体牌只记录其原区域。 */
  | ({ type: 'cards-lost' } & CardLoss)
  | ({ type: 'use-card' } & Play)
  | { type: 'card-target'; sourceId: string; targetId: string; card: VirtualCard; addedTargetId?: string; directHit?: boolean; uncounterable?: boolean; redirectedFrom?: string }
  | { type: 'phase'; playerId: string; phase: Phase; skipped?: boolean }
  | { type: 'turn-start' | 'turn-end'; playerId: string }
  | { type: 'discard-excess'; targetId: string }
  | { type: 'dying' | 'death'; targetId: string; sourceId?: string }
  | { type: 'judged'; targetId: string; ruleId: string; card: Card; delayedCardId?: string; delayedDefinitionId?: string; context?: { targetId: string }; assistFor?: { eventId: string; helperId: string } }
  /** 改判完成后，先处理判定牌，再根据结果执行造成判定的效果。 */
  | { type: 'judgment-finished' | 'apply-judgment-result'; targetId: string; ruleId: string; card: Card; delayedCardId?: string; delayedDefinitionId?: string; context?: { targetId: string }; assistFor?: { eventId: string; helperId: string } }
  | { type: 'use-skill'; owner: SkillRef; targetIds: string[]; materialIds: string[]; effectiveSuits?: (string | null)[]; asCard?: string }
  | { type: 'respond'; playerId: string; targetId: string; cardId?: string; materialIds?: string[]; skillId?: string; definitionId: string; nature?: DamageNature; amount: number; negatesAttack?: boolean; assisted?: boolean; presentationAlreadyPlaced?: boolean; continuation: ResponseContinuation };

export type JudgmentRule = {
  id: string;
  isEffective?(card: Readonly<Card>): boolean;
  responseSuccess?(card: Readonly<Card>): boolean;
  describeResult?(card: Readonly<Card>): string;
  resolve(card: Readonly<Card>, targetId: string, state: ReadonlyBattle, delayedCardId?: string, context?: { targetId: string }): readonly Effect[];
  onCounter?(targetId: string, delayedCardId: string, state: ReadonlyBattle): readonly Effect[];
};
export type Gender = 'male' | 'female';
/** releaseYear 是内容发行年份；原创或年份未知的武将可以不填写。 */
export type Hero = { id: string; label: string; maxHp: number; gender?: Gender; faction?: string; releaseYear?: number; description?: string; defaultSkillIds?: readonly string[] };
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
  nature?: DamageNature; bluff?: boolean;
};

export type DeclaredCardOption = { definitionId: string; nature?: DamageNature; label: string;
  materials: Record<string, { targets: { ids: string[]; min: number; max: number; all?: boolean; relation?: TargetRule['relation'] }; orderedTargets?: OrderedTargetOptions }> };

/** 当前选择者已经知道的结算上下文，供机器人判断，不包含其他人的暗置牌和身份。 */
export type ChoiceContext = {
  kind: string;
  sourceId?: string;
  targetId?: string;
  skillId?: string;
  phase?: Phase;
  declaredCard?: { definitionId: string; nature?: DamageNature; sourceId: string; targetIds: string[] };
  remaining?: number;
  optionPlayers?: Record<string, string>;
  counter?: { definitionId: string; negated: boolean };
  judgment?: { ruleId: string; card: PublicCard; targetId: string; relatedTargetId?: string };
};

export type Choice = {
  id: string;
  eventId: string;
  playerId: string;
  kind: 'respond' | 'rescue' | 'discard' | 'trigger' | 'zone-card' | 'shared-card' | 'select-player' | 'select-players' | 'select-card-target' | 'forced-attack' | 'debug-card' | 'arrange-deck' | 'distribute-private';
  text: string;
  cardIds: string[];
  playerIds?: string[];
  cardTargets?: Record<string, string[]>;
  conversions?: ResponseConversionOption[];
  count?: number;
  min?: number;
  max?: number;
  options?: { id: string; label: string }[];
  canPass: boolean;
  passLabel?: string;
  confirmLabel?: string;
  attack?: Damage;
  /** Public wording is independent of the private choice and may hide the actor. */
  wait?: { action: string; showPlayer?: boolean; ownTitle?: string; hiddenResponse?: boolean };
};
export type Selection = { kind: 'arrange-deck'; topIds: string[]; bottomIds: string[] } | { kind: 'distribution'; assignments: { cardId: string; playerId: string }[] } | { kind: 'card-target'; cardId: string; playerId: string } | { kind: 'card'; cardId: string } | { kind: 'cards'; cardIds: string[] } | { kind: 'players'; playerIds: string[] } | { kind: 'conversion'; skillId: string; materialIds: string[] } | { kind: 'accept' } | { kind: 'pass' };
export type HookRef = SkillRef & { hookIndex: number };
/** Serializable provenance shared by effects produced by any skill. */
export type SkillCause = { ownerId: string; skillId: string; source: SkillSource };
export type EventFrame = {
  resisted?: number;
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
  sharedSelections?: { card: Card; playerId: string }[];
  lossBatchId?: string;
  chainDamage?: Damage;
};
export type CardLoss = { targetId: string; handCardIds: string[]; equipmentCardIds: string[]; equipmentCards?: Card[] };
export type RescueFrame = { kind: 'rescue'; eventId: string; targetId: string; responders: string[]; sourceId?: string; stabilized?: boolean };
export type BluffRetryResume = OrdinaryResponseContinuation | { kind: 'force-attack'; sourceId: string; actorId: string; targetId: string }
  | { kind: 'followup-attack'; actorId: string; targetId: string } | { kind: 'assist-response'; original: AssistContinuation };
export type Frame =
  | EventFrame
  | { kind: 'card-loss-batch'; id: string; parentId: string | null; losses: CardLoss[] }
  | { kind: 'turn'; nextPhase: number }
  | { kind: 'play'; playerId: string }
  | { kind: 'hooks'; eventId: string; remaining: HookRef[] }
  | { kind: 'assist'; eventId: string; playerIds: string[]; skillId: string; skillCause?: SkillCause; original: AssistContinuation }
  | { kind: 'assist-judgment'; eventId: string; helperId: string; skill: SkillRef; success: boolean }
  | { kind: 'counter'; eventId: string; targetId: string; order: string[]; cursor: number; passes: number; negated: boolean; lastResponseId: string | null; evidenceActors?: string[] }
  | { kind: 'duel'; eventId: string; currentId: string; opponentId: string; remaining?: number; responseRequirements?: Record<string, number>; originMaterialIds?: readonly string[]; originCard?: CardOrigin }
  | { kind: 'bluff'; eventId: string; parentId: string | null; owner: SkillRef; materialId: string; pileId: string;
      definitionId: string; nature?: DamageNature; targetIds: string[]; responders: string[]; challengerId?: string;
      stage: 'question' | 'reveal' | 'finish'; success: RuleEvent; retry?: { choice: Choice; resume: BluffRetryResume; window: ResponseWindow } }
  | RescueFrame
  | { kind: 'choice'; choice: Choice; selection: Selection | null; resume: OrdinaryResponseContinuation
      | { kind: 'ask-assist'; owner: SkillRef; playerIds: string[]; original: AssistContinuation }
      | { kind: 'assist-response'; original: AssistContinuation }
      | { kind: 'assist-judgment-offer'; skill: SkillRef }
      | { kind: 'discard'; targetId: string }
      | { kind: 'discard-or-draw'; sourceId: string }
      | { kind: 'reveal-hand'; sourceId: string; targetId: string; damage: Damage }
      | { kind: 'fire-attack-cost'; damage: Damage }
      | { kind: 'transfer-equipment'; sourceId: string; equipmentId: string }
      | { kind: 'zone-card'; sourceId: string; targetId?: string; destination: 'discard' | 'hand'; cards: Record<string, string> }
      | { kind: 'public-pile-card'; targetId: string; pileId: string; cards: Record<string, string>; remaining: number; minRemaining: number }
      | { kind: 'debug-card'; playerId: string }
      | { kind: 'arrange-deck' }
      | { kind: 'distribute-private'; pileId: string; ownerId: string }
      | { kind: 'choose-suit'; sourceId: string; targetId: string }
      | { kind: 'suit-card'; sourceId: string; targetId: string; suit: string; cards: Record<string, string> }
      | { kind: 'force-target'; sourceId: string; actorId: string; players: Record<string, string> }
      | { kind: 'force-attack'; sourceId: string; actorId: string; targetId: string }
      | { kind: 'followup-attack'; actorId: string; targetId: string }
      | { kind: 'discard-for-damage'; damage: Damage }
      | { kind: 'discard-or-damage'; damage: Damage }
      | { kind: 'hook-card'; hook: HookRef }
      | { kind: 'hook-option'; hook: HookRef }
      | { kind: 'choose-effect'; options: { id: string; label: string; effects: readonly Effect[] }[] }
      | { kind: 'bluff-question'; bluffEventId: string }
      | { kind: 'hook-card-target'; hook: HookRef }
      | { kind: 'hook-players'; hook: HookRef }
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
  supplies?: { items: Record<string,string[]>; used: Record<string,string[]>; draft:boolean;
    templates: Record<string,Card>; waiting:string[]; offer?:string[]; canRefresh?:boolean };
  identityEvidence?: import('./identity-evidence.ts').PublicEvidence;
  journal?: import('./settlement/model.ts').Journal;
  modeId: string;
  cardPackIds?: string[];
  /** 对局启用的实体牌名及属性，用于声明牌选择。 */
  cardIdentities?: { definitionId: string; nature?: DamageNature }[];
  heroPoolIds?: string[];
  debugMode?: boolean;
  seats: Seat[];
  deck: Card[];
  discard: Card[];
  processing: Card[];
  /** 处理区实体牌当前对应的出牌或打出角色，离开处理区时清除。 */
  processingCardPlayers?: Record<string, string>;
  privatePiles?: Record<string, { ownerId: string; cards: Card[]; equipmentId?: string }>;
  /** 全体玩家可见、归属于技能的实体牌区。 */
  publicPiles?: Record<string, { ownerId: string; pileId: string; label: string; skillId: string; cards: Card[] }>;
  revealedHandCard?: { playerId: string; card: Card } | null;
  activeId: string;
  turn: number;
  phase: Phase;
  usage: Record<string, number>;
  /** 限定技状态跨回合保留。 */
  limitedSkills?: Record<string, boolean>;
  skipPhases: { playerId: string; phase: Phase; control?: { actor: string; card: string } }[];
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
  deathVoices?: { seq: number; playerId: string; heroId: string }[];
  deathVoiceSeq?: number;
  damageSounds?: { seq: number; amount: number; gender: 'male' | 'female' }[];
  damageSoundSeq?: number;
  recoverySounds?: { seq: number }[];
  recoverySoundSeq?: number;
  recoveryEffects?: { seq: number; targetId: string; label: string; amount: number }[];
  recoveryEffectSeq?: number;
  judgmentPresentationEnabled?: boolean;
  judgmentPresentation?: JudgmentPresentation | null;
  judgmentPresentationStack?: JudgmentPresentation[];
  cardPresentationEnabled?: boolean;
  discardPresentationEnabled?: boolean;
  discardPresentation?: { id: string; playerId: string; stage: 'enter' | 'hold' | 'depart'; cards: Card[] } | null;
  cardPresentationMs?: number;
  cardPresentation?: CardPresentation | null;
  bluffPresentation?: { eventId: string; playerId: string; definitionId: string; nature?: DamageNature; targetIds: string[]; stage: 'hidden' | 'reveal'; decisions: { playerId: string; challenged: boolean }[]; revealed?: Card } | null;
  clash?: ClashJournal;
  cardFlights?: CardFlight[];
  cardFlightSeq?: number;
  targetLines?: TargetLine[];
  targetLineSeq?: number;
  discardFlights?: DiscardFlight[];
  discardFlightSeq?: number;
  zoneFlights?: ZoneFlight[];
  zoneFlightSeq?: number;
  sharedBatches?: { seq: number; selections: { card: Card; playerId: string }[] }[];
  sharedBatchSeq?: number;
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
  settlement?: import('./settlement/model.ts').Settlement;
  discardPresentation?: { id: string; playerId: string; stage: 'enter' | 'hold' | 'depart'; cards: PublicCard[] } | null;
  modeId?: string;
  openingChoice?: 'choose' | 'waiting';
  heroSelection?: { canRefresh?:boolean; playerId: string; options: { id: string; label: string; releaseYear?: number }[] } | null;
  activeId: string; turn: number; phase: Phase; canAttack: boolean; winnerId: string | null; result: Result | null;
  impact: Impact | null; impactSeq: number | null; optionalDiscard: boolean;
  pendingAttack: { sourceId: string | null; targetId: string; label: string; damage: number } | null;
  choice: {
    kind: Choice['kind'] | 'waiting';
    own: (Pick<Choice, 'id' | 'text' | 'cardIds' | 'playerIds' | 'cardTargets' | 'canPass' | 'options' | 'count' | 'min' | 'max' | 'conversions' | 'passLabel' | 'confirmLabel'> & { targetId?: string; context?: ChoiceContext }) | null;
  } | null;
  waiting?: { title: string; detail?: string; own: boolean; playerId?: string; kind?: 'play' | 'hidden-response' } | null;
  deckCount: number; discardCount: number; log: string[]; logTimes?: string[]; logEpochs?: (number | null)[]; logIdentities?: Record<string, string>; logPlayers?: { start: number; length: number; playerId: string }[][]; logGroups?: string[]; logCatalog?: { cards: string[]; skills: string[] };
  cardVoices?: { seq: number; definitionId: string; gender: 'male' | 'female' }[];
  skillVoices?: { seq: number; skillId: string; variants: number }[];
  deathVoices?: { seq: number; playerId: string; heroId: string }[];
  damageSounds?: { seq: number; amount: number; gender: 'male' | 'female' }[];
  recoverySounds?: { seq: number }[];
  recoveryEffects?: { seq: number; targetId: string; label: string; amount: number }[];
  judgmentPresentation?: JudgmentPresentationView | null;
  cardPresentation?: CardPresentation | null;
  bluffPresentation?: { eventId: string; playerId: string; definitionId: string; label: string; nature?: DamageNature; targetIds: string[]; stage: 'hidden' | 'reveal'; decisions: { playerId: string; challenged: boolean }[]; revealed?: PublicCard } | null;
  clash?: { events: ClashEvent[]; active: ClashContext | null };
  cardFlights?: CardFlight[];
  targetLines?: TargetLine[];
  discardFlights?: { seq: number; card: PublicCard; clashGroupId?: string }[];
  zoneFlights?: { seq: number; from: CardZone; to: CardZone; card?: PublicCard; clashGroupId?: string; sharedGroupId?: string }[];
  discardTop?: NonNullable<BattleView['processingCards']>[number] | null;
  discardCards?: NonNullable<BattleView['processingCards']>;
  revealedCards?: { label: string; suit?: string; rank?: number }[];
  revealedHandCard?: { playerId: string; card: PublicCard } | null;
  processingCards?: (PublicCard & { playedBy?: string; groupUse?: boolean; clashGroupId?: string })[];
  sharedCards?: (PublicCard & { optionId?: string; selectedBy?: string })[];
  sharedBatches?: { seq: number; selections: { card: PublicCard; playerId: string }[] }[];
  zoneCards?: { optionId: string; zone: 'hand' | 'equipment' | 'judgment' | 'public'; card?: NonNullable<BattleView['processingCards']>[number] }[];
  debugCards?: { zone: 'deck' | 'discard'; card: NonNullable<BattleView['processingCards']>[number] }[];
  /** 仅查看者可见的牌堆排序候选牌。 */
  arrangeDeckCards?: PublicCard[];
  /** 仅分配者可见的待分配牌。 */
  distributionCards?: PublicCard[];
  sharedChooserId?: string;
  /** 五谷丰登当前结算目标，独立于可能不公开的响应者。 */
  sharedTargetId?: string;
  /** 正在结算的有序卡牌目标，供所有玩家查看。 */
  orderedCardTargets?: { primaryId: string; secondaryId: string; labels: [string, string] };
  seats: {
    id: string; nickname: string; hero: string; heroId?: string; heroReleaseYear?: number; heroPending?: boolean; identity: string;
    identityTendency?: number;
    hp: number; maxHp: number; eliminated: boolean; dying?: boolean; linked?: boolean; faceDown?: boolean; handCount: number; treasureCount?: number; marks?: { id: string; label: string; description?: string }[]; publicPiles?: { id: string; label: string; cards: PublicCard[] }[]; hand: {
      id: string; label: string; definitionId?: string; description: string; source: CardSource;
      suit?: string; rank?: number; nature?: DamageNature; displayType?: 'basic' | 'trick'; canRecast?: boolean; stored?: boolean;
      category: CardDefinition['category']; target: TargetRule['relation'] | null; canUse: boolean;
      targets: { ids: string[]; min: number; max: number; all?: boolean } | null;
      orderedTargets?: OrderedTargetOptions;
    }[];
    equipment: { weapon: string | null; armor: string | null; accessory1: string | null; accessory2: string | null; treasure?: string | null };
    judgmentCards?: NonNullable<BattleView['processingCards']>;
    equipmentCards?: Record<'weapon' | 'armor' | 'accessory1' | 'accessory2', (NonNullable<BattleView['processingCards']>[number] & { attackRange?: number }) | null> & { treasure?: (PublicCard & { attackRange?: number }) | null };
  }[];
  skills: { id: string; label: string; materialCount: number; materialMax?: number; materialIds: string[]; targets: { ids: string[]; min: number; max: number; all?: boolean; relation?: TargetRule['relation'] }; orderedTargets?: { labels: [string, string]; pairs: Record<string, string[]> }; declarations?: DeclaredCardOption[] }[];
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
