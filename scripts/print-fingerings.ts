import { buildScale, normalizeSpec, type ScaleType } from '../src/music/scales';
import { parsePitchClass, fullNameOf } from '../src/music/pitch';
import { fingerScale } from '../src/music/fingering';
import { STRINGS } from '../src/music/cello';

const [tonic = 'C', type = 'major', oct = '2', start] = process.argv.slice(2);
const spec = normalizeSpec({ tonic: parsePitchClass(tonic)!, type: type as ScaleType, octaves: +oct, startOctave: start ? +start : 0 });
const notes = buildScale(spec);
const f = fingerScale(notes.map((n) => n.midi));
let last = '';
const out: string[] = [];
notes.forEach((n, i) => {
  const x = f[i];
  const pos = x.positionMark ?? "";
  const tag = pos && pos !== last ? `[${pos}]` : '';
  if (pos) last = pos;
  out.push(`${tag}${fullNameOf(n.pitch)}:${STRINGS[x.string].name}${x.finger}`);
});
console.log(`${tonic} ${type} ${spec.octaves}oct from ${spec.startOctave}:\n  ` + out.join(' '));
