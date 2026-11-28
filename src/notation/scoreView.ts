/**
 * Renders a Score as sheet music with VexFlow, one SVG per line (system), and
 * exposes per-note highlighting and colouring for Learn and Tune modes.
 */
import {
  Accidental,
  BarlineType,
  Dot,
  Formatter,
  Renderer,
  Stave,
  StaveNote,
  Voice,
} from 'vexflow/bravura';
import type { Score, ScoreNote } from '../music/score';
import { STRINGS } from '../music/cello';

const SVG_NS = 'http://www.w3.org/2000/svg';
const THUMB_GLYPH = '';
const MIN_NOTE_AREA = 116;
const SIDE_PAD = 2;
const STEM = 35;

interface NoteRef {
  index: number;
  system: number;
  x: number;
  group: SVGGElement | null;
  marks: SVGElement[];
  backdrop: SVGRectElement | null;
}

export interface ScoreViewOptions {
  onNoteTap?: (index: number) => void;
}

function vfKey(n: ScoreNote): string {
  const acc = { [-2]: 'bb', [-1]: 'b', 0: '', 1: '#', 2: '##' }[n.pitch.alter] ?? '';
  return `${n.pitch.letter.toLowerCase()}${acc}/${n.pitch.octave}`;
}

function vfDuration(beats: number): { duration: string; dots: number } {
  switch (beats) {
    case 4:
      return { duration: 'w', dots: 0 };
    case 3:
      return { duration: 'h', dots: 1 };
    case 2:
      return { duration: 'h', dots: 0 };
    default:
      return { duration: 'q', dots: 0 };
  }
}

function fingerText(n: ScoreNote): string {
  const f = n.fingering.finger;
  return f === 'T' ? THUMB_GLYPH : String(f);
}

function svgText(x: number, y: number, text: string, cls: string): SVGTextElement {
  const t = document.createElementNS(SVG_NS, 'text');
  t.setAttribute('x', x.toFixed(1));
  t.setAttribute('y', y.toFixed(1));
  t.setAttribute('class', cls);
  t.setAttribute('text-anchor', 'middle');
  t.textContent = text;
  return t;
}

export class ScoreView {
  private readonly root: HTMLElement;
  private readonly opts: ScoreViewOptions;
  private score: Score | null = null;
  private refs: NoteRef[] = [];
  private systems: HTMLElement[] = [];
  private active: number | null = null;
  private colors = new Map<number, string>();
  private lastWidth = 0;
  private resizeObserver: ResizeObserver;

  constructor(root: HTMLElement, opts: ScoreViewOptions = {}) {
    this.root = root;
    this.opts = opts;
    this.resizeObserver = new ResizeObserver(() => {
      const w = this.root.clientWidth;
      if (this.score && Math.abs(w - this.lastWidth) > 4) this.render(this.score);
    });
    this.resizeObserver.observe(root);
  }

  render(score: Score): void {
    this.score = score;
    const width = Math.max(260, this.root.clientWidth);
    this.lastWidth = width;
    this.root.replaceChildren();
    this.refs = [];
    this.systems = [];

    const perSystem = this.measuresPerSystem(score, width);
    for (let m = 0, sys = 0; m < score.measures.length; m += perSystem, sys++) {
      this.renderSystem(score, sys, m, Math.min(score.measures.length, m + perSystem), width);
    }
    this.refs.sort((a, b) => a.index - b.index);
    if (this.active !== null) this.highlight(this.active, { scroll: false });
    for (const [i, c] of this.colors) this.applyColor(i, c);
  }

