import assert from 'node:assert/strict';
import test from 'node:test';
import { DwellEngine } from './dwellEngine.js';

function createEngine({ duration = 1000, grace = 0 } = {}) {
  let time = 0;
  let candidate = null;
  let allowed = true;
  const frames = [];
  const activations = [];
  const progress = [];
  const target = {
    id: 'target',
    element: { classList: { add() {}, remove() {} } },
  };
  const engine = new DwellEngine({
    resolveTarget: () => candidate,
    isAllowed: () => allowed,
    getDuration: () => duration,
    onProgress: (value) => progress.push(value),
    onActivate: (id) => activations.push(id),
    now: () => time,
    requestFrame: (callback) => {
      frames.push(callback);
      return frames.length;
    },
    cancelFrame: () => {},
    grace,
  });

  return {
    engine,
    target,
    frames,
    activations,
    progress,
    setTime(value) {
      time = value;
    },
    setCandidate(value) {
      candidate = value;
    },
    setAllowed(value) {
      allowed = value;
    },
  };
}

test('continuous target updates do not restart dwell progress', () => {
  const state = createEngine();
  state.setCandidate(state.target);
  state.engine.update(1, 1);
  state.setTime(500);
  state.engine.update(1, 1);
  state.frames.shift()(500);

  assert.equal(state.progress.at(-1).percent, 50);

  state.setTime(1000);
  state.frames.shift()(1000);
  assert.deepEqual(state.activations, ['target']);
});

test('a completed target stays locked until gaze leaves it', () => {
  const state = createEngine({ duration: 100 });
  state.setCandidate(state.target);
  state.engine.update(1, 1);
  state.setTime(100);
  state.frames.shift()(100);
  state.engine.update(1, 1);

  assert.deepEqual(state.activations, ['target']);

  state.setCandidate(null);
  state.engine.update(null, null);
  state.setCandidate(state.target);
  state.setTime(200);
  state.engine.update(1, 1);
  state.setTime(300);
  state.frames.shift()(300);

  assert.deepEqual(state.activations, ['target', 'target']);
});

test('a target that becomes disallowed is cancelled without activation', () => {
  const state = createEngine();
  state.setCandidate(state.target);
  state.engine.update(1, 1);
  state.setAllowed(false);
  state.setTime(1000);
  state.frames.shift()(1000);

  assert.deepEqual(state.activations, []);
  assert.equal(state.progress.at(-1), null);
});

test('a short glance away pauses the dwell instead of resetting it', () => {
  const state = createEngine({ grace: 300 });
  state.setCandidate(state.target);
  state.engine.update(1, 1);
  state.setTime(600);
  state.setCandidate(null);
  state.engine.update(null, null);
  state.setTime(800);
  state.setCandidate(state.target);
  state.engine.update(1, 1);
  state.setTime(1200);
  state.frames.at(-1)(1200);

  assert.deepEqual(state.activations, ['target']);
});
