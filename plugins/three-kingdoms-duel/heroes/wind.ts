import type { Battle, Hero, JudgmentRule, ReadonlyBattle, Registry, SkillDefinition, SkillRef } from '../model.ts';
import { judgmentSuit } from '../cards/judgment-text.ts';
import { effectiveCard } from '../engine/card-properties.ts';
import { cardOptions } from '../engine/queries.ts';

/** 烈弓的射程使用逻辑杀对应实体牌的点数；无确定点数时保留原射程。 */
export const liegong: SkillDefinition = {
  id: 'wind-liegong', assetName: 'xinliegong', label: '烈弓', audioVariants: 2,
  description: '你使用杀可以选择距离不大于此杀点数的角色为目标。当你使用杀指定目标后，你可以令手牌数不大于你的目标不能响应此杀，并令体力值不小于你的目标受到的伤害+1。',
  modifiers: { targets(rule, query, owner, state) {
    if (query.playerId !== owner.ownerId || query.definitionId !== 'standard-sha') return { ...rule };
    const ids = query.materialIds ?? (query.cardId ? [query.cardId] : []);
    if (ids.length !== 1) return { ...rule };
    const battle = state as Battle;
    const card = [...battle.processing, ...battle.seats.flatMap(seat => [...seat.hand, ...Object.values(seat.equipment).filter(item => item !== null)])]
      .find(item => item.id === ids[0]);
    return card?.rank && rule.maxDistance !== undefined ? { ...rule, maxDistance: Math.max(rule.maxDistance, card.rank) } : { ...rule };
  } },
  hooks: [{ on: 'card-target', timing: 'before', scope: 'source', optional: true,
    when(event, owner, state) {
      if (event.type !== 'card-target' || event.card.definitionId !== 'standard-sha') return false;
      const source = state.seats.find(seat => seat.id === owner.ownerId), target = state.seats.find(seat => seat.id === event.targetId);
      return !!source && !!target && (target.hand.length <= source.hand.length || target.hp >= source.hp);
    },
    run(event, owner, state) {
      if (event.type !== 'card-target') return {};
      const source = state.seats.find(seat => seat.id === owner.ownerId), target = state.seats.find(seat => seat.id === event.targetId);
      if (!source || !target) return {};
      return { effects: [
        ...(target.hand.length <= source.hand.length ? [{ type: 'set-direct-hit' as const, targetId: target.id }] : []),
        ...(target.hp >= source.hp ? [{ type: 'increase-card-target-damage' as const, targetId: target.id, amount: 1 }] : []),
      ] };
    },
  }],
};

export const jushou: SkillDefinition = {
  id: 'wind-jushou', label: '据守', description: '结束阶段，你可以摸三张牌并将武将牌翻面。', audioVariants: 2,
  hooks: [{ on: 'phase', timing: 'before', scope: 'owner', optional: true,
    when: event => event.type === 'phase' && event.phase === 'end',
    run: (_event, owner) => ({ effects: [{ type: 'draw', targetId: owner.ownerId, amount: 3 }, { type: 'turn-over', targetId: owner.ownerId }] }),
  }],
};

export const leiji: SkillDefinition = {
  id: 'wind-leiji', assetName: 'releiji', label: '雷击', audioVariants: 2,
  description: '当你使用或打出闪时，你可令一名其他角色判定：梅花则你回复1点体力并对其造成1点雷电伤害；黑桃则对其造成2点雷电伤害。',
  hooks: [{ on: 'respond', timing: 'after', scope: 'owner',
    when: event => event.type === 'respond' && event.definitionId === 'standard-shan',
    selectPlayers: { prompt: '雷击：选择一名其他角色判定', min: 1, max: 1,
      canSelect: (target, owner) => target.id !== owner.ownerId && !target.eliminated },
    run: (_event, owner, _state, _card, targets) => targets?.[0]
      ? { effects: [{ type: 'judge', targetId: targets[0], ruleId: 'wind-leiji', context: { targetId: owner.ownerId } }] } : {},
  }],
};

