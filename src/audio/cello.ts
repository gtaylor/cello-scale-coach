/**
 * Recorded solo cello voice for the accompaniment and drone.
 *
 * The samples are single bowed notes played without vibrato, from the University of Iowa
 * Electronic Music Studios' cello recordings (free to use for any project), one for each
 * semitone from open C (C2) to A5; the top few notes of four-octave scales are A5 retuned.
 * `scripts/build-cello-samples.py` picks the steadiest take for each note, trims and levels
 * it, and measures the pitch actually played, which `manifest.json` records so every note
 * is retuned to exact equal temperament here.
 *
 * The recordings are 1.5 to 3 seconds long. A longer note (slow tempos, the held final
 * tonic, the drone) carries on by crossfading back into the steady part of the bow stroke.
 * The build script picks where that copy starts so its waveform lines up with the outgoing
 * one, since two copies of a steady note crossfaded at a random offset can partly cancel.
 */

export interface SampleInfo {
  midi: number;
  file: string;
  /** Measured pitch of the recording, in cents from equal temperament at A = 440. */
  cents: number;
  /** Seconds until the bow stroke reaches its sustain level. */
  attack: number;
  /** Buffer time where a long note starts crossfading into a fresh copy... */
  joinOut: number;
  /** ...the buffer time that copy starts from... */
  joinIn: number;
  /** ...the crossfade's length in buffer seconds... */
  join: number;
  /** ...and how well the two waveforms correlate over it (0 to 1). */
  joinMatch: number;
  /** How far the first ~0.4 s of the bow stroke sits from the steady pitch, in cents. */
  attackCents: number;
}

interface Manifest {
  samples: SampleInfo[];
}

interface Loaded extends SampleInfo {
  buffer: AudioBuffer;
}

const BASE = `${import.meta.env.BASE_URL}samples/cello/`;
/** Seconds over which the attack's pitch error is corrected away (see `copy`). */
const ATTACK_FIX = 0.45;

export class CelloSamples {
  private raw: Promise<{ manifest: Manifest; data: ArrayBuffer[] }> | null = null;
  private decoded: Promise<Loaded[]> | null = null;
  private loaded: Loaded[] | null = null;

  /** Start downloading (no AudioContext needed), so the samples are ready by the first Play. */
  prefetch(): void {
    if (this.raw) return;
    this.raw = (async () => {
      const res = await fetch(`${BASE}manifest.json`);
      if (!res.ok) throw new Error(`cello manifest: ${res.status}`);
      const manifest = (await res.json()) as Manifest;
      const data = await Promise.all(
        manifest.samples.map(async (s) => {
          const r = await fetch(BASE + s.file);
          if (!r.ok) throw new Error(`${s.file}: ${r.status}`);
          return r.arrayBuffer();
        }),
      );
      return { manifest, data };
    })();
    this.raw.catch(() => {
      this.raw = null; // allow a retry on the next Play
    });
  }

  /** Decode into `ctx`. Resolves false (and the synth is used) if loading fails. */
  load(ctx: BaseAudioContext): Promise<boolean> {
    if (this.loaded) return Promise.resolve(true);
    if (!this.decoded) {
      this.prefetch();
      const raw = this.raw!;
      this.decoded = raw.then(({ manifest, data }) =>
        Promise.all(
          manifest.samples.map(async (s, i) => ({ ...s, buffer: await ctx.decodeAudioData(data[i]) })),
        ),
      );
      this.decoded.then(
        (l) => (this.loaded = l.sort((a, b) => a.midi - b.midi)),
        () => (this.decoded = null),
      );
    }
    return this.decoded.then(
      () => true,
      () => false,
    );
  }

  get ready(): boolean {
    return this.loaded !== null;
  }

  /** The sample to play `midi` from, and the playback rate that tunes it exactly. */
  pick(midi: number, a4 = 440): { sample: Loaded; rate: number } | null {
    return this.loaded?.length ? chooseSample(this.loaded, midi, a4) : null;
  }
}

/** The recording whose real pitch is nearest `midi`, and the rate that tunes it exactly. */
export function chooseSample<T extends SampleInfo>(all: readonly T[], midi: number, a4 = 440): { sample: T; rate: number } {
  const pitch = (s: T) => s.midi + s.cents / 100;
  let best = all[0];
  for (const s of all) if (Math.abs(pitch(s) - midi) < Math.abs(pitch(best) - midi)) best = s;
  const semis = midi - best.midi - best.cents / 100 + 12 * Math.log2(a4 / 440);
  return { sample: best, rate: Math.pow(2, semis / 12) };
}

