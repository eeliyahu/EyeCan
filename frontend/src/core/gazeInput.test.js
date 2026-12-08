import assert from 'node:assert/strict';
import test from 'node:test';
import { GazeSmoother, preferCurrentTarget } from './gazeInput.js';

test('gaze smoothing reduces a noisy coordinate step', () => {
  const smoother = new GazeSmoother(0.55);
  smoother.update({ tracking: true, x: 0.5, y: 0.5, timestamp: 1 });
  const filtered = smoother.update({
    tracking: true,
    x: 0.52,
    y: 0.5,
    timestamp: 2,
  });

  assert.equal(filtered.x, 0.511);
  assert.ok(Math.abs(filtered.x - 0.5) < Math.abs(0.52 - 0.5));
});

test('tracking loss emits no coordinate and resets the smoothing history', () => {
  const smoother = new GazeSmoother();
  smoother.update({ tracking: true, x: 0.4, y: 0.6, timestamp: 1 });

  assert.equal(smoother.update({ tracking: false, x: null, y: null, timestamp: 2 }), null);
  assert.deepEqual(
    smoother.update({ tracking: true, x: 0.8, y: 0.2, timestamp: 3 }),
    { x: 0.8, y: 0.2, timestamp: 3 },
  );
});

test('invalid normalized gaze is rejected without clamping', () => {
  const smoother = new GazeSmoother();

  assert.equal(
    smoother.update({ tracking: true, x: 1.01, y: 0.5, timestamp: 1 }),
    null,
  );
});

test('target hysteresis retains the current target near its edge only', () => {
  const current = {
    getBoundingClientRect: () => ({ left: 100, right: 200, top: 100, bottom: 200 }),
  };
  const candidate = {};

  assert.equal(preferCurrentTarget(current, candidate, 215, 150), current);
  assert.equal(preferCurrentTarget(current, candidate, 220, 150), candidate);
});
