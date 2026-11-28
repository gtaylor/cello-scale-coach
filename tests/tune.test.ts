import { describe, expect, it } from 'vitest';
import { PitchDetector } from '../src/tune/pitchDetector';
import { ScaleTracker, noteScore, summarize, type TrackerEvent } from '../src/tune/tracker';
import { IntonationListener } from '../src/tune/listener';
import { buildScore } from '../src/music/score';
import { parsePitchClass } from '../src/music/pitch';
import { rng, tone, writeTone } from './helpers/synth';

const hz = (midi: number, cents = 0) => 440 * 2 ** ((midi - 69 + cents / 100) / 12);
const centsOff = (f: number, ref: number) => 1200 * Math.log2(f / ref);

describe('pitch detector', () => {
  for (const sr of [44100, 48000]) {
    it(`finds the right octave and is within 2 cents across the cello range at ${sr} Hz`, () => {
      const d = new PitchDetector(sr);
      for (let midi = 36; midi <= 86; midi++) {
        // From a full fundamental to none at all (what a phone hears of low notes).
        for (const fundamental of [1, 0.1, 0]) {
          for (const detune of [-31, 0, 23]) {
            const f = hz(midi, detune);
            const x = tone(f, sr, 0.2, { fundamental, noise: 0.01 });
            const r = d.detect(x);
            expect(r, `midi ${midi}`).not.toBeNull();
            expect(Math.abs(centsOff(r!.freq, f)), `midi ${midi} fundamental ${fundamental}`).toBeLessThan(2);
          }
        }
      }
    });
  }

  it('is not fooled into an octave by a dominant second harmonic when it knows the note', () => {
    const sr = 48000;
    const d = new PitchDetector(sr);
    for (let midi = 36; midi <= 60; midi++) {
      const f = hz(midi);
      const x = new Float32Array(sr * 0.2);
      // Fundamental and a second harmonic five times as loud.
      for (let i = 0; i < x.length; i++) {
        const t = i / sr;
        x[i] = 0.05 * Math.sin(2 * Math.PI * f * t) + 0.25 * Math.sin(2 * Math.PI * 2 * f * t + 0.7);
      }
      const r = d.detect(x, { expected: [f, hz(midi + 2)] });
      expect(Math.abs(centsOff(r!.freq, f)), `midi ${midi}`).toBeLessThan(2);
    }
  });

  it('reports silence and noise as no pitch', () => {
    const d = new PitchDetector(48000);
    expect(d.detect(new Float32Array(8192))).toBeNull();
    const rand = rng(7);
    const noise = Float32Array.from({ length: 8192 }, () => rand() * 0.2);
    const r = d.detect(noise);
    expect(r === null || r.clarity < 0.85).toBe(true);
  });
});

describe('scoring', () => {
  it('gives full marks within 5 cents and none beyond 40', () => {
    expect(noteScore(0)).toBe(100);
    expect(noteScore(-5)).toBe(100);
    expect(noteScore(22.5)).toBeCloseTo(50);
    expect(noteScore(40)).toBe(0);
    expect(noteScore(-80)).toBe(0);
    expect(noteScore(null)).toBe(0);
  });
  it('averages notes and counts misses', () => {
    const r = summarize([
      { index: 0, cents: 0 },
      { index: 1, cents: null },
      { index: 2, cents: -10 },
    ]);
    expect(r.missed).toBe(1);
    expect(r.meanAbsCents).toBe(5);
    expect(r.score).toBe(Math.round((100 + 0 + noteScore(-10)) / 3));
  });
});

/** Feed the tracker a sequence of held pitches: [midi or null, seconds]. */
function play(tracker: ScaleTracker, seq: Array<[number | null, number]>, start = 0, dt = 1 / 60) {
  const events: TrackerEvent[] = [];
  let t = start;
  for (const [midi, secs] of seq) {
    for (const end = t + secs; t < end; t += dt) events.push(...tracker.push({ t, midi }).events);
  }
  return { events, t };
}

