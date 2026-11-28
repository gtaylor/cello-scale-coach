import {
  LETTERS,
  letterIndex,
  midiOf,
  pitchClassOf,
  spellOnLetter,
  asciiNameOf,
  nameOf,
  type Pitch,
  type PitchClassName,
  parsePitchClass,
} from './pitch';
import { CELLO_LOWEST, SCALE_HIGHEST } from './cello';

export type ScaleType = 'major' | 'natural-minor' | 'harmonic-minor' | 'melodic-minor';

export interface ScaleTypeInfo {
  id: ScaleType;
  label: string;
  /** Semitone steps ascending, summing to 12. */
  up: readonly number[];
  /** Semitone steps used when descending (listed in ascending order), if different. */
  down?: readonly number[];
  minor: boolean;
}

const NATURAL_MINOR = [2, 1, 2, 2, 1, 2, 2] as const;

export const SCALE_TYPES: readonly ScaleTypeInfo[] = [
  { id: 'major', label: 'Major', up: [2, 2, 1, 2, 2, 2, 1], minor: false },
  { id: 'natural-minor', label: 'Natural minor', up: NATURAL_MINOR, minor: true },
  { id: 'harmonic-minor', label: 'Harmonic minor', up: [2, 1, 2, 2, 1, 3, 1], minor: true },
  {
    id: 'melodic-minor',
    label: 'Melodic minor',
    up: [2, 1, 2, 2, 2, 2, 1],
    down: NATURAL_MINOR,
    minor: true,
  },
];

export function scaleTypeInfo(id: ScaleType): ScaleTypeInfo {
  const t = SCALE_TYPES.find((s) => s.id === id);
  if (!t) throw new Error(`Unknown scale type ${id}`);
  return t;
}

/** Every key with at most seven accidentals in its signature, in chromatic order. */
const MAJOR_TONICS = ['C', 'C#', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B', 'Cb'];
const MINOR_TONICS = ['C', 'C#', 'D', 'D#', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'Ab', 'A', 'A#', 'Bb', 'B'];

export function tonicsFor(type: ScaleType): PitchClassName[] {
  const list = scaleTypeInfo(type).minor ? MINOR_TONICS : MAJOR_TONICS;
  return list.map((s) => parsePitchClass(s)!);
}

/** VexFlow key signature spec, such as "F#", "Bb" or "G#m". */
export function keySignatureSpec(tonic: PitchClassName, type: ScaleType): string {
  return asciiNameOf(tonic) + (scaleTypeInfo(type).minor ? 'm' : '');
}

export interface ScaleSpec {
  tonic: PitchClassName;
  type: ScaleType;
  octaves: number;
  /** Octave number of the starting tonic, e.g. 2 for C2 (the open C string). */
  startOctave: number;
}

export interface ScaleNote {
  index: number;
  pitch: Pitch;
  midi: number;
  /** Scale degree 1..7 */
  degree: number;
  direction: 'up' | 'down' | 'top';
}

export function scaleTitle(spec: ScaleSpec): string {
  const info = scaleTypeInfo(spec.type);
  const kind = info.minor ? info.label.toLowerCase() : 'major';
  const oct = spec.octaves === 1 ? '1 octave' : `${spec.octaves} octaves`;
  return `${nameOf(spec.tonic)} ${kind} · ${oct}`;
}

function tonicMidi(tonic: PitchClassName, octave: number): number {
  return midiOf({ ...tonic, octave });
}

/** Starting octaves at which a scale of this many octaves fits on the cello. */
export function startOctavesFor(tonic: PitchClassName, octaves: number): number[] {
  const out: number[] = [];
  for (let oct = 1; oct <= 6; oct++) {
    const low = tonicMidi(tonic, oct);
    if (low >= CELLO_LOWEST && low + 12 * octaves <= SCALE_HIGHEST) out.push(oct);
  }
  return out;
}

/** Octave counts (1..4) that have at least one playable starting octave. */
export function octaveCountsFor(tonic: PitchClassName): number[] {
  return [1, 2, 3, 4].filter((n) => startOctavesFor(tonic, n).length > 0);
}

/** The scale written out ascending and descending, ending on the starting tonic. */
export function buildScale(spec: ScaleSpec): ScaleNote[] {
  const info = scaleTypeInfo(spec.type);
  const startMidi = tonicMidi(spec.tonic, spec.startOctave);
  const tonicLetter = letterIndex(spec.tonic.letter);
  const steps = spec.octaves * 7;

  const pitchAt = (k: number, pattern: readonly number[]): Pitch => {
    let midi = startMidi;
    for (let i = 0; i < k; i++) midi += pattern[i % 7];
    const li = tonicLetter + k;
    const letter = LETTERS[li % 7];
    const octave = spec.startOctave + Math.floor(li / 7);
    return spellOnLetter(letter, midi, octave);
  };

  const notes: ScaleNote[] = [];
  for (let k = 0; k <= steps; k++) {
    const pitch = pitchAt(k, info.up);
    notes.push({
      index: notes.length,
      pitch,
      midi: midiOf(pitch),
      degree: (k % 7) + 1,
      direction: k === steps ? 'top' : 'up',
    });
  }
  const downPattern = info.down ?? info.up;
  for (let k = steps - 1; k >= 0; k--) {
    const pitch = pitchAt(k, downPattern);
    notes.push({ index: notes.length, pitch, midi: midiOf(pitch), degree: (k % 7) + 1, direction: 'down' });
  }
  return notes;
}

export function defaultSpec(): ScaleSpec {
  return { tonic: { letter: 'D', alter: 0 }, type: 'major', octaves: 2, startOctave: 2 };
}

/** Clamp a possibly invalid spec to the nearest valid one. */
export function normalizeSpec(spec: ScaleSpec): ScaleSpec {
  const tonics = tonicsFor(spec.type);
  let tonic = tonics.find((t) => t.letter === spec.tonic.letter && t.alter === spec.tonic.alter);
  if (!tonic) {
    // Same pitch class with the other spelling, else C.
    const pc = pitchClassOf(spec.tonic);
    tonic = tonics.find((t) => pitchClassOf(t) === pc) ?? tonics[0];
  }
  const counts = octaveCountsFor(tonic);
  const octaves = counts.includes(spec.octaves) ? spec.octaves : Math.min(Math.max(...counts), Math.max(1, spec.octaves));
  const valid = counts.includes(octaves) ? octaves : counts[counts.length - 1];
  const starts = startOctavesFor(tonic, valid);
  const startOctave = starts.includes(spec.startOctave) ? spec.startOctave : starts[0];
  return { tonic, type: spec.type, octaves: valid, startOctave };
}
