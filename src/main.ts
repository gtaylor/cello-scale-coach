import './styles.css';
import 'vexflow/bravura';
import { buildScore, type Score } from './music/score';
import { fullNameOf } from './music/pitch';
import { STRINGS } from './music/cello';
import { ScoreView } from './notation/scoreView';
import { createPicker } from './ui/picker';
import { loadSpec, saveSpec } from './state';
import type { ScaleSpec } from './music/scales';

const titleEl = document.getElementById('scale-title')!;
const detailEl = document.getElementById('note-detail')!;
let score: Score;

const view = new ScoreView(document.getElementById('score')!, {
  onNoteTap: (i) => {
    view.highlight(i, { scroll: false });
    showDetail(i);
  },
});

function fingerName(f: Score['notes'][number]['fingering']['finger']): string {
  if (f === 0) return 'open string';
  if (f === 'T') return 'thumb';
  return `finger ${f}`;
}

function showDetail(i: number) {
  const n = score.notes[i];
  const f = n.fingering;
  const s = STRINGS[f.string];
  const where = f.finger === 0 ? '' : ` · ${f.position === 'Thumb' ? 'thumb position' : f.position === '½' ? 'half position' : `${f.position} position`}${f.extended ? ', extended' : ''}`;
  detailEl.textContent = `${fullNameOf(n.pitch)} · ${s.name} string (${s.roman}) · ${fingerName(f.finger)}${where}`;
}

function show(spec: ScaleSpec) {
  score = buildScore(spec);
  titleEl.textContent = score.title;
  detailEl.textContent = '';
  view.highlight(null);
  view.clearColors();
  view.render(score);
  saveSpec(spec);
}

const initial = loadSpec();
const picker = createPicker(document.getElementById('picker')!, initial, show);

// Follow edits to the URL hash (e.g. a pasted link) without a reload.
window.addEventListener('hashchange', () => {
  const spec = loadSpec();
  picker.set(spec);
  show(spec);
});

// Render once the notation font is ready so glyph metrics are right.
document.fonts.load('30px Bravura').finally(() => show(initial));
