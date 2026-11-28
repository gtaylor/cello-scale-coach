import { describe, expect, it } from 'vitest';
import { buildScore, chooseClefs, ledgerLines } from '../src/music/score';
import { parsePitchClass } from '../src/music/pitch';

describe('score layout', () => {
  it('fills whole 4/4 bars and holds the last tonic', () => {
    const s = buildScore({ tonic: parsePitchClass('D')!, type: 'major', octaves: 1, startOctave: 3 });
    expect(s.notes).toHaveLength(15);
    expect(s.totalBeats % 4).toBe(0);
    expect(s.notes.at(-1)!.beats).toBe(2);
    expect(s.keySignature).toBe('D');
  });
  it('counts ledger lines', () => {
    expect(ledgerLines({ letter: 'C', alter: 0, octave: 2 }, 'bass')).toBe(2);
    expect(ledgerLines({ letter: 'C', alter: 0, octave: 4 }, 'bass')).toBe(1);
    expect(ledgerLines({ letter: 'C', alter: 0, octave: 4 }, 'treble')).toBe(1);
    expect(ledgerLines({ letter: 'A', alter: 0, octave: 3 }, 'tenor')).toBe(0);
  });
  it('uses bass low, treble high', () => {
    const p = (l: any, o: number) => ({ letter: l, alter: 0, octave: o });
    const clefs = chooseClefs([[p('C', 2), p('D', 2)], [p('G', 5), p('A', 5)]]);
    expect(clefs).toEqual(['bass', 'treble']);
  });
  it('uses the minor key signature', () => {
    const s = buildScore({ tonic: parsePitchClass('F#')!, type: 'harmonic-minor', octaves: 2, startOctave: 2 });
    expect(s.keySignature).toBe('F#m');
  });
});
