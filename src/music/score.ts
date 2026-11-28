/**
 * A scale laid out as music: notes with fingerings, rhythm, measures and clefs.
 * Rendering, playback (Learn mode) and scoring (Tune mode) all read this model,
 * and refer to notes by their `index`.
 */
import { buildScale, keySignatureSpec, scaleTitle, type ScaleNote, type ScaleSpec } from './scales';
import { fingerScale, type NoteFingering } from './fingering';
import { diatonicIndex, type Pitch } from './pitch';

export type Clef = 'bass' | 'tenor' | 'treble';

export interface ScoreNote extends ScaleNote {
  fingering: NoteFingering;
  /** Length in beats (quarter notes). */
  beats: number;
  /** Beat on which the note starts, counted from 0. */
  startBeat: number;
  measure: number;
}

export interface Measure {
  index: number;
  clef: Clef;
  noteIndices: number[];
}

export interface Score {
  spec: ScaleSpec;
  title: string;
  keySignature: string;
  beatsPerMeasure: number;
  totalBeats: number;
  notes: ScoreNote[];
  measures: Measure[];
}

const BEATS_PER_MEASURE = 4;

/** Diatonic index of the bottom staff line for each clef. */
const BOTTOM_LINE: Record<Clef, number> = {
  bass: diatonicIndex({ letter: 'G', alter: 0, octave: 2 }),
  tenor: diatonicIndex({ letter: 'D', alter: 0, octave: 3 }),
  treble: diatonicIndex({ letter: 'E', alter: 0, octave: 4 }),
};

/** Ledger lines a pitch needs on a clef. */
export function ledgerLines(p: Pitch, clef: Clef): number {
  const step = diatonicIndex(p) - BOTTOM_LINE[clef];
  if (step >= 10) return Math.floor((step - 8) / 2);
  if (step <= -2) return Math.floor(-step / 2);
  return 0;
}

const CLEF_PREFERENCE: Record<Clef, number> = { bass: 0, tenor: 0.4, treble: 1.2 };
const CLEFS: readonly Clef[] = ['bass', 'tenor', 'treble'];

/**
 * Pick a clef per measure: bass where it reads comfortably, tenor for the middle
 * register, treble for the top, with a cost for changing clef so it does not flicker.
 */
export function chooseClefs(measures: Pitch[][]): Clef[] {
  const cost = (pitches: Pitch[], clef: Clef) => {
    let c = CLEF_PREFERENCE[clef] * pitches.length * 0.25;
    for (const p of pitches) {
      const l = ledgerLines(p, clef);
      c += l * l * 0.6 + (l > 3 ? 4 : 0);
    }
    return c;
  };
  const SWITCH = 1.2;
  // Viterbi over measures.
  let best = CLEFS.map((c) => cost(measures[0] ?? [], c));
  const back: number[][] = [];
  for (let m = 1; m < measures.length; m++) {
    const row: number[] = [];
    const next = CLEFS.map((clef, j) => {
      let v = Infinity;
      let arg = 0;
      CLEFS.forEach((_, k) => {
        const t = best[k] + (k === j ? 0 : SWITCH);
        if (t < v) {
          v = t;
          arg = k;
        }
      });
      row.push(arg);
      return v + cost(measures[m], clef);
    });
    back.push(row);
    best = next;
  }
  let j = best.indexOf(Math.min(...best));
  const out: Clef[] = new Array(measures.length);
  for (let m = measures.length - 1; m >= 0; m--) {
    out[m] = CLEFS[j];
    if (m > 0) j = back[m - 1][j];
  }
  return out;
}

export function buildScore(spec: ScaleSpec): Score {
  const scale = buildScale(spec);
  const fingering = fingerScale(scale.map((n) => n.midi));

  // Quarter notes in 4/4; the final tonic is held to the end of the last bar.
  const n = scale.length;
  const lastBarCount = ((n - 1) % BEATS_PER_MEASURE) + 1;
  const notes: ScoreNote[] = [];
  let beat = 0;
  scale.forEach((note, i) => {
    const isLast = i === n - 1;
    const beats = isLast ? BEATS_PER_MEASURE - (lastBarCount - 1) : 1;
    notes.push({
      ...note,
      fingering: fingering[i],
      beats,
      startBeat: beat,
      measure: Math.floor(beat / BEATS_PER_MEASURE),
    });
    beat += beats;
  });

  const measureCount = Math.ceil(beat / BEATS_PER_MEASURE);
  const groups: number[][] = Array.from({ length: measureCount }, () => []);
  notes.forEach((nt) => groups[nt.measure].push(nt.index));
  const clefs = chooseClefs(groups.map((g) => g.map((i) => notes[i].pitch)));

  return {
    spec,
    title: scaleTitle(spec),
    keySignature: keySignatureSpec(spec.tonic, spec.type),
    beatsPerMeasure: BEATS_PER_MEASURE,
    totalBeats: beat,
    notes,
    measures: groups.map((noteIndices, index) => ({ index, clef: clefs[index], noteIndices })),
  };
}
