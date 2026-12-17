import test from 'node:test';
import assert from 'node:assert/strict';
import { arrangeOpponents } from '../plugins/three-kingdoms-duel/seat-layout.ts';

test('各玩家视角下两侧最多各一人，其余玩家按座次排列在北侧', () => {
  for (let count = 2; count <= 8; count++) {
    const seats = Array.from({ length: count }, (_, id) => ({ id: String(id) }));
    for (let viewer = 0; viewer < count; viewer++) {
      const placement = arrangeOpponents(seats, String(viewer));
      assert.ok(placement.west.length <= 1 && placement.east.length <= 1);
      const ordered = [...placement.west, ...placement.north, ...placement.east].map(seat => seat.id);
      assert.deepEqual(ordered, Array.from({ length: count - 1 }, (_, offset) => String((viewer + offset + 1) % count)));
      if (count >= 4) { assert.equal(placement.west.length, 1); assert.equal(placement.east.length, 1); }
      assert.equal(placement.north.length, count - 1 - placement.west.length - placement.east.length);
    }
  }
});
