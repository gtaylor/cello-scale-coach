/**
 * Plays a Score as accompaniment: a lookahead scheduler queues notes and clicks on the
 * AudioContext clock a little ahead of time, and an animation loop reports each note as
 * it is heard so the sheet music can highlight it.
 *
 * Tempo, metronome and loop changes take effect from the next unscheduled beat, so they
 * can be adjusted while playing.
 */
import type { Score } from '../music/score';
import { AudioEngine } from './engine';
import { beatEvent, onsetMap, type TimelineOptions } from './timeline';

export interface PlaybackSettings {
  tempo: number;
  metronome: boolean;
  loop: boolean;
  countIn: boolean;
  drone: boolean;
}

export interface PlayerEvents {
  /** A note is now sounding (null when none). */
  onNote(index: number | null): void;
  /** A beat is heard: count-in beats count down, scale beats report the pass. */
  onBeat(info: { countIn: number | null; pass: number | null; beatInBar: number }): void;
  onStop(): void;
}

const LOOKAHEAD = 0.15; // seconds of audio scheduled ahead
const TICK_MS = 30;

interface Visual {
  time: number;
  noteIndex: number | null;
  countIn: number | null;
  pass: number | null;
  beatInBar: number;
  done: boolean;
}

export class Player {
  readonly engine = new AudioEngine();
  private score: Score | null = null;
  private onsets = new Map<number, number>();
  private settings: PlaybackSettings;
  private countInBeats = 0;
  private nextBeat = 0;
  private nextTime = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private raf = 0;
  private visuals: Visual[] = [];
  private playing = false;
  private runId = 0;
  private wakeLock: { release(): Promise<void> } | null = null;

  constructor(settings: PlaybackSettings, private readonly events: PlayerEvents) {
    this.settings = { ...settings };
    this.engine.onStateChange((state) => {
      // iOS interrupts audio for calls, Siri, or when the page is backgrounded.
      if (this.playing && state !== 'running') this.stop();
    });
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  update(settings: Partial<PlaybackSettings>): void {
    const droneChanged = settings.drone !== undefined && settings.drone !== this.settings.drone;
    Object.assign(this.settings, settings);
    if (this.playing && droneChanged) this.applyDrone();
  }

  /** Start from the top. Must be called from a user gesture (iOS). */
  async start(score: Score): Promise<void> {
    this.stop();
    this.playing = true;
    const run = ++this.runId;
    const ctx = await this.engine.unlock();
    if (!this.playing || run !== this.runId) return; // stopped or restarted while unlocking
    if (ctx.state !== 'running') {
      this.playing = false;
      this.events.onStop();
      return;
    }
    this.score = score;
    this.onsets = onsetMap(score);
    this.countInBeats = this.settings.countIn ? score.beatsPerMeasure : 0;
    this.nextBeat = 0;
    this.nextTime = ctx.currentTime + 0.08;
    this.visuals = [];
    this.applyDrone();
    this.tick();
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.raf = requestAnimationFrame(this.frame);
    this.keepAwake();
  }

  stop(): void {
    const was = this.playing;
    this.runId++;
    this.playing = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    cancelAnimationFrame(this.raf);
    this.visuals = [];
    this.engine.silence();
    this.engine.relax();
    this.wakeLock?.release().catch(() => {});
    this.wakeLock = null;
    if (was) {
      this.events.onNote(null);
      this.events.onStop();
    }
  }

  private applyDrone(): void {
    const score = this.score;
    if (!score) return;
    if (this.settings.drone) {
      const low = score.notes[0].midi;
      // An octave below the tonic if the cello's C string allows it, else the tonic itself.
      this.engine.startDrone(low - 12 >= 36 ? low - 12 : low);
    } else {
      this.engine.stopDrone();
    }
  }

  private tick(): void {
    const ctx = this.engine.context;
    const score = this.score;
    if (!ctx || !score || !this.playing) return;
    const opts: TimelineOptions = {
      countIn: this.countInBeats,
      metronome: this.settings.metronome,
      loop: this.settings.loop,
    };
    while (this.nextTime < ctx.currentTime + LOOKAHEAD) {
      const spb = 60 / this.settings.tempo;
      const ev = beatEvent(score, this.onsets, this.nextBeat, opts);
      const t = this.nextTime;
      const beatInBar = this.nextBeat % score.beatsPerMeasure;
      if (ev.done) {
        this.visuals.push({ time: t, noteIndex: null, countIn: null, pass: null, beatInBar, done: true });
        clearInterval(this.timer!);
        this.timer = null;
        return;
      }
      if (ev.click) this.engine.click(t, ev.click === 'accent');
      if (ev.noteIndex !== null) {
        const note = score.notes[ev.noteIndex];
        // Slightly detached so repeated beats are clear, held notes ring their full length.
        const dur = note.beats * spb - Math.min(0.06, spb * 0.08);
        this.engine.playNote(note.midi, t, dur);
      }
      this.visuals.push({
        time: t,
        noteIndex: ev.noteIndex,
        countIn: ev.scoreBeat === null ? this.countInBeats - this.nextBeat : null,
        pass: ev.pass,
        beatInBar,
        done: false,
      });
      this.nextBeat++;
      this.nextTime += spb;
    }
  }

  private frame = (): void => {
    const ctx = this.engine.context;
    if (!ctx || !this.playing) return;
    const heard = ctx.currentTime - this.engine.latency;
    while (this.visuals.length && this.visuals[0].time <= heard) {
      const v = this.visuals.shift()!;
      if (v.done) {
        // Let the final note's release ring out before tearing down.
        setTimeout(() => this.playing && this.stop(), 250);
        return;
      }
      if (v.noteIndex !== null) this.events.onNote(v.noteIndex);
      this.events.onBeat({ countIn: v.countIn, pass: v.pass, beatInBar: v.beatInBar });
    }
    this.raf = requestAnimationFrame(this.frame);
  };

  private async keepAwake(): Promise<void> {
    // Long loops shouldn't be cut off by the screen locking.
    const wl = (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
    if (!wl) return;
    try {
      const lock = await wl.request('screen');
      if (this.playing) this.wakeLock = lock;
      else lock.release().catch(() => {});
    } catch {
      // Not allowed (e.g. low battery mode); playback continues.
    }
  }
}
