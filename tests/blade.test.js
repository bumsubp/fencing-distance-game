import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bendTheta, bladePoints } from '../app/src/blade.js';

const deg = (r) => (r * 180) / Math.PI;
const LEN = 85;
// Chord for a 52 degree arc of length 85: 2*85*sin(26deg)/(52*pi/180)
const CHORD_52 = (2 * LEN * Math.sin((26 * Math.PI) / 180)) / ((52 * Math.PI) / 180);

function polylineLength(pts) {
  let s = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    s += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
  }
  return s;
}

test('bendTheta is 0 for a fully extended blade', () => {
  assert.equal(bendTheta(85, 85), 0);
});

test('bendTheta(chord ~82.11, 85) is about 52 degrees', () => {
  assert.ok(Math.abs(deg(bendTheta(CHORD_52, LEN)) - 52) <= 0.5);
});

test('bladePoints keeps blade length constant', () => {
  const pts = bladePoints([0, 100], [CHORD_52, 100], LEN);
  assert.equal(pts.length, 13);
  assert.ok(Math.abs(polylineLength(pts) - LEN) <= 0.5);
  // adjacent segments (pairs) are equal length, so each pair sums to 2*LEN/12
  for (let i = 0; i < pts.length - 2; i++) {
    const a = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    const b = Math.hypot(pts[i + 2][0] - pts[i + 1][0], pts[i + 2][1] - pts[i + 1][1]);
    assert.ok(Math.abs(a + b - (2 * LEN) / 12) <= 0.5);
  }
});

test('bladePoints starts at G and ends at T', () => {
  const G = [10, 120], T = [10 + CHORD_52 * 0.8, 120 + CHORD_52 * 0.6];
  const pts = bladePoints(G, T, LEN);
  assert.ok(Math.hypot(pts[0][0] - G[0], pts[0][1] - G[1]) <= 0.01);
  const e = pts[pts.length - 1];
  assert.ok(Math.hypot(e[0] - T[0], e[1] - T[1]) <= 0.01);
});

test('bent blade bows toward +y', () => {
  const pts = bladePoints([0, 100], [CHORD_52, 100], LEN);
  assert.ok(pts[6][1] > 100 + 1);
  // also when the chord is slanted
  const T = [CHORD_52 * 0.6, 100 + CHORD_52 * 0.8];
  const q = bladePoints([0, 100], T, LEN);
  assert.ok(q[6][1] > (100 + T[1]) / 2);
});

test('straight blade is a straight line', () => {
  const pts = bladePoints([0, 100], [85, 100], LEN);
  assert.ok(pts.every((p) => Math.abs(p[1] - 100) < 1e-9));
});