export const leijiJudgment: JudgmentRule = {
  id: 'wind-leiji',
  describeResult: card => `判定结果：${judgmentSuit(card)}，${card.suit === 'club' ? '张角回复1点体力并造成1点雷电伤害' : card.suit === 'spade' ? '造成2点雷电伤害' : '雷击无效果'}`,
  resolve: (card, targetId, _state, _delayed, context) => {
    if (!context || (card.suit !== 'club' && card.suit !== 'spade')) return [];
    return [
      ...(card.suit === 'club' ? [{ type: 'heal' as const, targetId: context.targetId, amount: 1, label: '雷击' }] : []),
      { type: 'damage' as const, sourceId: context.targetId, targetId, amount: card.suit === 'club' ? 1 : 2, nature: 'thunder' as const, label: '雷击' },
    ];
  },
};

export const guidao: SkillDefinition = {
  id: 'wind-guidao', assetName: 'guidao', label: '鬼道', audioVariants: 2,
  description: '一名角色的判定牌生效前，你可以打出一张黑色手牌或装备牌代替之，并获得原判定牌。',
  hooks: [{ on: 'judged', timing: 'before', scope: 'global',
    selectCard: { prompt: '鬼道：选择一张黑色牌替换判定牌', confirmLabel: '确认改判', options: (_event, owner, state, registry) => {
      const seat = state.seats.find(item => item.id === owner.ownerId);
      return seat ? [...seat.hand, ...Object.values(seat.equipment).filter(card => card !== null)]
        .filter(card => ['spade', 'club'].includes(effectiveCard(state as Battle, registry, card, owner.ownerId).suit ?? '')).map(card => card.id) : [];
    } },
    run: (_event, owner, _state, cardId) => cardId
      ? { effects: [{ type: 'replace-judgment', sourceId: owner.ownerId, cardId, gainOriginal: true }] } : {},
  }],
};

export const huangtian: SkillDefinition = {
  id: 'wind-huangtian', assetName: 'huangtian', label: '黄天', types: ['主公技'], audioVariants: 2,
  description: '主公技，其他群势力角色的出牌阶段限一次，其可以交给你一张闪或闪电。',
  activeGrantedTo: (owner, actor, state, registry) => actor.id !== owner.ownerId && registry.heroes.get(actor.heroId)?.faction === 'qun' &&
    state.seats.some(seat => seat.id === owner.ownerId && seat.identity === '主公' && !seat.eliminated),
  active: { targets: { relation: 'opponent', min: 1, max: 1 }, materials: { count: 1, retain: true,
    filter: card => card.definition === 'standard-shan' || card.definition === 'standard-shandian' },
    canUse: (owner, state, registry) => registry.heroes.get(state.seats.find(seat => seat.id === owner.ownerId)?.heroId ?? '')?.faction === 'qun' &&
      state.seats.some(seat => seat.id !== owner.ownerId && seat.identity === '主公' && !seat.eliminated && seat.skills.some(skill => skill.id === 'wind-huangtian')),
    canTarget: (owner, target) => target.id !== owner.ownerId && target.identity === '主公' && target.skills.some(skill => skill.id === 'wind-huangtian'),
    use: (_owner, targets, materials) => materials[0] && targets[0] ? [{ type: 'move', cardId: materials[0], to: { kind: 'hand', playerId: targets[0] } }] : [],
  },
};

export const hongyan: SkillDefinition = {
  id: 'wind-hongyan', assetName: 'hongyan', label: '红颜', types: ['锁定技'],
  description: '锁定技，你区域内的黑桃牌和黑桃判定牌均视为红桃。',
  modifiers: { suit: (suit, _card, playerId, owner) => playerId === owner.ownerId && suit === 'spade' ? 'heart' : suit },
};

