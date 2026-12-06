import assert from 'node:assert/strict';
import test from 'node:test';
import { createAudioSettings } from '../plugins/three-kingdoms-duel/audio-settings.ts';

test('audio levels are independent, saved locally, and tolerate unavailable storage', () => {
  const store = new Map<string, string>();
  const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); } };
  let last = { bgm: 100, effects: 100 };
  const settings = createAudioSettings(storage, value => { last = value; });
  settings.set('bgm', 24);
  settings.set('effects', 0);
  assert.deepEqual(last, { bgm: 24, effects: 0 });
  assert.deepEqual(createAudioSettings(storage, () => {}).get(), last);
  settings.set('bgm', 120);
  settings.set('effects', Number.NaN);
  assert.deepEqual(settings.get(), { bgm: 100, effects: 0 });
  const unavailable = createAudioSettings({ getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } }, value => { last = value; });
  unavailable.set('bgm', 35);
  assert.deepEqual(last, { bgm: 35, effects: 100 });
});
