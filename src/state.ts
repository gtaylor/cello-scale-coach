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
