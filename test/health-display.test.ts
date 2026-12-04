import assert from 'node:assert/strict';
import test from 'node:test';
import { healthImage } from '../plugins/three-kingdoms-duel/health-display.ts';

test('health image uses noname thresholds', () => {
 assert.equal(healthImage(4,4),'h1.png'); assert.equal(healthImage(3,4),'h1.png'); assert.equal(healthImage(2,4),'h2.png'); assert.equal(healthImage(1,4),'h3.png'); assert.equal(healthImage(1,1),'h1.png'); assert.equal(healthImage(2,5),'h2.png');
});
