/** Tune mode score history, kept in this browser's local storage only. */

export interface Attempt {
  /** Milliseconds since the epoch. */
  at: number;
  score: number;
  meanAbsCents: number | null;
  missed: number;
  notes: number;
}

const KEY = 'csc.tuneHistory';
const MAX_PER_SCALE = 200;

type Store = Record<string, Attempt[]>;

function load(): Store {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Store) : {};
  } catch {
    return {};
  }
}

function save(store: Store): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(store));
  } catch {
    // Storage full or unavailable: history lasts for this visit only.
  }
}

/** History for one scale, oldest first. `scaleKey` identifies the scale and octave range. */
export function attemptsFor(scaleKey: string): Attempt[] {
  const list = load()[scaleKey];
  return Array.isArray(list) ? list.filter((a) => a && typeof a.score === 'number' && typeof a.at === 'number') : [];
}

export function addAttempt(scaleKey: string, attempt: Attempt): Attempt[] {
  const store = load();
  const list = [...(Array.isArray(store[scaleKey]) ? store[scaleKey] : []), attempt].slice(-MAX_PER_SCALE);
  store[scaleKey] = list;
  save(store);
  return list;
}

export function clearAttempts(scaleKey: string): void {
  const store = load();
  delete store[scaleKey];
  save(store);
}

const A4_KEY = 'csc.a4';

export function loadA4(): number {
  try {
    const v = Number(localStorage.getItem(A4_KEY));
    return v >= 430 && v <= 450 ? v : 440;
  } catch {
    return 440;
  }
}

export function saveA4(a4: number): void {
  try {
    localStorage.setItem(A4_KEY, String(a4));
  } catch {
    // Ignore.
  }
}
