import type { Hero, JudgmentRule, SkillDefinition } from '../model.ts';
import { judgmentSuit } from '../cards/judgment-text.ts';
import { extraSha } from '../skills/extra-sha.ts';
import { cardOptions, targetInRange, targetOptions } from '../engine/queries.ts';
import type { Battle } from '../model.ts';

export const kurou: SkillDefinition = {
  id: 'standard-kurou', assetName: 'ku-rou', label: '苦肉', description: '出牌阶段，你可以失去1点体力，然后摸两张牌。', audioVariants: 2, active: {
    unlimited: true, targets: { relation: 'self', min: 0, max: 0 },
    use: owner => [
      { type: 'lose-hp', targetId: owner.ownerId, amount: 1 },
      { type: 'draw', targetId: owner.ownerId, amount: 2 },
    ],
  },
};

export const paoxiao: SkillDefinition = {
  id: 'standard-paoxiao', label: '咆哮', types: ['锁定技'], description: '出牌阶段，你使用杀没有次数限制。', audioVariants: 2,
  hooks: [{ on: 'use-card', timing: 'before', scope: 'source', priority: 10, audioGroup: 'extra-sha', when: extraSha, run: () => ({}) }],
  modifiers: {
    useLimit(value, query, owner) {
      return query.playerId === owner.ownerId && query.definitionId === 'standard-sha' ? Infinity : value;
    },
  },
};

export const jianxiong: SkillDefinition = {
  id: 'standard-jianxiong', label: '奸雄', description: '当你受到伤害后，你可以获得造成此伤害且仍在处理区的牌。', audioVariants: 2, hooks: [{
    on: 'damage', timing: 'after', scope: 'target', optional: true,
    when(event, _owner, battle) {
      return event.type === 'damage' && event.amount > 0 && !!event.originMaterialIds?.length &&
        event.originMaterialIds.every(id => battle.processing.some(card => card.id === id));
    },
    run(event, owner) {
      return { effects: event.type === 'damage' ? (event.originMaterialIds ?? []).map(cardId => ({
        type: 'move' as const, cardId, to: { kind: 'hand' as const, playerId: owner.ownerId },
      })) : [] };
    },
  }],
};

export const hujia: SkillDefinition = {
  id: 'standard-hujia', label: '护驾', types: ['主公技'], description: '当你需要响应杀时，你可以请求其他魏势力角色依次为你打出一张闪。', audioVariants: 2, responseAssist: {
    window: 'attack',
    canRequest(owner, battle) {
      return battle.seats.some(seat => seat.id === owner.ownerId && seat.identity === '主公' && !seat.eliminated);
    },
    canAssist(_owner, helper, _battle, registry) {
      return registry.heroes.get(helper.heroId)?.faction === 'wei';
    },
    cardAllowed: definitionId => definitionId === 'standard-shan',
  },
};

export const jizhi: SkillDefinition = {
  id: 'standard-jizhi', label: '集智', description: '当你使用普通锦囊牌时，你可以摸一张牌。', audioVariants: 2,
  hooks: [
    { on: 'use-card', timing: 'before', scope: 'source', optional: true,
      when(event, _owner, _battle, registry) {
        if (event.type !== 'use-card') return false;
        const card = registry.cards.get(event.card.definitionId);
        return card?.category === 'tactic' && card.counterable === true && !card.judgmentRuleId;
      }, run: (_event, owner) => ({ effects: [{ type: 'draw', targetId: owner.ownerId, amount: 1 }] }) },
    { on: 'respond', timing: 'before', scope: 'owner', optional: true,
      when: event => event.type === 'respond' && event.definitionId === 'standard-wuxie' && event.continuation.kind === 'counter',
      run: (_event, owner) => ({ effects: [{ type: 'draw', targetId: owner.ownerId, amount: 1 }] }) },
  ],
};

export const qicai: SkillDefinition = {
  id: 'standard-qicai', label: '奇才', types: ['锁定技'], description: '锁定技，你使用锦囊牌无距离限制。',
  modifiers: { targets(rule, query, owner) {
    return query.playerId === owner.ownerId && query.category === 'tactic' ? { ...rule, maxDistance: undefined } : { ...rule };
  } },
};

export const guanxing: SkillDefinition = {
  id: 'standard-guanxing', label: '观星', audioVariants: 2,
  description: '准备阶段，你可以观看牌堆顶的X张牌，并将其以任意顺序置于牌堆顶或牌堆底。（X为存活角色数且至多为5）',
  hooks: [{ on: 'phase', timing: 'before', scope: 'owner', optional: true,
    when: (event, _owner, battle) => event.type === 'phase' && event.phase === 'prepare' && battle.deck.length + battle.discard.length > 0,
    run: (_event, owner, battle) => ({ effects: [{ type: 'arrange-deck', targetId: owner.ownerId,
      amount: Math.min(5, battle.seats.filter(seat => !seat.eliminated).length) }] }),
  }],
};

