import type { GameRules } from '../../packages/protocol/index.ts';

const rules: GameRules = {
  create: () => 0,
  apply(state, _playerId, action) {
    if (typeof state !== 'number' || action !== 'hello') throw new Error('无效的问候操作');
    return { state: state + 1 };
  },
  view: state => state,
};
export default rules;
