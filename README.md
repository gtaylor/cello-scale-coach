# Cello Scale Coach

A browser app for learning cello scales and improving their intonation. Mobile-first
(iPhone Chrome is the main target), and a static client-side app that deploys to
Cloudflare.

## What it does today

- Pick a key (all 15 major and 15 minor keys), a scale type (major, natural minor,
  harmonic minor, melodic minor), an octave count (1 to 4, as the cello's range allows),
  and a starting octave.
- See the scale as sheet music, ascending and descending, in bass, tenor and treble clef
  as the register needs, with the key signature.
- Suggested fingerings above each note (0 = open string, the thumb sign for thumb
  position), position changes above the fingers, and string changes below the staff
  (I = A, II = D, III = G, IV = C). Tap a note for its string, finger and position.

The selection is kept in the URL (so it can be bookmarked or shared) and on the device.

Learn mode (accompaniment, metronome, looping) and Tune mode (microphone, cents, scoring,
history) come next.

## How the fingerings are chosen

`src/music/fingering.ts` models the left hand as a frame (neck positions with or without
an extension, upper positions with three fingers, and thumb position) and runs a
shortest-path search over the whole scale, up and down. The costs encode common cello
practice: shifts cost more than string crossings, a shift during an open string is cheap,
shifting while crossing is discouraged, ascending shifts land on a lower finger, and high
positions on the lower strings are avoided. The results are suggestions; teachers and
editions differ, especially in thumb position.

To print the fingering for a scale from the command line:

```sh
npx tsx scripts/print-fingerings.ts D major 3     # key, type, octaves, [start octave]
```

## Code layout

- `src/music/` pure music logic with no DOM: pitch spelling, scales, cello strings and
  range, fingering, and `score.ts`, which lays a scale out as notes with rhythm, measures
  and clefs. Later modes read the same `Score` and refer to notes by `index`.
- `src/notation/scoreView.ts` renders a `Score` with VexFlow, one SVG per line, and has
  `highlight(index)` and `setNoteColor(index, color)` for Learn and Tune modes.
- `src/ui/picker.ts` the scale picker; `src/state.ts` the URL and storage state.

## Development

```sh
npm install
npm run dev        # local dev server
npm test           # unit tests
npm run build      # type check and build to dist/
```

## Deploying to Cloudflare

Either option works; nothing is configured yet.

- **Cloudflare Pages (Git integration):** connect this repository, set the build command
  to `npm run build` and the output directory to `dist`.
- **Workers static assets:** `npx wrangler login`, then `npm run deploy` (uses
  `wrangler.jsonc`).
