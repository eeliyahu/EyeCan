export class GazeSmoother {
  constructor(alpha = 0.55) {
    if (!Number.isFinite(alpha) || alpha <= 0 || alpha > 1) {
      throw new RangeError('alpha must be in (0, 1]');
    }
    this.alpha = alpha;
    this.point = null;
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

    if (!this.point) {
      this.point = { x: sample.x, y: sample.y };
    } else {
      this.point = {
        x: this.point.x + this.alpha * (sample.x - this.point.x),
        y: this.point.y + this.alpha * (sample.y - this.point.y),
      };
    }
    return { ...this.point, timestamp: sample.timestamp };
  }

  reset() {
    this.point = null;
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
