import assert from 'node:assert/strict';
import test from 'node:test';
import { displayLogs } from '../plugins/three-kingdoms-duel/log-display.ts';

test('merged skill records omit only consecutive identical subjects and preserve other player links', () => {
  const player = (id: string, start = 0) => ({ playerId: id, start, length: 1 });
  const [merged] = displayLogs({
    log: ['甲 发动「技能」。', '甲 失去 1 点体力。', '甲 获得了 乙 的牌。', '乙 摸了 2 张牌。', '甲 摸了 1 张牌。'],
    logGroups: ['g', 'g', 'g', 'g', 'g'],
    logPlayers: [[player('a')], [player('a')], [player('a'), player('b', 6)], [player('b')], [player('a')]],
  });
  assert.equal(merged.event, '甲 发动「技能」，失去 1 点体力，获得了 乙 的牌，乙 摸了 2 张牌，甲 摸了 1 张牌。');
  assert.deepEqual(merged.players.map(ref => [merged.event.slice(ref.start, ref.start + ref.length), ref.playerId]),
    [['甲', 'a'], ['乙', 'b'], ['乙', 'b'], ['甲', 'a']]);
});

test('ungrouped records retain their names', () => {
  const result = displayLogs({ log: ['甲 发动技能。', '甲 摸牌。'], logPlayers: [[{ playerId: 'a', start: 0, length: 1 }], [{ playerId: 'a', start: 0, length: 1 }]], logGroups: ['', ''] });
  assert.deepEqual(result.map(row => row.event), ['甲 发动技能。', '甲 摸牌。']);
});
