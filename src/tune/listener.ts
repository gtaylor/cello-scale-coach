/**
 * Glue between raw microphone audio and the scale tracker: detects the pitch of each
 * analysis window, decides whether it is a clear note, converts it to MIDI relative
 * to the chosen reference A, and feeds the tracker. Free of browser APIs so the whole
 * path can be tested with synthetic audio.
 */
import { PitchDetector } from './pitchDetector';
import { ScaleTracker, type LiveReading, type TrackerEvent } from './tracker';

/** Frames less periodic than this are treated as noise (bow noise, room sound, speech). */
const MIN_CLARITY = 0.85;

export interface ListenResult {
  events: TrackerEvent[];
  live: LiveReading | null;
  /** Input level 0..1 for a meter. */
  level: number;
}

export class IntonationListener {
  readonly detector: PitchDetector;
  readonly tracker: ScaleTracker;
  private readonly a4: number;
  private noiseFloor = 0.003;

  constructor(targets: readonly number[], sampleRate: number, a4 = 440) {
    this.detector = new PitchDetector(sampleRate);
    this.tracker = new ScaleTracker(targets);
    this.a4 = a4;
  }

  get windowSize(): number {
    return this.detector.size;
  }

  private freqOfMidi(m: number): number {
    return this.a4 * Math.pow(2, (m - 69) / 12);
  }

  /** Analyse the latest window of samples, taken at time `t` in seconds. */
  process(samples: Float32Array, t: number): ListenResult {
    const expected = this.tracker.expectedMidis().map((m) => this.freqOfMidi(m));
    const r = this.detector.detect(samples, { expected });
    const rms = r?.rms ?? rmsOf(samples, this.detector.size);

    // Track the room's noise level slowly so a noisy room does not count as notes.
    // It falls quickly and rises slowly, and only unpitched windows count.
    if (!r || r.clarity < 0.6) {
      const target = Math.min(rms, 0.03);
      this.noiseFloor += (target - this.noiseFloor) * (target < this.noiseFloor ? 0.2 : 0.02);
    }
    const voiced = r !== null && r.clarity >= MIN_CLARITY && rms > Math.max(0.003, this.noiseFloor * 2.5);
    const midi = voiced ? 69 + 12 * Math.log2(r.freq / this.a4) : null;
    const { events, live } = this.tracker.push({ t, midi });
    return { events, live, level: Math.min(1, rms * 6) };
  }
}

function rmsOf(x: Float32Array, n: number): number {
  let s = 0;
  const start = Math.max(0, x.length - n);
  for (let i = start; i < x.length; i++) s += x[i] * x[i];
  return Math.sqrt(s / Math.max(1, x.length - start));
}
