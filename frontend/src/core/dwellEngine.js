export class DwellEngine {
  constructor({
    resolveTarget,
    isAllowed,
    getDuration,
    onProgress,
    onActivate,
    now = () => performance.now(),
    requestFrame = (callback) => requestAnimationFrame(callback),
    cancelFrame = (frame) => cancelAnimationFrame(frame),
  }) {
    this.resolveTarget = resolveTarget;
    this.isAllowed = isAllowed;
    this.getDuration = getDuration;
    this.onProgress = onProgress;
    this.onActivate = onActivate;
    this.now = now;
    this.requestFrame = requestFrame;
    this.cancelFrame = cancelFrame;
    this.target = null;
    this.locked = null;
    this.startedAt = 0;
    this.frame = null;
    this.lastProgressBucket = -1;
  }

  update(x, y) {
    const hit = Number.isFinite(x) && Number.isFinite(y)
      ? this.resolveTarget(x, y)
      : null;

    if (hit?.id !== this.locked) this.locked = null;
    const next = hit && this.isAllowed(hit) && hit.id !== this.locked ? hit : null;
    if (next?.id === this.target?.id) return;

    this.cancel();
    if (!next) return;

    this.target = next;
    this.startedAt = this.now();
    this.target.element?.classList.add('tracking');
    this._report(0, this.getDuration(next));
    this._tick(this.startedAt);
  }

  cancel() {
    if (this.frame !== null) this.cancelFrame(this.frame);
    this.target?.element?.classList.remove('tracking');
    this.target = null;
    this.frame = null;
    this.lastProgressBucket = -1;
    this.onProgress(null);
  }

  _report(progress, duration) {
    const bucket = Math.floor(progress * 20);
    if (bucket === this.lastProgressBucket && progress < 1) return;
    this.lastProgressBucket = bucket;
    this.onProgress({
      targetId: this.target.id,
      percent: progress * 100,
      remaining: Math.max(0, Math.ceil((duration - (this.now() - this.startedAt)) / 100) / 10),
    });
  }

  _tick(now) {
    if (!this.target || !this.isAllowed(this.target)) {
      this.cancel();
      return;
    }

    const target = this.target;
    const duration = this.getDuration(target);
    const elapsed = now - this.startedAt;
    const progress = Math.min(1, elapsed / duration);
    this._report(progress, duration);

    if (progress >= 1) {
      this.cancel();
      this.locked = target.id;
      this.onActivate(target.id);
      return;
    }

    this.frame = this.requestFrame((nextTime) => this._tick(nextTime));
  }
}
