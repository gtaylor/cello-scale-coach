/**
 * Follows a player through a scale from a stream of pitch frames, and measures how
 * many cents sharp or flat each note was.
 *
 * Runs: a run starts when the first note of the scale is heard. The tracker then
 * expects the notes in order. A note counts as played once its pitch has been stable
 * for a short time, so slides and bow changes between notes are not mistaken for
 * notes. If a note is not picked up (too short, or too far out of tune) the tracker
 * accepts the note after it and marks the skipped one as missed. Playing the first
 * note again mid-run restarts the run. The run ends when the last note (the tonic
 * again) stops or moves to another pitch; after that, the first note starts a new run.
 *
 * Each note's deviation is the median of its frames after the attack, which ignores
 * the slide into the note and averages out vibrato.
 */

export interface PitchFrame {
  /** Seconds, monotonic. */
  t: number;
  /** Fractional MIDI number (69 = the reference A), or null when there is no clear pitch. */
  midi: number | null;
}

export interface NoteResult {
  index: number;
  /** Median deviation in cents from the written note, or null if the note was missed. */
  cents: number | null;
}

export interface RunResult {
  notes: NoteResult[];
  /** 0..100 */
  score: number;
  /** Mean absolute deviation of the notes that were heard, in cents. */
  meanAbsCents: number | null;
  missed: number;
}

export type TrackerEvent =
  | { type: 'start' }
  | { type: 'restart' }
  | { type: 'note'; index: number }
  | { type: 'noteDone'; result: NoteResult }
  | { type: 'finish'; result: RunResult };

export interface LiveReading {
  /** Note index the frame was matched to, if any. */
  index: number | null;
  /** The equal-tempered MIDI note the reading is relative to. */
  targetMidi: number;
  cents: number;
}

export type TrackerState = 'idle' | 'running' | 'done';

/** A frame within this many semitones of a candidate note is matched to it. */
const MATCH_SEMITONES = 0.8;
/** A new note must hold this long before the tracker moves to it. */
const SETTLE_SECONDS = 0.07;
/** Frames this soon after a note starts are the attack and are left out of its median. */
const ATTACK_SECONDS = 0.1;
/** Moving off the last note to another pitch for this long also ends the run. */
const END_OFF_SECONDS = 0.2;
/** The last note ends after this much silence. */
const END_SILENCE_SECONDS = 0.25;
/** How many notes ahead a skip may reach (so one or two missed notes do not stall a run). */
const MAX_SKIP = 2;

