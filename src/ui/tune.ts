/**
 * Tune mode: listens through the microphone, follows the player through the scale on
 * the sheet music, shows a live cents meter, colours each note by its intonation, and
 * scores each run, keeping a history of scores on this device.
 */
import type { Score } from '../music/score';
import { fullNameOf } from '../music/pitch';
import type { ScoreView } from '../notation/scoreView';
import { Microphone, MicUnavailable } from '../audio/mic';
import { IntonationListener } from '../tune/listener';
import { windowSizeFor } from '../tune/pitchDetector';
import type { LiveReading, NoteResult, RunResult, TrackerEvent } from '../tune/tracker';
import { BANDS, LEGEND_ORDER, bandOf, describeCents, IN_TUNE_CENTS } from '../tune/colors';
import { addAttempt, attemptsFor, clearAttempts, loadA4, saveA4, type Attempt } from '../tune/history';

const SHARP_NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const METER_RANGE = 50;

export interface TuneModeOptions {
  view: ScoreView;
  panel: HTMLElement;
  results: HTMLElement;
  /** Called when listening starts, so other audio (Learn) can stop. */
  onListen?: () => void;
}

export class TuneMode {
  private readonly view: ScoreView;
  private readonly panel: HTMLElement;
  private readonly results: HTMLElement;
  private readonly opts: TuneModeOptions;
  private readonly mic = new Microphone();
  private listener: IntonationListener | null = null;
  private score: Score | null = null;
  private scaleKey = '';
  private a4 = loadA4();
  /** Results by note index for the current or last run, for colours and tap details. */
  private noteCents = new Map<number, number | null>();
  /** Scores from this visit, per scale. */
  private session = new Map<string, number[]>();
  private lastResult: RunResult | null = null;
  private displayCents = 0;
  private lastLiveAt = 0;
  private clearArmed: ReturnType<typeof setTimeout> | null = null;

  private els!: {
    mic: HTMLButtonElement;
    status: HTMLElement;
    note: HTMLElement;
    cents: HTMLElement;
    needle: HTMLElement;
    meter: HTMLElement;
    level: HTMLElement;
    a4: HTMLSelectElement;
    last: HTMLElement;
    history: HTMLElement;
  };

  constructor(opts: TuneModeOptions) {
    this.opts = opts;
    this.view = opts.view;
    this.panel = opts.panel;
    this.results = opts.results;
    this.build();
  }

  get listening(): boolean {
    return this.mic.active;
  }

  /** A new scale was chosen (or re-rendered). */
  setScore(score: Score, scaleKey: string): void {
    this.score = score;
    this.scaleKey = scaleKey;
    this.noteCents.clear();
    this.lastResult = null;
    if (this.listener) this.listener = this.makeListener(this.listenerRate());
    this.renderLast();
    this.renderHistory();
    this.setIdleStatus();
    this.setLive(null);
  }

  /** Restore colours from the last run after the view re-renders or the mode is shown again. */
  show(): void {
    for (const [i, c] of this.noteCents) this.view.setNoteColor(i, bandOf(c).color);
  }

  /** Leaving Tune mode: stop listening and take the colours off the shared sheet. */
  hide(): void {
    this.stop();
    this.view.clearColors();
    this.view.highlight(null);
  }

  stop(): void {
    if (!this.mic.active) return;
    this.mic.stop();
    this.listener = null;
    this.setListeningUi(false);
    this.view.highlight(null);
    this.setLive(null);
    this.setIdleStatus();
  }

  /** Extra text for the note details line when a note is tapped. */
  detailFor(index: number): string {
    if (!this.noteCents.has(index)) return '';
    const c = this.noteCents.get(index)!;
    return c === null ? 'missed in the last run' : `last run ${describeCents(c)}`;
  }

  // ---- Listening ----

  private listenerRate = () => this.listener?.detector.sampleRate ?? 48000;

  private makeListener(sampleRate: number): IntonationListener {
    const targets = this.score!.notes.map((n) => n.midi);
    return new IntonationListener(targets, sampleRate, this.a4);
  }

