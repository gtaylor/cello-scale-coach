import './styles.css';
import 'vexflow/bravura';
import { buildScore, type Score } from './music/score';
import { fullNameOf } from './music/pitch';
import { STRINGS } from './music/cello';
import { ScoreView } from './notation/scoreView';
import { createPicker } from './ui/picker';
import { loadMode, loadPlayback, loadSpec, saveMode, savePlayback, saveSpec, specToQuery, type Mode } from './state';
import type { ScaleSpec } from './music/scales';
import { Player } from './audio/player';
import { createLearnPanel } from './ui/learn';
import { TuneMode } from './ui/tune';

const titleEl = document.getElementById('scale-title')!;
const detailEl = document.getElementById('note-detail')!;
let score: Score;
let mode: Mode = 'learn';

const view = new ScoreView(document.getElementById('score')!, {
  onNoteTap: (i) => {
    // While playing or listening, the highlight follows the music; a tap only shows details.
    if (!player.isPlaying && !tune.listening) view.highlight(i, { scroll: false });
    showDetail(i);
  },
});

// ---- Learn mode ----
const playback = loadPlayback();

function idleStatus(): string {
  const secs = Math.round((score.totalBeats * 60) / playback.tempo);
  return `${score.notes.length} notes · ${secs < 60 ? `${secs} s` : `${Math.floor(secs / 60)} min ${secs % 60} s`}`;
}

const player = new Player(playback, {
  onNote: (i) => view.highlight(i),
  onBeat: ({ countIn, pass, beatInBar }) => {
    learn.setBeat(beatInBar);
    if (countIn !== null) learn.setStatus(`Count-in · ${countIn}`);
    else learn.setStatus(playback.loop ? `Playing · pass ${(pass ?? 0) + 1}` : 'Playing');
  },
  onStop: () => {
    learn.setPlaying(false);
    view.highlight(null);
    learn.setStatus(idleStatus());
  },
});

const learn = createLearnPanel(document.getElementById('learn-panel')!, playback, {
  onPlay: () => {
    learn.setPlaying(true);
    detailEl.textContent = '';
    learn.setStatus(playback.countIn ? 'Count-in' : 'Playing');
    void player.start(score);
  },
  onStop: () => player.stop(),
  onChange: (change) => {
    Object.assign(playback, change);
    savePlayback(playback);
    player.update(change);
    if (!player.isPlaying) learn.setStatus(idleStatus());
  },
});

// ---- Tune mode ----
const tunePanelEl = document.getElementById('tune-panel')!;
const tuneResultsEl = document.getElementById('tune-results')!;
const tune = new TuneMode({
  view,
  panel: tunePanelEl,
  results: tuneResultsEl,
  onListen: () => player.stop(),
});

// Keep the highlighted line clear of the pinned controls when scrolling to it.
const learnPanelEl = document.getElementById('learn-panel')!;
const pinnedObserver = new ResizeObserver(() => {
  const h = Math.max(learnPanelEl.offsetHeight, tunePanelEl.offsetHeight);
  document.documentElement.style.setProperty('--transport-h', `${h}px`);
});
pinnedObserver.observe(learnPanelEl);
pinnedObserver.observe(tunePanelEl);

// Audio stops when the page is hidden on iPhone anyway; stop cleanly so the UI matches.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    player.stop();
    tune.stop();
  }
});

// ---- Mode switch ----
const tabs = [...document.querySelectorAll<HTMLButtonElement>('.mode-switch button')];
function setMode(next: Mode) {
  mode = next;
  if (mode !== 'learn') player.stop();
  if (mode === 'tune') tune.show();
  else tune.hide();
  tuneResultsEl.hidden = mode !== 'tune';
  for (const t of tabs) {
    const on = t.dataset.mode === mode;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    document.getElementById(t.getAttribute('aria-controls')!)!.hidden = !on;
  }
  saveMode(mode);
}
for (const t of tabs) t.addEventListener('click', () => setMode(t.dataset.mode as Mode));
setMode(loadMode());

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
  const extra = mode === 'tune' ? tune.detailFor(i) : '';
  detailEl.textContent = `${fullNameOf(n.pitch)} · ${s.name} string (${s.roman}) · ${fingerName(f.finger)}${where}${extra ? ` · ${extra}` : ''}`;
}

function show(spec: ScaleSpec) {
  player.stop();
  score = buildScore(spec);
  titleEl.textContent = score.title;
  detailEl.textContent = '';
  view.highlight(null);
  view.clearColors();
  view.render(score);
  saveSpec(spec);
  learn.setStatus(idleStatus());
  tune.setScore(score, specToQuery(spec));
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
