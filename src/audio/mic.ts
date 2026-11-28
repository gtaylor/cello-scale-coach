/**
 * Microphone input for Tune mode. Delivers the most recent window of samples about
 * sixty times a second.
 *
 * Browser processing is turned off: echo cancellation, noise suppression and automatic
 * gain all treat a sustained bowed note as something to remove or level, which ruins
 * pitch readings.
 *
 * iPhone notes (Chrome on iOS is WebKit): getUserMedia needs HTTPS and must start from
 * a user gesture, and the page's audio session must allow recording, so it is set to
 * "play-and-record" while listening and handed back afterwards.
 */

type AudioSessionNav = Navigator & { audioSession?: { type: string } };

export type MicError = 'unsupported' | 'insecure' | 'denied' | 'no-device' | 'failed';

export class MicUnavailable extends Error {
  constructor(readonly reason: MicError, message: string) {
    super(message);
  }
}

export interface MicFrame {
  samples: Float32Array;
  sampleRate: number;
  /** Seconds on the audio clock. */
  time: number;
}

export class Microphone {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private analyser: AnalyserNode | null = null;
  private raf = 0;
  private buffer: Float32Array<ArrayBuffer> | null = null;

  get active(): boolean {
    return this.stream !== null;
  }

  /** Start listening; call from a click handler. `windowFor` picks the window length from the sample rate. */
  async start(windowFor: (sampleRate: number) => number, onFrame: (f: MicFrame) => void): Promise<void> {
    if (this.active) return;
    if (!window.isSecureContext) throw new MicUnavailable('insecure', 'The microphone needs a secure (https) page.');
    if (!navigator.mediaDevices?.getUserMedia) throw new MicUnavailable('unsupported', 'This browser cannot use the microphone.');

    const nav = navigator as AudioSessionNav;
    try {
      if (nav.audioSession) nav.audioSession.type = 'play-and-record';
    } catch {
      // Not supported: WebKit picks a recording session itself.
    }

    // Create the context inside the gesture so iOS lets it run.
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    this.ctx = ctx;
    const resumed = ctx.resume().catch(() => {});

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 1,
        },
      });
    } catch (e) {
      this.release();
      const name = (e as DOMException)?.name;
      if (name === 'NotAllowedError' || name === 'SecurityError')
        throw new MicUnavailable('denied', 'Microphone access was blocked. Allow it for this site in the browser settings, then try again.');
      if (name === 'NotFoundError' || name === 'OverconstrainedError')
        throw new MicUnavailable('no-device', 'No microphone was found.');
      throw new MicUnavailable('failed', 'The microphone could not be started.');
    }
    this.stream = stream;
    await resumed;

    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = Math.min(32768, windowFor(ctx.sampleRate));
    analyser.smoothingTimeConstant = 0;
    source.connect(analyser);
    // Some engines only pull audio through nodes that reach the output; keep it silent.
    const mute = ctx.createGain();
    mute.gain.value = 0;
    analyser.connect(mute).connect(ctx.destination);
    this.analyser = analyser;
    this.buffer = new Float32Array(analyser.fftSize);

    // If the stream ends (another app takes the mic, or permission is revoked), stop.
    for (const track of stream.getAudioTracks()) track.addEventListener('ended', () => this.stop());

    const tick = () => {
      if (!this.analyser || !this.buffer || !this.ctx) return;
      this.analyser.getFloatTimeDomainData(this.buffer);
      onFrame({ samples: this.buffer, sampleRate: this.ctx.sampleRate, time: this.ctx.currentTime });
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  stop(): void {
    this.release();
  }

  private release(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.analyser = null;
    this.buffer = null;
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
    const nav = navigator as AudioSessionNav;
    try {
      if (nav.audioSession) nav.audioSession.type = 'auto';
    } catch {
      // Ignore.
    }
  }
}
