#!/usr/bin/env python3
"""Cut the licensed music tracks into seamless loops and register them in the app's audio manifest.

    python3 tools/audio/import_music.py <folder with the original MP3s>

The six originals come from incompetech.com (Kevin MacLeod, CC BY 4.0) and are not committed. For each one the script
finds the pair of moments that sound most alike, crossfades across the join, matches the loudness and encodes AAC.
Needs Python 3 with NumPy, and FFmpeg.
"""
from __future__ import annotations

import hashlib
import json
import re
import subprocess
import sys
import tempfile
import wave
from pathlib import Path

import numpy as np

SR = 44100
HOP = 1024
WIN = 4096
APP = Path(__file__).resolve().parents[2] / "apps/mobile/assets/audio"

# scene id: (product label, title, ISRC, catalogue BPM, shortest and longest loop in seconds, target LUFS)
TRACKS = {
    "bgm_lobby": ("大廳配樂（循環）", "Feelin Good", "USUAN1100475", 131, 50, 75, -18),
    "bgm_stage": ("對戰配樂（循環）", "Hustle", "USUAN1100793", 120, 45, 70, -16),
    "bgm_final": ("加倍題配樂（循環）", "Professor Umlaut", "USUAN1600020", 160, 35, 65, -16),
    "bgm_solo": ("單人挑戰配樂（循環）", "Kool Kats", "USUAN1100601", 113, 50, 75, -17),
    "bgm_friends": ("好友對戰配樂（循環）", "Music to Delight", "USUAN1200023", 104, 30, 50, -17),
    "bgm_results": ("結算配樂（循環）", "Happy Alley", "USUAN1100482", 112, 25, 45, -18),
}


def slug(name: str) -> str:
    return re.sub(r"[^a-z]", "", name.lower())


def find_original(folder: Path, title: str) -> Path:
    # a browser may add "(1)" or an upload prefix, so only the letters of the title have to match
    hits = [p for p in folder.iterdir() if p.suffix.lower() in {".mp3", ".wav"} and slug(title) in slug(p.stem)]
    if len(hits) != 1:
        raise SystemExit(f"{title}: expected one file in {folder}, found {len(hits)}")
    return hits[0]


def decode(path: Path) -> np.ndarray:
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(path), "-ac", "2", "-ar", str(SR), "-f", "f32le", "-"],
        check=True, capture_output=True,
    ).stdout
    return np.frombuffer(raw, "<f4").reshape(-1, 2).copy()


def features(x: np.ndarray) -> np.ndarray:
    """Log energy in 48 bands per frame, each frame normalised: what is playing, not how loud."""
    mono = x.mean(axis=1)
    count = (len(mono) - WIN) // HOP
    freqs = np.fft.rfftfreq(WIN, 1 / SR)
    edges = np.geomspace(60, 9000, 49)
    cols = [np.flatnonzero((freqs >= a) & (freqs < b)) for a, b in zip(edges, edges[1:])]
    cols = [c if len(c) else np.array([int(np.argmin(abs(freqs - a)))]) for c, a in zip(cols, edges)]
    window = np.hanning(WIN)
    out = np.empty((count, len(cols)))
    for i in range(count):
        power = np.abs(np.fft.rfft(mono[i * HOP : i * HOP + WIN] * window)) ** 2
        out[i] = [np.log(power[c].mean() + 1e-6) for c in cols]
    out -= out.mean(axis=0)
    return out / (np.linalg.norm(out, axis=1, keepdims=True) + 1e-9)