export const tianxiang: SkillDefinition = {
  id: 'wind-tianxiang', assetName: 'retianxiang', label: '天香', audioVariants: 2,
  description: '当你受到伤害时，你可以弃置一张红桃手牌，防止此次伤害并选择一名其他角色，然后选择一项：令其受到伤害来源造成的1点伤害并摸等同于已损失体力值的牌（至多5张）；或令其失去1点体力并获得你弃置的牌。',
  hooks: [{ on: 'damage', timing: 'before', scope: 'target',
    when: event => event.type === 'damage' && event.amount > 0,
    selectCardTarget: { prompt: '天香：弃置一张红桃手牌并选择其他角色', options: (_event, owner, state, registry) => {
      const seat = state.seats.find(item => item.id === owner.ownerId);
      const targets = state.seats.filter(item => item.id !== owner.ownerId && !item.eliminated).map(item => item.id);
      return Object.fromEntries((seat?.hand ?? []).filter(card => effectiveCard(state as Battle, registry, card, owner.ownerId).suit === 'heart')
        .map(card => [card.id, targets]));
    } },
    run: (event, owner, _state, cardId, targets) => {
      const targetId = targets?.[0];
      if (event.type !== 'damage' || !cardId || !targetId) return {};
      return { cancel: true, effects: [
        { type: 'move', cardId, to: { kind: 'discard' }, reason: 'discard' },
        { type: 'choose-effect', targetId: owner.ownerId, prompt: '天香：选择令目标受到伤害或失去体力', options: [
          { id: 'tianxiang-damage', label: '受到1点伤害，然后按已损失体力摸牌', effects: [
            { type: 'damage', ...(event.sourceId ? { sourceId: event.sourceId } : {}), targetId, amount: 1, label: '天香' },
            { type: 'after-damage-draw-lost-hp', targetId, max: 5 },
          ] },
          { id: 'tianxiang-lose-hp', label: '失去1点体力，然后获得弃置的牌', effects: [
            { type: 'lose-hp', targetId, amount: 1, label: '天香' },
            { type: 'gain-if-in-pile', targetId, cardId },
          ] },
        ] },
      ] };
    },
  }],
};

export const kuanggu: SkillDefinition = {
  id: 'wind-kuanggu', assetName: 'xinkuanggu', label: '狂骨', audioVariants: 2,
  description: '当你造成1点伤害后，若受伤角色受到此伤害时你与其的距离不大于1，你可以回复1点体力或摸一张牌。',
  hooks: [{ on: 'damage', timing: 'after', scope: 'source',
    repeat: event => event.type === 'damage' ? event.amount : 0,
    when: event => event.type === 'damage' && event.amount > 0 && (event.sourceDistanceAtDamage ?? Infinity) <= 1,
    selectOption: { prompt: '狂骨：选择摸一张牌或回复1点体力', options: (_event, owner, state) => {
      const seat = state.seats.find(item => item.id === owner.ownerId);
      if (!seat || seat.eliminated) return [];
      return [...(seat.hp < seat.maxHp ? [{ id: 'kuanggu-heal', label: '回复1点体力' }] : []), { id: 'kuanggu-draw', label: '摸一张牌' }];
    } },
    run: (_event, owner, _state, _card, _players, option) => ({ effects: option === 'kuanggu-heal'
      ? [{ type: 'heal', targetId: owner.ownerId, amount: 1 }]
      : [{ type: 'draw', targetId: owner.ownerId, amount: 1 }] }),
  }],
};

export const qimou: SkillDefinition = {
  id: 'wind-qimou', assetName: 'qimou', label: '奇谋', types: ['限定技'], audioVariants: 2,
  description: '限定技，出牌阶段，你可以失去任意点体力，然后直到回合结束，你计算与其他角色的距离时-X，且你可以多使用X张杀（X为你失去的体力值）。',
  active: { targets: { relation: 'self', min: 0, max: 0 },
    canUse: (owner, state) => !state.limitedSkills?.[`${owner.ownerId}:wind-qimou`] && (state.seats.find(seat => seat.id === owner.ownerId)?.hp ?? 0) > 0,
    use: (owner, _targets, _materials, state) => {
      const hp = state.seats.find(seat => seat.id === owner.ownerId)?.hp ?? 0;
      return [{ type: 'choose-effect', targetId: owner.ownerId, prompt: '奇谋：选择失去的体力值', options: Array.from({ length: hp }, (_, index) => {
        const amount = index + 1;
        return { id: `qimou-${amount}`, label: `失去 ${amount} 点体力`, effects: [
          { type: 'set-limited-skill' as const, targetId: owner.ownerId, skillId: 'wind-qimou' },
          { type: 'set-turn-mark' as const, targetId: owner.ownerId, mark: 'qimou', amount },
          { type: 'lose-hp' as const, targetId: owner.ownerId, amount, label: '奇谋' },
        ] };
      }) }];
    },
  },
  modifiers: {
    distance: (value, query, owner, state) => query.playerId === owner.ownerId ? value - (state.usage[`turn-mark:${owner.ownerId}:qimou`] ?? 0) : value,
    useLimit: (value, query, owner, state) => query.playerId === owner.ownerId && query.definitionId === 'standard-sha'
      ? value + (state.usage[`turn-mark:${owner.ownerId}:qimou`] ?? 0) : value,
  },
};