export const kongcheng: SkillDefinition = {
  id: 'standard-kongcheng', label: '空城', types: ['锁定技'],
  description: '锁定技，当你没有手牌时，你不能成为杀或决斗的目标。',
  modifiers: { forbidTarget(query, owner, battle) {
    return query.targetId === owner.ownerId && ['standard-sha', 'strike', 'standard-juedou'].includes(query.definitionId) &&
      battle.seats.find(seat => seat.id === owner.ownerId)?.hand.length === 0;
  } },
};


export const rende: SkillDefinition = {
  id: 'standard-rende', label: '仁德', audioVariants: 2,
  description: '出牌阶段，你可以将任意张手牌交给其他角色。每回合以此法给出第二张牌时，你回复1点体力。',
  active: { unlimited: true, targets: { relation: 'opponent', min: 1, max: 1 }, materials: { count: 1, max: 'all', retain: true },
    use(owner, targets, materials, battle) {
      const given = battle.history.filter(entry => entry.turn === battle.turn && entry.type === 'card-moved' &&
        entry.skillCause?.ownerId === owner.ownerId && entry.skillCause.skillId === 'standard-rende' &&
        entry.cardMove?.from.kind === 'hand' && entry.cardMove.from.playerId === owner.ownerId && entry.cardMove.to.kind === 'hand').length;
      return [...materials.map(cardId => ({ type: 'move' as const, cardId, to: { kind: 'hand' as const, playerId: targets[0] } })),
        ...(given < 2 && given + materials.length >= 2 ? [{ type: 'heal' as const, targetId: owner.ownerId, amount: 1 }] : [])];
    },
  },
};

export const jijiang: SkillDefinition = {
  id: 'standard-jijiang', label: '激将', types: ['主公技'], audioVariants: 2,
  description: '主公技，当你需要使用或打出杀时，你可以令其他蜀势力角色依次选择是否替你打出一张杀。',
  responseAssist: { window: 'sha',
    canRequest: (owner, battle) => battle.seats.some(seat => seat.id === owner.ownerId && seat.identity === '主公' && !seat.eliminated),
    canAssist: (_owner, helper, _battle, registry) => registry.heroes.get(helper.heroId)?.faction === 'shu',
    cardAllowed: definitionId => definitionId === 'standard-sha',
  },
  active: { unlimited: true, targets: { relation: 'opponent', min: 1, max: 1 }, validationAsCard: 'standard-sha',
    canUse(owner, battle, registry) { return !battle.usage['assist-failed:' + owner.ownerId + ':' + owner.instance.id] &&
      battle.seats.some(seat => seat.id === owner.ownerId && seat.identity === '主公' && !seat.eliminated) &&
      battle.seats.some(seat => seat.id !== owner.ownerId && !seat.eliminated && registry.heroes.get(seat.heroId)?.faction === 'shu'); },
    use: (owner, targets) => [{ type: 'request-card-assist', sourceId: owner.ownerId, targetIds: [...targets], definitionId: 'standard-sha', skillId: 'standard-jijiang' }],
  },
};

export const wusheng: SkillDefinition = {
  id: 'standard-wusheng', label: '武圣', audioVariants: 2,
  description: '你可以将一张红色牌当杀使用或打出。',
  responseAsCard: { window: 'sha', definitionId: 'standard-sha', materials: { count: 1, zones: ['hand', 'equipment'], filter: card => card.suit === 'heart' || card.suit === 'diamond' } },
  active: { unlimited: true, targets: { relation: 'opponent', min: 1, max: 1 }, asCard: 'standard-sha',
    materials: { count: 1, zones: ['hand', 'equipment'], filter: card => card.suit === 'heart' || card.suit === 'diamond' } },
};

export const yingzi: SkillDefinition = {
  id: 'standard-yingzi', label: '英姿', audioVariants: 2, description: '摸牌阶段，你可以多摸一张牌。',
  hooks: [{ on: 'phase-draw', timing: 'before', scope: 'target', optional: true, run: () => ({ amountDelta: 1 }) }],
};

export const fanjian: SkillDefinition = {
  id: 'standard-fanjian', label: '反间', audioVariants: 2,
  description: '出牌阶段限一次，你可以令一名其他角色选择一种花色，然后其获得你的一张手牌；若花色与其选择不同，你对其造成1点伤害。',
  active: { targets: { relation: 'opponent', min: 1, max: 1 },
    canUse: (owner, battle) => !!battle.seats.find(seat => seat.id === owner.ownerId)?.hand.length,
    use: (owner, targets) => [{ type: 'choose-suit-from-hand', sourceId: owner.ownerId, targetId: targets[0] }],
  },
};