export interface Voice {
  /** Begin the release at `at` (context time). */
  release(at: number, seconds: number): void;
}

/**
 * Sound `sample` into `dest` from `time` for `duration` seconds (Infinity for a drone,
 * which then needs `extend` called from a timer to keep going).
 */
export class SampleVoice implements Voice {
  private readonly out: GainNode;
  private sources: AudioBufferSourceNode[] = [];
  /** Context time at which the newest copy starts fading out. */
  private nextSwap = 0;
  private stopped = false;

  constructor(
    private readonly ctx: BaseAudioContext,
    private readonly sample: Loaded,
    private readonly rate: number,
    time: number,
    dest: AudioNode,
    private readonly level: number,
    offset = 0,
  ) {
    this.out = ctx.createGain();
    this.out.gain.setValueAtTime(0, time);
    // A short ramp hides a click when starting part-way into the bow stroke.
    this.out.gain.linearRampToValueAtTime(level, time + (offset > 0 ? 0.012 : 0.004));
    this.out.connect(dest);
    this.copy(time, offset, false);
  }

  /** Start a copy at `time` from buffer `offset`, fading in if it continues an earlier one. */
  private copy(time: number, offset: number, fadeIn: boolean): void {
    const ctx = this.ctx;
    const s = this.sample;
    const src = ctx.createBufferSource();
    src.buffer = s.buffer;
    src.playbackRate.value = this.rate;
    const g = ctx.createGain();
    const fade = s.join / this.rate;
    this.nextSwap = time + (s.joinOut - offset) / this.rate;
    if (!fadeIn && offset < 0.2 && s.attackCents) {
      // Bowed notes often start a little off the pitch they settle on. Start the rate
      // corrected for that and ramp to the steady correction, so short notes at fast
      // tempos are in tune too. The ramp uses up a little more (or less) of the buffer,
      // so the join comes that much sooner (or later) to stay on its matched waveform.
      const k = Math.pow(2, -s.attackCents / 1200);
      src.playbackRate.setValueAtTime(this.rate * k, time);
      src.playbackRate.linearRampToValueAtTime(this.rate, time + ATTACK_FIX);
      this.nextSwap -= (ATTACK_FIX * (k - 1)) / 2;
    }
    const ends = this.nextSwap + fade;
    if (fadeIn) g.gain.setValueCurveAtTime(fadeCurve(true, s.joinMatch), time, fade);
    // Fade out over the crossfade, in case a continuation follows (harmless otherwise).
    g.gain.setValueCurveAtTime(fadeCurve(false, s.joinMatch), this.nextSwap, fade);
    src.connect(g).connect(this.out);
    src.start(time, offset);
    src.stop(ends + 0.05);
    this.sources.push(src);
    src.onended = () => {
      this.sources = this.sources.filter((s) => s !== src);
      g.disconnect();
    };
  }

  /** Schedule continuation copies so the voice sounds at least until `until`. */
  extend(until: number): void {
    while (!this.stopped && this.nextSwap < until) this.copy(this.nextSwap, this.sample.joinIn, true);
  }

  release(at: number, seconds: number): void {
    this.stopped = true;
    const g = this.out.gain;
    g.cancelScheduledValues(at);
    // A note's release is scheduled ahead, when the gain is still at its start; a drone's is now.
    g.setValueAtTime(at > this.ctx.currentTime + 0.02 ? this.level : g.value, at);
    g.setTargetAtTime(0, at, seconds / 3);
    const end = at + seconds * 2;
    for (const s of this.sources) {
      try {
        s.stop(end);
      } catch {
        // Already stopped.
      }
    }
    setTimeout(() => this.out.disconnect(), (end - this.ctx.currentTime + 0.2) * 1000);
  }
}

/**
 * Crossfade curve that keeps the level steady for two copies whose waveforms correlate
 * by `match`: equal power when they are unrelated, nearer linear the better they line up.
 */
function fadeCurve(up: boolean, match: number): Float32Array {
  const n = 32;
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const th = ((i / (n - 1)) * Math.PI) / 2;
    const a = Math.cos(th);
    const b = Math.sin(th);
    const k = 1 / Math.sqrt(1 + 2 * match * a * b);
    c[i] = (up ? b : a) * k;
  }
  return c;
}
