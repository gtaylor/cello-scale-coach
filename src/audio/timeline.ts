/**
 * What happens on each beat of a Learn mode run: count-in clicks, metronome clicks and
 * note onsets. Pure, so the scheduler stays small and this part is unit tested.
 *
 * Beats are counted from the start of the run, count-in included. Every note in a Score
 * starts on a whole beat and the score fills whole bars, so looping simply wraps the
 * beat back to 0.
 */
import type { Score } from '../music/score';

export interface TimelineOptions {
  /** Beats of clicks before the first note (0 for none). */
  countIn: number;
  metronome: boolean;
  loop: boolean;
}

export interface BeatEvent {
  /** Click on this beat, accented on the first beat of a bar. */
  click: 'accent' | 'beat' | null;
  /** Index of the note that starts on this beat. */
  noteIndex: number | null;
  /** Beat within the score (null during the count-in). */
  scoreBeat: number | null;
  /** Which pass through the score, from 0 (null during the count-in). */
  pass: number | null;
  /** True once the run is over; nothing more is played. */
  done: boolean;
}

/** Map from score beat to the note starting on it. */
export function onsetMap(score: Score): Map<number, number> {
  return new Map(score.notes.map((n) => [n.startBeat, n.index]));
}

export function beatEvent(score: Score, onsets: Map<number, number>, beat: number, opts: TimelineOptions): BeatEvent {
  const bar = score.beatsPerMeasure;
  if (beat < opts.countIn) {
    return { click: beat % bar === 0 ? 'accent' : 'beat', noteIndex: null, scoreBeat: null, pass: null, done: false };
  }
  const b = beat - opts.countIn;
  const pass = Math.floor(b / score.totalBeats);
  if (pass > 0 && !opts.loop) return { click: null, noteIndex: null, scoreBeat: null, pass: null, done: true };
  const scoreBeat = b % score.totalBeats;
  return {
    click: opts.metronome ? (scoreBeat % bar === 0 ? 'accent' : 'beat') : null,
    noteIndex: onsets.get(scoreBeat) ?? null,
    scoreBeat,
    pass,
    done: false,
  };
}
