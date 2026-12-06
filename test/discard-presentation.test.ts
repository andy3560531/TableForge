import assert from 'node:assert/strict';
import test from 'node:test';
import { createDiscardPresentation } from '../plugins/three-kingdoms-duel/discard-presentation.ts';
import type { PublicCard } from '../plugins/three-kingdoms-duel/model.ts';

test('discard pile retains its visible face until all arriving card animations finish', () => {
  const card = (id: string): PublicCard => ({ id, label: id, definitionId: id, description: '', category: 'attack' });
  const old = card('old'), next = card('next'), newer = card('newer');
  const pile = createDiscardPresentation();
  assert.equal(pile.update(old, 0), old);
  assert.equal(pile.update(next, 1), old);
  assert.equal(pile.update(newer, 1), old);
  assert.deepEqual(pile.finish(), { visible: old, settled: false });
  assert.equal(pile.update(newer, 0), old);
  assert.deepEqual(pile.finish(), { visible: newer, settled: true });
  assert.equal(pile.update(null, 0), null);
  pile.reset();
  assert.equal(pile.update(next, 1), null);
  assert.deepEqual(pile.finish(), { visible: next, settled: true });
});