  private async start(): Promise<void> {
    if (!this.score) return;
    this.opts.onListen?.();
    this.setStatus('Starting the microphone…');
    this.els.mic.disabled = true;
    try {
      await this.mic.start(windowSizeFor, (f) => {
        if (!this.listener || this.listener.detector.sampleRate !== f.sampleRate) this.listener = this.makeListener(f.sampleRate);
        const r = this.listener.process(f.samples, f.time);
        this.els.level.style.setProperty('--level', r.level.toFixed(3));
        for (const e of r.events) this.onEvent(e);
        this.onLive(r.live, f.time);
      });
      this.setListeningUi(true);
      this.setIdleStatus();
    } catch (e) {
      this.setListeningUi(false);
      this.setStatus(e instanceof MicUnavailable ? e.message : 'The microphone could not be started.', true);
    } finally {
      this.els.mic.disabled = false;
    }
  }

  private onEvent(e: TrackerEvent): void {
    const score = this.score!;
    switch (e.type) {
      case 'start':
      case 'restart':
        this.noteCents.clear();
        this.view.clearColors();
        this.lastResult = null;
        this.renderLast();
        break;
      case 'note':
        this.view.highlight(e.index);
        this.setStatus(`Note ${e.index + 1} of ${score.notes.length}`);
        break;
      case 'noteDone':
        this.recordNote(e.result);
        break;
      case 'finish':
        this.finishRun(e.result);
        break;
    }
  }

  private recordNote(r: NoteResult): void {
    this.noteCents.set(r.index, r.cents);
    this.view.setNoteColor(r.index, bandOf(r.cents).color);
  }

