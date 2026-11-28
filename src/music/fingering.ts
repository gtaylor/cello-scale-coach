/**
 * Suggested cello fingerings for a scale.
 *
 * The hand is modelled as a "frame": where the hand sits along the fingerboard and
 * which shape it takes. Each note is then played on a string with a finger the frame
 * allows. A shortest-path search over the whole scale (up and down) picks the
 * sequence with the least effort, where effort encodes common cello practice:
 *
 * - Neck positions (half to fourth): fingers 1-4 a semitone apart, or with a
 *   whole-tone extension between 1 and 2.
 * - Upper neck positions (above fourth, before thumb): fingers 1-3 only.
 * - Thumb position: thumb plus fingers 1-3, each a semitone or tone apart,
 *   spanning at most a perfect fourth.
 * - Shifts cost more than string crossings, a shift during an open string is
 *   cheap, shifting and crossing at once is discouraged, and ascending shifts
 *   should land on a lower finger (descending shifts on a higher one).
 * - High positions on the lower strings are discouraged, as are open strings in
 *   high positions.
 */
import { STRINGS } from './cello';

export type Finger = 0 | 1 | 2 | 3 | 4 | 'T';

export type Frame =
  | { kind: 'neck'; base: number; ext: boolean }
  | { kind: 'upper'; base: number; shape: readonly [number, number] }
  | { kind: 'thumb'; base: number; shape: readonly [number, number, number] };

export interface NoteFingering {
  string: number;
  finger: Finger;
  frame: Frame;
  /** Position label such as "½", "1st", "4th" or "Thumb". */
  position: string;
  /** True when this note starts a new hand position (a shift) compared with the previous note. */
  shift: boolean;
  /** True when the hand is in an extended shape. */
  extended: boolean;
  /** Position label to print under this note, or null when the hand has not moved. */
  positionMark: string | null;
}

const NECK_POSITION_NAMES: Record<number, string> = {
  1: '½',
  2: '1st',
  3: '2nd',
  4: '2½',
  5: '3rd',
  6: '3½',
  7: '4th',
};

function upperPositionName(base: number): string {
  if (base <= 9) return '5th';
  if (base <= 11) return '6th';
  return '7th';
}

export function positionName(frame: Frame): string {
  switch (frame.kind) {
    case 'neck':
      // An extension from half position is usually read as first position with a
      // backward extension; other extensions are named after their first finger.
      return frame.ext && frame.base === 1 ? '1st' : NECK_POSITION_NAMES[frame.base];
    case 'upper':
      return upperPositionName(frame.base);
    case 'thumb':
      return 'Thumb';
  }
}

export function frameKey(f: Frame): string {
  switch (f.kind) {
    case 'neck':
      return `n${f.base}${f.ext ? 'x' : ''}`;
    case 'upper':
      return `u${f.base}:${f.shape.join('')}`;
    case 'thumb':
      return `t${f.base}:${f.shape.join('')}`;
  }
}

/** Semitone offset above the open string for each finger the frame provides. */
export function fingerOffsets(f: Frame): Array<[Finger, number]> {
  switch (f.kind) {
    case 'neck': {
      const p = f.base;
      return f.ext
        ? [[1, p], [2, p + 2], [3, p + 3], [4, p + 4]]
        : [[1, p], [2, p + 1], [3, p + 2], [4, p + 3]];
    }
    case 'upper': {
      const [a, b] = f.shape;
      return [[1, f.base], [2, f.base + a], [3, f.base + a + b]];
    }
    case 'thumb': {
      const [a, b, c] = f.shape;
      const t = f.base;
      return [['T', t], [1, t + a], [2, t + a + b], [3, t + a + b + c]];
    }
  }
}

/** Where finger 1 sits, used to measure shift distance. */
function anchor(f: Frame): number {
  return f.kind === 'thumb' ? f.base + f.shape[0] : f.base;
}

