/** The selected scale, kept in the URL hash (shareable, bookmarkable) and in local storage. */
import { asciiNameOf, parsePitchClass } from './music/pitch';
import { defaultSpec, normalizeSpec, SCALE_TYPES, type ScaleSpec, type ScaleType } from './music/scales';

const STORAGE_KEY = 'csc.selection';

export function specToQuery(spec: ScaleSpec): string {
  const p = new URLSearchParams({
    key: asciiNameOf(spec.tonic),
    type: spec.type,
    octaves: String(spec.octaves),
    start: String(spec.startOctave),
  });
  return p.toString();
}

export function specFromQuery(q: string): ScaleSpec | null {
  const p = new URLSearchParams(q);
  const tonic = parsePitchClass(p.get('key') ?? '');
  const type = p.get('type') as ScaleType | null;
  if (!tonic || !type || !SCALE_TYPES.some((t) => t.id === type)) return null;
  const octaves = Number(p.get('octaves')) || 1;
  const startOctave = Number(p.get('start')) || 0;
  return normalizeSpec({ tonic, type, octaves, startOctave });
}

export function loadSpec(): ScaleSpec {
  const fromHash = specFromQuery(location.hash.replace(/^#/, ''));
  if (fromHash) return fromHash;
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    const fromStore = stored ? specFromQuery(stored) : null;
    if (fromStore) return fromStore;
  } catch {
    // Storage can be unavailable (private browsing); fall through to the default.
  }
  return normalizeSpec(defaultSpec());
}

export function saveSpec(spec: ScaleSpec): void {
  const q = specToQuery(spec);
  history.replaceState(null, '', `#${q}`);
  try {
    localStorage.setItem(STORAGE_KEY, q);
  } catch {
    // Ignore: the hash still holds the selection.
  }
}

export type Mode = 'learn' | 'tune';
const MODE_KEY = 'csc.mode';
const PLAYBACK_KEY = 'csc.playback';

export interface StoredPlayback {
  tempo: number;
  metronome: boolean;
  loop: boolean;
  countIn: boolean;
  drone: boolean;
}

export const DEFAULT_PLAYBACK: StoredPlayback = { tempo: 60, metronome: true, loop: false, countIn: true, drone: false };

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not persisted; fine.
  }
}

export function loadMode(): Mode {
  return read(MODE_KEY) === 'tune' ? 'tune' : 'learn';
}

export function saveMode(mode: Mode): void {
  write(MODE_KEY, mode);
}

export function loadPlayback(): StoredPlayback {
  const out = { ...DEFAULT_PLAYBACK };
  try {
    const raw = JSON.parse(read(PLAYBACK_KEY) ?? '{}') as Partial<StoredPlayback>;
    if (typeof raw.tempo === 'number' && raw.tempo >= 30 && raw.tempo <= 200) out.tempo = Math.round(raw.tempo);
    // The drone isn't remembered: it always starts off, and is turned on per session.
    for (const k of ['metronome', 'loop', 'countIn'] as const) {
      if (typeof raw[k] === 'boolean') out[k] = raw[k];
    }
  } catch {
    // Corrupt value: use the defaults.
  }
  return out;
}

export function savePlayback(p: StoredPlayback): void {
  write(PLAYBACK_KEY, JSON.stringify(p));
}
