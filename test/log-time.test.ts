import assert from 'node:assert/strict';
import test from 'node:test';
import { elapsedLabel } from '../plugins/three-kingdoms-duel/log-time.ts';

test('record gaps use elapsed server seconds and cap long delays', () => {
  const midnight = Date.UTC(2026, 0, 2);
  assert.equal(elapsedLabel(undefined, midnight), null);
  assert.equal(elapsedLabel(midnight, midnight + 1999), null);
  assert.equal(elapsedLabel(midnight - 1000, midnight + 1000), '+2s');
  assert.equal(elapsedLabel(midnight, midnight + 99000), '+99s');
  assert.equal(elapsedLabel(midnight, midnight + 100000), '99+s');
});
