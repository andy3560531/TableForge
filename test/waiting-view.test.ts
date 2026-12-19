import assert from 'node:assert/strict';
import test from 'node:test';
import { waitingView } from '../plugins/three-kingdoms-duel/waiting-view.ts';
import type { Battle, Choice } from '../plugins/three-kingdoms-duel/model.ts';

const seats = [{ id: 'a', nickname: '甲' }, { id: 'b', nickname: '乙' }] as Battle['seats'];
const base: Choice = { id: 'choice-1', eventId: 'event-1', playerId: 'a', kind: 'trigger', text: '秘密技能？', cardIds: ['private-card'], canPass: true };

test('waiting descriptions default to private and may explicitly reveal a public actor', () => {
  assert.deepEqual(waitingView(base, 'b', seats), { title: '等待玩家完成操作', own: false });
  assert.deepEqual(waitingView(base, 'a', seats), { title: '请完成当前操作', detail: '秘密技能？', own: true });
  const rescue = { ...base, text: '救援 乙，或放弃响应', wait: { action: '决定是否救援 乙', showPlayer: true, ownTitle: '请决定是否救援 乙' } };
  assert.deepEqual(waitingView(rescue, 'b', seats), { title: '等待 甲 决定是否救援 乙', own: false, playerId: 'a' });
  assert.equal(waitingView(rescue, 'a', seats)?.playerId, 'a');
  assert.deepEqual(waitingView({ ...base, wait: { action: '其他玩家响应' } }, 'b', seats), { title: '等待其他玩家响应', own: false });
  const hidden = { ...base, kind: 'respond' as const, wait: { action: '其他玩家响应', ownTitle: '请决定是否代为响应' } };
  assert.deepEqual(waitingView(hidden, 'b', seats), { title: '等待玩家响应', own: false, kind: 'hidden-response' });
  assert.deepEqual(waitingView(hidden, 'a', seats), { title: '请决定是否代为响应', detail: '秘密技能？', own: true, kind: 'hidden-response' });
  const publicResponse = { ...hidden, wait: { ...hidden.wait, showPlayer: true } };
  assert.deepEqual(waitingView(publicResponse, 'b', seats), { title: '等待 甲 其他玩家响应', own: false, playerId: 'a' });
  const hiddenTrigger = { ...base, wait: { action: '玩家响应', hiddenResponse: true } };
  assert.deepEqual(waitingView(hiddenTrigger, 'b', seats), { title: '等待玩家响应', own: false, kind: 'hidden-response' });
  assert.equal(waitingView(hiddenTrigger, 'a', seats)?.kind, 'hidden-response');
  assert.equal(waitingView(undefined, 'a', seats), null);
  assert.deepEqual(waitingView(undefined, 'b', seats, 'a'), { title: '等待 甲 出牌', own: false, playerId: 'a', kind: 'play' });
  assert.deepEqual(waitingView(undefined, 'a', seats, 'a'), { title: '你的出牌阶段', own: true, playerId: 'a', kind: 'play' });
  assert.deepEqual(waitingView({ ...base, wait: { action: '其他玩家响应' } }, 'b', seats, 'a'), { title: '等待其他玩家响应', own: false });
});

test('waiting prompts use the provided hero name without exposing hidden responders', () => {
  const heroName = (seat: typeof seats[number]) => seat.id === 'a' ? '张飞' : '黄盖';
  assert.equal(waitingView(undefined, 'b', seats, 'a', heroName)?.title, '等待 张飞 出牌');
  const choice = { ...base, wait: { action: '选择目标', showPlayer: true } };
  assert.equal(waitingView(choice, 'b', seats, undefined, heroName)?.title, '等待 张飞 选择目标');
});
