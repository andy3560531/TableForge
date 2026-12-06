import assert from 'node:assert/strict';
import test from 'node:test';
import { createFlightTracker } from '../plugins/three-kingdoms-duel/flight-tracker.ts';
import type { CardFlight } from '../plugins/three-kingdoms-duel/model.ts';

test('flight tracker animates new plays once and skips history on initial view or reconnect', () => {
  const event = (seq: number): CardFlight => ({ seq, playerId: 'a', card: { id: String(seq), label: '杀', definitionId: 'standard-sha', description: '', category: 'attack' } });
  const tracker = createFlightTracker();
  assert.deepEqual(tracker.update([event(1)], false), []);
  assert.deepEqual(tracker.update([event(1), event(2), event(3)], true).map(flight => flight.seq), [2, 3]);
  assert.deepEqual(tracker.update([event(1), event(2), event(3)], true), []);
  assert.deepEqual(tracker.update([event(3), event(4)], false), []);
  assert.deepEqual(tracker.update([event(3), event(4)], true), []);
  tracker.reset();
  assert.deepEqual(tracker.update([event(1)], false), []);
});