export const longdan: SkillDefinition = {
  id: 'standard-longdan', label: '龙胆', audioVariants: 2,
  description: '你可以将杀当闪、闪当杀使用或打出。',
  active: { unlimited: true, targets: { relation: 'opponent', min: 1, max: 1 }, asCard: 'standard-sha',
    materials: { count: 1, filter: card => card.definition === 'standard-shan' } },
  responseAsCard: [
    { window: 'sha', definitionId: 'standard-sha', materials: { count: 1, filter: card => card.definition === 'standard-shan' } },
    { window: 'attack', definitionId: 'standard-shan', materials: { count: 1, filter: card => card.definition === 'standard-sha' } },
  ],
};

export const mashu: SkillDefinition = {
  id: 'standard-mashu', label: '马术', types: ['锁定技'], description: '锁定技，你计算与其他角色的距离时-1。',
  modifiers: { distance(value, query, owner) { return query.playerId === owner.ownerId && query.targetId !== owner.ownerId ? value - 1 : value; } },
};

export const tieji: SkillDefinition = {
  id: 'standard-tieji', label: '铁骑', audioVariants: 2,
  description: '当你使用杀指定目标后，你可以进行判定。若结果为红色，此杀对该目标不可被闪避。',
  hooks: [{ on: 'card-target', timing: 'before', scope: 'source', optional: true,
    when: event => event.type === 'card-target' && event.card.definitionId === 'standard-sha',
    run: (event, owner) => ({ effects: event.type === 'card-target'
      ? [{ type: 'judge', targetId: owner.ownerId, ruleId: 'standard-tieji', context: { targetId: event.targetId } }] : [] }),
  }],
};

const redJudgment = (card: { suit?: string }) => card.suit === 'heart' || card.suit === 'diamond';
export const tiejiJudgment: JudgmentRule = {
  id: 'standard-tieji',
  describeResult: card => `判定结果：${judgmentSuit(card)}，${redJudgment(card) ? '此杀不可被闪避' : '可以响应此杀'}`,
  resolve: (card, _targetId, _battle, _delayedCardId, context) => redJudgment(card) && context
    ? [{ type: 'set-direct-hit', targetId: context.targetId }] : [],
};

export const fankui: SkillDefinition = {
  id: 'standard-fankui', label: '反馈', audioVariants: 2,
  description: '当你受到伤害后，你可以获得伤害来源的一张手牌或装备牌。',
  hooks: [{ on: 'damage', timing: 'after', scope: 'target', optional: true,
    when(event, owner, battle) {
      if (event.type !== 'damage' || event.amount <= 0 || !event.sourceId) return false;
      const source = battle.seats.find(seat => seat.id === event.sourceId);
      return !!source && !source.eliminated && (Object.values(source.equipment).some(Boolean) ||
        (source.id !== owner.ownerId && source.hand.length > 0));
    },
    run(event, owner) {
      return { effects: event.type === 'damage' && event.sourceId ? [{ type: 'choose-zone-card', sourceId: owner.ownerId,
        targetId: event.sourceId, destination: 'hand', zones: event.sourceId === owner.ownerId ? ['equipment'] : ['hand', 'equipment'] }] : [] };
    },
  }],
};

export const guicai: SkillDefinition = {
  id: 'standard-guicai', label: '鬼才', audioVariants: 2,
  description: '一名角色的判定牌生效前，你可以打出一张手牌代替之。',
  hooks: [{ on: 'judged', timing: 'before', scope: 'global', selectHandCard: { prompt: '请选择一张手牌替换判定牌，或放弃' },
    when: (event, owner, battle) => event.type === 'judged' && !!battle.seats.find(seat => seat.id === owner.ownerId)?.hand.length,
    run: (_event, owner, _battle, selectedCardId) => ({ effects: selectedCardId
      ? [{ type: 'replace-judgment', sourceId: owner.ownerId, cardId: selectedCardId }] : [] }),
  }],
};

export const ganglie: SkillDefinition = {
  id: 'standard-ganglie', label: '刚烈', audioVariants: 2,
  description: '当你受到伤害后，你可以判定。若结果不为红桃，伤害来源须弃置两张手牌，否则受到你造成的1点伤害。',
  hooks: [{ on: 'damage', timing: 'after', scope: 'target', optional: true,
    when: event => event.type === 'damage' && event.amount > 0,
    run: (event, owner) => ({ effects: event.type === 'damage' ? [{ type: 'judge', targetId: owner.ownerId,
      ruleId: 'standard-ganglie', ...(event.sourceId ? { context: { targetId: event.sourceId } } : {}) }] : [] }),
  }],
};

