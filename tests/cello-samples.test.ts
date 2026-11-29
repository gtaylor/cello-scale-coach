import { describe, expect, it } from 'vitest';
import { chooseSample, type SampleInfo } from '../src/audio/cello';
import rawManifest from '../public/samples/cello/manifest.json';

const manifest = rawManifest as { length: number; samples: SampleInfo[] };
const files = Object.keys(import.meta.glob('../public/samples/cello/*.mp3')).map((p) => p.split('/').pop());

describe('cello samples', () => {
  it('ships every file the manifest lists, measured close to equal temperament', () => {
    for (const s of manifest.samples) {
      expect(files, s.file).toContain(s.file);
      expect(Math.abs(s.cents)).toBeLessThan(10);
      // The crossfade for long notes must finish before the fade at the end of the file.
      expect(s.joinOut + s.join).toBeLessThan(manifest.length - 0.3);
      expect(s.joinIn).toBeGreaterThan(1);
    }
  });

  it('plays every note from open C to D6 from a recording within two semitones', () => {
    for (let midi = 36; midi <= 86; midi++) {
      const { sample } = chooseSample(manifest.samples, midi);
      expect(Math.abs(sample.midi - midi), `midi ${midi}`).toBeLessThanOrEqual(2);
    }
  });

  it('retunes each recording to the exact pitch, including its measured error', () => {
    const samples = manifest.samples;
    for (const midi of [36, 38, 50, 62, 77, 79, 80, 86]) {
      const { sample, rate } = chooseSample(samples, midi);
      const heard = sample.midi + sample.cents / 100 + 12 * Math.log2(rate);
      expect(heard).toBeCloseTo(midi, 6);
    }
    const { sample, rate } = chooseSample(samples, 69, 442);
    expect(sample.midi + sample.cents / 100 + 12 * Math.log2(rate)).toBeCloseTo(69 + 12 * Math.log2(442 / 440), 6);
  });

  it('keeps cellos up to F#5 and uses violas only above', () => {
    expect(chooseSample(manifest.samples, 78).sample.file).toBe('F5.mp3');
    expect(chooseSample(manifest.samples, 79).sample.file).toBe('G5.mp3');
    expect(chooseSample(manifest.samples, 85).sample.file).toBe('D6.mp3');
  });
});
