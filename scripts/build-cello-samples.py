#!/usr/bin/env python3
"""Build the accompaniment samples in public/samples/cello/ from VSCO 2: Community Edition.

VSCO 2 CE (Versilian Studios, CC0): https://github.com/sgossner/VSCO-2-CE
Usage: python3 scripts/build-cello-samples.py /path/to/VSCO-2-CE
Needs numpy, soundfile and ffmpeg (with libmp3lame).

For each source sample this measures the true pitch (mean over the vibrato, in cents
from equal temperament at A=440), trims the silence before the bow starts, sets a common
loudness, mixes to mono, cuts it to a fixed length with a short fade, and encodes MP3.
The measurements go into manifest.json so the app can tune every note exactly.
"""
import json, os, subprocess, sys, tempfile
import numpy as np
import soundfile as sf

# (MIDI note, path inside VSCO 2 CE). VSCO names its cello and viola files an octave low:
# its "C1" is the cello's open C string (C2, MIDI 36).
SOURCES = [
    (36, 'Strings/Cello Section/susvib/susvib_C1_v3_1.wav'),
    (40, 'Strings/Cello Section/susvib/susvib_E1_v3_1.wav'),
    (43, 'Strings/Cello Section/susvib/susvib_G1_v3_1.wav'),
    (47, 'Strings/Cello Section/susvib/susvib_B1_v3_1.wav'),
    (50, 'Strings/Cello Section/susvib/susvib_D2_v3_1.wav'),
    (53, 'Strings/Cello Section/susvib/susvib_F2_v3_1.wav'),
    (57, 'Strings/Cello Section/susvib/susvib_A2_v3_1.wav'),
    (60, 'Strings/Cello Section/susvib/susvib_C3_v3_1.wav'),
    (64, 'Strings/Cello Section/susvib/susvib_E3_v3_1.wav'),
    (67, 'Strings/Cello Section/susvib/susvib_G3_v3_1.wav'),
    (71, 'Strings/Cello Section/susvib/susvib_B3_v3_1.wav'),
    (74, 'Strings/Cello Section/susvib/susvib_D4_v3_1.wav'),
    (77, 'Strings/Cello Section/susvib/susvib_F4_v3_1.wav'),
    # The cello section stops at F5; violas supply the top of four-octave scales.
    (79, 'Strings/Viola Section/susvib/ViolaEns_susvib_G4_v2_1.wav'),
    (83, 'Strings/Viola Section/susvib/ViolaEns_susvib_B4_v2_1.wav'),
    (86, 'Strings/Viola Section/susvib/ViolaEns_susvib_D5_v2_1.wav'),
]
NAMES = ['C', 'Cs', 'D', 'Ds', 'E', 'F', 'Fs', 'G', 'Gs', 'A', 'As', 'B']
LENGTH = 7.0        # seconds kept per sample
FADE = 0.25         # fade at the end of the kept part
RATE = 44100
BITRATE = '96k'
TARGET_RMS = 0.12   # sustain loudness after normalising
JOIN = 0.3          # crossfade length (buffer seconds) when a note outlasts its sample
JOIN_OUT = LENGTH - FADE - 0.15 - JOIN  # where the outgoing copy starts fading
JOIN_IN = (1.2, 2.4)  # range searched for the incoming copy's start


def f0_autocorr(x, sr, expected):
    """Pitch of a short frame near `expected` Hz, by autocorrelation with parabolic refinement."""
    x = x - x.mean()
    n = len(x)
    spec = np.fft.rfft(x * np.hanning(n), 2 * n)
    ac = np.fft.irfft(spec * np.conj(spec))[:n]
    lo, hi = int(sr / (expected * 1.12)), int(sr / (expected / 1.12)) + 2
    i = lo + int(np.argmax(ac[lo:hi]))
    y0, y1, y2 = ac[i - 1], ac[i], ac[i + 1]
    p = 0.5 * (y0 - y2) / (y0 - 2 * y1 + y2)
    return sr / (i + p)