export const ganglieJudgment: JudgmentRule = {
  id: 'standard-ganglie',
  describeResult: card => `判定结果：${judgmentSuit(card)}，${card.suit === 'heart' ? '刚烈不生效' : '刚烈生效'}`,
  resolve: (card, ownerId, battle, _delayedCardId, context) => card.suit !== 'heart' && context &&
    battle.seats.some(seat => seat.id === context.targetId && !seat.eliminated)
    ? [{ type: 'discard-or-damage', sourceId: ownerId, targetId: context.targetId, count: 2, label: '刚烈' }] : [],
};

export const luoyi: SkillDefinition = {
  id: 'standard-luoyi', label: '裸衣', audioVariants: 2,
  description: '摸牌阶段，你可以少摸一张牌。若如此做，直到结束阶段开始前，你为伤害来源的杀或决斗造成的伤害+1。',
  hooks: [{ on: 'phase-draw', timing: 'before', scope: 'target', priority: -10, optional: true,
    when: event => event.type === 'phase-draw' && event.amount > 0,
    run: (_event, owner) => ({ amountDelta: -1, effects: [{ type: 'set-turn-mark', targetId: owner.ownerId, mark: 'standard-luoyi' }] }),
  }, { on: 'damage', timing: 'before', scope: 'source', silent: true,
    when: (event, owner, battle) => event.type === 'damage' && !event.chained && event.amount > 0 && battle.phase !== 'end' &&
      !!battle.usage['turn-mark:' + owner.ownerId + ':standard-luoyi'] &&
      !!event.originCard && ['standard-sha', 'standard-juedou'].includes(event.originCard.definitionId),
    run: () => ({ amountDelta: 1 }),
  }],
};

export const tuxi: SkillDefinition = {
  id: 'standard-tuxi', label: '突袭', audioVariants: 2,
  description: '摸牌阶段，你可以改为获得至多两名其他角色的各一张手牌。',
  hooks: [{ on: 'phase-draw', timing: 'before', scope: 'target', priority: 100,
    selectPlayers: { prompt: '请选择一至两名有手牌的其他角色，或不发动突袭', min: 1, max: 2,
      canSelect: (target, owner) => target.id !== owner.ownerId && !target.eliminated && target.hp > 0 && target.hand.length > 0 },
    run: (_event, owner, _battle, _cardId, players) => ({ cancel: true,
      effects: (players ?? []).map(targetId => ({ type: 'choose-zone-card' as const, sourceId: owner.ownerId,
        targetId, destination: 'hand' as const, zones: ['hand'] as const })) }),
  }],
};

const blackCard = (card: { suit?: string }) => card.suit === 'spade' || card.suit === 'club';

export const tiandu: SkillDefinition = {
  id: 'standard-tiandu', label: '天妒', audioVariants: 2,
  description: '当你的判定牌生效后，你可以获得此判定牌。',
  hooks: [{ on: 'judgment-finished', timing: 'after', scope: 'target', optional: true,
    when: (event, _owner, battle) => event.type === 'judgment-finished' && battle.processing.some(card => card.id === event.card.id),
    run: (event, owner) => ({ effects: event.type === 'judgment-finished' ? [{ type: 'move', cardId: event.card.id, to: { kind: 'hand', playerId: owner.ownerId } }] : [] }),
  }],
};

export const yiji: SkillDefinition = {
  id: 'standard-yiji', label: '遗计', audioVariants: 2,
  description: '当你受到1点伤害后，你可以观看牌堆顶的两张牌，并将这些牌以任意方式分配给存活角色。',
  hooks: [{ on: 'damage', timing: 'after', scope: 'target', optional: true,
    repeat: event => event.type === 'damage' ? event.amount : 0,
    when: (event, _owner, battle) => event.type === 'damage' && event.amount > 0 && battle.deck.length + battle.discard.length > 0,
    run: (_event, owner) => ({ effects: [{ type: 'distribute-private', targetId: owner.ownerId, amount: 2 }] }),
  }],
};

export const luoshen: SkillDefinition = {
  id: 'standard-luoshen', label: '洛神', audioVariants: 2,
  description: '准备阶段，你可以进行判定。若结果为黑色，你获得判定牌，并可以重复此流程，直到判定结果为红色或你选择停止。',
  hooks: [{ on: 'phase', timing: 'before', scope: 'owner', optional: true,
    when: (event, _owner, battle) => event.type === 'phase' && event.phase === 'prepare' && battle.deck.length + battle.discard.length > 0,
    run: (_event, owner) => ({ effects: [{ type: 'judge', targetId: owner.ownerId, ruleId: 'standard-luoshen' }] }),
  }, { on: 'judged', timing: 'after', scope: 'target', optional: true,
    when: (event, _owner, battle) => event.type === 'judged' && event.ruleId === 'standard-luoshen' && blackCard(event.card) && battle.deck.length + battle.discard.length > 0,
    run: (_event, owner) => ({ effects: [{ type: 'judge', targetId: owner.ownerId, ruleId: 'standard-luoshen' }] }),
  }],
};

