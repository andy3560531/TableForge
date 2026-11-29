import type { GameRules, Json } from '../../packages/protocol/index.ts';

function greetings(state: Json): Json[] {
  if (!Array.isArray(state)) throw new Error('演示状态无效');
  return state;
}

const rules: GameRules = {
  create: () => [],
  apply(state, playerId, action) {
    if (action !== 'greet') throw new Error('未知的演示操作');
    const previous = greetings(state);
    return { state: previous.includes(playerId) ? previous : [...previous, playerId] };
  },
  view(state, playerId) {
    const previous = greetings(state);
    return { count: previous.length, greeted: previous.includes(playerId) };
  },
};
export default rules;
