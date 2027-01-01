// ============================================================================
// src/ui/audio.js — Web Audio API szintetizátor (lövés, sorozat, robbanás, füst)
// ============================================================================

export class TacticalAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  _ensureCtx() {
    if (this.muted) return null;
    try {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    return this.muted;
  }

  _noiseBurst(duration, gainVal, filterFreq, filterType = 'bandpass', startOffset = 0) {
    const ctx = this._ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime + startOffset;
    const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (sampleCount * 0.45));
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(filterFreq, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(gainVal, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
    src.stop(now + duration);
  }

  _tone(freqStart, freqEnd, duration, type = 'triangle', gainVal = 0.08, startOffset = 0) {
    const ctx = this._ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime + startOffset;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);

    gain.gain.setValueAtTime(gainVal, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  playShot(weaponId = 'M4A1', delaySec = 0) {
    const heavy = weaponId === 'M21';
    const smg = weaponId === 'MP5';
    this._noiseBurst(heavy ? 0.18 : smg ? 0.08 : 0.12, heavy ? 0.28 : 0.2, smg ? 1400 : 950, 'bandpass', delaySec);
    this._tone(heavy ? 180 : 240, 45, heavy ? 0.15 : 0.09, 'sawtooth', 0.12, delaySec);
  }

  playBurst(weaponId = 'M4A1', count = 3) {
    for (let i = 0; i < count; i++) {
      this.playShot(weaponId, i * 0.085);
    }
  }

  playExplosion() {
    this._noiseBurst(0.55, 0.38, 220, 'lowpass', 0);
    this._tone(110, 26, 0.48, 'sine', 0.25, 0);
  }

  playSmokeHiss() {
    this._noiseBurst(0.65, 0.14, 2400, 'highpass', 0);
    this._tone(420, 180, 0.14, 'triangle', 0.06, 0);
  }

  playReload() {
    this._tone(320, 520, 0.06, 'square', 0.05, 0);
    this._tone(520, 740, 0.07, 'square', 0.05, 0.1);
  }

  playStep() {
    this._noiseBurst(0.04, 0.05, 350, 'lowpass', 0);
  }

  playTurn() {
    this._tone(260, 310, 0.04, 'sine', 0.03, 0);
  }

  playOverwatchSet() {
    this._tone(440, 587, 0.06, 'triangle', 0.06, 0);
    this._tone(587, 880, 0.09, 'triangle', 0.06, 0.065);
  }

  playInterrupt(isOverwatch = false) {
    // Éles kétütemű taktikai riadójelzés a reakciólövés pillanatában
    const f1 = isOverwatch ? 780 : 920;
    const f2 = isOverwatch ? 1040 : 1240;
    this._tone(f1, f1 * 0.92, 0.07, 'square', 0.08, 0);
    this._tone(f2, f2 * 0.95, 0.11, 'square', 0.09, 0.075);
  }

  playUiClick() {
    this._tone(520, 620, 0.03, 'sine', 0.03, 0);
  }
}
