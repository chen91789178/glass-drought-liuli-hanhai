// 《琉璃旱海》Glass Drought — synthesized sound, no audio files.
// Wind is filtered noise that follows cart speed; bells mark collection and
// delivery. The AudioContext is created lazily, about 700 ms after the first
// input, so context startup never hitches a driving frame.

export class GameAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.windGain = null;
    this.windFilter = null;
    this.armed = false;
    this.failed = false;
  }

  // Call on every input event; only the first one schedules creation.
  arm() {
    if (this.armed || this.ctx || this.failed) return;
    this.armed = true;
    setTimeout(() => this.create(), 700);
  }

  create() {
    try {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) {
        this.failed = true;
        return;
      }
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.8;
      this.master.connect(this.ctx.destination);
      this.startWind();
      if (this.ctx.state === 'suspended') this.ctx.resume();
    } catch (err) {
      this.failed = true;
      this.ctx = null;
    }
  }

  startWind() {
    const ctx = this.ctx;
    const seconds = 3;
    const buffer = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < data.length; i++) {
      // Pinkish noise: white noise through a one-pole lowpass.
      const white = Math.random() * 2 - 1;
      last = last * 0.94 + white * 0.06;
      data[i] = last * 3.2;
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 420;
    this.windFilter.Q.value = 0.55;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0.0;
    source.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.master);
    source.start();
    // Slow fade-in so the desert arrives gently.
    const now = ctx.currentTime;
    this.windGain.gain.setValueAtTime(0.0, now);
    this.windGain.gain.linearRampToValueAtTime(0.05, now + 1.5);
  }

  // speed01: 0 parked, 1 at full sail.
  setWind(speed01) {
    if (!this.ctx || !this.windGain) return;
    const now = this.ctx.currentTime;
    const gain = 0.04 + speed01 * 0.16;
    const freq = 380 + speed01 * 640;
    this.windGain.gain.setTargetAtTime(gain, now, 0.25);
    this.windFilter.frequency.setTargetAtTime(freq, now, 0.3);
  }

  bell(baseFreq, notes, spacing = 0.14, volume = 0.22) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    notes.forEach((ratio, i) => {
      const t0 = ctx.currentTime + i * spacing;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = baseFreq * ratio;
      const overtone = ctx.createOscillator();
      overtone.type = 'sine';
      overtone.frequency.value = baseFreq * ratio * 2.76;
      const gain = ctx.createGain();
      const overGain = ctx.createGain();
      overGain.gain.value = 0.25;
      gain.gain.setValueAtTime(0, t0);
      gain.gain.linearRampToValueAtTime(volume, t0 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0008, t0 + 1.9);
      osc.connect(gain);
      overtone.connect(overGain);
      overGain.connect(gain);
      gain.connect(this.master);
      osc.start(t0);
      overtone.start(t0);
      osc.stop(t0 + 2.0);
      overtone.stop(t0 + 2.0);
    });
  }

  collect() {
    this.bell(880, [1, 1.5], 0.11, 0.18);
  }

  deliver(step) {
    // Each urn rings a higher step of the same pentatonic ladder.
    const ladder = [523.25, 587.33, 659.25, 783.99, 880.0];
    this.bell(ladder[Math.min(step, ladder.length - 1)], [1, 1.25, 1.5, 2], 0.16, 0.24);
  }

  gateOpen() {
    this.bell(392, [1, 0.75, 1.5], 0.22, 0.16);
  }

  settle() {
    this.bell(523.25, [1, 1.25, 1.5, 2, 2.5, 3], 0.2, 0.24);
  }
}
