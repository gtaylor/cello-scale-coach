import { describe, expect, it } from 'vitest';
import { buildScale, octaveCountsFor, startOctavesFor, tonicsFor, SCALE_TYPES, type ScaleType } from '../src/music/scales';
import { parsePitchClass } from '../src/music/pitch';
import { fingerScale, fingerOffsets } from '../src/music/fingering';
import { STRINGS } from '../src/music/cello';

function fingering(key: string, type: ScaleType, octaves: number, start: number) {
  const notes = buildScale({ tonic: parsePitchClass(key)!, type, octaves, startOctave: start });
  return { notes, f: fingerScale(notes.map((n) => n.midi)) };
}

const compact = (key: string, type: ScaleType, octaves: number, start: number) => {
  const { f } = fingering(key, type, octaves, start);
  return f.map((x) => STRINGS[x.string].name + x.finger).join(' ');
};

describe('first-position scales match standard fingerings', () => {
  it('C major, two octaves', () => {
    expect(compact('C', 'major', 2, 2).split(' ').slice(0, 15).join(' ')).toBe(
      'C0 C1 C3 C4 G0 G1 G3 G4 D0 D1 D2 D4 A0 A1 A2',
    );
  });
  it('D major, one octave from the open D string', () => {
    expect(compact('D', 'major', 1, 3).split(' ').slice(0, 8).join(' ')).toBe('D0 D1 D3 D4 A0 A1 A3 A4');
  });
  it('G major, one octave from the open G string', () => {
    expect(compact('G', 'major', 1, 2).split(' ').slice(0, 8).join(' ')).toBe('G0 G1 G3 G4 D0 D1 D3 D4');
  });
  it('D major from D2 uses a forward extension on the C string', () => {
    const { f } = fingering('D', 'major', 3, 2);
    expect(f.slice(0, 3).map((x) => x.finger)).toEqual([1, 2, 4]);
    expect(f[0].extended).toBe(true);
  });
});

describe('every scale gets a physically consistent fingering', () => {
  for (const type of SCALE_TYPES) {
    it(type.label, () => {
      for (const tonic of tonicsFor(type.id)) {
        for (const oct of octaveCountsFor(tonic)) {
          for (const start of startOctavesFor(tonic, oct)) {
            const notes = buildScale({ tonic, type: type.id, octaves: oct, startOctave: start });
            const f = fingerScale(notes.map((n) => n.midi));
            expect(f).toHaveLength(notes.length);
            f.forEach((x, i) => {
              const s = STRINGS[x.string];
              const offset = notes[i].midi - s.openMidi;
              if (x.finger === 0) {
                expect(offset).toBe(0);
              } else {
                const pair = fingerOffsets(x.frame).find(([fi]) => fi === x.finger);
                expect(pair?.[1]).toBe(offset);
              }
              // Neighbouring notes never skip a string.
              if (i > 0) expect(Math.abs(x.string - f[i - 1].string)).toBeLessThanOrEqual(1);
            });
            // The top note of multi-octave scales is on the A string.
            if (oct >= 3) expect(f[oct * 7].string).toBe(3);
          }
        }
      }
    });
  }
});