export const luoshenJudgment: JudgmentRule = {
  id: 'standard-luoshen',
  describeResult: card => `判定结果：${judgmentSuit(card)}，${blackCard(card) ? '获得判定牌，可继续判定' : '洛神结束'}`,
  resolve: (card, targetId, battle) => blackCard(card) && battle.processing.some(item => item.id === card.id)
    ? [{ type: 'move', cardId: card.id, to: { kind: 'hand', playerId: targetId } }] : [],
};

export const qingguo: SkillDefinition = {
  id: 'standard-qingguo', label: '倾国', audioVariants: 2,
  description: '你可以将一张黑色手牌当闪使用或打出。',
  responseAsCard: { window: 'attack', definitionId: 'standard-shan', materials: { count: 1, filter: blackCard } },
};

export const zhiheng: SkillDefinition = {
  id: 'standard-zhiheng', label: '制衡', audioVariants: 2,
  description: '出牌阶段限一次，你可以弃置任意张手牌或装备牌，然后摸等量的牌。',
  active: { targets: { relation: 'self', min: 0, max: 0 }, materials: { count: 1, max: 'all', zones: ['hand', 'equipment'], retain: true },
    use: (owner, _targets, materials) => [
      ...materials.map(cardId => ({ type: 'move' as const, cardId, to: { kind: 'discard' as const }, reason: 'discard' as const })),
      { type: 'draw', targetId: owner.ownerId, amount: materials.length },
    ],
  },
};

export const jiuyuan: SkillDefinition = {
  id: 'standard-jiuyuan', label: '救援', types: ['锁定技', '主公技'], audioVariants: 2,
  description: '主公技，锁定技，其他吴势力角色对濒死状态的你使用桃时，此桃回复的体力值+1。',
  hooks: [{ on: 'respond', timing: 'before', scope: 'target',
    when: (event, owner, battle, registry) => event.type === 'respond' && event.continuation.kind === 'rescue' &&
      event.definitionId === 'standard-tao' && event.playerId !== owner.ownerId &&
      battle.seats.some(seat => seat.id === owner.ownerId && seat.identity === '主公') &&
      registry.heroes.get(battle.seats.find(seat => seat.id === event.playerId)?.heroId ?? '')?.faction === 'wu',
    run: () => ({ amountDelta: 1 }),
  }],
};

export const keji: SkillDefinition = {
  id: 'standard-keji', label: '克己', audioVariants: 2,
  description: '弃牌阶段开始时，若你于本回合的出牌阶段没有使用或打出过杀，你可以跳过此阶段。',
  hooks: [{ on: 'phase', timing: 'before', scope: 'owner', optional: true,
    when: (event, owner, battle) => event.type === 'phase' && event.phase === 'discard' &&
      !battle.usage[`phase-card:${owner.ownerId}:standard-sha`],
    run: () => ({ cancel: true }),
  }],
};

export const qixi: SkillDefinition = {
  id: 'standard-qixi', label: '奇袭', audioVariants: 2,
  description: '你可以将一张黑色手牌或装备牌当过河拆桥使用。',
  active: { unlimited: true, targets: { relation: 'opponent', min: 1, max: 1 }, asCard: 'standard-guohe',
    materials: { count: 1, zones: ['hand', 'equipment'], filter: blackCard } },
};

export const guose: SkillDefinition = {
  id: 'standard-guose', label: '国色', audioVariants: 2,
  description: '你可以将一张方片手牌或装备牌当乐不思蜀使用。',
  active: { unlimited: true, targets: { relation: 'opponent', min: 1, max: 1 }, asCard: 'standard-lebu',
    materials: { count: 1, zones: ['hand', 'equipment'], filter: card => card.suit === 'diamond' } },
};