  /** Highlight one note (or none). Used to follow playback or the player's pitch. */
  highlight(index: number | null, { scroll = true } = {}): void {
    if (this.active !== null) this.setActiveClass(this.active, false);
    this.active = index;
    if (index === null) return;
    this.setActiveClass(index, true);
    if (scroll) {
      const ref = this.refs[index];
      this.systems[ref?.system]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }

  /** Colour a note, e.g. by intonation. Pass null to clear. */
  setNoteColor(index: number, color: string | null): void {
    if (color === null) this.colors.delete(index);
    else this.colors.set(index, color);
    this.applyColor(index, color);
  }

  clearColors(): void {
    for (const i of [...this.colors.keys()]) this.setNoteColor(i, null);
  }

  destroy(): void {
    this.resizeObserver.disconnect();
  }

  private setActiveClass(index: number, on: boolean): void {
    const ref = this.refs[index];
    if (!ref) return;
    ref.group?.classList.toggle('is-active', on);
    ref.backdrop?.classList.toggle('is-active', on);
    for (const el of ref.marks) el.classList.toggle('is-active', on);
  }

  private applyColor(index: number, color: string | null): void {
    const ref = this.refs[index];
    if (!ref) return;
    for (const el of [ref.group, ...ref.marks]) {
      if (!el) continue;
      el.classList.toggle('is-colored', color !== null);
      if (color) el.style.setProperty('--note-color', color);
      else el.style.removeProperty('--note-color');
    }
  }

  private measuresPerSystem(score: Score, width: number): number {
    const sig = Math.abs(keyAccidentalCount(score.keySignature));
    const header = 40 + sig * 11;
    return Math.max(1, Math.min(4, Math.floor((width - header - 2 * SIDE_PAD) / MIN_NOTE_AREA)));
  }

  private renderSystem(score: Score, sys: number, from: number, to: number, width: number): void {
    const measures = score.measures.slice(from, to);

    const build = (y: number) => {
      // Staves with their modifiers, then share the remaining width equally among notes.
      const staves = measures.map((m, i) => {
        const s = new Stave(0, y, 400);
        const prevClef = m.index > 0 ? score.measures[m.index - 1].clef : null;
        if (i === 0) {
          s.addClef(m.clef).addKeySignature(score.keySignature);
          if (m.index === 0) s.addTimeSignature('4/4');
        } else if (m.clef !== prevClef) {
          s.addClef(m.clef, 'small');
        }
        if (m.index === score.measures.length - 1) s.setEndBarType(BarlineType.END);
        return s;
      });
      const modWidths = staves.map((s) => s.getNoteStartX() - s.getX() + 10);
      const noteArea = (width - 2 * SIDE_PAD - modWidths.reduce((a, b) => a + b, 0)) / staves.length;
      let x = SIDE_PAD;
      staves.forEach((s, i) => {
        s.setX(x);
        s.setWidth(modWidths[i] + noteArea);
        x += modWidths[i] + noteArea;
      });

      const voices: Voice[] = [];
      const noteSets: Array<Array<{ note: ScoreNote; vf: StaveNote }>> = [];
      measures.forEach((m, i) => {
        const set = m.noteIndices.map((ni) => {
          const note = score.notes[ni];
          const { duration, dots } = vfDuration(note.beats);
          const vf = new StaveNote({ keys: [vfKey(note)], duration, clef: m.clef, dots });
          if (dots) Dot.buildAndAttach([vf], { all: true });
          return { note, vf };
        });
        for (const { vf } of set) vf.setStave(staves[i]);
        const voice = new Voice({ numBeats: score.beatsPerMeasure, beatValue: 4 }).setStrict(false);
        voice.addTickables(set.map((s) => s.vf));
        voices.push(voice);
        noteSets.push(set);
      });
      Accidental.applyAccidentals(voices, score.keySignature);
      voices.forEach((v, i) => new Formatter().joinVoices([v]).formatToStave([v], staves[i]));
      return { staves, voices, noteSets };
    };

    // First pass at y = 0 to measure how far notes, stems and annotations reach.
    const probe = build(0);
    const ext = this.extents(probe.staves, probe.noteSets);
    const top = ext.positionY - 14;
    const offset = -top + 4;
    const layout = build(offset);
    const height = ext.stringY + 8 - top + 4;

    const div = document.createElement('div');
    div.className = 'score-system';
    this.root.appendChild(div);
    this.systems.push(div);

    const renderer = new Renderer(div, Renderer.Backends.SVG);
    renderer.resize(width, height);
    const ctx = renderer.getContext();
    const svg = div.querySelector('svg')!;
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.removeAttribute('height');
    svg.style.width = '100%';
    svg.style.height = 'auto';
    const backdrops = document.createElementNS(SVG_NS, 'g');
    backdrops.setAttribute('class', 'backdrops');
    svg.appendChild(backdrops);

    layout.staves.forEach((s) => s.setContext(ctx).draw());
    layout.voices.forEach((v, i) => v.draw(ctx, layout.staves[i]));

    const marks = document.createElementNS(SVG_NS, 'g');
    marks.setAttribute('class', 'marks');
    marks.setAttribute('stroke', 'none');
    svg.appendChild(marks);
    const fingerY = ext.fingerY + offset;
    const stringY = ext.stringY + offset;
    const positionY = ext.positionY + offset;
    const staffBottom = layout.staves[0].getYForLine(4) + 6;

    layout.noteSets.flat().forEach(({ note, vf }) => {
      const cx = vf.getAbsoluteX() + vf.getGlyphWidth() / 2;
      const group = (vf.getSVGElement() as SVGGElement | undefined) ?? null;
      group?.classList.add('sc-note');
      group?.setAttribute('data-index', String(note.index));

      const backdrop = document.createElementNS(SVG_NS, 'rect');
      backdrop.setAttribute('x', (cx - 13).toFixed(1));
      backdrop.setAttribute('y', (fingerY - 17).toFixed(1));
      backdrop.setAttribute('width', '26');
      backdrop.setAttribute('height', (Math.max(staffBottom, stringY + 5) - (fingerY - 17)).toFixed(1));
      backdrop.setAttribute('rx', '6');
      backdrop.setAttribute('class', 'note-backdrop');
      backdrop.setAttribute('stroke', 'none');
      backdrops.appendChild(backdrop);

      const noteMarks: SVGElement[] = [];
      const f = svgText(cx, fingerY, fingerText(note), note.fingering.finger === 'T' ? 'mark finger thumb' : 'mark finger');
      marks.appendChild(f);
      noteMarks.push(f);

      const prev = note.index > 0 ? score.notes[note.index - 1] : null;
      if (!prev || prev.fingering.string !== note.fingering.string) {
        const s = svgText(cx, stringY, STRINGS[note.fingering.string].roman, 'mark string');
        marks.appendChild(s);
        noteMarks.push(s);
      }
      if (note.fingering.positionMark) {
        const p = svgText(cx, positionY, note.fingering.positionMark, 'mark position');
        marks.appendChild(p);
        noteMarks.push(p);
      }
      this.refs.push({ index: note.index, system: sys, x: cx, group, marks: noteMarks, backdrop });
    });

    svg.addEventListener('click', (ev) => {
      if (!this.opts.onNoteTap) return;
      const rect = svg.getBoundingClientRect();
      const x = ((ev.clientX - rect.left) / rect.width) * width;
      let best: NoteRef | null = null;
      for (const r of this.refs) {
        if (r.system !== sys) continue;
        if (!best || Math.abs(r.x - x) < Math.abs(best.x - x)) best = r;
      }
      if (best && Math.abs(best.x - x) < 40) this.opts.onNoteTap(best.index);
    });
  }

  /** Vertical extents for a system laid out with its stave at y = 0. */
  private extents(staves: Stave[], noteSets: Array<Array<{ note: ScoreNote; vf: StaveNote }>>) {
    const staffTop = staves[0].getYForLine(0);
    const staffBottom = staves[0].getYForLine(4);
    let minY = staffTop;
    let maxY = staffBottom;
    for (const set of noteSets) {
      for (const { vf } of set) {
        const ys = vf.getYs();
        const up = vf.getStemDirection() === 1;
        const hasStem = vf.getDuration() !== 'w';
        minY = Math.min(minY, Math.min(...ys) - (up && hasStem ? STEM : 7));
        maxY = Math.max(maxY, Math.max(...ys) + (!up && hasStem ? STEM : 7));
      }
    }
    const fingerY = Math.min(staffTop - 12, minY - 8);
    const stringY = Math.max(staffBottom + 22, maxY + 18);
    // Position changes are marked above the fingers, string numbers below the staff.
    const positionY = fingerY - 18;
    return { fingerY, stringY, positionY };
  }
}

function keyAccidentalCount(spec: string): number {
  const SHARPS = ['C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#'];
  const FLATS = ['C', 'F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb', 'Cb'];
  const MINOR_SHARPS = ['A', 'E', 'B', 'F#', 'C#', 'G#', 'D#', 'A#'];
  const MINOR_FLATS = ['A', 'D', 'G', 'C', 'F', 'Bb', 'Eb', 'Ab'];
  const minor = spec.endsWith('m');
  const t = minor ? spec.slice(0, -1) : spec;
  const sharps = (minor ? MINOR_SHARPS : SHARPS).indexOf(t);
  if (sharps >= 0) return sharps;
  return -(minor ? MINOR_FLATS : FLATS).indexOf(t);
}
