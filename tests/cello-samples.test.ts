import { describe, expect, it } from 'vitest';
import { chooseSample, type SampleInfo } from '../src/audio/cello';
import rawManifest from '../public/samples/cello/manifest.json';

const samples = (rawManifest as { samples: SampleInfo[] }).samples;
const files = Object.keys(import.meta.glob('../public/samples/cello/*.mp3')).map((p) => p.split('/').pop());

describe('cello samples', () => {
  it('ships every file the manifest lists, with a usable crossfade for long notes', () => {
    expect(files.length).toBe(samples.length);
    for (const s of samples) {
      expect(files, s.file).toContain(s.file);
      expect(Math.abs(s.cents)).toBeLessThanOrEqual(50);
      // The copy that continues a long note must start after the attack and leave room
      // for a fade in and a fade out before the next join.
      expect(s.joinIn).toBeGreaterThan(0.3);
      expect(s.joinOut - s.joinIn).toBeGreaterThan(2 * s.join);
    }
  });

  it('plays every note from open C to A5 from a recording within a semitone, and D6 within five', () => {
    for (let midi = 36; midi <= 86; midi++) {
      const { sample } = chooseSample(samples, midi);
      const shift = Math.abs(sample.midi + sample.cents / 100 - midi);
      expect(shift, `midi ${midi}`).toBeLessThanOrEqual(midi <= 81 ? 1 : 5.1);
    }
  });

  it('retunes each recording to the exact pitch, including its measured error', () => {
    for (const midi of [36, 38, 50, 62, 77, 81, 86]) {
      const { sample, rate } = chooseSample(samples, midi);
      const heard = sample.midi + sample.cents / 100 + 12 * Math.log2(rate);
      expect(heard).toBeCloseTo(midi, 6);
    }
    const { sample, rate } = chooseSample(samples, 69, 442);
    expect(sample.midi + sample.cents / 100 + 12 * Math.log2(rate)).toBeCloseTo(69 + 12 * Math.log2(442 / 440), 6);
  });
});
