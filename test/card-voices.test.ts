import assert from 'node:assert/strict';
import test from 'node:test';
import { createCardVoices } from '../plugins/three-kingdoms-duel/card-voices.ts';

test('card voices play each new event once without replaying history on reconnect', () => {
  const played: string[] = [];
  const voices = createCardVoices(voice => played.push(`${voice.definitionId}:${voice.gender}`));
  const first = { seq: 1, definitionId: 'standard-sha', gender: 'male' as const };
  const second = { seq: 2, definitionId: 'standard-shan', gender: 'female' as const };
  voices.update('match-1', [first]);
  assert.deepEqual(played, []);
  voices.update('match-1', [first, second]);
  voices.update('match-1', [first, second]);
  assert.deepEqual(played, ['standard-shan:female']);
  voices.reset();
  voices.update('match-1', [first, second]);
  voices.update('match-2', [first]);
  assert.deepEqual(played, ['standard-shan:female']);
});