def find_loop(x: np.ndarray, bpm: float, shortest: float, longest: float) -> tuple[int, int, float]:
    """Start and end sample of the best loop, and how alike the two ends are (1 = identical)."""
    f = features(x)
    span = round(3 * SR / HOP)
    phrase = 16 * 60 / bpm  # four bars, so the tune never drops or gains a bar at the join
    best = (-1.0, 0, 0)
    for lag in range(round(shortest * SR / HOP), round(longest * SR / HOP)):
        seconds = lag * HOP / SR
        # catalogue tempos are rounded, so allow for half a beat per minute
        if abs(seconds - round(seconds / phrase) * phrase) > max(0.05, seconds * 0.5 / bpm):
            continue
        alike = np.sum(f[:-lag] * f[lag:], axis=1) if lag < len(f) else np.empty(0)
        if len(alike) <= span:
            break
        total = np.cumsum(np.insert(alike, 0, 0))
        score = (total[span:] - total[:-span]) / span
        # skip fade-ins at the head and fade-outs at the tail
        lo, hi = round(1.0 * SR / HOP), len(score) - round(3 * SR / HOP)
        if hi > lo:
            i = lo + int(np.argmax(score[lo:hi]))
            if score[i] > best[0]:
                best = (float(score[i]), i, lag)
    score, i, lag = best
    if score < 0:
        raise SystemExit("the track is too short for the loop length asked for")
    middle = (i + span // 2) * HOP
    mono = x.mean(axis=1)
    # line the waveforms up to the sample, then start on the attack nearest the middle of the matching stretch
    size, reach = SR // 2, HOP * 2
    ref = mono[middle : middle + size]
    fits = [float(np.dot(ref, mono[middle + lag * HOP + d : middle + lag * HOP + d + size])) for d in range(-reach, reach)]
    length = lag * HOP + int(np.argmax(fits)) - reach
    rms = np.array([np.sqrt(np.mean(mono[k : k + 512] ** 2)) for k in range(middle - SR // 2, middle + SR // 2, 256)])
    start = middle - SR // 2 + 256 * int(np.argmax(np.diff(rms))) - 256
    return start, start + length, score


def cut(x: np.ndarray, start: int, end: int) -> np.ndarray:
    """The tail fades into what precedes the start, so the wrap continues into the original start."""
    loop = x[start:end].copy()
    n = round(0.045 * SR)
    ramp = np.linspace(0, 1, n)[:, None]
    loop[-n:] = loop[-n:] * (1 - ramp) + x[start - n : start] * ramp
    return loop


def whole_blocks(loop: np.ndarray) -> np.ndarray:
    """Resample (by under 0.05%) to a whole number of AAC blocks, so no padding is heard as a gap at the wrap."""
    n = round(len(loop) / 1024) * 1024
    spectrum = np.fft.rfft(loop, axis=0)
    out = np.zeros((n // 2 + 1, loop.shape[1]), complex)
    keep = min(len(out), len(spectrum))
    out[:keep] = spectrum[:keep]
    return np.fft.irfft(out, n, axis=0) * n / len(loop)


def limit(loop: np.ndarray, ceiling: float = 0.84) -> np.ndarray:
    """Hold single drum hits under the ceiling. The gain curve wraps round, so the join is not disturbed."""
    step = 256
    peaks = np.abs(loop).max(axis=1).reshape(-1, step).max(axis=1)
    need = np.minimum(1, ceiling / np.maximum(peaks, 1e-9))
    held = np.min([np.roll(need, k) for k in range(-6, 7)], axis=0)
    smooth = np.mean([np.roll(held, k) for k in range(-5, 6)], axis=0)
    at = (np.arange(len(smooth)) + 0.5) * step
    return loop * np.interp(np.arange(len(loop)), at, smooth, period=len(loop))[:, None]


def write_wav(path: Path, x: np.ndarray) -> bytes:
    pcm = (np.clip(x, -1, 1) * 32767).astype("<i2").tobytes()
    with wave.open(str(path), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm)
    return pcm


def loudness(path: Path) -> float:
    log = subprocess.run(
        ["ffmpeg", "-hide_banner", "-i", str(path), "-af", "ebur128", "-f", "null", "-"], capture_output=True, text=True
    ).stderr
    return float(re.findall(r"I:\s+(-?[\d.]+) LUFS", log)[-1])


def main() -> int:
    if len(sys.argv) != 2:
        print(__doc__)
        return 2
    folder = Path(sys.argv[1])
    originals = {cid: find_original(folder, t[1]) for cid, t in TRACKS.items()}
    manifest_path = APP / "manifest.json"
    manifest = json.loads(manifest_path.read_text())
    with tempfile.TemporaryDirectory() as tmp:
        for cid, (label, title, isrc, bpm, shortest, longest, target) in TRACKS.items():
            x = decode(originals[cid])
            start, end, score = find_loop(x, bpm, shortest, longest)
            loop = whole_blocks(cut(x, start, end))
            wav = Path(tmp) / f"{cid}.wav"
            write_wav(wav, loop)
            for _ in range(3):  # limiting takes a little loudness away, so close in on the target
                loop = limit(loop * 10 ** ((target - loudness(wav)) / 20))
                pcm = write_wav(wav, loop)
            out = APP / f"{cid}.m4a"
            subprocess.run(
                ["ffmpeg", "-y", "-v", "error", "-i", str(wav), "-c:a", "aac", "-b:a", "96k", "-map_metadata", "-1",
                 "-fflags", "+bitexact", "-flags:a", "+bitexact", str(out)],
                check=True,
            )
            data = out.read_bytes()
            manifest["cues"][cid] = {
                "label": label,
                "kind": "music",
                "file": out.name,
                "durationMs": round(len(loop) / SR * 1000),
                "pcmSha256": hashlib.sha256(pcm).hexdigest()[:16],
                "bytes": len(data),
                "fileSha256": hashlib.sha256(data).hexdigest()[:16],
                "title": title,
                "isrc": isrc,
                "license": "CC BY 4.0",
            }
            print(f"{cid}: {title} {start / SR:.2f}-{end / SR:.2f}s, {(end - start) / SR * bpm / 240:.2f} bars, match {score:.3f}, {len(data) / 1024:.0f} KiB")
    manifest["rights"] = "Effects: original, synthesised in this repo. Music: Kevin MacLeod, CC BY 4.0 (docs/ASSET_RIGHTS.md)"
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
