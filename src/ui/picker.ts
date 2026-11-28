/** Scale picker: key, scale type, octave count and starting octave. */
import { nameOf, pitchClassOf, midiOf, fullNameOf } from '../music/pitch';
import {
  normalizeSpec,
  octaveCountsFor,
  SCALE_TYPES,
  startOctavesFor,
  tonicsFor,
  type ScaleSpec,
  type ScaleType,
} from '../music/scales';

export interface Picker {
  set(spec: ScaleSpec): void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: Array<Node | string>) {
  const e = document.createElement(tag);
  Object.assign(e, props);
  e.append(...children);
  return e;
}

function field(label: string, control: HTMLElement): HTMLElement {
  const id = `f-${label.toLowerCase().replace(/\W+/g, '-')}`;
  control.id = id;
  return el('div', { className: 'field' }, el('label', { htmlFor: id, textContent: label }), control);
}

export function createPicker(root: HTMLElement, initial: ScaleSpec, onChange: (spec: ScaleSpec) => void): Picker {
  let spec = initial;

  const keySel = el('select');
  const typeSel = el('select');
  for (const t of SCALE_TYPES) typeSel.append(el('option', { value: t.id, textContent: t.label }));
  const octaves = el('div', { className: 'segmented', role: 'radiogroup' });
  octaves.setAttribute('aria-label', 'Octaves');
  const startSel = el('select');

  root.replaceChildren(
    el('div', { className: 'picker-grid' },
      field('Key', keySel),
      field('Scale', typeSel),
      el('div', { className: 'field field-wide' }, el('span', { className: 'label', textContent: 'Octaves' }), octaves),
      field('Starts on', startSel),
    ),
  );

  const update = (next: ScaleSpec) => {
    spec = normalizeSpec(next);
    sync();
    onChange(spec);
  };

  function sync() {
    keySel.replaceChildren(
      ...tonicsFor(spec.type).map((t) => {
        const o = el('option', { value: `${t.letter}${t.alter}`, textContent: nameOf(t) });
        o.selected = t.letter === spec.tonic.letter && t.alter === spec.tonic.alter;
        return o;
      }),
    );
    typeSel.value = spec.type;

    const counts = octaveCountsFor(spec.tonic);
    octaves.replaceChildren(
      ...[1, 2, 3, 4].map((n) => {
        const b = el('button', { type: 'button', textContent: String(n), disabled: !counts.includes(n) });
        b.setAttribute('role', 'radio');
        b.setAttribute('aria-checked', String(n === spec.octaves));
        b.addEventListener('click', () => update({ ...spec, octaves: n }));
        return b;
      }),
    );

    const starts = startOctavesFor(spec.tonic, spec.octaves);
    startSel.replaceChildren(
      ...starts.map((o) => {
        const p = { ...spec.tonic, octave: o };
        const top = { ...spec.tonic, octave: o + spec.octaves };
        const opt = el('option', { value: String(o), textContent: `${fullNameOf(p)} to ${fullNameOf(top)}` });
        opt.selected = o === spec.startOctave;
        return opt;
      }),
    );
    startSel.disabled = starts.length < 2;
  }

  keySel.addEventListener('change', () => {
    const [letter, alter] = [keySel.value[0], Number(keySel.value.slice(1))];
    const tonic = tonicsFor(spec.type).find((t) => t.letter === letter && t.alter === alter)!;
    // Keep the same register where possible when the key changes.
    const lowMidi = midiOf({ ...spec.tonic, octave: spec.startOctave });
    const starts = startOctavesFor(tonic, spec.octaves);
    const startOctave = starts.length
      ? starts.reduce((a, b) => (Math.abs(midiOf({ ...tonic, octave: b }) - lowMidi) < Math.abs(midiOf({ ...tonic, octave: a }) - lowMidi) ? b : a))
      : 0;
    update({ ...spec, tonic, startOctave });
  });
  typeSel.addEventListener('change', () => {
    const type = typeSel.value as ScaleType;
    // Keep the pitch class, preferring the conventional spelling for the new type.
    const pc = pitchClassOf(spec.tonic);
    const tonics = tonicsFor(type);
    const tonic = tonics.find((t) => t.letter === spec.tonic.letter && t.alter === spec.tonic.alter) ?? tonics.find((t) => pitchClassOf(t) === pc)!;
    update({ ...spec, type, tonic });
  });
  startSel.addEventListener('change', () => update({ ...spec, startOctave: Number(startSel.value) }));

  sync();
  return {
    set(next) {
      spec = normalizeSpec(next);
      sync();
    },
  };
}
