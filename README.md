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

### Learn mode

- Play the scale as accompaniment at 30 to 200 bpm, with the sheet music highlighting
  each note as it sounds. Tempo can change while playing.
- Switches for a metronome tap (accent on each bar), looping until stopped, a one-bar
  count-in, and a drone on the tonic for intonation work. Settings are remembered on the
  device, except the drone, which starts off each time the app opens.
- The controls stay pinned to the bottom of the screen while the music scrolls.

On iPhone the audio starts from the Play button, plays with the silent switch on, keeps
the screen awake while playing, and stops when the app goes to the background.

### Tune mode

- Tap the microphone and play the scale. The sheet music follows you note by note, and a
  live meter shows the note you are on and how many cents sharp or flat it is.
- Each note is coloured as you finish it: green within ±5¢, light and dark blue for flat,
  orange and red for sharp, grey if it was missed.
- At the end of the scale you get a score out of 100 (each note scores full marks within
  ±5¢, falling to nothing at ±40¢), the average deviation, and the note furthest off.
- Playing the first note again, mid-run or after finishing, clears the colours and starts
  a new run.
- Scores are kept per scale on this device, with a chart of recent runs and this
  session's progress. The reference pitch (A = 436 to 445 Hz) can be changed.

The microphone needs an https page (or `localhost`). Browser echo cancellation, noise
suppression and automatic gain are turned off, since they distort sustained notes.

#### How pitch is measured

`src/tune/pitchDetector.ts` uses the McLeod Pitch Method (a normalised autocorrelation)
over about 85 ms of audio. It measures the waveform's period rather than looking for the
loudest frequency, so low notes still read in the right octave when a phone microphone
hears little of their fundamental. It also knows which notes of the scale to expect and
uses that to settle octave ambiguity (never to adjust cents). `src/tune/tracker.ts`
follows the player through the scale and takes each note's median after the first
100 ms, which leaves out the slide into the note and averages out vibrato. The tests
check the detector to within 2 cents from open C to D6, including tones with no
fundamental at all, and score a synthetic two-octave scale played with known intonation.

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
- `src/audio/` Learn mode playback: `timeline.ts` (pure: what happens on each beat,
  count-in and looping), `cello.ts` (the recorded solo cello), `engine.ts` (notes,
  click, drone, reverb and the iOS audio unlock) and `player.ts` (lookahead scheduler
  and highlight timing).
- `src/tune/` Tune mode logic with no DOM: pitch detection, the scale tracker and
  scoring, intonation colours, and the score history store. `src/audio/mic.ts` is the
  microphone input.
- `src/ui/picker.ts` the scale picker, `src/ui/learn.ts` the Learn controls,
  `src/ui/tune.ts` Tune mode's controls, results and history;
  `src/state.ts` the URL and storage state.

## The accompaniment sound

The accompaniment and drone are a recorded solo cello, played without vibrato: the
University of Iowa Electronic Music Studios'
[cello recordings](https://theremin.music.uiowa.edu/MIS-Pitches-2012/MISCello2012.html)
(arco, one file per note), which the studio makes freely available for any project
without restrictions. There is one recording per semitone from open C (C2) to A5, and
the top few notes of four-octave scales are A5 retuned. They are 45 mono MP3s, about
1.3 MB in all, in `public/samples/cello/`. The page starts downloading them a moment
after it loads; if they haven't arrived within 5 seconds of pressing Play, a synthesized
tone plays instead.

`scripts/build-cello-samples.py` makes them from the studio's AIFFs. The cellist's
intonation in those files is often 10 to 40 cents off the label, so the script measures
the pitch actually played on every take, picks the steadiest take nearest each semitone
(preferring the lowest position, as in a scale), trims and levels it, and stores its
exact pitch in `manifest.json`. `src/audio/cello.ts` retunes every note to exact equal
temperament from that, and also corrects the slightly different pitch at the start of
the bow stroke, so short notes at fast tempos are in tune as well. The recordings last
1.5 to 3 seconds; longer notes (slow tempos, the held final tonic, the drone) crossfade
back into the steady part of the stroke at a point where the waveforms line up, so the
level and tone hold steady.

## Development

```sh
npm install
npm run dev        # local dev server
npm test           # unit tests
npm run build      # type check and build to dist/
```

## Deploying to Cloudflare

The app deploys as a Cloudflare Worker that serves only static assets (`wrangler.jsonc`),
built and deployed by Cloudflare's Git integration (Workers Builds) on every push to
`main`. There is no server code.

One-time setup in the Cloudflare dashboard:

1. Workers & Pages, then Create, then Import a repository. Connect GitHub and pick
   `gtaylor/cello-scale-coach`.
2. Project name: `cello-scale-coach` (it must match `name` in `wrangler.jsonc`).
3. Build command: `npm run build`. Deploy command: `npx wrangler deploy`.
   Root directory: leave empty. Production branch: `main`.
4. Save and deploy. The app is served at `https://cello-scale-coach.<subdomain>.workers.dev`.

Pull requests get preview builds automatically if "Builds for non-production branches"
is on. `public/_headers` sets the microphone permission policy and long caching for
Vite's hashed assets.

To deploy by hand instead: `npx wrangler login`, then `npm run deploy`.