  private finishRun(result: RunResult): void {
    const score = this.score!;
    this.view.highlight(null);
    this.lastResult = result;
    const attempt: Attempt = {
      at: Date.now(),
      score: result.score,
      meanAbsCents: result.meanAbsCents === null ? null : Math.round(result.meanAbsCents * 10) / 10,
      missed: result.missed,
      notes: result.notes.length,
    };
    addAttempt(this.scaleKey, attempt);
    const s = this.session.get(this.scaleKey) ?? [];
    s.push(result.score);
    this.session.set(this.scaleKey, s);
    this.renderLast();
    this.renderHistory();
    this.setStatus(`Play ${fullNameOf(score.notes[0].pitch)} to go again`);
    this.results.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  private onLive(live: LiveReading | null, t: number): void {
    if (live) {
      this.lastLiveAt = t;
      this.setLive(live);
    } else if (t - this.lastLiveAt > 0.4) {
      this.setLive(null);
    }
  }

  // ---- Rendering ----

  private build(): void {
    this.panel.classList.remove('tune-soon');
    this.panel.innerHTML = `
      <div class="tune-row">
        <button type="button" class="play-btn mic-btn" aria-label="Start listening">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <g class="icon-mic"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M6 11a6 6 0 0 0 12 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M12 17v3.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></g>
            <rect class="icon-stop" x="6.5" y="6.5" width="11" height="11" rx="1.5"/>
          </svg>
          <span class="mic-level" aria-hidden="true"></span>
        </button>
        <div class="tune-readout">
          <div class="tune-head">
            <span class="tune-status" aria-live="polite"></span>
            <label class="a4-field"><span>A =</span>
              <select aria-label="Reference pitch for A">${[436, 437, 438, 439, 440, 441, 442, 443, 444, 445]
                .map((v) => `<option value="${v}">${v}</option>`)
                .join('')}</select>
            </label>
          </div>
          <div class="tune-live" aria-hidden="true">
            <span class="live-note">–</span>
            <div class="cents-meter">
              <span class="meter-zone"></span>
              <span class="meter-tick" style="--at:0"></span>
              <span class="meter-tick minor" style="--at:-25"></span>
              <span class="meter-tick minor" style="--at:25"></span>
              <span class="meter-needle"></span>
            </div>
            <span class="live-cents"></span>
          </div>
        </div>
      </div>`;

    this.results.innerHTML = `
      <div class="results-grid">
        <div class="last-run"></div>
        <div class="history"></div>
      </div>
      <div class="legend-row">${LEGEND_ORDER.map(
        (id) => `<span class="chip"><i style="background:${BANDS[id].color}"></i>${BANDS[id].label}</span>`,
      ).join('')}</div>`;

    const q = <T extends HTMLElement>(root: HTMLElement, s: string) => root.querySelector<T>(s)!;
    this.els = {
      mic: q(this.panel, '.mic-btn'),
      status: q(this.panel, '.tune-status'),
      note: q(this.panel, '.live-note'),
      cents: q(this.panel, '.live-cents'),
      needle: q(this.panel, '.meter-needle'),
      meter: q(this.panel, '.tune-live'),
      level: q(this.panel, '.mic-level'),
      a4: q(this.panel, '.a4-field select'),
      last: q(this.results, '.last-run'),
      history: q(this.results, '.history'),
    };
    this.els.meter.style.setProperty('--zone', String(IN_TUNE_CENTS / METER_RANGE));
    this.els.a4.value = String(this.a4);
    this.els.a4.addEventListener('change', () => {
      this.a4 = Number(this.els.a4.value);
      saveA4(this.a4);
      if (this.listener) this.listener = this.makeListener(this.listener.detector.sampleRate);
    });
    this.els.mic.addEventListener('click', () => (this.mic.active ? this.stop() : void this.start()));
    this.results.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('.clear-history');
      if (b) this.onClearHistory(b);
    });
  }

  private setListeningUi(on: boolean): void {
    this.els.mic.classList.toggle('is-playing', on);
    this.els.mic.setAttribute('aria-label', on ? 'Stop listening' : 'Start listening');
    this.panel.classList.toggle('is-listening', on);
    if (!on) this.els.level.style.setProperty('--level', '0');
  }

  private setStatus(text: string, error = false): void {
    this.els.status.textContent = text;
    this.els.status.classList.toggle('is-error', error);
  }

  private setIdleStatus(): void {
    if (!this.score) return;
    const first = fullNameOf(this.score.notes[0].pitch);
    if (!this.mic.active) this.setStatus(`Tap the mic, then play ${first}`);
    else if (this.listener?.tracker.state === 'running') this.setStatus('Listening');
    else this.setStatus(`Listening · play ${first}`);
  }

  private nameFor(live: LiveReading): string {
    if (live.index !== null && this.score) return fullNameOf(this.score.notes[live.index].pitch);
    const spelled = this.score?.notes.find((n) => n.midi === live.targetMidi);
    if (spelled) return fullNameOf(spelled.pitch);
    return `${SHARP_NAMES[((live.targetMidi % 12) + 12) % 12]}${Math.floor(live.targetMidi / 12) - 1}`;
  }

  private setLive(live: LiveReading | null): void {
    const { note, cents, needle, meter } = this.els;
    if (!live) {
      meter.classList.add('is-idle');
      note.textContent = '–';
      cents.textContent = '';
      return;
    }
    meter.classList.remove('is-idle');
    // Light smoothing so the needle is readable; the number shows the raw reading.
    this.displayCents += (live.cents - this.displayCents) * 0.35;
    const c = Math.max(-METER_RANGE, Math.min(METER_RANGE, this.displayCents));
    needle.style.setProperty('--at', c.toFixed(1));
    const band = bandOf(live.cents);
    meter.style.setProperty('--band', band.color);
    meter.classList.toggle('off-scale', live.index === null);
    note.textContent = this.nameFor(live);
    cents.textContent = describeCents(live.cents);
  }

  private renderLast(): void {
    const r = this.lastResult;
    if (!r) {
      this.els.last.innerHTML = `
        <h3>Last run</h3>
        <p class="hint">Play the scale from the first note to the last. Each note is scored on how close it is
        to the written pitch: full marks within ±${IN_TUNE_CENTS}¢, none beyond ±40¢. Play the first note again
        any time to start over.</p>`;
      return;
    }
    const heard = r.notes.filter((n) => n.cents !== null) as Array<{ index: number; cents: number }>;
    const inTune = heard.filter((n) => Math.abs(n.cents) <= IN_TUNE_CENTS).length;
    const worst = [...heard].sort((a, b) => Math.abs(b.cents) - Math.abs(a.cents))[0];
    const flat = heard.filter((n) => n.cents < -IN_TUNE_CENTS).length;
    const sharp = heard.filter((n) => n.cents > IN_TUNE_CENTS).length;
    const parts = [
      r.meanAbsCents !== null ? `average ${Math.round(r.meanAbsCents)}¢ off` : null,
      `${inTune} of ${r.notes.length} in tune`,
      flat ? `${flat} flat` : null,
      sharp ? `${sharp} sharp` : null,
      r.missed ? `${r.missed} missed` : null,
    ].filter(Boolean);
    const worstText =
      worst && Math.abs(worst.cents) > IN_TUNE_CENTS
        ? `Furthest off: ${fullNameOf(this.score!.notes[worst.index].pitch)} (note ${worst.index + 1}), ${describeCents(worst.cents)}.`
        : '';
    this.els.last.innerHTML = `
      <h3>Last run</h3>
      <div class="big-score" style="--band:${scoreColor(r.score)}"><span>${r.score}</span><small>/ 100</small></div>
      <p class="run-summary">${parts.join(' · ')}</p>
      ${worstText ? `<p class="hint">${worstText}</p>` : ''}`;
  }

  private renderHistory(): void {
    const all = attemptsFor(this.scaleKey);
    const session = this.session.get(this.scaleKey) ?? [];
    if (all.length === 0) {
      this.els.history.innerHTML = `<h3>History</h3><p class="hint">Scores for this scale are kept on this device.</p>`;
      return;
    }
    const recent = all.slice(-24);
    const best = Math.max(...all.map((a) => a.score));
    const avg5 = Math.round(all.slice(-5).reduce((s, a) => s + a.score, 0) / Math.min(5, all.length));
    const sessionStart = all.length - session.length;
    const bars = recent
      .map((a, i) => {
        const idx = all.length - recent.length + i;
        const when = new Date(a.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
        const detail = `${a.score}${a.meanAbsCents !== null ? `, average ${Math.round(a.meanAbsCents)}¢ off` : ''}${a.missed ? `, ${a.missed} missed` : ''}`;
        return `<span class="bar${idx >= sessionStart ? ' is-session' : ''}" style="--h:${Math.max(3, a.score)};--band:${scoreColor(a.score)}" title="${when}: ${detail}"></span>`;
      })
      .join('');
    this.els.history.innerHTML = `
      <div class="history-head">
        <h3>History</h3>
        <button type="button" class="link-btn clear-history">Clear</button>
      </div>
      <div class="bars" role="img" aria-label="Last ${recent.length} scores, oldest first: ${recent.map((a) => a.score).join(', ')}">${bars}</div>
      <p class="run-summary">${session.length ? `This session: ${session.join(' → ')}` : 'No runs yet this session'}</p>
      <p class="hint">${all.length} run${all.length === 1 ? '' : 's'} · best ${best}${all.length > 1 ? ` · last ${Math.min(5, all.length)} average ${avg5}` : ''}</p>`;
  }

  private onClearHistory(b: HTMLButtonElement): void {
    if (this.clearArmed) {
      clearTimeout(this.clearArmed);
      this.clearArmed = null;
      clearAttempts(this.scaleKey);
      this.session.delete(this.scaleKey);
      this.renderHistory();
      return;
    }
    b.textContent = 'Tap again to clear';
    this.clearArmed = setTimeout(() => {
      this.clearArmed = null;
      b.textContent = 'Clear';
    }, 3000);
  }
}

function scoreColor(score: number): string {
  if (score >= 85) return BANDS['in-tune'].color;
  if (score >= 60) return BANDS['sharp-close'].color;
  return BANDS['sharp-off'].color;
}

