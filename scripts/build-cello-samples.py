#!/usr/bin/env python3
"""Build the accompaniment samples in public/samples/cello/ from the University of Iowa
Electronic Music Studios' solo cello recordings.

Source: "Cello (2012)", arco ff, one file per note and string, recorded without vibrato:
https://theremin.music.uiowa.edu/MIS-Pitches-2012/MISCello2012.html
The site says these "may be downloaded and used for any projects, without restrictions".

Usage: python3 scripts/build-cello-samples.py /folder/with/the/.aif/files
Needs numpy, soundfile and ffmpeg (with libmp3lame).

For each recording this measures the pitch actually played (the files are often 10 to
60 cents off their label, and a few are a semitone off), finds the steady part of the
bow stroke, and picks the best recording for every semitone from C2 to A5. It then
trims, levels and encodes each one, and records in manifest.json its exact pitch and
where a long note can crossfade back into the steady part with the waveforms in phase.
"""
import glob, json, os, re, subprocess, sys, tempfile
import numpy as np
import soundfile as sf

PCS = {'C': 0, 'Db': 1, 'D': 2, 'Eb': 3, 'E': 4, 'F': 5, 'Gb': 6, 'G': 7, 'Ab': 8, 'A': 9, 'Bb': 10, 'B': 11}
NAMES = ['C', 'Cs', 'D', 'Ds', 'E', 'F', 'Fs', 'G', 'Gs', 'A', 'As', 'B']
OPEN = {'C': 36, 'G': 43, 'D': 50, 'A': 57}
LOWEST, HIGHEST = 36, 81  # C2 .. A5 (the app stretches A5 up to D6)
RATE = 44100
BITRATE = '96k'
TARGET_RMS = 0.12   # level of the steady part after normalising
JOIN = 0.15         # crossfade (buffer seconds) when a note outlasts its recording
FADE = 0.12         # fade at the end of each file
HOP = 0.01


def f0(x, sr, expected):
    """Pitch of a short frame near `expected` Hz, by autocorrelation with parabolic refinement."""
    x = x - x.mean()
    n = len(x)
    s = np.fft.rfft(x * np.hanning(n), 2 * n)
    ac = np.fft.irfft(s * np.conj(s))[:n]
    lo, hi = int(sr / (expected * 1.12)), int(sr / (expected / 1.12)) + 2
    i = lo + int(np.argmax(ac[lo:hi]))
    y0, y1, y2 = ac[i - 1], ac[i], ac[i + 1]
    return sr / (i + 0.5 * (y0 - y2) / (y0 - 2 * y1 + y2))


def analyse(path):
    m = re.search(r'sul([ACDG])\.([A-G]b?)(\d)\.', os.path.basename(path))
    string, label = m.group(1), PCS[m.group(2)] + 12 * (int(m.group(3)) + 1)
    data, sr = sf.read(path, always_2d=True)
    assert sr == RATE, (path, sr)
    mono = data.mean(axis=1)
    hop = int(HOP * sr)
    rms = np.array([np.sqrt(np.mean(mono[i:i + hop] ** 2)) for i in range(0, len(mono) - hop, hop)])
    peak = rms.max()
    on = int(np.argmax(rms > 0.03 * peak))
    off = len(rms) - int(np.argmax(rms[::-1] > 0.05 * peak))
    expected = 440 * 2 ** ((label - 69) / 12)
    frame = int(sr * max(0.05, 4 / expected))
    cents = np.full(len(rms), np.nan)
    for i in range(on + 8, off - 8):
        cents[i] = 1200 * np.log2(f0(mono[i * hop:i * hop + frame], sr, expected) / expected)
    # Steady part: from 0.35 s after the bow starts to 0.3 s before it stops, where the
    # level is near its median and the pitch near its median.
    a, b = on + 35, off - 30
    if b - a < 60:
        return None
    lvl = np.median(rms[a:b])
    pitch = np.nanmedian(cents[a:b])
    ok = (np.abs(cents[a:b] - pitch) < 8) & (np.abs(20 * np.log10(rms[a:b] / lvl)) < 3)
    # Longest run of steady frames (small gaps allowed).
    best, cur, start, best_start = 0, 0, a, a
    gap = 0
    for i, good in enumerate(ok):
        if good:
            if cur == 0:
                start = a + i
            cur += 1 + gap
            gap = 0
        elif cur and gap < 4:
            gap += 1
        else:
            cur, gap = 0, 0
        if cur > best:
            best, best_start = cur, start
    s0, s1 = best_start, best_start + best
    if s1 - s0 < 50:  # need at least half a second of steady tone to loop
        return None
    steady_pitch = float(np.nanmedian(cents[s0:s1]))
    early = float(np.nanmedian(cents[on + 8:on + 45]))
    return {
        'path': path, 'string': string, 'label': label, 'data': data, 'sr': sr,
        'on': on * HOP, 'off': off * HOP, 's0': s0 * HOP, 's1': s1 * HOP,
        'actual': label + steady_pitch / 100, 'early': early - steady_pitch,
        'spread': float(np.nanstd(cents[s0:s1])), 'level': float(np.median(rms[s0:s1])),
    }


