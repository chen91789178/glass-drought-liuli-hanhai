// audio.js — WebAudio synthesised chimes/wind, no audio files.
// Synthesised chimes and wind only — no audio files, no network.
//
// First-input hitch (real-GPU report, v6): creating/resuming the
// AudioContext synchronously inside the first keydown handler cost a
// single 100-117 ms frame, even after the wind-noise fill was chunked.
// So the input path now does NO audio work at all: the first gesture
// only arms a timer, and context creation, resume, noise fill and wind
// start all happen ~700 ms later, off the input frame. Browsers keep
// the document's user-activation after the gesture, so the delayed
// context is allowed to run; if it still lands suspended, a resume is
// retried asynchronously on later gestures (never inside a handler).
let ctx = null;
let initScheduled = false;
let windStarted = false;

function scheduleAudioInit() {
  if (ctx || initScheduled) return;
  initScheduled = true;
  setTimeout(initAudio, 700);
}
function initAudio() {
  initScheduled = false;
  if (!ctx) {
    try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return; }
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  startWindSource(ctx);
}
function ensureCtx() {
  // Never create a context synchronously from an event handler.
  if (!ctx) { scheduleAudioInit(); return null; }
  if (ctx.state === 'suspended') {
    const c = ctx;
    setTimeout(() => { if (c.state === 'suspended') c.resume().catch(() => {}); }, 0);
    return null;
  }
  return ctx;
}
function tone(freq, start, duration, gain = 0.12) {
  const audio = ensureCtx();
  if (!audio) return;
  // Two partials per note so chimes ring like struck glass, not a beep.
  for (const [mult, level] of [[1, 1], [2.76, 0.35], [5.4, 0.12]]) {
    const osc = audio.createOscillator();
    const amp = audio.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq * mult;
    const t = audio.currentTime + start;
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(gain * level, t + 0.015);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    osc.connect(amp).connect(audio.destination);
    osc.start(t);
    osc.stop(t + duration + 0.05);
  }
}
export function chimePickup() { tone(660, 0, 0.25); tone(880, 0.08, 0.35); tone(1320, 0.16, 0.4, 0.07); }
export function chimeDeliver() {
  tone(523.25, 0, 0.45); tone(659.25, 0.12, 0.45);
  tone(783.99, 0.24, 0.7, 0.14); tone(1046.5, 0.38, 0.9, 0.10);
}
export function chimeGate() { tone(392, 0, 0.6, 0.1); tone(587.33, 0.18, 0.8, 0.1); tone(784, 0.36, 1.0, 0.08); }

// Canyon wind: looped filtered noise with a slow breathing LFO, armed by
// the first key/pointer gesture (autoplay rules), started ~700 ms later
// off the input frame, and kept very quiet.
export function startWind() {
  if (windStarted) return;
  if (!ctx) { scheduleAudioInit(); return; }
  if (ctx.state === 'suspended') ensureCtx(); // async resume retry
}
function startWindSource(audio) {
  if (windStarted) return;
  windStarted = true;
  const len = audio.sampleRate * 3;
  const buffer = audio.createBuffer(1, len, audio.sampleRate);
  const data = buffer.getChannelData(0);
  // Fill the noise buffer in small slices between frames so no single
  // frame pays for 3 s of samples.
  let last = 0, filled = 0;
  const fillSlice = () => {
    const end = Math.min(len, filled + 8192);
    for (let i = filled; i < end; i++) {
      // Pinkish noise: integrate white noise lightly so it hisses less.
      last = last * 0.96 + (Math.random() * 2 - 1) * 0.04;
      data[i] = last * 3.2;
    }
    filled = end;
    if (filled < len) { setTimeout(fillSlice, 0); return; }
    const src = audio.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const filter = audio.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 480;
    filter.Q.value = 0.55;
    const gain = audio.createGain();
    // Fade in so the delayed start never pops.
    gain.gain.setValueAtTime(0, audio.currentTime);
    gain.gain.linearRampToValueAtTime(0.05, audio.currentTime + 1.5);
    const lfo = audio.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoGain = audio.createGain();
    lfoGain.gain.value = 190;
    lfo.connect(lfoGain).connect(filter.frequency);
    src.connect(filter).connect(gain).connect(audio.destination);
    src.start();
    lfo.start();
  };
  setTimeout(fillSlice, 0);
}
