/**
 * Web Audio output: recorded cello for the scale (see cello.ts; a synthesized bowed tone
 * stands in until the samples have loaded, or if they can't be), a woodblock-style
 * metronome click, an optional tonic drone, and a little room reverb so long loops are
 * pleasant to practise against.
 *
 * iPhone notes (Chrome on iOS is WebKit): the AudioContext must be created or resumed
 * from a user gesture, so `unlock()` is called from the Play button's click handler. Web
 * Audio is muted by the silent switch unless the page's audio session is "playback", so
 * we set `navigator.audioSession.type` where it exists, and otherwise play a silent
 * looping <audio> element, which puts the page in the playback category.
 */
import { frequencyOf } from '../music/pitch';
import { CelloSamples, SampleVoice } from './cello';

type AudioSessionNav = Navigator & { audioSession?: { type: string } };

/** A short silent WAV, looped to keep iOS in the playback audio category. */
function silentWavUrl(): string {
  const rate = 8000;
  const samples = rate / 2;
  const buf = new ArrayBuffer(44 + samples * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + samples * 2, true);
  str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, samples * 2, true);
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noteBus!: GainNode;
  private clickBus!: GainNode;
  private wave!: PeriodicWave;
  private silentAudio: HTMLAudioElement | null = null;
  private drone: { stop: (t: number) => void } | null = null;
  private stateListeners = new Set<(state: string) => void>();
  private readonly cello = new CelloSamples();

  constructor() {
    // Download the samples soon after the page loads, so the first Play doesn't wait.
    if (typeof window !== 'undefined') setTimeout(() => this.cello.prefetch(), 800);
  }

  get context(): AudioContext | null {
    return this.ctx;
  }

  /** Create or resume the context. Call from a user gesture. */
  async unlock(): Promise<AudioContext> {
    const nav = navigator as AudioSessionNav;
    if (nav.audioSession) {
      try {
        nav.audioSession.type = 'playback';
      } catch {
        // Older WebKit: fall back to the <audio> element below.
      }
    } else if (!this.silentAudio) {
      const a = new Audio(silentWavUrl());
      a.loop = true;
      a.setAttribute('playsinline', '');
      this.silentAudio = a;
    }
    this.silentAudio?.play().catch(() => {});

    if (!this.ctx) this.build();
    const ctx = this.ctx!;
    if (ctx.state !== 'running') {
      try {
        await ctx.resume();
      } catch {
        // Reported through the state listeners.
      }
    }
    // Usually already downloaded; on a slow connection play the synth rather than wait long.
    if (!this.cello.ready) await Promise.race([this.cello.load(ctx), wait(5000)]);
    return ctx;
  }

  /** Let the device sleep audio again (on stop). */
  relax(): void {
    this.silentAudio?.pause();
  }

  onStateChange(fn: (state: string) => void): () => void {
    this.stateListeners.add(fn);
    return () => this.stateListeners.delete(fn);
  }

  /** Output latency, so visual highlighting lines up with what is heard. */
  get latency(): number {
    const c = this.ctx;
    if (!c) return 0;
    return (c.outputLatency || 0) + (c.baseLatency || 0);
  }

  /** Play one note of the scale from `time` for `duration` seconds. */
  playNote(midi: number, time: number, duration: number, level = 1): void {
    const ctx = this.ctx!;
    const picked = this.cello.pick(midi);
    if (picked) {
      const { sample, rate } = picked;
      // Short notes at fast tempos start a little into the bow stroke so they speak on the beat.
      const skip = Math.min(sample.attack * 0.6, 0.1) * clamp((0.9 - duration) / 0.6, 0, 1);
      const gain = 1.8 * level * registerLevel(midi);
      const v = new SampleVoice(ctx, sample, rate, time, this.noteBus, gain, skip);
      const end = time + Math.max(duration, 0.06);
      v.extend(end);
      v.release(end, 0.22);
      return;
    }
    const f = frequencyOf(midi);
    const env = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.6;
    // Brighter at the start of the bow stroke, then settling.
    const cutoff = Math.min(7000, f * 9);
    filter.frequency.setValueAtTime(cutoff * 1.4, time);
    filter.frequency.exponentialRampToValueAtTime(cutoff, time + 0.18);

    const peak = 0.32 * level * registerLevel(midi);
    const attack = 0.045;
    const release = 0.14;
    const end = time + Math.max(duration, attack + 0.05);
    env.gain.setValueAtTime(0, time);
    env.gain.linearRampToValueAtTime(peak, time + attack);
    env.gain.setTargetAtTime(peak * 0.78, time + attack, 0.12);
    env.gain.setValueAtTime(peak * 0.78, end);
    env.gain.setTargetAtTime(0, end, release / 3);

    filter.connect(env).connect(this.noteBus);
    // Two slightly detuned voices for warmth (±3 cents), kept symmetric so pitch is exact.
    for (const detune of [-3, 3]) {
      const osc = ctx.createOscillator();
      osc.setPeriodicWave(this.wave);
      osc.frequency.value = f;
      osc.detune.value = detune;
      osc.connect(filter);
      osc.start(time);
      osc.stop(end + release * 2);
    }
  }

  /** A short woodblock-style click; accented clicks are higher and louder. */
  click(time: number, accent: boolean): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = 'triangle';
    const f = accent ? 1760 : 1320;
    osc.frequency.setValueAtTime(f, time);
    osc.frequency.exponentialRampToValueAtTime(f * 0.6, time + 0.03);
    env.gain.setValueAtTime(0, time);
    env.gain.linearRampToValueAtTime(accent ? 0.7 : 0.45, time + 0.002);
    env.gain.exponentialRampToValueAtTime(0.001, time + 0.05);
    osc.connect(env).connect(this.clickBus);
    osc.start(time);
    osc.stop(time + 0.06);
  }

  /** Sustain the tonic (an octave below the scale's lowest note where possible). */
  startDrone(midi: number): void {
    this.stopDrone();
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const picked = this.cello.pick(midi);
    if (picked) {
      const { sample, rate } = picked;
      const bus = ctx.createGain();
      bus.gain.setValueAtTime(0, t);
      bus.gain.linearRampToValueAtTime(0.6, t + 0.6);
      bus.connect(this.noteBus);
      // Two copies half a cycle apart, so the recording's own bow swells even out instead of
      // pulsing every few seconds. Both start past the attack, as the drone fades in anyway.
      const cycle = sample.joinOut - sample.joinIn;
      const voices = [0, cycle / 2].map(
        (d) => new SampleVoice(ctx, sample, rate, t, bus, Math.SQRT1_2, sample.joinIn + d),
      );
      const extend = () => voices.forEach((v) => v.extend(ctx.currentTime + 3));
      extend();
      const timer = setInterval(extend, 1000);
      this.drone = {
        stop: (at) => {
          clearInterval(timer);
          voices.forEach((v) => v.release(at, 0.45));
          setTimeout(() => bus.disconnect(), 2000);
        },
      };
      return;
    }
    const env = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = Math.min(2500, frequencyOf(midi) * 6);
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(0.11, t + 0.6);
    filter.connect(env).connect(this.noteBus);
    const oscs = [-2, 2].map((detune) => {
      const o = ctx.createOscillator();
      o.setPeriodicWave(this.wave);
      o.frequency.value = frequencyOf(midi);
      o.detune.value = detune;
      o.connect(filter);
      o.start(t);
      return o;
    });
    this.drone = {
      stop: (at) => {
        env.gain.cancelScheduledValues(at);
        env.gain.setValueAtTime(env.gain.value, at);
        env.gain.setTargetAtTime(0, at, 0.15);
        for (const o of oscs) o.stop(at + 1);
      },
    };
  }

  stopDrone(): void {
    if (this.drone && this.ctx) this.drone.stop(this.ctx.currentTime);
    this.drone = null;
  }

  /** Fade out everything already scheduled (used on Stop). */
  silence(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    this.stopDrone();
    const t = ctx.currentTime;
    // Swap in fresh buses so scheduled notes and clicks fall silent; the old ones fade out.
    for (const bus of [this.noteBus, this.clickBus]) {
      bus.gain.cancelScheduledValues(t);
      bus.gain.setValueAtTime(bus.gain.value, t);
      bus.gain.linearRampToValueAtTime(0, t + 0.05);
      setTimeout(() => bus.disconnect(), 200);
    }
    this.makeBuses();
  }

  private build(): void {
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    this.ctx = ctx;
    ctx.addEventListener('statechange', () => {
      for (const fn of this.stateListeners) fn(ctx.state);
    });

    // Soft harmonic spectrum, a little stronger in the low partials, like a bowed string heard from a distance.
    const N = 24;
    const real = new Float32Array(N + 1);
    const imag = new Float32Array(N + 1);
    for (let n = 1; n <= N; n++) imag[n] = (1 / Math.pow(n, 1.35)) * (n === 2 ? 0.9 : n % 2 ? 1 : 0.75);
    this.wave = ctx.createPeriodicWave(real, imag);

    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.knee.value = 6;
    limiter.ratio.value = 8;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.2;
    this.master = ctx.createGain();
    this.master.gain.value = 0.9;
    this.master.connect(limiter).connect(ctx.destination);

    this.reverb = ctx.createConvolver();
    this.reverb.buffer = roomImpulse(ctx, 1.6);
    const wet = ctx.createGain();
    wet.gain.value = 0.22;
    this.reverb.connect(wet).connect(this.master);
    this.makeBuses();
  }

  private reverb!: ConvolverNode;

  private makeBuses(): void {
    const ctx = this.ctx!;
    this.noteBus = ctx.createGain();
    this.noteBus.connect(this.master);
    this.noteBus.connect(this.reverb);
    this.clickBus = ctx.createGain();
    this.clickBus.connect(this.master);
  }
}

/** Low notes need more level to be heard on a phone speaker, high ones a little less. */
function registerLevel(midi: number): number {
  return midi < 48 ? 1.25 : midi > 76 ? 0.8 : 1;
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

function wait(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** A generated stereo impulse response: decaying noise with the highs fading faster. */
function roomImpulse(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const rate = ctx.sampleRate;
  const len = Math.floor(rate * seconds);
  const buf = ctx.createBuffer(2, len, rate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / len;
      const white = Math.random() * 2 - 1;
      // One-pole low-pass whose cutoff falls over time.
      const k = 0.65 - 0.5 * t;
      lp += k * (white - lp);
      d[i] = lp * Math.pow(1 - t, 2.2) * (i < rate * 0.01 ? i / (rate * 0.01) : 1);
    }
  }
  return buf;
}
