import type { Hero, SkillDefinition } from '../model.ts';
import { extraSha } from '../skills/extra-sha.ts';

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

export const standardHeroes: Hero[] = [
  { id: 'standard-zhugeliang', label: '诸葛亮', gender: 'male', faction: 'shu', maxHp: 3, description: '蜀汉丞相，足智多谋，躬耕南阳而后辅佐刘备。', defaultSkillIds: [guanxing.id, kongcheng.id] },
  { id: 'standard-huangyueying', label: '黄月英', gender: 'female', faction: 'shu', maxHp: 3, description: '诸葛亮之妻，聪慧善谋。', defaultSkillIds: [jizhi.id, qicai.id] },
  { id: 'standard-huanggai', label: '黄盖', gender: 'male', faction: 'wu', maxHp: 4, description: '东吴老将，历经多次征战，赤壁之战中以苦肉计助周瑜破敌。', defaultSkillIds: [kurou.id] },
  { id: 'standard-zhangfei', label: '张飞', gender: 'male', faction: 'shu', maxHp: 4, description: '蜀汉名将，勇猛善战，与关羽并称万人敌。', defaultSkillIds: [paoxiao.id] },
  { id: 'standard-caocao', label: '曹操', gender: 'male', faction: 'wei', maxHp: 4, description: '东汉末年政治家、军事家，统一北方，奠定曹魏的基础。', defaultSkillIds: [jianxiong.id, hujia.id] },
];
