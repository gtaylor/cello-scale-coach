/** Cello strings and range. String index 0 is the lowest (C) string. */

export interface CelloString {
  index: number;
  name: 'C' | 'G' | 'D' | 'A';
  /** Roman numeral used in notation: I is the A string, IV the C string. */
  roman: 'I' | 'II' | 'III' | 'IV';
  openMidi: number;
  /** Highest semitone offset above the open string we will finger on this string. */
  maxOffset: number;
}

export const STRINGS: readonly CelloString[] = [
  { index: 0, name: 'C', roman: 'IV', openMidi: 36, maxOffset: 16 },
  { index: 1, name: 'G', roman: 'III', openMidi: 43, maxOffset: 19 },
  { index: 2, name: 'D', roman: 'II', openMidi: 50, maxOffset: 24 },
  { index: 3, name: 'A', roman: 'I', openMidi: 57, maxOffset: 29 },
];

/** Open C string, C2. */
export const CELLO_LOWEST = 36;
/** Top of the range we write scales to: D6, the top of a four-octave D scale. */
export const SCALE_HIGHEST = 86;
