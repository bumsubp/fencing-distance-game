import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scaleBody } from '../app/src/body.js';

test('scaleBody(175) equals reference body', () => {
  assert.deepEqual(scaleBody(175), {
    height: 175, thigh: 45, shin: 44, ankleH: 8, torso: 52, neckHead: 17,
    upper: 30, fore: 26, shoulderDrop: 5, footLen: 0.15 * 175,
  });
});

test('scaleBody(121).thigh is about 31.11', () => {
  assert.ok(Math.abs(scaleBody(121).thigh - 31.11) <= 0.01);
});

test('segments are proportional', () => {
  const b = scaleBody(121);
  assert.ok(Math.abs(b.shin / b.thigh - 44 / 45) < 1e-12);
});