export function median(values: readonly number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Points for one note: full marks within ±5 cents, none beyond ±40. */
export function noteScore(cents: number | null): number {
  if (cents === null) return 0;
  const a = Math.abs(cents);
  return 100 * Math.max(0, Math.min(1, 1 - (a - 5) / 35));
}

export function summarize(notes: NoteResult[]): RunResult {
  const heard = notes.filter((n) => n.cents !== null).map((n) => Math.abs(n.cents!));
  const score = notes.length ? notes.reduce((s, n) => s + noteScore(n.cents), 0) / notes.length : 0;
  return {
    notes,
    score: Math.round(score),
    meanAbsCents: heard.length ? heard.reduce((a, b) => a + b, 0) / heard.length : null,
    missed: notes.length - heard.length,
  };
}

interface Sample {
  t: number;
  cents: number;
}

export class ScaleTracker {
  private readonly targets: readonly number[];
  private _state: TrackerState = 'idle';
  private current = -1;
  private noteStart = 0;
  private samples: Sample[] = [];
  private results: NoteResult[] = [];
  private pending: { index: number; since: number; samples: Sample[] } | null = null;
  private silentSince: number | null = null;
  private offSince: number | null = null;

  /** @param targets MIDI note number of each written note, in order. */
  constructor(targets: readonly number[]) {
    this.targets = targets;
  }

  get state(): TrackerState {
    return this._state;
  }

  /** Index of the note being played in the current run, or null. */
  get currentIndex(): number | null {
    return this._state === 'running' ? this.current : null;
  }

  /** Notes finished so far in the current or last run. */
  get noteResults(): readonly NoteResult[] {
    return this.results;
  }

  /** Pitches worth listening for right now, as MIDI numbers (for octave disambiguation). */
  expectedMidis(): number[] {
    return this.candidates().map((i) => this.targets[i]);
  }

  reset(): void {
    this._state = 'idle';
    this.current = -1;
    this.samples = [];
    this.results = [];
    this.pending = null;
    this.silentSince = null;
    this.offSince = null;
  }

  private candidates(): number[] {
    if (this._state !== 'running') return [0];
    const last = this.targets.length - 1;
    const out: number[] = [];
    // The note being played, the next one, and a couple beyond it in case notes were missed.
    for (let i = this.current; i <= Math.min(last, this.current + 1 + MAX_SKIP); i++) out.push(i);
    // Restarting: the first note again, unless that pitch is the final note coming up anyway.
    if (this.current > 0 && !out.includes(last)) out.push(0);
    return out;
  }

  private match(midi: number): number | null {
    let bestIndex: number | null = null;
    let bestDist = MATCH_SEMITONES;
    for (const i of this.candidates()) {
      const d = Math.abs(midi - this.targets[i]);
      // Ties go to the earlier candidate, which is the note being played or the next one.
      if (d < bestDist) {
        bestDist = d;
        bestIndex = i;
      }
    }
    return bestIndex;
  }

  /** Feed one frame. Returns what changed, and a live reading for display. */
  push(frame: PitchFrame): { events: TrackerEvent[]; live: LiveReading | null } {
    const events: TrackerEvent[] = [];
    const { t, midi } = frame;

    if (midi === null) {
      this.pending = null;
      this.offSince = null;
      this.silentSince ??= t;
      if (this.isOnLastNote() && t - this.silentSince >= END_SILENCE_SECONDS) this.finish(events);
      return { events, live: null };
    }
    this.silentSince = null;

    const index = this.match(midi);
    const live: LiveReading =
      index !== null
        ? { index, targetMidi: this.targets[index], cents: (midi - this.targets[index]) * 100 }
        : { index: null, targetMidi: Math.round(midi), cents: (midi - Math.round(midi)) * 100 };

    if (this.isOnLastNote() && index !== this.current) {
      // Moving off the final tonic to anything else also ends the run.
      this.offSince ??= t;
      if (t - this.offSince >= END_OFF_SECONDS) {
        this.finish(events);
        return { events, live };
      }
    } else {
      this.offSince = null;
    }

    if (index === null) {
      this.pending = null;
      return { events, live };
    }

    const sample = { t, cents: live.cents };
    if (this._state === 'running' && index === this.current) {
      this.pending = null;
      this.samples.push(sample);
      return { events, live: { ...live, index } };
    }

    if (!this.pending || this.pending.index !== index) this.pending = { index, since: t, samples: [] };
    this.pending.samples.push(sample);
    if (t - this.pending.since < SETTLE_SECONDS || this.pending.samples.length < 2) {
      // Not settled yet: show the reading against the note being played, if it is that one.
      return { events, live: this._state === 'running' && index === this.current ? live : { ...live, index: null } };
    }

    const { since, samples } = this.pending;
    this.pending = null;
    if (this._state !== 'running') {
      this.begin(events, 'start');
    } else if (index === 0) {
      this.begin(events, 'restart');
    } else {
      this.closeNote(events);
      for (let skipped = this.current + 1; skipped < index; skipped++) {
        const r = { index: skipped, cents: null };
        this.results.push(r);
        events.push({ type: 'noteDone', result: r });
      }
    }
    this.current = index;
    this.noteStart = since;
    this.samples = samples;
    events.push({ type: 'note', index });
    return { events, live };
  }

  private isOnLastNote(): boolean {
    return this._state === 'running' && this.current === this.targets.length - 1;
  }

  private begin(events: TrackerEvent[], type: 'start' | 'restart'): void {
    this._state = 'running';
    this.results = [];
    this.samples = [];
    events.push({ type });
  }

  private closeNote(events: TrackerEvent[]): void {
    const settled = this.samples.filter((s) => s.t - this.noteStart >= ATTACK_SECONDS);
    const use = settled.length >= 3 ? settled : this.samples;
    const r: NoteResult = { index: this.current, cents: use.length ? median(use.map((s) => s.cents)) : null };
    this.results.push(r);
    events.push({ type: 'noteDone', result: r });
  }

  private finish(events: TrackerEvent[]): void {
    this.closeNote(events);
    this._state = 'done';
    this.pending = null;
    this.offSince = null;
    events.push({ type: 'finish', result: summarize(this.results) });
  }
}
