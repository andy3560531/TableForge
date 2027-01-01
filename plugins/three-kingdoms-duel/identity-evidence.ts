import type { Battle, EventFrame, Play } from './model.ts';

// Store at most one aggregate per ordered pair, including actions before either player had a lean.
export type PublicEvidence = {
  lord: string;
  players: Record<string, {
    direct: number; gifts: number;
    relations: Record<string, { estimated: number; total: number }>;
  }>;
  revealed: Record<string, number>;
};

const actions = {
  // Influence when targeting the lord, then a suspected loyalist (reversed for a suspected rebel).
  slash: [-25, -15], duel: [-30, -15], fire: [-20, -12], playSkip: [-25, -15], drawSkip: [-20, -15],
  damage: [-15, -10], dying: [-30, 0], mass: [-5, 0], riskyMass: [-15, 0],
  strip: [-12, -10], disarm: [-20, -10], cleanse: [25, 12], protect: [20, 12], assist: [20, 12],
  heal: [25, 15], rescue: [45, 25], gift: [5, 0],
} as const;
type Action = keyof typeof actions;
const cards = new Map<string, Action>([
  ['standard-sha', 'slash'], ['strike', 'slash'], ['standard-juedou', 'duel'],
  ['extra-huogong', 'fire'], ['standard-lebu', 'playSkip'], ['extra-bingliang', 'drawSkip'],
]);
const clamp = (value: number, limit: number) => Math.max(-limit, Math.min(limit, value));

// The table and bots share these thresholds. Private manual marks never enter the view.
export function identityLean(score: number) {
  const role = score >= 25 ? '忠臣' : score <= -25 ? '反贼' : '未知';
  return { role, weak: role !== '未知' && Math.abs(score) < 60 } as const;
}

// Signed impact on the recipient after the counter chain. Zero means no benefit was at stake.
export function benefitCounterScore(id: string, target: { hp: number; maxHp: number }, negated: boolean) {
  switch (id) {
    case 'standard-wugu': return negated ? -15 : 15;
    case 'standard-wuzhong': return negated ? -25 : 25;
    case 'standard-taoyuan':
      if (target.hp >= target.maxHp) return 0;
      if (!negated) return 25;
      return target.hp <= 1 ? -40 : -25;
  }
}

export function observeBenefitCounter(battle: Battle, frame: EventFrame, actor: string, negated: boolean) {
  const state = battle.identityEvidence;
  const event = frame.event;
  if (!state || event.type !== 'card-target' || event.targetId !== state.lord || actor === state.lord) return;
  if (event.card.definitionId === 'standard-wugu') {
    const use = battle.frames.find(f => f.kind === 'event' && f.id === frame.parentId);
    if (use?.kind !== 'event' || !battle.processing.some(card => use.sharedCardIds?.includes(card.id))) return;
  }
  const lord = battle.seats.find(seat => seat.id === state.lord);
  const score = state.players[actor];
  if (!lord || lord.eliminated || !score) return;
  const delta = benefitCounterScore(event.card.definitionId, lord, negated);
  if (delta) score.direct = clamp(score.direct + delta, 100);
}

export function observe(state: PublicEvidence | undefined, actor: string | undefined, target: string, action: Action, count = 1) {
  if (!state || !actor || actor === target || actor === state.lord || count <= 0) return;
  const score = state.players[actor];
  if (!score) return;
  const [direct, indirect] = actions[action];
  if (target === state.lord) {
    if (action === 'gift' && score.gifts++ >= 3) return;
    score.direct = clamp(score.direct + direct * count, 100);
  } else if (indirect && Object.hasOwn(state.players, target)) {
    // Only first-hand evidence can influence another player's score. Never propagate guesses recursively.
    const evidence = state.players[target]?.direct ?? 0;
    const weight = Math.abs(evidence) >= 60 ? .6 : Math.abs(evidence) >= 25 ? .3 : 0;
    const relation = score.relations[target] ??= { estimated: 0, total: 0 };
    relation.estimated += Math.sign(evidence) * weight * indirect * count;
    relation.total += indirect * count;
  }
}

export function publicPlay(battle: Battle, play: Play) {
  const state = battle.identityEvidence;
  if (!state || play.sourceId !== battle.activeId ||
      battle.frames.some(f => f.kind === 'event' && f.event.type === 'force-attack' && f.event.actorId === play.sourceId)) return;
  const id = play.card.definitionId;
  const action = cards.get(id);
  if (action) for (const target of play.targetIds) observe(state, play.sourceId, target, action);
  if ((id === 'standard-nanman' || id === 'standard-wanjian') && play.targetIds.includes(state.lord) &&
      battle.seats.find(s => s.id === state.lord)?.hp === 1) observe(state, play.sourceId, state.lord, 'riskyMass');
}

export function tendency(state: PublicEvidence, playerId: string) {
  const score = state.players[playerId];
  if (!score) return 0;
  let estimated = 0, confirmed = 0;
  for (const [id, relation] of Object.entries(score.relations)) {
    // A public reveal replaces the old estimate. A revealed spy cancels it entirely.
    if (Object.hasOwn(state.revealed, id)) confirmed += clamp(state.revealed[id] * relation.total, 40);
    else estimated += relation.estimated;
  }
  const total = clamp(score.direct + clamp(estimated, 40) + confirmed, 100);
  return Math.sign(total) * Math.round(Math.abs(total)) || 0;
}
