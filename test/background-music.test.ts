import assert from 'node:assert/strict';
import test from 'node:test';
import { createBackgroundMusic } from '../plugins/three-kingdoms-duel/background-music.ts';

test('music starts once per match, stops afterwards, and retries blocked autoplay on interaction', async () => {
  const gestures = new EventTarget();
  let plays = 0, pauses = 0, block = true;
  const audio = {
    loop: false, src: '', currentTime: 7,
    play() { plays++; return block ? Promise.reject(new DOMException('blocked', 'NotAllowedError')) : Promise.resolve(); },
    pause() { pauses++; }, removeAttribute() {}, load() {},
  };
  const music = createBackgroundMusic(audio as unknown as HTMLAudioElement, gestures as unknown as Document);
  music.update(true, '/music.mp3');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(plays, 1);
  assert.equal(audio.loop, true);
  block = false;
  gestures.dispatchEvent(new Event('pointerdown'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(plays, 2);
  music.update(true, '/music.mp3');
  assert.equal(plays, 2);
  music.update(false, '/music.mp3');
  assert.equal(pauses, 1);
  assert.equal(audio.currentTime, 0);
  music.update(true, '/music.mp3');
  assert.equal(plays, 3);
  music.dispose();
  assert.equal(pauses, 2);
});