function buildFrames(): Frame[] {
  const frames: Frame[] = [];
  for (let p = 1; p <= 7; p++) {
    frames.push({ kind: 'neck', base: p, ext: false });
    frames.push({ kind: 'neck', base: p, ext: true });
  }
  for (let p = 8; p <= 12; p++) {
    for (const a of [1, 2, 3])
      for (const b of [1, 2, 3]) if (a + b <= 4) frames.push({ kind: 'upper', base: p, shape: [a, b] });
  }
  for (let t = 7; t <= 26; t++) {
    for (const a of [1, 2, 3])
      for (const b of [1, 2, 3])
        for (const c of [1, 2, 3]) {
          const wide = [a, b, c].filter((x) => x === 3).length;
          // A tetrachord of semitones and tones; one augmented second (for harmonic minor) is allowed.
          if (wide <= 1 && a + b + c <= (wide ? 6 : 5)) frames.push({ kind: 'thumb', base: t, shape: [a, b, c] });
        }
  }
  return frames;
}

const FRAMES = buildFrames();

interface State {
  string: number;
  finger: Finger;
  frame: Frame;
}

function statesFor(midi: number): State[] {
  const out: State[] = [];
  for (const s of STRINGS) {
    const o = midi - s.openMidi;
    if (o < 0 || o > s.maxOffset) continue;
    for (const frame of FRAMES) {
      if (o === 0) {
        if (frame.kind === 'neck') out.push({ string: s.index, finger: 0, frame });
        continue;
      }
      for (const [finger, off] of fingerOffsets(frame)) {
        if (off === o) out.push({ string: s.index, finger, frame });
      }
    }
  }
  return out;
}

const LOW_STRING_HEIGHT_WEIGHT = [0.9, 0.55, 0.2, 0];

function stateCost(st: State): number {
  let c = 0;
  const f = st.frame;
  const a = anchor(f);
  if (st.finger === 0) {
    c += f.base <= 4 ? 0.2 : 1.5;
  }
  if (f.kind === 'neck') {
    if (f.ext) c += 0.6;
  } else if (f.kind === 'upper') {
    c += 0.4;
    // Wide shapes get harder as the hand moves up the string.
    if (f.shape[0] + f.shape[1] === 4 && f.base >= 10) c += 0.5;
    if (f.shape.includes(3)) c += 0.8;
  } else {
    c += 0.5;
    if (f.base < 10) c += (10 - f.base) * 0.4;
    if (f.shape[0] + f.shape[1] + f.shape[2] >= 5) c += 0.2;
    if (f.shape.includes(3)) c += 0.8;
  }
  if (a > 7) c += (a - 7) * LOW_STRING_HEIGHT_WEIGHT[st.string];
  return c;
}

const OFFSET_CACHE = new WeakMap<Frame, Map<Finger, number>>();

function offsetOf(f: Frame, finger: Finger): number | undefined {
  let m = OFFSET_CACHE.get(f);
  if (!m) {
    m = new Map(fingerOffsets(f));
    OFFSET_CACHE.set(f, m);
  }
  return m.get(finger);
}

function fingerRank(f: Finger): number {
  return f === 'T' ? 0.5 : f;
}

/** True when two frames differ only by an extension or a change of hand shape. */
function sameHandPlace(a: Frame, b: Frame): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'neck' && b.kind === 'neck') {
    if (a.base === b.base) return true;
    // Closed p and extended p-1 share fingers 2-4: a backward extension.
    if (!a.ext && b.ext && b.base === a.base - 1) return true;
    if (a.ext && !b.ext && a.base === b.base - 1) return true;
    return false;
  }
  return a.base === b.base;
}