/** 神速的杀无距离和次数限制，其他用牌与目标限制仍然生效。 */
function shensuTargets(owner: SkillRef, state: ReadonlyBattle, registry: Registry): string[] {
  const battle = state as Battle;
  const actor = battle.seats.find(seat => seat.id === owner.ownerId);
  const sha = registry.cards.get('standard-sha');
  if (!actor || actor.eliminated || !sha) return [];
  const options = cardOptions(battle, registry, actor, sha, undefined, [], { ignoreDistance: true, ignoreUsage: true });
  return options?.allowed ? options.ids.filter(id => id !== owner.ownerId) : [];
}

export const shensu: SkillDefinition = {
  id: 'wind-shensu', assetName: 'xinshensu', label: '神速', audioVariants: 2,
  description: '你可以选择一至三项：跳过判定阶段和摸牌阶段；跳过出牌阶段并弃置一张装备牌；跳过弃牌阶段并将武将牌翻面。每选择一项，视为对一名其他角色使用一张没有距离限制的杀。',
  hooks: [{ on: 'phase', timing: 'before', scope: 'owner',
    when: event => event.type === 'phase' && event.phase === 'judge',
    selectPlayers: { prompt: '神速：跳过判定和摸牌阶段，视为对一名角色使用杀', min: 1, max: 1,
      canSelect: (target, owner, state, registry) => shensuTargets(owner, state, registry).includes(target.id) },
    run: (_event, owner, _state, _card, targets) => targets?.[0] ? { cancel: true, effects: [
      { type: 'skip-phase', targetId: owner.ownerId, phase: 'draw' },
      { type: 'use-virtual-card', sourceId: owner.ownerId, targetIds: [targets[0]], definitionId: 'standard-sha', ignoreDistance: true, ignoreUsage: true },
    ] } : {},
  }, { on: 'phase', timing: 'before', scope: 'owner',
    when: event => event.type === 'phase' && event.phase === 'play',
    selectCardTarget: { prompt: '神速：弃置一张装备牌并跳过出牌阶段，视为使用杀', options: (_event, owner, state, registry) => {
      const actor = state.seats.find(seat => seat.id === owner.ownerId);
      const targets = shensuTargets(owner, state, registry);
      if (!actor || !targets.length) return {};
      return Object.fromEntries([...actor.hand, ...Object.values(actor.equipment).filter(card => card !== null)]
        .filter(card => registry.cards.get(card.definition)?.category === 'equipment').map(card => [card.id, targets]));
    } },
    run: (_event, owner, _state, cardId, targets) => cardId && targets?.[0] ? { cancel: true, effects: [
      { type: 'move', cardId, to: { kind: 'discard' }, reason: 'discard' },
      { type: 'use-virtual-card', sourceId: owner.ownerId, targetIds: [targets[0]], definitionId: 'standard-sha', ignoreDistance: true, ignoreUsage: true },
    ] } : {},
  }, { on: 'phase', timing: 'before', scope: 'owner',
    when: event => event.type === 'phase' && event.phase === 'discard',
    selectPlayers: { prompt: '神速：跳过弃牌阶段并翻面，视为对一名角色使用杀', min: 1, max: 1,
      canSelect: (target, owner, state, registry) => shensuTargets(owner, state, registry).includes(target.id) },
    run: (_event, owner, _state, _card, targets) => targets?.[0] ? { cancel: true, effects: [
      { type: 'turn-over', targetId: owner.ownerId },
      { type: 'use-virtual-card', sourceId: owner.ownerId, targetIds: [targets[0]], definitionId: 'standard-sha', ignoreDistance: true, ignoreUsage: true },
    ] } : {},
  }],
};

export const chanyuan: SkillDefinition = {
  id: 'wind-chanyuan', assetName: 'chanyuan', label: '缠怨', types: ['锁定技'], audioVariants: 2, mark: true,
  description: '锁定技，你不能质疑蛊惑；当你的体力值为1时，你的其他技能失效。',
  blocksSkill: (candidate, owner, state) => candidate.id !== 'wind-chanyuan' && candidate.source.kind !== 'mode' &&
    state.seats.some(seat => seat.id === owner.ownerId && seat.hp === 1),
};

export const guhuo: SkillDefinition = {
  id: 'wind-guhuo', assetName: 'xinfu_guhuo', label: '蛊惑', audioVariants: 2,
  description: '每回合限一次，你可以扣置一张手牌当基本牌或普通锦囊牌使用或打出。其他角色依次选择是否质疑；有角色质疑时翻开此牌，若为假则此牌作废，若为真则质疑角色获得缠怨。',
  bluff: { challengePenaltySkillId: chanyuan.id },
};

