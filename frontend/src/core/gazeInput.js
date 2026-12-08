// One Euro filter: strong smoothing while the eyes rest, little lag when they move.
// A 5-sample median in front of it removes jumps from the webcam and flicks of the eye.
const TWO_PI = 2 * Math.PI;

function lowPass(previous, value, cutoff, dt) {
  const alpha = 1 / (1 + 1 / (TWO_PI * cutoff * dt));
  return previous + alpha * (value - previous);
}

function median(values) {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
}

export class GazeSmoother {
  constructor({ minCutoff = 0.45, beta = 2.2, speedCutoff = 1 } = {}) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.speedCutoff = speedCutoff;
    this.reset();
  }

  update(sample) {
    if (
      sample?.tracking !== true ||
      !Number.isFinite(sample.x) ||
      !Number.isFinite(sample.y) ||
      !Number.isFinite(sample.timestamp) ||
      sample.x < 0 ||
      sample.x > 1 ||
      sample.y < 0 ||
      sample.y > 1
    ) {
      this.reset();
      return null;
    }

    this.window.push(sample);
    if (this.window.length > 5) this.window.shift();
    const raw = this.window.length >= 3
      ? { x: median(this.window.map((s) => s.x)), y: median(this.window.map((s) => s.y)) }
      : { x: sample.x, y: sample.y };

    if (!this.point) {
      this.point = raw;
    } else {
      const dt = Math.min(0.2, Math.max(0.01, (sample.timestamp - this.time) / 1000));
      this.speed = {
        x: lowPass(this.speed.x, (raw.x - this.point.x) / dt, this.speedCutoff, dt),
        y: lowPass(this.speed.y, (raw.y - this.point.y) / dt, this.speedCutoff, dt),
      };
      const cutoff = this.minCutoff + this.beta * Math.hypot(this.speed.x, this.speed.y);
      this.point = {
        x: lowPass(this.point.x, raw.x, cutoff, dt),
        y: lowPass(this.point.y, raw.y, cutoff, dt),
      };
    }
    this.time = sample.timestamp;
    return { ...this.point, timestamp: sample.timestamp };
  }

  reset() {
    this.point = null;
    this.speed = { x: 0, y: 0 };
    this.window = [];
    this.time = 0;
  }
}

export function preferCurrentTarget(current, candidate, x, y, margin = 18) {
  if (!current || current === candidate) return candidate;
  const bounds = current.getBoundingClientRect();
  const staysInside =
    x >= bounds.left - margin &&
    x <= bounds.right + margin &&
    y >= bounds.top - margin &&
    y <= bounds.bottom + margin;
  return staysInside ? current : candidate;
}

// The screen is treated as a few large zones instead of single pixels: a gaze that falls
// just beside a button belongs to it. Farther than `radius` selects nothing.
export function nearestTarget(elements, x, y, radius) {
  let best = null;
  let bestDistance = radius;
  for (const element of elements) {
    const box = element.getBoundingClientRect();
    const distance = Math.hypot(
      Math.max(box.left - x, 0, x - box.right),
      Math.max(box.top - y, 0, y - box.bottom),
    );
    if (distance <= bestDistance) {
      best = element;
      bestDistance = distance;
    }
  }
  return best;
}
