/**
 * Monophonic pitch detection tuned for the cello, using the McLeod Pitch Method
 * (normalised square difference function, NSDF).
 *
 * Why this method: the cello's low notes (open C is 65 Hz) often reach a phone
 * microphone with a weak fundamental and strong overtones. Spectral peak pickers then
 * report the second or third harmonic (an octave or a twelfth too high). The NSDF
 * looks at the waveform's period instead, which is still the fundamental's period
 * even when the fundamental itself is quiet, and the McLeod peak rule (take the first
 * peak that is nearly as high as the best one) avoids the opposite error of choosing
 * a multiple of the period (an octave too low).
 *
 * As a further guard, the caller can pass the pitches it expects (the note being
 * played and the next one in the scale). If the chosen period is about an octave away
 * from every expected pitch but another strong NSDF peak sits on an expected pitch,
 * that peak wins. This only resolves octave ambiguity: intonation within a note is
 * always measured from the peak itself, so a sharp or flat note is reported as such.
 */
import { fft } from './fft';

export interface PitchResult {
  /** Fundamental frequency in Hz. */
  freq: number;
  /** NSDF peak height, 0..1: how periodic the signal is. Bowed notes are ~0.95+. */
  clarity: number;
  /** Root mean square level of the window. */
  rms: number;
}

export interface DetectOptions {
  /** Frequencies the caller expects, used only to break octave ambiguity. */
  expected?: readonly number[];
}

/** Lowest and highest pitches we look for: a little below open C, a little above D6. */
export const MIN_HZ = 55;
export const MAX_HZ = 1400;

/** First peak at least this fraction of the highest peak is the period (McLeod's k). */
const PEAK_THRESHOLD = 0.9;
/** An alternative peak used for octave correction must be at least this high. */
const ALT_PEAK_MIN = 0.8;
/** Below this, the window is treated as silence. */
const MIN_RMS = 0.002;

/** Window length for a sample rate: about 85 ms, at least three periods of open C. */
export function windowSizeFor(sampleRate: number): number {
  let n = 1024;
  while (n < sampleRate * 0.08) n <<= 1;
  return n;
}

function centsBetween(a: number, b: number): number {
  return 1200 * Math.log2(a / b);
}

export class PitchDetector {
  readonly size: number;
  readonly sampleRate: number;
  private readonly re: Float64Array;
  private readonly im: Float64Array;
  private readonly nsdf: Float64Array;
  private readonly minLag: number;
  private readonly maxLag: number;

  constructor(sampleRate: number, size = windowSizeFor(sampleRate)) {
    this.sampleRate = sampleRate;
    this.size = size;
    this.re = new Float64Array(size * 2);
    this.im = new Float64Array(size * 2);
    this.minLag = Math.max(2, Math.floor(sampleRate / MAX_HZ));
    this.maxLag = Math.min(Math.floor(size / 2), Math.ceil(sampleRate / MIN_HZ));
    this.nsdf = new Float64Array(this.maxLag + 2);
  }

  /** Detect the pitch of the most recent `size` samples of `input`, or null if unpitched. */
  detect(input: Float32Array | Float64Array, opts: DetectOptions = {}): PitchResult | null {
    const n = this.size;
    const offset = input.length - n;
    if (offset < 0) throw new Error(`Need at least ${n} samples`);

    // Remove DC and measure level.
    let mean = 0;
    for (let i = 0; i < n; i++) mean += input[offset + i];
    mean /= n;
    let energy = 0;
    const { re, im } = this;
    for (let i = 0; i < n; i++) {
      const v = input[offset + i] - mean;
      re[i] = v;
      energy += v * v;
    }
    const rms = Math.sqrt(energy / n);
    if (rms < MIN_RMS) return null;
    re.fill(0, n);
    im.fill(0);

    // Autocorrelation r(τ) via FFT (zero-padded to 2n so it is linear, not circular).
    fft(re, im);
    for (let i = 0; i < re.length; i++) {
      re[i] = re[i] * re[i] + im[i] * im[i];
      im[i] = 0;
    }
    fft(re, im, true);

    // NSDF n(τ) = 2 r(τ) / m(τ), with m(τ) = Σ x_j² + x_{j+τ}² over the overlap.
    const x = (i: number) => input[offset + i] - mean;
    const nsdf = this.nsdf;
    let m = 2 * energy;
    nsdf[0] = 1;
    for (let tau = 1; tau <= this.maxLag + 1; tau++) {
      const a = x(tau - 1);
      const b = x(n - tau);
      m -= a * a + b * b;
      nsdf[tau] = m > 0 ? (2 * re[tau]) / m : 0;
    }

    // Key maxima: the highest point of each positive lobe after the first negative dip.
    const peaks: Array<{ lag: number; value: number }> = [];
    let tau = 1;
    while (tau < this.maxLag && nsdf[tau] > 0) tau++;
    let best = -1;
    let bestLag = 0;
    let inLobe = false;
    for (; tau <= this.maxLag; tau++) {
      if (nsdf[tau] > 0) {
        if (!inLobe) {
          inLobe = true;
          best = -1;
        }
        if (nsdf[tau] > best) {
          best = nsdf[tau];
          bestLag = tau;
        }
      } else if (inLobe) {
        inLobe = false;
        if (bestLag >= this.minLag) peaks.push({ lag: bestLag, value: best });
      }
    }
    if (inLobe && bestLag >= this.minLag && bestLag < this.maxLag) peaks.push({ lag: bestLag, value: best });
    if (peaks.length === 0) return null;

    const top = Math.max(...peaks.map((p) => p.value));
    let chosen = peaks.find((p) => p.value >= PEAK_THRESHOLD * top)!;

    const freqOf = (p: { lag: number }) => this.sampleRate / this.refineLag(p.lag);
    let freq = freqOf(chosen);

    const expected = opts.expected?.filter((f) => f > 0) ?? [];
    if (expected.length) {
      const distance = (f: number) => Math.min(...expected.map((e) => Math.abs(centsBetween(f, e))));
      if (distance(freq) > 400) {
        let alt: { lag: number; value: number } | null = null;
        let altFreq = 0;
        for (const p of peaks) {
          if (p.value < ALT_PEAK_MIN * top || p === chosen) continue;
          const f = freqOf(p);
          if (distance(f) <= 150 && (!alt || p.value > alt.value)) {
            alt = p;
            altFreq = f;
          }
        }
        if (alt) {
          chosen = alt;
          freq = altFreq;
        }
      }
    }

    return { freq, clarity: chosen.value, rms };
  }

  /** Parabolic interpolation around an NSDF peak for a sub-sample lag. */
  private refineLag(lag: number): number {
    const y0 = this.nsdf[lag - 1];
    const y1 = this.nsdf[lag];
    const y2 = this.nsdf[lag + 1];
    const denom = y0 - 2 * y1 + y2;
    if (denom === 0) return lag;
    const shift = (0.5 * (y0 - y2)) / denom;
    return Math.abs(shift) < 1 ? lag + shift : lag;
  }
}
