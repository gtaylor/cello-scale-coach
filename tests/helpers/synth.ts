/** Synthetic bowed-string-like tones for detector and tracker tests. */

export interface ToneOptions {
  /** Relative amplitude of the fundamental (a phone mic often hears little of it on low notes). */
  fundamental?: number;
  harmonics?: number;
  noise?: number;
  /** Vibrato depth in cents and rate in Hz. */
  vibratoCents?: number;
  vibratoHz?: number;
  amplitude?: number;
  seed?: number;
}

export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) / 4294967296) * 2 - 1;
  };
}

/** Write a tone of frequency `freq` into `out` starting at sample `start` for `length` samples. */
export function writeTone(out: Float32Array, start: number, length: number, freq: number, sr: number, o: ToneOptions = {}) {
  const rand = rng(o.seed ?? Math.round(freq * 1000));
  const H = o.harmonics ?? 14;
  const amps: number[] = [];
  const phases: number[] = [];
  for (let k = 1; k <= H; k++) {
    // Sawtooth-like 1/k roll-off with a body resonance bump, and a weak fundamental.
    let a = 1 / k;
    if (k === 1) a *= o.fundamental ?? 1;
    if (k === 2 || k === 3) a *= 1.4;
    amps.push(a);
    phases.push(rand() * Math.PI);
  }
  const amp = o.amplitude ?? 0.3;
  const vib = o.vibratoCents ?? 0;
  const vibHz = o.vibratoHz ?? 5.5;
  let phase = 0;
  for (let i = 0; i < length; i++) {
    const t = i / sr;
    const f = freq * Math.pow(2, (vib * Math.sin(2 * Math.PI * vibHz * t)) / 1200);
    phase += (2 * Math.PI * f) / sr;
    let v = 0;
    for (let k = 1; k <= H; k++) {
      if (k * f > sr / 2) break;
      v += amps[k - 1] * Math.sin(k * phase + phases[k - 1]);
    }
    // Short attack and release ramps.
    const env = Math.min(1, i / (0.02 * sr), (length - i) / (0.02 * sr));
    out[start + i] += amp * 0.4 * v * env + (o.noise ?? 0) * rand();
  }
}

export function tone(freq: number, sr: number, seconds: number, o: ToneOptions = {}): Float32Array {
  const out = new Float32Array(Math.round(seconds * sr));
  writeTone(out, 0, out.length, freq, sr, o);
  return out;
}
