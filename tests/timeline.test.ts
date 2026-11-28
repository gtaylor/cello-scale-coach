import { describe, expect, it } from 'vitest';
import { buildScore } from '../src/music/score';
import { parsePitchClass } from '../src/music/pitch';
import { beatEvent, onsetMap } from '../src/audio/timeline';

const score = buildScore({ tonic: parsePitchClass('D')!, type: 'major', octaves: 1, startOctave: 3 });
const onsets = onsetMap(score);

describe('learn timeline', () => {
  it('counts in one bar with an accent and no notes', () => {
    const opts = { countIn: 4, metronome: false, loop: false };
    const evs = [0, 1, 2, 3].map((b) => beatEvent(score, onsets, b, opts));
    expect(evs.map((e) => e.click)).toEqual(['accent', 'beat', 'beat', 'beat']);
    expect(evs.every((e) => e.noteIndex === null && e.scoreBeat === null)).toBe(true);
    expect(beatEvent(score, onsets, 4, opts).noteIndex).toBe(0);
  });

  it('plays every note once, holds the last one, then stops', () => {
    const opts = { countIn: 0, metronome: false, loop: false };
    const played: number[] = [];
    let b = 0;
    for (; ; b++) {
      const e = beatEvent(score, onsets, b, opts);
      if (e.done) break;
      if (e.noteIndex !== null) played.push(e.noteIndex);
    }
    expect(played).toEqual(score.notes.map((n) => n.index));
    expect(b).toBe(score.totalBeats);
  });

  it('clicks on every beat with the metronome, accenting bar starts', () => {
    const opts = { countIn: 0, metronome: true, loop: false };
    const clicks = Array.from({ length: score.totalBeats }, (_, b) => beatEvent(score, onsets, b, opts).click);
    expect(clicks.filter((c) => c === 'accent')).toHaveLength(score.totalBeats / 4);
    expect(clicks.every((c) => c !== null)).toBe(true);
    // Beats inside the held last note still click.
    expect(beatEvent(score, onsets, score.totalBeats - 1, opts).noteIndex).toBeNull();
  });

  it('loops seamlessly back to the first note', () => {
    const opts = { countIn: 4, metronome: false, loop: true };
    const e = beatEvent(score, onsets, 4 + score.totalBeats, opts);
    expect(e.done).toBe(false);
    expect(e.noteIndex).toBe(0);
    expect(e.pass).toBe(1);
    expect(beatEvent(score, onsets, 4 + 3 * score.totalBeats + 2, opts)).toMatchObject({ noteIndex: 2, pass: 3 });
  });
});
