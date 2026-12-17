// Procedural Web Audio API sound effects (zero external assets).

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.enabled = false;
    this.volume = 0.35;
    this.lastPlayed = {
      explosion: 0,
      spark: 0,
      acid: 0,
    };
  }

  configure(enabled, volume) {
    this.enabled = Boolean(enabled);
    this.volume = Math.max(0, Math.min(1, Number(volume) || 0.35));
  }

  unlock() {
    if (!this.enabled || this.ctx) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    this.ctx = new AudioCtx();
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  play(type, intensity = 0.5) {
    if (!this.enabled) return;
    if (!this.ctx) this.unlock();
    if (!this.ctx || this.ctx.state !== 'running') return;

    const nowMs = performance.now();
    const cooldown = type === 'explosion' ? 95 : type === 'spark' ? 75 : 140;
    if (nowMs - (this.lastPlayed[type] || 0) < cooldown) return;
    this.lastPlayed[type] = nowMs;

    const now = this.ctx.currentTime;
    const gainVal = Math.max(0.01, Math.min(0.4, this.volume * intensity * 0.35));

    if (type === 'explosion') {
      const dur = 0.28;
      const bufSize = Math.floor(this.ctx.sampleRate * dur);
      const buf = this.ctx.createBuffer(1, bufSize, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < bufSize; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufSize * 0.28));
      }
      const src = this.ctx.createBufferSource();
      src.buffer = buf;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(420, now);
      filter.frequency.exponentialRampToValueAtTime(65, now + dur);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(gainVal * 1.3, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

      src.connect(filter).connect(gain).connect(this.ctx.destination);
      src.start(now);
      return;
    }

    if (type === 'spark') {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(900 + Math.random() * 700, now);
      osc.frequency.exponentialRampToValueAtTime(280, now + 0.045);
      gain.gain.setValueAtTime(gainVal * 0.35, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
      osc.connect(gain).connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.05);
      return;
    }

    if (type === 'acid') {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1600 + Math.random() * 900, now);
      gain.gain.setValueAtTime(gainVal * 0.22, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
      osc.connect(gain).connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.06);
    }
  }
}
