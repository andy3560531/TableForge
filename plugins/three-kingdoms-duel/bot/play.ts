import type { Json } from '../../../packages/protocol/index.ts';
import type { BattleView } from '../model.ts';
import { registry } from '../registry.ts';
import { attitude, removalHelps, threat } from './relations.ts';
import { cardValue, cheapest, ownCard, type HandCard } from './values.ts';

type Candidate = { score: number; action: Json };
type Targets = { ids: string[]; min: number; max: number; all?: boolean };

function targetValue(view: BattleView, playerId: string, targetId: string, definitionId: string, card?: HandCard): number {
  const target = view.seats.find(seat => seat.id === targetId);
  if (!target) return -10;
  const relation = attitude(view, playerId, targetId);
  const slash = definitionId === 'standard-sha' || definitionId === 'strike';
  const weapon = slash ? view.seats.find(s => s.id === playerId)?.equipmentCards?.weapon?.definitionId : undefined;
  const armor = weapon === 'standard-qinggang' ? undefined : target.equipmentCards?.armor?.definitionId;
  if (definitionId === 'standard-taoyuan') return target.hp < target.maxHp ? relation * (target.hp <= 1 ? 3 : 1.8) : 0;
  if (definitionId === 'standard-wugu') return relation * (targetId === playerId ? 1.6 : 0.7);
  if (definitionId === 'extra-tiesuo') return (target.linked ? relation : -relation) * 0.85;
  if (['standard-sha', 'strike', 'standard-nanman', 'standard-wanjian', 'standard-juedou', 'extra-huogong', 'standard-fanjian'].includes(definitionId)) {
    if (targetId === playerId) return -8;
    if ((definitionId === 'standard-nanman' || definitionId === 'standard-wanjian') && armor === 'extra-tengjia') return 0;
    const normal = !card?.nature || card.nature === 'normal';
    const fan = definitionId === 'standard-sha' && normal && weapon === 'extra-zhuque' && relation < -0.2;
    if (definitionId === 'standard-sha' && armor === 'extra-tengjia' && normal && !fan) return 0;
    if (slash && armor === 'standard-renwang' && (card?.suit === 'spade' || card?.suit === 'club')) return 0;
    const damage = definitionId === 'extra-huogong' ? 1.25 : definitionId === 'standard-fanjian' ? 1.3 : 2.2;
    const fireBonus = (card?.nature === 'fire' || fan) && armor === 'extra-tengjia' ? 1.5 : 1;
    return -relation * damage * threat(target) * fireBonus;
  }
  if (['standard-guohe', 'standard-shunshou'].includes(definitionId)) {
    if (removalHelps(target, relation > 0.25)) return relation > 0.25 ? relation * 1.6 : -10;
    return -relation * (definitionId === 'standard-shunshou' ? 2.2 : 1.7);
  }
  if (['standard-lebu', 'extra-bingliang'].includes(definitionId)) return -relation * 2.2 * (target.handCount > 1 ? 1 : 0.8);
  if (definitionId === 'standard-jiedao') return -relation * 1.35;
  return relation;
}

function chooseTargets(view: BattleView, playerId: string, definitionId: string, targets: Targets, card?: HandCard) {
  const ranked = targets.ids.map(id => ({ id, value: targetValue(view, playerId, id, definitionId, card) })).sort((a, b) => b.value - a.value);
  if (ranked.length < targets.min) return null;
  const chosen = targets.all ? ranked : ranked.filter((entry, index) => index < targets.min || (index < targets.max && entry.value > 0.2));
  return { ids: chosen.map(entry => entry.id), value: chosen.reduce((sum, entry) => sum + entry.value, 0) };
}

function equipmentQuality(id: string): number {
  const definition = registry.cards.get(id);
  if (!definition || definition.category !== 'equipment') return 0;
  const special: Record<string, number> = { 'standard-zhuge': 3.2, 'standard-bagua': 3.2, 'extra-baiyin': 3, 'extra-tengjia': 2.6,
    'standard-renwang': 2.7, 'standard-fangtian': 2.8, 'standard-qinglong': 2.7, 'standard-zhangba': 2.5, 'extra-muniu': 2.8 };
  return special[id] ?? (definition.slot === 'weapon' ? 1.4 + (definition.attackRange ?? 1) * 0.3 : 2);
}

