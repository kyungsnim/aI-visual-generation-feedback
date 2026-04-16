/**
 * Timeline — manages playback state, current time, and frame callbacks.
 */

export class Timeline {
  constructor({ duration = 30, fps = 30, onFrame = () => {} } = {}) {
    this.duration = duration;
    this.fps = fps;
    this.onFrame = onFrame;

    this.currentTime = 0;
    this.playing = false;
    this.speed = 1.0;
    this._rafId = null;
    this._lastTimestamp = null;
  }

  play() {
    if (this.playing) return;
    this.playing = true;
    this._lastTimestamp = performance.now();
    this._tick();
  }

  pause() {
    this.playing = false;
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
  }

  togglePlay() {
    this.playing ? this.pause() : this.play();
  }

  seek(time) {
    this.currentTime = Math.max(0, Math.min(time, this.duration));
    this.onFrame(this.currentTime);
  }

  setSpeed(speed) {
    this.speed = speed;
  }

  setDuration(d) {
    this.duration = d;
  }

  _tick() {
    if (!this.playing) return;

    this._rafId = requestAnimationFrame((timestamp) => {
      const rawDelta = (timestamp - this._lastTimestamp) / 1000;
      const delta = Math.min(rawDelta, 0.1); // 최대 100ms — 초기 로드 시 시간 점프 방지
      this._lastTimestamp = timestamp;

      this.currentTime += delta * this.speed;

      if (this.currentTime >= this.duration) {
        this.currentTime = this.duration;
        try { this.onFrame(this.currentTime); } catch (e) { console.error('[Timeline] render error at end:', e); }
        this.pause();
        if (this.onEnd) this.onEnd();
        return;
      }

      try {
        this.onFrame(this.currentTime);
      } catch (e) {
        console.error('[Timeline] render error:', e);
      }
      this._tick();
    });
  }

  destroy() {
    this.pause();
  }
}
