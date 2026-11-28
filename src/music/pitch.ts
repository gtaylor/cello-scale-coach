/** Spelled pitches: a letter, an alteration in semitones, and an octave (scientific pitch notation). */

export type Letter = 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B';

export const LETTERS: readonly Letter[] = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const LETTER_PC: Record<Letter, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export interface PitchClassName {
  letter: Letter;
  /** -2 double flat .. +2 double sharp */
  alter: number;
}

export interface Pitch extends PitchClassName {
  /** Octave of the letter, so B#3 sounds the same as C4 and Cb4 the same as B3. */
  octave: number;
}

export function letterIndex(letter: Letter): number {
  return LETTERS.indexOf(letter);
}

/** MIDI note number (C4 = 60). */
export function midiOf(p: Pitch): number {
  return 12 * (p.octave + 1) + LETTER_PC[p.letter] + p.alter;
}

export function pitchClassOf(p: PitchClassName): number {
  return (((LETTER_PC[p.letter] + p.alter) % 12) + 12) % 12;
}

/** Diatonic step number, useful for staff placement (C4 = 28). */
export function diatonicIndex(p: Pitch): number {
  return p.octave * 7 + letterIndex(p.letter);
}

/** Spell the pitch on a given letter that sounds at `midi`. */
export function spellOnLetter(letter: Letter, midi: number, nearOctave: number): Pitch {
  // Choose the octave whose letter is within a tritone of the midi pitch.
  for (const octave of [nearOctave - 1, nearOctave, nearOctave + 1]) {
    const natural = 12 * (octave + 1) + LETTER_PC[letter];
    const alter = midi - natural;
    if (Math.abs(alter) <= 2) return { letter, alter, octave };
  }
  throw new Error(`Cannot spell midi ${midi} on letter ${letter}`);
}

const ACCIDENTAL_TEXT: Record<number, string> = { [-2]: '𝄫', [-1]: '♭', 0: '', 1: '♯', 2: '𝄪' };
const ACCIDENTAL_ASCII: Record<number, string> = { [-2]: 'bb', [-1]: 'b', 0: '', 1: '#', 2: '##' };

/** Display name such as "F♯" or "B♭". */
export function nameOf(p: PitchClassName): string {
  return p.letter + ACCIDENTAL_TEXT[p.alter];
}

/** Display name with octave such as "F♯3". */
export function fullNameOf(p: Pitch): string {
  return nameOf(p) + p.octave;
}

/** ASCII name such as "F#" or "Bb", used for ids and URLs. */
export function asciiNameOf(p: PitchClassName): string {
  return p.letter + ACCIDENTAL_ASCII[p.alter];
}

export function parsePitchClass(s: string): PitchClassName | null {
  const m = /^([A-G])(bb|b|##|#)?$/.exec(s);
  if (!m) return null;
  const acc = m[2] ?? '';
  const alter = { '': 0, b: -1, bb: -2, '#': 1, '##': 2 }[acc] as number;
  return { letter: m[1] as Letter, alter };
}

/** Frequency in Hz at A4 = 440, for later audio and pitch detection. */
export function frequencyOf(midi: number, a4 = 440): number {
  return a4 * Math.pow(2, (midi - 69) / 12);
}