function cardCandidate(view: BattleView, playerId: string, card: HandCard): Candidate | null {
  const me = view.seats.find(seat => seat.id === playerId)!;
  const id = card.definitionId ?? '';
  const definition = registry.cards.get(id);
  const choices = card.targets;
  if (!card.canUse || !choices || !definition || definition.category === 'response') return null;
  const rankedPairs = card.orderedTargets && Object.entries(card.orderedTargets.pairs).flatMap(([first, seconds]) =>
    seconds.map(second => ({ ids: [first, second], value: targetValue(view, playerId, first, id, card) + targetValue(view, playerId, second, 'standard-sha') * .5 })))
    .sort((a, b) => b.value - a.value);
  const targets = card.orderedTargets ? rankedPairs?.[0] : chooseTargets(view, playerId, id, choices, card);
  if (!targets) return null;
  let score = 0;
  if (definition.category === 'equipment') {
    const equipped = me.equipmentCards?.[definition.slot];
    const improvement = equipmentQuality(id) - (equipped ? equipmentQuality(equipped.definitionId) : 0);
    score = improvement > 0.25 ? 4 + improvement : 0;
    if (equipped && me.heroId === 'standard-sunshangxiang') score = 5;
    if (equipped?.definitionId === 'extra-baiyin' && me.hp < me.maxHp) score += 2;
  } else if (id === 'standard-wuzhong' || id === 'scouting') score = 9;
  else if (id === 'standard-tao' || id === 'field-dressing') score = me.hp < me.maxHp ? (me.hp <= 2 ? 8 : 5) : 0;
  else if (id === 'extra-jiu') {
    const attack = me.hand.some(item => item.category === 'attack' && item.canUse && item.targets?.ids.some(target =>
      targetValue(view, playerId, target, item.definitionId!, item) > 0.5));
    score = attack ? 6.8 : 0;
  } else if (id === 'standard-shandian') score = 0;
  else if (id === 'extra-huogong' && me.hand.filter(item => item.id !== card.id && !item.stored).length === 0) score = 0;
  else if (id === 'standard-wugu') score = targets.value + 1.2;
  else if (id === 'standard-taoyuan' || id === 'standard-nanman' || id === 'standard-wanjian') score = targets.value - 0.2;
  else if (id === 'extra-tiesuo') score = targets.value - 0.8;
  else score = targets.value + (['standard-shunshou', 'standard-guohe', 'standard-lebu', 'extra-bingliang'].includes(id) ? 1 : 0.5);
  if (score <= 0.6) return null;
  return { score, action: { type: 'play-card', turn: view.turn, cardId: card.id, targetIds: targets.ids } };
}