describe('scale tracker', () => {
  const targets = [50, 52, 54, 55, 54, 52, 50]; // a short up-and-down run, tonic D3

  it('follows a run and reports each note', () => {
    const tr = new ScaleTracker(targets);
    const seq: Array<[number | null, number]> = [
      [50.1, 0.4], [52 - 0.12, 0.4], [54, 0.4], [55.2, 0.4], [54, 0.4], [52, 0.4], [50 + 0.05, 0.6], [null, 0.5],
    ];
    const { events } = play(tr, seq);
    expect(events[0].type).toBe('start');
    const fin = events.find((e) => e.type === 'finish');
    expect(fin).toBeDefined();
    const notes = (fin as Extract<TrackerEvent, { type: 'finish' }>).result.notes;
    expect(notes.map((n) => Math.round(n.cents!))).toEqual([10, -12, 0, 20, 0, 0, 5]);
    expect(tr.state).toBe('done');
  });

  it('ignores slides into a note when measuring it', () => {
    const tr = new ScaleTracker([50, 52]);
    const seq: Array<[number | null, number]> = [[50, 0.4], [51.6, 0.05], [51.8, 0.05], [52.1, 0.5], [null, 0.4]];
    const { events } = play(tr, seq);
    const fin = events.find((e) => e.type === 'finish') as Extract<TrackerEvent, { type: 'finish' }>;
    expect(Math.round(fin.result.notes[1].cents!)).toBe(10);
  });

  it('marks a skipped note as missed and carries on', () => {
    const tr = new ScaleTracker(targets);
    const { events } = play(tr, [[50, 0.3], [52, 0.3], [55, 0.3], [54, 0.3], [52, 0.3], [50, 0.3], [null, 0.4]]);
    const fin = events.find((e) => e.type === 'finish') as Extract<TrackerEvent, { type: 'finish' }>;
    expect(fin.result.notes.map((n) => n.cents === null)).toEqual([false, false, true, false, false, false, false]);
    expect(fin.result.missed).toBe(1);
  });

  it('restarts when the first note is played again mid-run', () => {
    const tr = new ScaleTracker(targets);
    const { events } = play(tr, [[50, 0.3], [52, 0.3], [54, 0.3], [null, 0.2], [50, 0.3]]);
    expect(events.map((e) => e.type)).toContain('restart');
    expect(tr.currentIndex).toBe(0);
  });

  it('treats the closing tonic as the last note, then starts a new run on the first note', () => {
    const tr = new ScaleTracker(targets);
    let { events, t } = play(tr, [[50, 0.3], [52, 0.3], [54, 0.3], [55, 0.3], [54, 0.3], [52, 0.3], [50, 1.5]]);
    expect(events.map((e) => e.type)).not.toContain('restart');
    expect(tr.currentIndex).toBe(6);
    ({ events, t } = play(tr, [[null, 0.4]], t));
    expect(events.map((e) => e.type)).toContain('finish');
    ({ events } = play(tr, [[50, 0.3]], t));
    expect(events[0].type).toBe('start');
    expect(tr.noteResults).toHaveLength(0);
  });

  it('does not take a wrong note for the next one', () => {
    const tr = new ScaleTracker(targets);
    // F natural (53) instead of F sharp (54): over 80 cents from both E and F sharp is not the case
    // for 53, so it is matched to neither when the player is a full semitone off.
    play(tr, [[50, 0.3], [52, 0.3], [53, 0.3]]);
    expect(tr.currentIndex).toBe(1);
  });
});

describe('listening end to end', () => {
  it('scores a synthetic two-octave D major scale played with known intonation', () => {
    const sr = 48000;
    const score = buildScore({ tonic: parsePitchClass('D')!, type: 'major', octaves: 2, startOctave: 2 });
    const targets = score.notes.map((n) => n.midi);
    const rand = rng(42);
    const detune = targets.map(() => Math.round(rand() * 25));
    const noteSecs = 0.45;
    const audio = new Float32Array(Math.round(sr * (noteSecs * targets.length + 1.5)));
    targets.forEach((m, i) => {
      // Each note slides in from 40 cents below, with gentle vibrato and a bit of room noise.
      const start = Math.round(sr * (0.3 + i * noteSecs));
      const len = Math.round(sr * noteSecs * (i === targets.length - 1 ? 2 : 1));
      writeTone(audio, start, Math.round(sr * 0.03), hz(m, detune[i] - 40), sr, { fundamental: 0.15 });
      writeTone(audio, start + Math.round(sr * 0.03), len, hz(m, detune[i]), sr, {
        fundamental: m < 48 ? 0.1 : 0.6,
        vibratoCents: 8,
        noise: 0.004,
      });
    });

    const listener = new IntonationListener(targets, sr);
    const hop = Math.round(sr / 60);
    const events: TrackerEvent[] = [];
    for (let end = listener.windowSize; end <= audio.length; end += hop) {
      events.push(...listener.process(audio.subarray(end - listener.windowSize, end), end / sr).events);
    }
    const fin = events.find((e) => e.type === 'finish') as Extract<TrackerEvent, { type: 'finish' }> | undefined;
    expect(fin, events.map((e) => e.type).join(',')).toBeDefined();
    expect(events.filter((e) => e.type === 'start' || e.type === 'restart')).toHaveLength(1);
    expect(fin!.result.missed).toBe(0);
    fin!.result.notes.forEach((n, i) => {
      expect(Math.abs(n.cents! - detune[i]), `note ${i}`).toBeLessThan(3);
    });
  });
});