export const liuli: SkillDefinition = {
  id: 'standard-liuli', label: '流离', audioVariants: 2,
  description: '当你成为杀的目标时，你可以弃置一张牌，将此杀转移给你攻击范围内的一名其他角色（不能是此杀的使用者）。',
  hooks: [{ on: 'card-target', timing: 'before', scope: 'target', priority: 100,
    when: event => event.type === 'card-target' && event.card.definitionId === 'standard-sha',
    selectCardTarget: { prompt: '流离：弃置一张牌，选择攻击范围内的其他角色转移此杀',
      options(event, owner, state, registry) {
        if (event.type !== 'card-target' || event.card.definitionId !== 'standard-sha') return {};
        const battle = state as Battle;
        const actor = battle.seats.find(seat => seat.id === owner.ownerId);
        const attacker = battle.seats.find(seat => seat.id === event.sourceId);
        const sha = registry.cards.get(event.card.definitionId);
        if (!actor || actor.eliminated || !attacker || attacker.eliminated || !sha || sha.category !== 'attack') return {};
        const legal = targetOptions(battle, registry, { playerId: attacker.id, definitionId: sha.id,
          category: 'attack', materialIds: event.card.materialIds, ignoreDistance: true }, sha.targets).ids;
        const cards = [...actor.hand, ...Object.values(actor.equipment).filter(card => card !== null)];
        return Object.fromEntries(cards.map(card => {
          const query = { playerId: actor.id, definitionId: sha.id, category: 'attack' as const, materialIds: [card.id] };
          return [card.id, legal.filter(id => id !== attacker.id && id !== actor.id &&
            targetInRange(battle, registry, query, sha.targets, id) &&
            (!sha.filterTarget || sha.filterTarget(attacker, battle.seats.find(seat => seat.id === id)!, battle)))];
        }).filter(([, targets]) => (targets as string[]).length));
      },
    },
    run: (event, owner, _battle, cardId, targets) => event.type === 'card-target' && cardId && targets?.[0]
      ? { cancel: true, effects: [{ type: 'move', cardId, to: { kind: 'discard' }, reason: 'discard' },
        { type: 'redirect-card-target', sourceId: owner.ownerId, targetId: targets[0] }] } : {},
  }],
};

export const qingnang: SkillDefinition = {
  id: 'standard-qingnang', label: '青囊', audioVariants: 2,
  description: '出牌阶段限一次，你可以弃置一张手牌，令一名已受伤的角色回复1点体力。',
  active: { targets: { relation: 'any', min: 1, max: 1 }, materials: { count: 1, retain: true },
    canTarget: (_owner, target) => target.hp < target.maxHp,
    use: (_owner, targets, materials) => [
      { type: 'move', cardId: materials[0], to: { kind: 'discard' }, reason: 'discard' },
      { type: 'heal', targetId: targets[0], amount: 1, label: '青囊' },
    ],
  },
};

export const jijiu: SkillDefinition = {
  id: 'standard-jijiu', label: '急救', audioVariants: 2,
  description: '你的回合外，你可以将一张红色手牌或装备牌当桃使用。',
  responseAsCard: { window: 'rescue', definitionId: 'standard-tao',
    materials: { count: 1, zones: ['hand', 'equipment'], filter: redJudgment },
    canUse: (owner, battle) => battle.activeId !== owner.ownerId },
};

export const wushuang: SkillDefinition = {
  id: 'standard-wushuang', label: '无双', types: ['锁定技'], audioVariants: 2,
  description: '锁定技，你使用的杀需要两张闪抵消；你使用或成为目标的决斗，与你决斗的角色每次须打出两张杀。',
  hooks: [{ on: 'attack', timing: 'before', scope: 'source',
    when: event => event.type === 'attack' && !event.directHit &&
      !!event.originCard && ['standard-sha', 'strike'].includes(event.originCard.definitionId),
    run: event => ({ effects: event.type === 'attack' ? [{ type: 'adjust-response-requirement', targetId: event.targetId, delta: 1 }] : [] }),
  }, { on: 'duel', timing: 'before', scope: 'global',
    when: (event, owner) => event.type === 'duel' && event.sourceId !== event.targetId && (event.sourceId === owner.ownerId || event.targetId === owner.ownerId),
    run: (event, owner) => ({ effects: event.type === 'duel' ? [{ type: 'adjust-response-requirement',
      targetId: event.sourceId === owner.ownerId ? event.targetId : event.sourceId, delta: 1 }] : [] }),
  }],
};

export const lijian: SkillDefinition = {
  id: 'standard-lijian', label: '离间', audioVariants: 2,
  description: '出牌阶段限一次，你可以弃置一张手牌或装备牌，令一名男性角色视为对另一名男性角色使用一张不能被无懈可击响应的决斗。',
  active: { targets: { relation: 'opponent', min: 2, max: 2 }, materials: { count: 1, zones: ['hand', 'equipment'], retain: true },
    orderedTargets: { labels: ['先出杀', '使用决斗'],
      options(owner, state, registry, materials) {
        const battle = state as Battle;
        const duel = registry.cards.get('standard-juedou');
        if (!duel || duel.category !== 'tactic') return {};
        const males = battle.seats.filter(seat => seat.id !== owner.ownerId && !seat.eliminated && seat.hp > 0 && registry.heroes.get(seat.heroId)?.gender === 'male');
        return Object.fromEntries(males.map(first => [first.id, males.filter(second => {
          if (first.id === second.id) return false;
          const options = cardOptions(battle, registry, second, duel, undefined, materials);
          return !!options?.allowed && options.ids.includes(first.id);
        }).map(second => second.id)]));
      },
    },
    use: (_owner, targets, materials) => [
      { type: 'move', cardId: materials[0], to: { kind: 'discard' }, reason: 'discard' },
      { type: 'use-virtual-card', sourceId: targets[1], targetIds: [targets[0]], definitionId: 'standard-juedou', uncounterable: true },
    ],
  },
};