/** 风包旧版不屈：创是公开实体牌，不改变体力值或手牌上限。 */
export const buqu: SkillDefinition = {
  id: 'wind-buqu', assetName: 'gzbuqu', label: '不屈', audioVariants: 2,
  description: '当你扣减体力后，若你的体力值小于1，你可以将牌堆顶的牌置于武将牌上，称为“创”；若“创”的点数均不相同，你不结算此次濒死。你回复体力后，按回复量移去相应的“创”。',
  preventsDying(owner, state) {
    const cards = state.publicPiles?.[`${owner.ownerId}:buqu`]?.cards ?? [];
    return cards.length > 0 && new Set(cards.map(card => card.rank)).size === cards.length;
  },
  hooks: [{ on: 'health-lost', timing: 'after', scope: 'target', optional: true,
    when: event => event.type === 'health-lost' && event.amount > 0 && event.previousHp - event.amount <= 0,
    run: (event, owner) => event.type === 'health-lost' ? { effects: [
      { type: 'add-public-pile', targetId: owner.ownerId, pileId: 'buqu', label: '创', skillId: 'wind-buqu',
        count: Math.min(event.amount, 1 - (event.previousHp - event.amount)) },
      { type: 'prevent-dying', targetId: owner.ownerId, skillId: 'wind-buqu' },
    ] } : {},
  }, { on: 'health-gained', timing: 'after', scope: 'target', silent: true,
    when: (event, owner, state) => event.type === 'health-gained' && event.amount > 0 && !!state.publicPiles?.[`${owner.ownerId}:buqu`]?.cards.length,
    run: (event, owner, state) => event.type === 'health-gained' ? { effects: [
      { type: 'remove-public-pile', targetId: owner.ownerId, pileId: 'buqu', count: event.amount,
        minRemaining: Math.max(0, 1 - (state.seats.find(seat => seat.id === owner.ownerId)?.hp ?? 1)) },
      { type: 'stabilize-rescue', targetId: owner.ownerId, skillId: 'wind-buqu' },
    ] } : {},
  }],
};

export const windHeroes: Hero[] = [
  { id: 'wind-huangzhong', label: '黄忠', faction: 'shu', gender: 'male', maxHp: 4,
    description: '蜀汉名将，以精于弓术著称。', defaultSkillIds: [liegong.id] },
  { id: 'wind-caoren', label: '曹仁', faction: 'wei', gender: 'male', maxHp: 4,
    description: '曹魏将领，以善守著称。', defaultSkillIds: [jushou.id] },
  { id: 'wind-zhangjiao', label: '张角', faction: 'qun', gender: 'male', maxHp: 3,
    description: '黄巾军领袖，太平道创立者。', defaultSkillIds: [leiji.id, guidao.id, huangtian.id] },
  { id: 'wind-xiaoqiao', label: '小乔', faction: 'wu', gender: 'female', maxHp: 3,
    description: '东吴周瑜之妻，江东二乔之一。', defaultSkillIds: [tianxiang.id, hongyan.id] },
  { id: 'wind-weiyan', label: '魏延', faction: 'shu', gender: 'male', maxHp: 4,
    description: '蜀汉名将，以勇猛和善于谋略著称。', defaultSkillIds: [kuanggu.id, qimou.id] },
  { id: 'wind-xiahouyuan', label: '夏侯渊', faction: 'wei', gender: 'male', maxHp: 4,
    description: '曹魏名将，善于千里奔袭、出奇制胜。', defaultSkillIds: [shensu.id] },
  { id: 'wind-yuji', label: '于吉', faction: 'qun', gender: 'male', maxHp: 3,
    description: '东汉末年方士，以符水治病、传播道术著称。', defaultSkillIds: [guhuo.id] },
  { id: 'wind-zhoutai', label: '周泰', faction: 'wu', gender: 'male', maxHp: 4,
    description: '东吴名将，多次奋身护主，以骁勇忠烈著称。', defaultSkillIds: [buqu.id] },
];
export const windSkills = [liegong, jushou, leiji, guidao, huangtian, tianxiang, hongyan, kuanggu, qimou, shensu, guhuo, chanyuan, buqu];
export const windJudgments = [leijiJudgment];