function transitionCost(a: State, b: State, ascending: boolean): number {
  let c = 0;
  const crossing = a.string !== b.string;
  if (crossing) {
    c += Math.abs(a.string - b.string) === 1 ? 1 : 8;
    // Crossing against the direction of the scale means doubling back.
    if (ascending ? b.string < a.string : b.string > a.string) c += 3;
  }
  // Frames are shared objects from FRAMES, so identity means the same frame.
  if (a.frame === b.frame) {
    // Above the neck, steps should use neighbouring fingers rather than skip one.
    if (!crossing && a.frame.kind !== 'neck' && a.finger !== 0 && b.finger !== 0) {
      const gap = Math.abs(fingerRank(a.finger) - fingerRank(b.finger));
      if (gap > 1.01) c += 0.6;
    }
    return c;
  }

  const openInvolved = a.finger === 0 || b.finger === 0;
  if (sameHandPlace(a.frame, b.frame)) {
    if (openInvolved) return c + 0.3;
    // Extending or reshaping the hand keeps one finger planted: either the finger
    // just played or the next one must sit at the same place in both shapes.
    const planted =
      offsetOf(a.frame, a.finger) === offsetOf(b.frame, a.finger) ||
      offsetOf(a.frame, b.finger) === offsetOf(b.frame, b.finger);
    return c + (planted ? 1 : 50);
  }

  const d = Math.abs(anchor(a.frame) - anchor(b.frame));
  let shift = 3 + 0.35 * d;
  if (a.frame.kind !== b.frame.kind && (a.frame.kind === 'thumb' || b.frame.kind === 'thumb')) shift += 1.5;
  if (openInvolved) {
    shift *= 0.4;
  } else {
    if (crossing) shift += 3;
    const ra = fingerRank(a.finger);
    const rb = fingerRank(b.finger);
    if (ascending ? rb > ra : rb < ra) shift += 1.5;
    // Shifting the wrong way along the string relative to the scale direction.
    const movedUp = anchor(b.frame) > anchor(a.frame);
    if (!crossing && movedUp !== ascending) shift += 2;
  }
  return c + shift;
}

/** Choose a fingering for each note of a scale given as MIDI numbers in playing order. */
export function fingerScale(midis: readonly number[]): NoteFingering[] {
  if (midis.length === 0) return [];
  const layers = midis.map(statesFor);
  layers.forEach((l, i) => {
    if (l.length === 0) throw new Error(`No way to play midi ${midis[i]} on the cello`);
  });

  let cost = layers[0].map(stateCost);
  const back: number[][] = [layers[0].map(() => -1)];
  for (let i = 1; i < layers.length; i++) {
    const ascending = midis[i] > midis[i - 1];
    const prev = layers[i - 1];
    const cur = layers[i];
    const nextCost: number[] = new Array(cur.length);
    const nextBack: number[] = new Array(cur.length);
    for (let j = 0; j < cur.length; j++) {
      const unary = stateCost(cur[j]);
      let best = Infinity;
      let bestK = -1;
      for (let k = 0; k < prev.length; k++) {
        const v = cost[k] + transitionCost(prev[k], cur[j], ascending);
        if (v < best) {
          best = v;
          bestK = k;
        }
      }
      nextCost[j] = best + unary;
      nextBack[j] = bestK;
    }
    cost = nextCost;
    back.push(nextBack);
  }

  let j = 0;
  for (let k = 1; k < cost.length; k++) if (cost[k] < cost[j]) j = k;
  const path: State[] = new Array(layers.length);
  for (let i = layers.length - 1; i >= 0; i--) {
    path[i] = layers[i][j];
    j = back[i][j];
  }

  let lastFingered: State | null = null;
  let lastMark: string | null = null;
  return path.map((st, i) => {
    const prev = i > 0 ? path[i - 1] : null;
    const shift =
      prev !== null && st.finger !== 0 && prev.finger !== 0 && !sameHandPlace(prev.frame, st.frame);
    const position = positionName(st.frame);
    let positionMark: string | null = null;
    if (st.finger !== 0) {
      const moved = lastFingered === null || !sameHandPlace(lastFingered.frame, st.frame);
      // Thumb-to-thumb moves are shown by the fingering itself; label only on entering thumb position.
      if (moved && !(position === 'Thumb' && lastMark === 'Thumb')) positionMark = position;
      if (positionMark) lastMark = positionMark;
      lastFingered = st;
    }
    return {
      string: st.string,
      finger: st.finger,
      frame: st.frame,
      position,
      shift,
      extended: st.frame.kind === 'neck' && st.frame.ext,
      positionMark,
    };
  });
}