export const biyue: SkillDefinition = {
  id: 'standard-biyue', label: '闭月', audioVariants: 2,
  description: '结束阶段，你可以摸一张牌。',
  hooks: [{ on: 'phase', timing: 'before', scope: 'owner', optional: true,
    when: event => event.type === 'phase' && event.phase === 'end',
    run: (_event, owner) => ({ effects: [{ type: 'draw', targetId: owner.ownerId, amount: 1 }] }),
  }],
};

export const qianxun: SkillDefinition = {
  id: 'standard-qianxun', label: '谦逊', types: ['锁定技'], audioVariants: 2,
  description: '锁定技，你不能成为顺手牵羊和乐不思蜀的目标。',
  modifiers: { forbidTarget: (query, owner) => query.targetId === owner.ownerId &&
    ['standard-shunshou', 'standard-lebu'].includes(query.definitionId) },
};

export const lianying: SkillDefinition = {
  id: 'standard-lianying', label: '连营', audioVariants: 2,
  description: '当你失去手牌后，若你没有手牌，你可以摸一张牌。',
  hooks: [{ on: 'cards-lost', timing: 'after', scope: 'target', optional: true,
    when: (event, owner, battle) => event.type === 'cards-lost' && event.handCardIds.length > 0 &&
      battle.seats.some(seat => seat.id === owner.ownerId && !seat.eliminated && seat.hand.length === 0),
    run: (_event, owner) => ({ effects: [{ type: 'draw', targetId: owner.ownerId, amount: 1 }] }),
  }],
};

export const xiaoji: SkillDefinition = {
  id: 'standard-xiaoji', label: '枭姬', audioVariants: 2,
  description: '当你失去装备区里的一张牌后，你可以摸两张牌。',
  hooks: [{ on: 'cards-lost', timing: 'after', scope: 'target', optional: true,
    repeat: event => event.type === 'cards-lost' ? event.equipmentCardIds.length : 0,
    run: (_event, owner) => ({ effects: [{ type: 'draw', targetId: owner.ownerId, amount: 2 }] }),
  }],
};

export const jieyin: SkillDefinition = {
  id: 'standard-jieyin', label: '结姻', audioVariants: 2,
  description: '出牌阶段限一次，你可以弃置两张手牌并选择一名已受伤的男性角色，你与其各回复1点体力。',
  active: { targets: { relation: 'opponent', min: 1, max: 1 }, materials: { count: 2, retain: true },
    canTarget: (_owner, target, _battle, registry) => target.hp < target.maxHp && registry.heroes.get(target.heroId)?.gender === 'male',
    use: (owner, targets, materials) => [
      ...materials.map(cardId => ({ type: 'move' as const, cardId, to: { kind: 'discard' as const }, reason: 'discard' as const })),
      { type: 'heal', targetId: owner.ownerId, amount: 1, label: '结姻' },
      { type: 'heal', targetId: targets[0], amount: 1, label: '结姻' },
    ],
  },
};

