import type { CardDefinition, CardSource } from '../model.ts';
import { targetOptions } from '../engine/queries.ts';

const source: CardSource = { packId: 'standard', packName: '标准牌包', reference: { project: 'noname', cardId: 'standard' } };

export const wuzhong: CardDefinition = {
  id: 'standard-wuzhong', label: '无中生有', description: '出牌阶段对自己使用，摸两张牌。', source,
  category: 'tactic', counterable: true, targets: { relation: 'self', min: 1, max: 1 },
  play: (_, target) => [{ type: 'draw', targetId: target.id, amount: 2, label: '无中生有' }],
};

export const wuxie: CardDefinition = {
  id: 'standard-wuxie', label: '无懈可击', description: '抵消一张锦囊对一名角色的效果，或抵消另一张无懈可击。', source,
  category: 'response', window: 'counter', amount: 1,
};

export const taoyuan: CardDefinition = {
  id: 'standard-taoyuan', label: '桃园结义', description: '所有角色各回复 1 点体力。', source,
  category: 'tactic', counterable: true, targets: { relation: 'any', min: 1, max: 1, all: true },
  canUse: (_, battle) => battle.seats.some(seat => !seat.eliminated && seat.hp < seat.maxHp),
  play: (_, target) => [{ type: 'heal', targetId: target.id, amount: 1 }],
};

export const nanman: CardDefinition = {
  id: 'standard-nanman', label: '南蛮入侵', description: '其他角色各打出一张杀，否则受到 1 点伤害。', source,
  category: 'tactic', counterable: true, targets: { relation: 'opponent', min: 1, max: 1, all: true },
  play: (player, target) => [{ type: 'respond-or-damage', sourceId: player.id, targetId: target.id, amount: 1, label: '南蛮入侵', window: 'sha' }],
};

export const wanjian: CardDefinition = {
  id: 'standard-wanjian', label: '万箭齐发', description: '其他角色各打出一张闪，否则受到 1 点伤害。', source,
  category: 'tactic', counterable: true, targets: { relation: 'opponent', min: 1, max: 1, all: true },
  play: (player, target) => [{ type: 'respond-or-damage', sourceId: player.id, targetId: target.id, amount: 1, label: '万箭齐发', window: 'attack' }],
};

const hasCards = (_: unknown, target: import('../model.ts').ReadonlySeat) =>
  target.hand.length > 0 || target.judgments.length > 0 || Object.values(target.equipment).some(Boolean);

export const guohe: CardDefinition = {
  id: 'standard-guohe', label: '过河拆桥', description: '选择一名区域里有牌的其他角色，弃置其一张牌。', source,
  category: 'tactic', counterable: true, targets: { relation: 'opponent', min: 1, max: 1 }, canTarget: hasCards,
  play: (player, target) => [{ type: 'choose-zone-card', sourceId: player.id, targetId: target.id, destination: 'discard' }],
};

export const shunshou: CardDefinition = {
  id: 'standard-shunshou', label: '顺手牵羊', description: '选择距离 1 且区域里有牌的其他角色，获得其一张牌。', source,
  category: 'tactic', counterable: true, targets: { relation: 'opponent', min: 1, max: 1, maxDistance: 1 }, canTarget: hasCards,
  play: (player, target) => [{ type: 'choose-zone-card', sourceId: player.id, targetId: target.id, destination: 'hand' }],
};

export const juedou: CardDefinition = {
  id: 'standard-juedou', label: '决斗', description: '与目标轮流打出杀，首先不打出杀的角色受到另一方造成的 1 点伤害。', source,
  category: 'tactic', counterable: true, targets: { relation: 'opponent', min: 1, max: 1 },
  play: (player, target, card) => [{ type: 'duel', sourceId: player.id, targetId: target.id, originMaterialIds: card.materialIds }],
};

export const wugu: CardDefinition = {
  id: 'standard-wugu', label: '五谷丰登', description: '展示等同于目标数的牌，所有角色依次获得其中一张。', source,
  category: 'tactic', counterable: true, targets: { relation: 'any', min: 1, max: 1, all: true },
  onUse: (_, __, ___, context) => [{ type: 'reveal-shared', useCardEventId: context.eventId, amount: context.targetIds.length }],
  play: (_, target, __, context) => context.useCardEventId
    ? [{ type: 'choose-shared', useCardEventId: context.useCardEventId, targetId: target.id }] : [],
};

export const jiedao: CardDefinition = {
  id: 'standard-jiedao', label: '借刀杀人', description: '令一名有武器的其他角色对你指定的合法目标使用杀，否则其交给你武器。', source,
  category: 'tactic', counterable: true, targets: { relation: 'opponent', min: 1, max: 1 },
  canTarget: (_, actor, state, registry) => {
    const sha = registry.cards.get('standard-sha');
    return !!actor.equipment.weapon && !!sha && sha.category === 'attack' &&
      targetOptions(state as import('../model.ts').Battle, registry,
        { playerId: actor.id, definitionId: sha.id, category: 'attack' }, sha.targets).ids.length > 0;
  },
  orderedTargets: { labels: ['被借刀', '出杀目标'], options: (source, state, registry) => {
    const sha = registry.cards.get('standard-sha');
    if (!sha || sha.category !== 'attack') return {};
    return Object.fromEntries(state.seats.filter(seat => seat.id !== source.id && !seat.eliminated && !!seat.equipment.weapon)
      .map(seat => [seat.id, targetOptions(state as import('../model.ts').Battle, registry,
        { playerId: seat.id, definitionId: sha.id, category: 'attack' }, sha.targets).ids]));
  } },
  play: (source, target, _card, context) => context.addedTargetId
    ? [{ type: 'force-attack', sourceId: source.id, actorId: target.id, targetId: context.addedTargetId }]
    : [{ type: 'choose-forced-target', sourceId: source.id, targetId: target.id }],
};

export const standardTactics = [wuzhong, wuxie, taoyuan, nanman, wanjian, guohe, shunshou, juedou, wugu, jiedao] as const;
