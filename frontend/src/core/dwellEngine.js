export class DwellEngine {
  constructor({
    resolveTarget,
    isAllowed,
    getDuration,
    onProgress,
    onActivate,
    grace = 0,
    cooldown = 0,
    now = () => performance.now(),
    requestFrame = (callback) => requestAnimationFrame(callback),
    cancelFrame = (frame) => cancelAnimationFrame(frame),
  }) {
    this.resolveTarget = resolveTarget;
    this.isAllowed = isAllowed;
    this.getDuration = getDuration;
    this.onProgress = onProgress;
    this.onActivate = onActivate;
    // A glance away (or a blink) shorter than `grace` pauses the timer instead of resetting it.
    this.grace = grace;
    // No new dwell starts right after a selection, to prevent accidental double choices.
    this.cooldown = cooldown;
    this.now = now;
    this.requestFrame = requestFrame;
    this.cancelFrame = cancelFrame;
    this.target = null;
    this.locked = null;
    this.lockedAwaySince = null;
    this.awaySince = null;
    this.readyAt = 0;
    this.startedAt = 0;
    this.frame = null;
    this.lastProgressBucket = -1;
  }

  update(x, y) {
    const hit = Number.isFinite(x) && Number.isFinite(y)
      ? this.resolveTarget(x, y)
      : null;
    const time = this.now();

    if (this.locked !== null) {
      if (hit?.id !== this.locked) this.lockedAwaySince ??= time;
      if (this.lockedAwaySince !== null && time - this.lockedAwaySince >= this.grace) {
        this.locked = null;
      } else if (hit?.id === this.locked) {
        this.lockedAwaySince = null;
      }
    }

    const next = hit && this.isAllowed(hit) && hit.id !== this.locked && time >= this.readyAt
      ? hit
      : null;

    if (next?.id === this.target?.id) {
      if (this.awaySince !== null) {
        this.startedAt += time - this.awaySince;
        this.awaySince = null;
      }
      return;
    }

    if (this.target && this.grace > 0) {
      this.awaySince ??= time;
      if (time - this.awaySince < this.grace) return;
    }

    this.cancel();
    if (!next) return;

    this.target = next;
    this.startedAt = time;
    this.target.element?.classList.add('tracking');
    this._report(0, this.getDuration(next));
    this._tick(this.startedAt);
  }

  // After a click the pointer still rests on the button; do not select it again by dwell.
  lock(id) {
    this.cancel();
    this.locked = id;
    this.lockedAwaySince = null;
  }

  cancel() {
    if (this.frame !== null) this.cancelFrame(this.frame);
    this.target?.element?.classList.remove('tracking');
    this.target = null;
    this.frame = null;
    this.awaySince = null;
    this.lastProgressBucket = -1;
    this.onProgress(null);
  }

  _report(progress, duration) {
    const bucket = Math.floor(progress * 40);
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

    if (this.awaySince !== null) {
      if (now - this.awaySince >= this.grace) {
        this.cancel();
        return;
      }
      this.frame = this.requestFrame((nextTime) => this._tick(nextTime));
      return;
    }

    const target = this.target;
    const duration = this.getDuration(target);
    const elapsed = now - this.startedAt;
    const progress = Math.max(0, Math.min(1, elapsed / duration));
    this._report(progress, duration);

    if (progress >= 1) {
      this.cancel();
      this.locked = target.id;
      this.lockedAwaySince = null;
      this.readyAt = this.now() + (typeof this.cooldown === 'function' ? this.cooldown(target) : this.cooldown);
      this.onActivate(target.id);
      return;
    }

    this.frame = this.requestFrame((nextTime) => this._tick(nextTime));
  }
}
