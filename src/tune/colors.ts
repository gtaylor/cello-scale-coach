/** Intonation bands and their colours, shared by the live meter, the notes and the legend. */

export interface Band {
  id: 'in-tune' | 'flat-close' | 'flat-off' | 'sharp-close' | 'sharp-off' | 'missed';
  label: string;
  color: string;
}

export const IN_TUNE_CENTS = 5;
export const CLOSE_CENTS = 15;

export const BANDS: Record<Band['id'], Band> = {
  'flat-off': { id: 'flat-off', label: `Flat > ${CLOSE_CENTS}¢`, color: '#1f5fae' },
  'flat-close': { id: 'flat-close', label: `Flat ${IN_TUNE_CENTS}–${CLOSE_CENTS}¢`, color: '#4f97d6' },
  'in-tune': { id: 'in-tune', label: `In tune ±${IN_TUNE_CENTS}¢`, color: '#24924a' },
  'sharp-close': { id: 'sharp-close', label: `Sharp ${IN_TUNE_CENTS}–${CLOSE_CENTS}¢`, color: '#e08a1e' },
  'sharp-off': { id: 'sharp-off', label: `Sharp > ${CLOSE_CENTS}¢`, color: '#c8362a' },
  missed: { id: 'missed', label: 'Missed', color: '#9a9087' },
};

export const LEGEND_ORDER: Band['id'][] = ['flat-off', 'flat-close', 'in-tune', 'sharp-close', 'sharp-off', 'missed'];

export function bandOf(cents: number | null): Band {
  if (cents === null) return BANDS.missed;
  const a = Math.abs(cents);
  if (a <= IN_TUNE_CENTS) return BANDS['in-tune'];
  if (cents < 0) return a <= CLOSE_CENTS ? BANDS['flat-close'] : BANDS['flat-off'];
  return a <= CLOSE_CENTS ? BANDS['sharp-close'] : BANDS['sharp-off'];
}

/** "+12¢ sharp", "−8¢ flat", "in tune". */
export function describeCents(cents: number): string {
  const r = Math.round(cents);
  if (Math.abs(cents) <= IN_TUNE_CENTS) return r === 0 ? 'in tune' : `${formatCents(r)} · in tune`;
  return `${formatCents(r)} ${r > 0 ? 'sharp' : 'flat'}`;
}

export function formatCents(c: number): string {
  const r = Math.round(c);
  return `${r > 0 ? '+' : r < 0 ? '−' : '±'}${Math.abs(r)}¢`;
}
