/** Learn mode controls: play/stop, tempo, metronome, loop, count-in and drone. */
import type { PlaybackSettings } from '../audio/player';

export const TEMPO_MIN = 30;
export const TEMPO_MAX = 200;

export interface LearnPanel {
  setPlaying(playing: boolean): void;
  setStatus(text: string): void;
  setBeat(beatInBar: number | null, accent?: boolean): void;
}

export interface LearnPanelHandlers {
  onPlay(): void;
  onStop(): void;
  onChange(settings: Partial<PlaybackSettings>): void;
}

const TOGGLES: Array<{ key: 'metronome' | 'loop' | 'countIn' | 'drone'; label: string; hint: string }> = [
  { key: 'metronome', label: 'Metronome', hint: 'Tap on every beat' },
  { key: 'loop', label: 'Loop', hint: 'Repeat until stopped' },
  { key: 'countIn', label: 'Count-in', hint: 'One bar of clicks first' },
  { key: 'drone', label: 'Drone', hint: 'Hold the tonic underneath' },
];

export function createLearnPanel(root: HTMLElement, settings: PlaybackSettings, h: LearnPanelHandlers): LearnPanel {
  let playing = false;
  let tempo = settings.tempo;

  root.innerHTML = `
    <div class="learn-row">
      <button type="button" class="play-btn" aria-label="Play">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path class="icon-play" d="M8 5.5v13l10.5-6.5z"/><rect class="icon-stop" x="6.5" y="6.5" width="11" height="11" rx="1.5"/></svg>
      </button>
      <div class="tempo">
        <div class="tempo-head">
          <span class="learn-status" aria-live="polite">
            <span class="beats" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
            <span class="status-text"></span>
          </span>
          <span class="tempo-value"><output id="tempo-out" for="tempo-range"></output> <span class="unit">bpm</span></span>
        </div>
        <div class="tempo-controls">
          <button type="button" class="step" data-step="-1" aria-label="Slower">&minus;</button>
          <input id="tempo-range" type="range" aria-label="Tempo" min="${TEMPO_MIN}" max="${TEMPO_MAX}" step="1" />
          <button type="button" class="step" data-step="1" aria-label="Faster">+</button>
        </div>
      </div>
    </div>
    <div class="toggles"></div>`;

  const playBtn = root.querySelector<HTMLButtonElement>('.play-btn')!;
  const range = root.querySelector<HTMLInputElement>('#tempo-range')!;
  const out = root.querySelector<HTMLOutputElement>('#tempo-out')!;
  const statusText = root.querySelector<HTMLElement>('.status-text')!;
  const beatDots = [...root.querySelectorAll<HTMLElement>('.beats i')];

  const setTempo = (t: number) => {
    tempo = Math.max(TEMPO_MIN, Math.min(TEMPO_MAX, Math.round(t)));
    range.value = String(tempo);
    out.value = String(tempo);
    h.onChange({ tempo });
  };
  range.value = String(tempo);
  out.value = String(tempo);
  range.addEventListener('input', () => setTempo(Number(range.value)));

  // Hold a step button to keep changing the tempo.
  for (const b of root.querySelectorAll<HTMLButtonElement>('.step')) {
    const step = Number(b.dataset.step);
    let hold: ReturnType<typeof setTimeout> | null = null;
    const end = () => {
      if (hold) clearTimeout(hold);
      hold = null;
    };
    const repeat = (delay: number) => {
      hold = setTimeout(() => {
        setTempo(tempo + step);
        repeat(Math.max(40, delay * 0.8));
      }, delay);
    };
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      setTempo(tempo + step);
      repeat(400);
    });
    b.addEventListener('pointerup', end);
    b.addEventListener('pointerleave', end);
    b.addEventListener('pointercancel', end);
    b.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setTempo(tempo + step);
      }
    });
  }

  const toggles = root.querySelector<HTMLElement>('.toggles')!;
  for (const t of TOGGLES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'toggle';
    b.setAttribute('role', 'switch');
    b.setAttribute('aria-checked', String(settings[t.key]));
    b.title = t.hint;
    b.textContent = t.label;
    b.addEventListener('click', () => {
      const on = b.getAttribute('aria-checked') !== 'true';
      b.setAttribute('aria-checked', String(on));
      h.onChange({ [t.key]: on });
    });
    toggles.append(b);
  }

  playBtn.addEventListener('click', () => (playing ? h.onStop() : h.onPlay()));

  return {
    setPlaying(p) {
      playing = p;
      playBtn.classList.toggle('is-playing', p);
      playBtn.setAttribute('aria-label', p ? 'Stop' : 'Play');
      root.classList.toggle('is-playing', p);
      if (!p) this.setBeat(null);
    },
    setStatus(text) {
      statusText.textContent = text;
    },
    setBeat(beat) {
      beatDots.forEach((d, i) => d.classList.toggle('on', beat === i));
    },
  };
}