function skillCandidate(view: BattleView, playerId: string, skill: BattleView['skills'][number]): Candidate | null {
  const me = view.seats.find(seat => seat.id === playerId)!;
  if (skill.declarations) {
    const candidates: Candidate[] = [];
    for (const declaration of skill.declarations) for (const [materialId, options] of Object.entries(declaration.materials)) {
      const material = ownCard(view, playerId, materialId);
      const truthful = material?.definitionId === declaration.definitionId &&
        (declaration.definitionId !== 'standard-sha' || (material.nature ?? 'normal') === (declaration.nature ?? 'normal'));
      const ordered = options.orderedTargets && Object.entries(options.orderedTargets.pairs).flatMap(([first, seconds]) =>
        seconds.map(second => ({ ids: [first, second], value: targetValue(view, playerId, first, declaration.definitionId) + targetValue(view, playerId, second, 'standard-sha') * .5 })))
        .sort((a, b) => b.value - a.value);
      const targets = options.orderedTargets ? ordered?.[0] : chooseTargets(view, playerId, declaration.definitionId, options.targets);
      if (!targets) continue;
      const effect = declaration.definitionId === 'standard-wuzhong' ? 4 : targets.value;
      const score = effect + (truthful ? 1.2 : -1.8) - cardValue(material, view, playerId) * .2;
      if (score > 1) candidates.push({ score, action: { type: 'use-skill', turn: view.turn, skillId: skill.id, declaredCardId: declaration.definitionId,
        ...(declaration.nature ? { declaredNature: declaration.nature } : {}), materialIds: [materialId], targetIds: targets.ids } });
    }
    return candidates.sort((a, b) => b.score - a.score)[0] ?? null;
  }
  // 不以正在装备的武器作转换材料，避免失去武器后目标距离发生变化。
  const eligible = skill.materialIds.filter(id => me.hand.some(card => card.id === id));
  const materials = cheapest(view, playerId, eligible).slice(0, skill.materialCount);
  if (materials.length < skill.materialCount) return null;
  const cost = materials.reduce((sum, id) => sum + cardValue(ownCard(view, playerId, id), view, playerId), 0);
  let targetIds: string[] = [];
  let score = 0;
  const asCards: Record<string, string> = { 'standard-wusheng': 'standard-sha', 'standard-longdan': 'standard-sha', 'standard-zhangba': 'standard-sha',
    'standard-jijiang': 'standard-sha', 'standard-qixi': 'standard-guohe', 'standard-guose': 'standard-lebu', 'standard-fanjian': 'standard-fanjian' };
  if (asCards[skill.id]) {
    if (skill.id === 'standard-jijiang' && !view.seats.some(seat => seat.id !== playerId && !seat.eliminated && attitude(view, playerId, seat.id) > -0.9 && registry.heroes.get(seat.heroId ?? '')?.faction === 'shu')) return null;
    const chosen = chooseTargets(view, playerId, asCards[skill.id], { ...skill.targets, max: Math.min(1, skill.targets.max) });
    if (!chosen) return null;
    targetIds = chosen.ids;
    score = chosen.value + 0.8 - cost * 0.3;
  } else if (skill.id === 'standard-kurou') {
    score = me.hp >= 3 && me.handCount <= me.hp + 1 ? 3.8 : 0;
  } else if (skill.id === 'wind-qimou') {
    const attacks = me.hand.filter(card => card.definitionId === 'standard-sha');
    const enemy = view.seats.some(seat => seat.id !== playerId && !seat.eliminated && attitude(view, playerId, seat.id) < -0.25);
    score = enemy && me.hp >= 3 && attacks.length >= 1 && attacks.every(card => !card.canUse) ? 3.5 : 0;
  } else if (skill.id === 'standard-zhiheng') {
    const expendable = cheapest(view, playerId, eligible).filter(id => cardValue(ownCard(view, playerId, id), view, playerId) < 3.2);
    materials.splice(0, materials.length, ...expendable);
    score = materials.length ? 2.2 + materials.length * 0.6 : 0;
  } else if (skill.id === 'extra-muniu') {
    score = me.handCount > me.hp && materials.length ? 1.8 : 0;
  } else if (skill.id === 'standard-qingnang' || skill.id === 'standard-jieyin') {
    const chosen = [...skill.targets.ids].sort((a, b) => attitude(view, playerId, b) - attitude(view, playerId, a))[0];
    const relation = chosen ? attitude(view, playerId, chosen) : 0;
    targetIds = chosen ? [chosen] : [];
    score = relation * 3.2 + (skill.id === 'standard-jieyin' && me.hp < me.maxHp ? 2.5 : 0) - cost * 0.25;
  } else if (skill.id === 'wind-huangtian') {
    const target = skill.targets.ids.find(id => attitude(view, playerId, id) > 0.5);
    if (!target) return null;
    targetIds = [target]; score = 1.5;
  } else if (skill.id === 'standard-rende') {
    const chosen = [...skill.targets.ids].sort((a, b) => attitude(view, playerId, b) - attitude(view, playerId, a))[0];
    if (!chosen || attitude(view, playerId, chosen) < 0.5) return null;
    const keep = Math.max(2, me.hp);
    const amount = Math.min(eligible.length, Math.max(me.hp < me.maxHp ? 2 : 0, me.handCount - keep));
    materials.splice(0, materials.length, ...cheapest(view, playerId, eligible).slice(0, amount));
    targetIds = [chosen];
    score = materials.length ? 2 : 0;
  } else if (skill.id === 'standard-lijian' && skill.orderedTargets) {
    const pairs = Object.entries(skill.orderedTargets.pairs).flatMap(([first, seconds]) => seconds.map(second => ({ first, second,
      value: -attitude(view, playerId, first) * 1.8 - attitude(view, playerId, second) * 0.8 })));
    pairs.sort((a, b) => b.value - a.value);
    if (!pairs[0]) return null;
    targetIds = [pairs[0].first, pairs[0].second];
    score = pairs[0].value - cost * 0.2;
  }
  if (score <= 0.6 || materials.length < skill.materialCount || targetIds.length < skill.targets.min) return null;
  return { score, action: { type: 'use-skill', turn: view.turn, skillId: skill.id, materialIds: materials, targetIds } };
}

/** 每次只提交一个评分最高的合法候选，结算后由规则引擎重新生成选项。 */
export function choosePlay(view: BattleView, playerId: string): Json {
  const me = view.seats.find(seat => seat.id === playerId)!;
  const candidates: Candidate[] = [];
  let attackReady = false;
  for (const card of me.hand) {
    const candidate = cardCandidate(view, playerId, card);
    if (!candidate) continue;
    candidates.push(candidate);
    if (card.category === 'attack') attackReady = true;
  }
  for (const skill of view.skills) {
    // Resolve worthwhile attacks before recycling duplicates. Recheck after each use
    // so a crossbow can keep firing, but blocked or out-of-range cards can be traded.
    if (skill.id === 'standard-zhiheng' && attackReady) continue;
    const candidate = skillCandidate(view, playerId, skill);
    if (candidate) candidates.push(candidate);
  }
  // 不能划算地连环时重铸，且不能重铸装备附属牌。
  for (const card of me.hand) if (view.deckCount > 0 && card.canRecast && !card.stored) candidates.push({ score: 1.2, action: { type: 'recast-card', turn: view.turn, cardId: card.id } });
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.action ?? { type: 'end-turn', turn: view.turn };
}