def best_join(x, sr, out_at, lo, hi):
    """Start in [lo, hi] (seconds) whose waveform best matches the JOIN seconds from out_at."""
    w = int(JOIN * sr)
    out = x[int(out_at * sr):int(out_at * sr) + w]
    a, b = int(lo * sr), int(hi * sr)
    region = x[a:b + w]
    n = 1 << int(np.ceil(np.log2(len(region) + w)))
    corr = np.fft.irfft(np.fft.rfft(region, n) * np.conj(np.fft.rfft(out, n)), n)[:b - a]
    energy = np.sqrt(np.convolve(region ** 2, np.ones(w), 'valid')[:b - a]) * np.sqrt(np.sum(out ** 2))
    score = corr / np.maximum(energy, 1e-9)
    i = int(np.argmax(score))
    return (a + i) / sr, float(score[i])


def name_of(midi):
    return f'{NAMES[midi % 12]}{midi // 12 - 1}'


def main(src, out_dir):
    takes = [t for t in (analyse(p) for p in sorted(glob.glob(os.path.join(src, '*.aif')))) if t]
    chosen = {}
    for midi in range(LOWEST, HIGHEST + 1):
        def cost(t):
            # Closest in pitch, steadiest, longest steady part, and played low on the
            # highest string that has the note (the usual choice in a scale).
            shift = abs(t['actual'] - midi)
            position = midi - OPEN[t['string']]
            return (shift * 3 + t['spread'] * 0.08 + abs(t['early']) * 0.01 + max(0, 1.5 - (t['s1'] - t['s0'])) * 0.6
                    + (0.4 if position > 7 else 0) + position * 0.01)
        near = [t for t in takes if abs(t['actual'] - midi) < 0.75]
        if not near:
            raise SystemExit(f'no recording near {name_of(midi)}')
        chosen[midi] = min(near, key=cost)

    os.makedirs(out_dir, exist_ok=True)
    for f in glob.glob(os.path.join(out_dir, '*.mp3')):
        os.remove(f)
    manifest = []
    used = set()
    for midi, t in chosen.items():
        if t['path'] in used:  # one recording can be nearest to two semitones
            continue
        used.add(t['path'])
        midi = int(round(t['actual']))
        sr, data = t['sr'], t['data']
        start = max(0.0, t['on'] - 0.01)
        mono = data.mean(axis=1)
        mono = mono[int(start * sr):] * (TARGET_RMS / t['level'])
        s0, s1 = t['s0'] - start, t['s1'] - start
        join_out = s1 - JOIN
        join_in, match = best_join(mono, sr, join_out, s0, max(s0 + 0.02, min(s0 + 0.25, join_out - 3 * JOIN)))
        end = min(len(mono) / sr, join_out + JOIN + 0.05 + FADE)
        seg = mono[:int(end * sr)].copy()
        fade = int(FADE * sr)
        seg[-fade:] *= np.linspace(1, 0, fade) ** 2
        peak = float(np.max(np.abs(seg)))
        if peak > 0.98:
            seg *= 0.98 / peak
        file = f'{name_of(midi)}.mp3'
        with tempfile.NamedTemporaryFile(suffix='.wav') as tmp:
            sf.write(tmp.name, seg, sr, subtype='PCM_16')
            subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', tmp.name, '-codec:a', 'libmp3lame',
                            '-b:a', BITRATE, '-ac', '1', os.path.join(out_dir, file)], check=True)
        cents = (t['actual'] - midi) * 100
        attack = (t['s0'] - t['on']) if t['s0'] - t['on'] < 0.5 else 0.35
        manifest.append({'midi': midi, 'file': file, 'cents': round(cents, 1), 'attack': round(min(attack, 0.2), 3),
                         'joinIn': round(join_in, 5), 'joinOut': round(join_out, 5), 'join': JOIN,
                         'joinMatch': round(max(0.0, match), 2),
                         'attackCents': round(t['early'], 1), 'source': os.path.basename(t['path'])})
        print(f'{file:8} {os.path.basename(t["path"]):34} {cents:+6.1f}c spread {t["spread"]:4.1f} '
              f'early {t["early"]:+5.1f}c steady {t["s1"] - t["s0"]:.2f}s join {join_in:.2f}->{join_out:.2f} match {match:.2f}')
    with open(os.path.join(out_dir, 'manifest.json'), 'w') as fh:
        json.dump({'samples': manifest}, fh, indent=2)
        fh.write('\n')


if __name__ == '__main__':
    here = os.path.dirname(os.path.abspath(__file__))
    main(sys.argv[1], os.path.join(here, '..', 'public', 'samples', 'cello'))