def best_join(x, sr):
    """Start for the incoming copy whose waveform best lines up with the outgoing one.

    A sustained note is nearly periodic, so two copies crossfaded at a random offset can
    partly cancel. Matching the waveforms over the crossfade keeps the level steady."""
    w = int(JOIN * sr)
    out = x[int(JOIN_OUT * sr):int(JOIN_OUT * sr) + w]
    a, b = int(JOIN_IN[0] * sr), int(JOIN_IN[1] * sr)
    region = x[a:b + w]
    n = 1 << int(np.ceil(np.log2(len(region) + w)))
    corr = np.fft.irfft(np.fft.rfft(region, n) * np.conj(np.fft.rfft(out, n)), n)[:b - a]
    energy = np.sqrt(np.convolve(region ** 2, np.ones(w), 'valid')[:b - a]) * np.sqrt(np.sum(out ** 2))
    score = corr / np.maximum(energy, 1e-9)
    i = int(np.argmax(score))
    return (a + i) / sr, float(score[i])


def name_of(midi):
    return f'{NAMES[midi % 12]}{midi // 12 - 1}'


def main(root, out_dir):
    os.makedirs(out_dir, exist_ok=True)
    manifest = []
    for midi, rel in SOURCES:
        data, sr = sf.read(os.path.join(root, rel), always_2d=True)
        assert sr == RATE, (rel, sr)
        mono = data.mean(axis=1)
        hop = sr // 100
        rms = np.array([np.sqrt(np.mean(mono[i:i + hop] ** 2)) for i in range(0, len(mono) - hop, hop)])
        steady = np.median(rms[100:500])  # 1 s .. 5 s
        # Start just before the bow noise rises out of the background.
        start = max(0, int(np.argmax(rms > steady * 0.03)) - 1) * hop
        # Attack: time from the start until the sound first reaches 70% of its sustain level.
        attack = (int(np.argmax(rms > steady * 0.7)) * hop - start) / sr

        expected = 440 * 2 ** ((midi - 69) / 12)
        frame = int(sr * max(0.06, 4 / expected))
        cents = []
        for t in np.arange(1.0, 6.0, 0.02):
            s = start + int(t * sr)
            f = f0_autocorr(mono[s:s + frame], sr, expected)
            cents.append(1200 * np.log2(f / expected))
        cents = np.array(cents)
        # Mean over whole vibrato cycles, ignoring the odd octave or tracking error.
        good = np.abs(cents - np.median(cents)) < 60
        tuning = float(np.mean(cents[good]))

        n = int(LENGTH * sr)
        seg = data[start:start + n].mean(axis=1)
        seg = seg * (TARGET_RMS / steady)
        fade = int(FADE * sr)
        seg[-fade:] *= np.linspace(1, 0, fade) ** 2
        peak = float(np.max(np.abs(seg)))
        if peak > 0.98:
            seg *= 0.98 / peak

        join_in, match = best_join(seg, sr)

        file = f'{name_of(midi)}.mp3'
        with tempfile.NamedTemporaryFile(suffix='.wav') as tmp:
            sf.write(tmp.name, seg, sr, subtype='PCM_16')
            subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', tmp.name, '-codec:a', 'libmp3lame',
                            '-b:a', BITRATE, '-ac', '1', os.path.join(out_dir, file)], check=True)
        manifest.append({'midi': midi, 'file': file, 'cents': round(tuning, 1), 'attack': round(attack, 3),
                         'joinIn': round(join_in, 5), 'joinOut': round(JOIN_OUT, 5), 'join': JOIN,
                         'joinMatch': round(max(0.0, match), 2),
                         'source': rel})
        print(f'{file:8} cents {tuning:+5.1f}  attack {attack * 1000:4.0f} ms  vibrato spread {np.std(cents[good]):4.1f}  join match {match:.2f}')

    with open(os.path.join(out_dir, 'manifest.json'), 'w') as fh:
        json.dump({'length': LENGTH, 'samples': manifest}, fh, indent=2)
        fh.write('\n')


if __name__ == '__main__':
    here = os.path.dirname(os.path.abspath(__file__))
    main(sys.argv[1], os.path.join(here, '..', 'public', 'samples', 'cello'))