// 按发行年份分组；以后新增其他年份的标准武将时应放入对应年份的数组。
const standard2008Heroes: Hero[] = ([
  { id: 'standard-luxun', label: '陆逊', gender: 'male', faction: 'wu', maxHp: 3, description: '东吴名将，长于谋略，曾在夷陵之战中大破蜀军。', defaultSkillIds: [qianxun.id, lianying.id] },
  { id: 'standard-sunshangxiang', label: '孙尚香', gender: 'female', faction: 'wu', maxHp: 3, description: '东吴孙氏宗室，孙权之妹，刘备之妻。', defaultSkillIds: [xiaoji.id, jieyin.id] },
  { id: 'standard-huatuo', label: '华佗', gender: 'male', faction: 'qun', maxHp: 3, description: '东汉末年名医，擅长医术。', defaultSkillIds: [qingnang.id, jijiu.id] },
  { id: 'standard-lvbu', label: '吕布', gender: 'male', faction: 'qun', maxHp: 4, description: '东汉末年武将，以勇猛闻名。', defaultSkillIds: [wushuang.id] },
  { id: 'standard-diaochan', label: '貂蝉', gender: 'female', faction: 'qun', maxHp: 3, description: '三国故事中的女子，以连环计周旋于董卓与吕布之间。', defaultSkillIds: [lijian.id, biyue.id] },
  { id: 'standard-lvmeng', label: '吕蒙', gender: 'male', faction: 'wu', maxHp: 4, description: '东吴名将，勤学善谋，夺取荆州。', defaultSkillIds: [keji.id] },
  { id: 'standard-ganning', label: '甘宁', gender: 'male', faction: 'wu', maxHp: 4, description: '东吴将领，勇猛善战，以锦帆为号。', defaultSkillIds: [qixi.id] },
  { id: 'standard-daqiao', label: '大乔', gender: 'female', faction: 'wu', maxHp: 3, description: '江东二乔之一，孙策之妻。', defaultSkillIds: [guose.id, liuli.id] },
  { id: 'standard-guojia', label: '郭嘉', gender: 'male', faction: 'wei', maxHp: 3, description: '曹操麾下谋士，以奇谋远见著称。', defaultSkillIds: [tiandu.id, yiji.id] },
  { id: 'standard-zhenji', label: '甄姬', gender: 'female', faction: 'wei', maxHp: 3, description: '魏文帝曹丕的皇后，以容貌才情闻名。', defaultSkillIds: [luoshen.id, qingguo.id] },
  { id: 'standard-sunquan', label: '孙权', gender: 'male', faction: 'wu', maxHp: 4, description: '东吴开国皇帝，善于任贤用能。', defaultSkillIds: [zhiheng.id, jiuyuan.id] },
  { id: 'standard-xiahoudun', label: '夏侯惇', gender: 'male', faction: 'wei', maxHp: 4, description: '曹魏名将，勇烈善战。', defaultSkillIds: [ganglie.id] },
  { id: 'standard-xuzhu', label: '许褚', gender: 'male', faction: 'wei', maxHp: 4, description: '曹魏猛将，以勇力著称。', defaultSkillIds: [luoyi.id] },
  { id: 'standard-zhangliao', label: '张辽', gender: 'male', faction: 'wei', maxHp: 4, description: '曹魏名将，善于用兵，威震逍遥津。', defaultSkillIds: [tuxi.id] },
  { id: 'standard-zhaoyun', label: '赵云', gender: 'male', faction: 'shu', maxHp: 4, description: '蜀汉名将，勇猛善战，以忠勇闻名。', defaultSkillIds: [longdan.id] },
  { id: 'standard-machao', label: '马超', gender: 'male', faction: 'shu', maxHp: 4, description: '蜀汉名将，善于骑战，威震西凉。', defaultSkillIds: [mashu.id, tieji.id] },
  { id: 'standard-simayi', label: '司马懿', gender: 'male', faction: 'wei', maxHp: 3, description: '曹魏谋臣与统帅，长于谋略。', defaultSkillIds: [fankui.id, guicai.id] },
  { id: 'standard-liubei', label: '刘备', gender: 'male', faction: 'shu', maxHp: 4, description: '蜀汉开国皇帝，以仁德著称。', defaultSkillIds: [rende.id, jijiang.id] },
  { id: 'standard-zhouyu', label: '周瑜', gender: 'male', faction: 'wu', maxHp: 3, description: '东吴名将，赤壁之战中的统帅。', defaultSkillIds: [yingzi.id, fanjian.id] },
  { id: 'standard-guanyu', label: '关羽', gender: 'male', faction: 'shu', maxHp: 4, description: '蜀汉名将，武艺高强，忠义闻名。', defaultSkillIds: [wusheng.id] },
  { id: 'standard-zhugeliang', label: '诸葛亮', gender: 'male', faction: 'shu', maxHp: 3, description: '蜀汉丞相，足智多谋，躬耕南阳而后辅佐刘备。', defaultSkillIds: [guanxing.id, kongcheng.id] },
  { id: 'standard-huangyueying', label: '黄月英', gender: 'female', faction: 'shu', maxHp: 3, description: '诸葛亮之妻，聪慧善谋。', defaultSkillIds: [jizhi.id, qicai.id] },
  { id: 'standard-huanggai', label: '黄盖', gender: 'male', faction: 'wu', maxHp: 4, description: '东吴老将，历经多次征战，赤壁之战中以苦肉计助周瑜破敌。', defaultSkillIds: [kurou.id] },
  { id: 'standard-zhangfei', label: '张飞', gender: 'male', faction: 'shu', maxHp: 4, description: '蜀汉名将，勇猛善战，与关羽并称万人敌。', defaultSkillIds: [paoxiao.id] },
  { id: 'standard-caocao', label: '曹操', gender: 'male', faction: 'wei', maxHp: 4, description: '东汉末年政治家、军事家，统一北方，奠定曹魏的基础。', defaultSkillIds: [jianxiong.id, hujia.id] },
] satisfies Hero[]).map(hero => ({ ...hero, releaseYear: 2008 }));

export const standardHeroes: Hero[] = [...standard2008Heroes];
