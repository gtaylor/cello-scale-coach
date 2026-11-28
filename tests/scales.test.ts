import { describe, expect, it } from 'vitest';
import { buildScale, octaveCountsFor, startOctavesFor, tonicsFor, SCALE_TYPES, normalizeSpec } from '../src/music/scales';
import { fullNameOf, parsePitchClass, midiOf } from '../src/music/pitch';

const names = (key: string, type: any, octaves: number, start: number) =>
  buildScale({ tonic: parsePitchClass(key)!, type, octaves, startOctave: start }).map((n) => fullNameOf(n.pitch));

describe('scale spelling', () => {
  it('spells D major one octave up and down', () => {
    expect(names('D', 'major', 1, 3).join(' ')).toBe('D3 E3 F♯3 G3 A3 B3 C♯4 D4 C♯4 B3 A3 G3 F♯3 E3 D3');
  });
  it('uses double sharps in G♯ harmonic minor', () => {
    expect(names('G#', 'harmonic-minor', 1, 2).slice(0, 8).join(' ')).toBe('G♯2 A♯2 B2 C♯3 D♯3 E3 F𝄪3 G♯3');
  });
  it('descends melodic minor as natural minor', () => {
    expect(names('A', 'melodic-minor', 1, 2).join(' ')).toBe(
      'A2 B2 C3 D3 E3 F♯3 G♯3 A3 G3 F3 E3 D3 C3 B2 A2',
    );
  });
  it('keeps octave numbers on the letter for C♭', () => {
    const n = buildScale({ tonic: parsePitchClass('Cb')!, type: 'major', octaves: 1, startOctave: 3 });
    expect(fullNameOf(n[0].pitch)).toBe('C♭3');
    expect(n[0].midi).toBe(47);
  });
});

describe('range', () => {
  it('offers four octaves only for C, C♯/D♭ and D', () => {
    const four = tonicsFor('major').filter((t) => octaveCountsFor(t).includes(4)).map((t) => t.letter + t.alter);
    expect(four).toEqual(['C0', 'C1', 'D-1', 'D0']);
  });
  it('offers three octaves in every key from the lowest tonic', () => {
    for (const type of SCALE_TYPES) for (const t of tonicsFor(type.id)) expect(octaveCountsFor(t)).toContain(3);
  });
  it('never goes below the open C string', () => {
    for (const type of SCALE_TYPES)
      for (const t of tonicsFor(type.id))
        for (const o of octaveCountsFor(t))
          for (const s of startOctavesFor(t, o)) expect(midiOf({ ...t, octave: s })).toBeGreaterThanOrEqual(36);
  });
  it('normalizes an impossible request', () => {
    const s = normalizeSpec({ tonic: parsePitchClass('B')!, type: 'major', octaves: 4, startOctave: 1 });
    expect(s.octaves).toBe(3);
    expect(s.startOctave).toBe(2);
  });
});
