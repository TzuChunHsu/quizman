#!/usr/bin/env python3
"""QuizMan original sound effects and music loops, synthesised from scratch.

Every sound is made here from sine/triangle oscillators, FM bells, Karplus-Strong plucks and filtered noise.
No samples, recordings or third-party sound libraries are used, so the output carries no outside rights
(docs/ASSET_RIGHTS.md, "Audio"). The generator is deterministic (fixed seed): running it again gives the same
waveforms, and `--check` verifies the committed files against the manifest hashes.

Usage:
  python3 tools/audio/synth.py            # write WAV masters to tools/audio/out, encode AAC .m4a into the app
  python3 tools/audio/synth.py --check    # re-render and compare PCM hashes with apps/mobile/assets/audio/manifest.json

Needs numpy and ffmpeg (encoding only). Masters (WAV) are not committed (.gitignore); the app ships mono AAC.
"""
from __future__ import annotations

import hashlib
import json
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np

SR = 44100
ROOT = Path(__file__).resolve().parents[2]
OUT_MASTER = Path(__file__).resolve().parent / "out"
OUT_APP = ROOT / "apps/mobile/assets/audio"
RNG = np.random.default_rng(20261212)

# ---------------------------------------------------------------- primitives


def t_axis(dur: float) -> np.ndarray:
    return np.arange(int(SR * dur)) / SR


def note(n: float) -> float:
    """MIDI note number -> Hz."""
    return 440.0 * 2 ** ((n - 69) / 12)


def env_adsr(n: int, a: float, d: float, s: float, r: float) -> np.ndarray:
    a_n, d_n, r_n = int(a * SR), int(d * SR), int(r * SR)
    s_n = max(0, n - a_n - d_n - r_n)
    parts = [
        np.linspace(0, 1, max(a_n, 1), endpoint=False),
        np.linspace(1, s, max(d_n, 1), endpoint=False),
        np.full(s_n, s),
        np.linspace(s, 0, max(r_n, 1)),
    ]
    e = np.concatenate(parts)
    return np.pad(e, (0, max(0, n - len(e))))[:n]


def env_perc(n: int, a: float = 0.003, decay: float = 0.15) -> np.ndarray:
    t = np.arange(n) / SR
    e = np.exp(-t / max(decay, 1e-4))
    a_n = int(a * SR)
    if a_n > 0:
        e[:a_n] *= np.linspace(0, 1, a_n)
    return e


def sine(f, dur, phase=0.0):
    t = t_axis(dur)
    if callable(f):
        ph = 2 * np.pi * np.cumsum(f(t)) / SR
    else:
        ph = 2 * np.pi * f * t
    return np.sin(ph + phase)


def tri(f, dur):
    t = t_axis(dur)
    ph = (np.cumsum(f(t)) / SR) if callable(f) else f * t
    return 2 * np.abs(2 * (ph - np.floor(ph + 0.5))) - 1


def fm_bell(f: float, dur: float, ratio: float = 3.5, index: float = 2.5, decay: float = 0.6) -> np.ndarray:
    t = t_axis(dur)
    mod_env = np.exp(-t / (decay * 0.5))
    mod = index * mod_env * np.sin(2 * np.pi * f * ratio * t)
    return np.sin(2 * np.pi * f * t + mod) * env_perc(len(t), 0.002, decay)


def pluck(f: float, dur: float, bright: float = 0.5) -> np.ndarray:
    """Karplus-Strong string."""
    n = int(SR * dur)
    period = max(2, int(SR / f))
    buf = RNG.uniform(-1, 1, period)
    out = np.zeros(n)
    for i in range(n):
        out[i] = buf[i % period]
        nxt = buf[(i + 1) % period]
        buf[i % period] = (bright * buf[i % period] + (1 - bright) * nxt) * 0.996
    return out * env_perc(n, 0.001, dur * 0.6)


def noise(dur: float) -> np.ndarray:
    return RNG.uniform(-1, 1, int(SR * dur))


def lowpass(x: np.ndarray, cutoff) -> np.ndarray:
    """One-pole low-pass; cutoff may be an array (sweeps)."""
    c = np.broadcast_to(np.asarray(cutoff, dtype=float), x.shape)
    alpha = 1 - np.exp(-2 * np.pi * c / SR)
    y = np.zeros_like(x)
    acc = 0.0
    for i in range(len(x)):
        acc += alpha[i] * (x[i] - acc)
        y[i] = acc
    return y


def highpass(x: np.ndarray, cutoff: float) -> np.ndarray:
    return x - lowpass(x, cutoff)


def place(buf: np.ndarray, x: np.ndarray, at: float, gain: float = 1.0) -> None:
    i = int(at * SR)
    end = min(len(buf), i + len(x))
    if end > i:
        buf[i:end] += gain * x[: end - i]


def canvas(dur: float) -> np.ndarray:
    return np.zeros(int(SR * dur))


def reverb(x: np.ndarray, room: float = 0.25, mix: float = 0.18) -> np.ndarray:
    """Small feedback-comb room, enough to glue tones without a wash."""
    out = x.copy()
    for delay_ms, g in ((29.7, 0.42), (37.1, 0.38), (41.1, 0.35), (43.7, 0.33)):
        d = int(SR * delay_ms / 1000 * (1 + room))
        y = np.zeros(len(x) + d * 8)
        y[: len(x)] = x
        for i in range(d, len(y)):
            y[i] += g * y[i - d]
        out = out + mix * 0.25 * y[: len(x)]
    return out


def finish(x: np.ndarray, peak: float = 0.89, tail: float = 0.01) -> np.ndarray:
    x = x - np.mean(x)
    n = int(tail * SR)
    if n and len(x) > n:
        x[-n:] *= np.linspace(1, 0, n)
    m = np.max(np.abs(x)) or 1.0
    return x / m * peak


def chord(notes, dur, voice, gains=None):
    out = canvas(dur)
    for k, n in enumerate(notes):
        g = 1.0 if gains is None else gains[k]
        place(out, voice(note(n), dur), 0, g / len(notes))
    return out


# ---------------------------------------------------------------- effects
# Pitch centre: C major / A minor family so cues sit together; stage cues lean on a bright fifth.


def sfx_ui_tap():
    x = pluck(note(84), 0.09, 0.3) * 0.6 + sine(note(96), 0.09) * env_perc(int(0.09 * SR), 0.001, 0.015) * 0.4
    return finish(highpass(x, 300), 0.6)


def sfx_buzz_in():
    # The 搶答鈴: a short two-tone bright bell with a soft attack thump.
    out = canvas(0.42)
    place(out, fm_bell(note(88), 0.42, 2.0, 1.6, 0.18), 0, 0.7)
    place(out, fm_bell(note(95), 0.36, 2.0, 1.2, 0.16), 0.045, 0.55)
    thump = sine(lambda t: 160 * np.exp(-t * 30) + 70, 0.08) * env_perc(int(0.08 * SR), 0.001, 0.03)
    place(out, thump, 0, 0.6)
    return finish(reverb(out, 0.1, 0.12))


def sfx_lock():
    x = canvas(0.2)
    click = highpass(noise(0.02), 2500) * env_perc(int(0.02 * SR), 0.0005, 0.004)
    place(x, click, 0, 0.8)
    place(x, sine(note(76), 0.18) * env_perc(int(0.18 * SR), 0.001, 0.05), 0.01, 0.6)
    place(x, sine(note(83), 0.14) * env_perc(int(0.14 * SR), 0.001, 0.04), 0.03, 0.4)
    return finish(x, 0.7)


def sfx_correct():
    out = canvas(0.55)
    for k, n in enumerate((76, 81, 88)):  # E A E: rising open fifth
        place(out, fm_bell(note(n), 0.5 - k * 0.06, 3.0, 1.3, 0.22), k * 0.06, 0.6)
    return finish(reverb(out, 0.2, 0.2))


def sfx_wrong():
    # Soft, low, not mocking: a descending muted pair.
    out = canvas(0.45)
    for k, n in enumerate((62, 57)):
        tone = tri(note(n), 0.3) * env_adsr(int(0.3 * SR), 0.005, 0.08, 0.4, 0.18)
        place(out, lowpass(tone, 1400), k * 0.12, 0.7)
    return finish(out, 0.7)


def sfx_fast_correct():
    out = sfx_correct() * 0.8
    sweep = sine(lambda t: 1200 + 5000 * t, 0.25) * env_perc(int(0.25 * SR), 0.01, 0.07)
    place(out, sweep, 0, 0.25)
    place(out, fm_bell(note(93), 0.35, 4.0, 1.0, 0.15), 0.16, 0.45)
    return finish(reverb(out, 0.2, 0.15))


def sfx_combo_start():
    out = canvas(0.4)
    for k, n in enumerate((72, 76, 79)):
        place(out, pluck(note(n), 0.3, 0.45), k * 0.05, 0.6)
    return finish(reverb(out, 0.15, 0.15), 0.8)


def sfx_combo_up():
    out = canvas(0.45)
    for k, n in enumerate((76, 79, 84, 88)):
        place(out, pluck(note(n), 0.3, 0.4), k * 0.045, 0.55)
    place(out, fm_bell(note(91), 0.3, 3.0, 0.9, 0.12), 0.18, 0.35)
    return finish(reverb(out, 0.15, 0.15), 0.85)


def sfx_fever_start():
    out = canvas(0.9)
    riser = noise(0.6) * np.linspace(0, 1, int(0.6 * SR)) ** 2
    place(out, lowpass(riser, np.linspace(400, 9000, int(0.6 * SR))), 0, 0.35)
    hit = chord((72, 79, 84, 88), 0.5, lambda f, d: fm_bell(f, d, 2.0, 1.8, 0.3))
    place(out, hit, 0.55, 0.9)
    sub = sine(lambda t: 90 * np.exp(-t * 4) + 45, 0.4) * env_perc(int(0.4 * SR), 0.002, 0.2)
    place(out, sub, 0.55, 0.5)
    return finish(reverb(out, 0.3, 0.2))


def sfx_fever_end():
    out = canvas(0.6)
    fall = sine(lambda t: 700 * np.exp(-t * 3) + 220, 0.5) * env_adsr(int(0.5 * SR), 0.01, 0.1, 0.5, 0.3)
    place(out, fall, 0, 0.5)
    place(out, lowpass(noise(0.4), np.linspace(6000, 300, int(0.4 * SR))) * env_perc(int(0.4 * SR), 0.01, 0.2), 0, 0.2)
    return finish(reverb(out, 0.2, 0.15), 0.7)


def sfx_game_start():
    out = canvas(1.0)
    for k, n in enumerate((67, 72, 76)):
        place(out, fm_bell(note(n), 0.25, 2.0, 1.0, 0.1), k * 0.16, 0.5)
    place(out, chord((72, 76, 79, 84), 0.55, lambda f, d: fm_bell(f, d, 2.0, 1.4, 0.35)), 0.48, 0.9)
    return finish(reverb(out, 0.25, 0.2))


def sfx_countdown_tick():
    x = sine(note(81), 0.08) * env_perc(int(0.08 * SR), 0.001, 0.02)
    x += highpass(noise(0.08), 3000) * env_perc(int(0.08 * SR), 0.0005, 0.005) * 0.3
    return finish(x, 0.55)


def sfx_final_question():
    out = canvas(0.9)
    for k in range(3):
        place(out, fm_bell(note(84), 0.25, 1.5, 1.6, 0.12), k * 0.18, 0.55)
    place(out, fm_bell(note(91), 0.5, 1.5, 1.8, 0.25), 0.54, 0.7)
    return finish(reverb(out, 0.25, 0.2))


def sfx_victory():
    out = canvas(1.6)
    melody = [(72, 0.0), (76, 0.12), (79, 0.24), (84, 0.36)]
    for n, at in melody:
        place(out, fm_bell(note(n), 0.3, 3.0, 1.2, 0.15), at, 0.5)
    place(out, chord((72, 76, 79, 84, 88), 1.1, lambda f, d: fm_bell(f, d, 2.0, 1.3, 0.55)), 0.48, 0.9)
    place(out, sine(note(48), 1.0) * env_perc(int(1.0 * SR), 0.01, 0.4), 0.48, 0.35)
    return finish(reverb(out, 0.35, 0.25))


def sfx_defeat():
    out = canvas(1.1)
    for k, n in enumerate((69, 65, 62)):
        tone = tri(note(n), 0.45) * env_adsr(int(0.45 * SR), 0.01, 0.1, 0.5, 0.3)
        place(out, lowpass(tone, 1800), k * 0.2, 0.55)
    return finish(reverb(out, 0.3, 0.2), 0.7)


def sfx_draw():
    out = canvas(0.8)
    place(out, fm_bell(note(72), 0.6, 2.0, 1.0, 0.3), 0, 0.6)
    place(out, fm_bell(note(79), 0.6, 2.0, 1.0, 0.3), 0.15, 0.6)
    place(out, fm_bell(note(74), 0.5, 2.0, 1.0, 0.25), 0.3, 0.5)
    return finish(reverb(out, 0.3, 0.2), 0.75)


def sfx_level_up():
    out = canvas(1.1)
    run = (72, 74, 76, 79, 81, 84)
    for k, n in enumerate(run):
        place(out, pluck(note(n), 0.25, 0.45), k * 0.055, 0.5)
    place(out, chord((76, 81, 84, 88), 0.7, lambda f, d: fm_bell(f, d, 3.0, 1.0, 0.4)), 0.34, 0.8)
    return finish(reverb(out, 0.3, 0.2))


def sfx_achievement():
    out = canvas(1.2)
    shimmer = sum(fm_bell(note(n), 1.0, 4.0, 0.8, 0.5) for n in (84, 88, 91, 96)) / 4
    place(out, shimmer, 0.05, 0.7)
    place(out, sine(lambda t: 180 * np.exp(-t * 10) + 80, 0.25) * env_perc(int(0.25 * SR), 0.002, 0.1), 0, 0.5)
    return finish(reverb(out, 0.35, 0.25))


def sfx_personal_best():
    out = canvas(1.0)
    for k, n in enumerate((79, 84, 88, 91)):
        place(out, fm_bell(note(n), 0.5, 3.0, 1.1, 0.25), k * 0.09, 0.55)
    place(out, lowpass(noise(0.5), np.linspace(2000, 10000, int(0.5 * SR))) * env_perc(int(0.5 * SR), 0.05, 0.2), 0.2, 0.15)
    return finish(reverb(out, 0.3, 0.22))


def sfx_coin_claim():
    out = canvas(0.45)
    for k, n in enumerate((88, 93)):
        place(out, fm_bell(note(n), 0.3, 5.1, 1.2, 0.1), k * 0.07, 0.6)
    return finish(reverb(out, 0.1, 0.12), 0.75)


def sfx_gem_claim():
    out = canvas(0.7)
    for k, n in enumerate((91, 96, 100, 103)):
        place(out, fm_bell(note(n), 0.5, 7.0, 0.7, 0.18), k * 0.05, 0.45)
    return finish(reverb(out, 0.25, 0.22), 0.75)


def sfx_gift_open():
    out = canvas(1.0)
    rustle = lowpass(noise(0.25), 3000) * env_adsr(int(0.25 * SR), 0.02, 0.05, 0.6, 0.15)
    place(out, rustle, 0, 0.35)
    pop = sine(lambda t: 500 * np.exp(-t * 25) + 200, 0.1) * env_perc(int(0.1 * SR), 0.001, 0.03)
    place(out, pop, 0.24, 0.6)
    place(out, chord((79, 84, 88), 0.6, lambda f, d: fm_bell(f, d, 3.0, 1.0, 0.3)), 0.28, 0.8)
    return finish(reverb(out, 0.25, 0.2))


def sfx_purchase_success():
    out = canvas(0.8)
    place(out, pluck(note(76), 0.3, 0.4), 0, 0.5)
    place(out, pluck(note(83), 0.3, 0.4), 0.07, 0.5)
    place(out, fm_bell(note(88), 0.6, 3.0, 1.0, 0.3), 0.14, 0.6)
    return finish(reverb(out, 0.2, 0.2), 0.8)


def sfx_rank_up():
    out = canvas(1.5)
    riser = lowpass(noise(0.5), np.linspace(500, 8000, int(0.5 * SR))) * np.linspace(0, 1, int(0.5 * SR)) ** 2
    place(out, riser, 0, 0.3)
    for k, n in enumerate((67, 72, 76, 79)):
        place(out, fm_bell(note(n), 0.3, 2.0, 1.2, 0.12), 0.35 + k * 0.08, 0.45)
    place(out, chord((72, 79, 84, 88, 91), 0.9, lambda f, d: fm_bell(f, d, 2.0, 1.5, 0.45)), 0.7, 0.95)
    place(out, sine(note(36), 0.8) * env_perc(int(0.8 * SR), 0.005, 0.35), 0.7, 0.4)
    return finish(reverb(out, 0.35, 0.25))


def sfx_match_found():
    out = canvas(0.8)
    whoosh = lowpass(noise(0.3), np.linspace(800, 7000, int(0.3 * SR))) * env_adsr(int(0.3 * SR), 0.15, 0.05, 0.6, 0.1)
    place(out, whoosh, 0, 0.35)
    place(out, fm_bell(note(79), 0.45, 2.0, 1.6, 0.2), 0.25, 0.6)
    place(out, fm_bell(note(86), 0.45, 2.0, 1.6, 0.2), 0.33, 0.6)
    return finish(reverb(out, 0.2, 0.2))


# --- extra stage cues


def sfx_question_enter():
    x = lowpass(noise(0.28), np.linspace(600, 6000, int(0.28 * SR))) * env_adsr(int(0.28 * SR), 0.12, 0.05, 0.5, 0.1)
    return finish(x, 0.45)


def sfx_reveal():
    out = canvas(0.4)
    place(out, sine(lambda t: 300 + 900 * t, 0.2) * env_perc(int(0.2 * SR), 0.01, 0.07), 0, 0.4)
    place(out, fm_bell(note(84), 0.3, 2.0, 0.8, 0.12), 0.1, 0.5)
    return finish(out, 0.65)


def sfx_timeout():
    out = canvas(0.5)
    tone = tri(note(60), 0.4) * env_adsr(int(0.4 * SR), 0.005, 0.1, 0.3, 0.25)
    place(out, lowpass(tone, 1000), 0, 0.7)
    place(out, lowpass(tri(note(59), 0.3), 900) * env_perc(int(0.3 * SR), 0.005, 0.12), 0.12, 0.5)
    return finish(out, 0.65)


def sfx_equip():
    out = canvas(0.4)
    click = highpass(noise(0.015), 2000) * env_perc(int(0.015 * SR), 0.0005, 0.004)
    place(out, click, 0, 0.6)
    place(out, fm_bell(note(84), 0.3, 3.0, 0.9, 0.12), 0.02, 0.5)
    place(out, fm_bell(note(88), 0.3, 3.0, 0.9, 0.12), 0.08, 0.4)
    return finish(reverb(out, 0.15, 0.15), 0.7)


def sfx_spark_gain():
    out = canvas(0.6)
    for k, n in enumerate((86, 90, 93)):
        place(out, sine(note(n), 0.35) * env_perc(int(0.35 * SR), 0.004, 0.12), k * 0.06, 0.4)
    return finish(reverb(out, 0.25, 0.25), 0.7)


def sfx_opponent_overtaken():
    out = canvas(0.5)
    place(out, sine(lambda t: 400 + 1400 * t, 0.25) * env_perc(int(0.25 * SR), 0.01, 0.1), 0, 0.35)
    place(out, pluck(note(79), 0.3, 0.4), 0.12, 0.5)
    place(out, pluck(note(84), 0.3, 0.4), 0.18, 0.5)
    return finish(out, 0.75)


def sfx_streak_breaker():
    out = canvas(0.7)
    place(out, sine(lambda t: 120 * np.exp(-t * 12) + 60, 0.2) * env_perc(int(0.2 * SR), 0.001, 0.08), 0, 0.7)
    place(out, chord((74, 81, 86), 0.5, lambda f, d: fm_bell(f, d, 2.0, 1.6, 0.25)), 0.06, 0.7)
    return finish(reverb(out, 0.2, 0.18))


# --- 逛三園 (Category Survival)


def sfx_cs_category_reveal():
    out = canvas(1.0)
    roll = canvas(0.55)
    for k in range(10):
        place(roll, highpass(noise(0.03), 1500) * env_perc(int(0.03 * SR), 0.001, 0.01), k * 0.05, 0.25 + k * 0.05)
    place(out, roll, 0, 1.0)
    place(out, chord((69, 76, 81), 0.5, lambda f, d: fm_bell(f, d, 2.0, 1.4, 0.3)), 0.52, 0.9)
    return finish(reverb(out, 0.25, 0.2))


def sfx_cs_your_turn():
    out = canvas(0.5)
    place(out, fm_bell(note(81), 0.3, 2.0, 1.4, 0.12), 0, 0.6)
    place(out, fm_bell(note(88), 0.35, 2.0, 1.4, 0.14), 0.1, 0.6)
    return finish(reverb(out, 0.15, 0.15), 0.8)


def sfx_cs_spotlight():
    x = lowpass(noise(0.35), np.linspace(1200, 4000, int(0.35 * SR))) * env_adsr(int(0.35 * SR), 0.1, 0.05, 0.5, 0.18)
    x = x * 0.5 + sine(lambda t: 500 + 300 * t, 0.35) * env_adsr(int(0.35 * SR), 0.05, 0.05, 0.3, 0.2) * 0.25
    return finish(x, 0.5)


def sfx_cs_valid():
    out = canvas(0.35)
    place(out, pluck(note(79), 0.25, 0.4), 0, 0.6)
    place(out, pluck(note(86), 0.25, 0.4), 0.05, 0.6)
    return finish(out, 0.7)


def sfx_cs_duplicate():
    out = canvas(0.35)
    for k in range(2):
        place(out, lowpass(tri(note(67), 0.12), 1500) * env_perc(int(0.12 * SR), 0.003, 0.05), k * 0.11, 0.6)
    return finish(out, 0.6)


def sfx_cs_invalid():
    tone = lowpass(tri(note(58), 0.25), 900) * env_adsr(int(0.25 * SR), 0.005, 0.06, 0.4, 0.12)
    return finish(tone, 0.6)


def sfx_cs_last_three():
    out = canvas(0.25)
    place(out, sine(note(84), 0.12) * env_perc(int(0.12 * SR), 0.001, 0.03), 0, 0.6)
    place(out, sine(note(72), 0.12) * env_perc(int(0.12 * SR), 0.001, 0.04), 0, 0.3)
    return finish(out, 0.6)


def sfx_cs_eliminated():
    # Stage light switching off: a relay click then a falling hum.
    out = canvas(0.9)
    place(out, highpass(noise(0.02), 2000) * env_perc(int(0.02 * SR), 0.0005, 0.005), 0, 0.8)
    hum = sine(lambda t: 220 * np.exp(-t * 2.5) + 60, 0.8) * env_adsr(int(0.8 * SR), 0.005, 0.1, 0.4, 0.5)
    place(out, hum, 0.01, 0.5)
    return finish(reverb(out, 0.3, 0.2), 0.7)


def sfx_cs_final_duel():
    out = canvas(1.4)
    for k in range(4):
        place(out, sine(lambda t: 70 * np.exp(-t * 8) + 50, 0.25) * env_perc(int(0.25 * SR), 0.002, 0.1), k * 0.28, 0.7)
    place(out, chord((69, 76, 81, 84), 0.6, lambda f, d: fm_bell(f, d, 1.5, 2.0, 0.3)), 0.85, 0.85)
    return finish(reverb(out, 0.3, 0.2))


def sfx_cs_survivor():
    out = sfx_victory()
    place(out, chord((81, 88, 93), 0.6, lambda f, d: fm_bell(f, d, 4.0, 0.8, 0.3)), 0.9, 0.35)
    return finish(out)


def sfx_cs_first_out():
    out = canvas(1.0)
    place(out, sine(lambda t: 160 * np.exp(-t * 10) + 70, 0.3) * env_perc(int(0.3 * SR), 0.001, 0.12), 0, 0.7)
    for k, n in enumerate((76, 72, 69)):
        place(out, fm_bell(note(n), 0.4, 2.0, 1.2, 0.2), 0.1 + k * 0.14, 0.5)
    return finish(reverb(out, 0.3, 0.2), 0.8)


def sfx_cs_record():
    out = sfx_personal_best()
    place(out, fm_bell(note(96), 0.4, 3.0, 0.8, 0.2), 0.45, 0.3)
    return finish(out)


# ---------------------------------------------------------------- music loops
# Short loops for lobby, stage and results. Each loop's length is a whole number of bars and the tail is written
# back over the head, so the seam is a held chord rather than a click.


def drum_kick(dur=0.3):
    return sine(lambda t: 120 * np.exp(-t * 25) + 45, dur) * env_perc(int(dur * SR), 0.001, 0.12)


def drum_hat(dur=0.06):
    return highpass(noise(dur), 6000) * env_perc(int(dur * SR), 0.0005, 0.015)


def drum_snap(dur=0.15):
    return (highpass(noise(dur), 1800) * 0.7 + sine(220, dur) * 0.3) * env_perc(int(dur * SR), 0.001, 0.04)


def pad(freqs, dur):
    out = canvas(dur)
    for f in freqs:
        v = (sine(f, dur) + 0.4 * sine(f * 2.003, dur) + 0.2 * tri(f * 0.5, dur)) / 1.6
        place(out, v * env_adsr(int(dur * SR), 0.25, 0.2, 0.8, 0.35), 0, 1 / len(freqs))
    return lowpass(out, 2500)


def loop_wrap(x: np.ndarray, tail_s: float) -> np.ndarray:
    n = int(tail_s * SR)
    body = x[:-n].copy()
    body[:n] += x[-n:]
    return body


# Arena music (V2, 2026-12): driving, game-like loops built from additive saw and square voices, punchy drums
# and a hook melody, replacing the earlier soft bell loops. Same rules: original, deterministic, no samples.


def saw(f: float, dur: float, harm: int = 14) -> np.ndarray:
    t = t_axis(dur)
    out = np.zeros_like(t)
    for k in range(1, harm + 1):
        if f * k > SR / 2.2:
            break
        out += np.sin(2 * np.pi * f * k * t) / k
    return out * 0.55


def square(f: float, dur: float, harm: int = 9) -> np.ndarray:
    t = t_axis(dur)
    out = np.zeros_like(t)
    for k in range(1, harm * 2, 2):
        if f * k > SR / 2.2:
            break
        out += np.sin(2 * np.pi * f * k * t) / k
    return out * 0.7


def lead_voice(n: float, dur: float) -> np.ndarray:
    f = note(n)
    v = saw(f, dur) + 0.6 * saw(f * 1.006, dur) + 0.6 * saw(f * 0.994, dur)
    vib = 1 + 0.004 * np.sin(2 * np.pi * 5.5 * t_axis(dur))
    v = v * vib
    return lowpass(v, 3800) * env_adsr(len(v), 0.008, 0.08, 0.7, 0.06) / 2.2


def arp_voice(n: float, dur: float) -> np.ndarray:
    v = square(note(n), dur)
    return lowpass(v, 2600) * env_perc(len(v), 0.002, dur * 0.55)


def stab_voice(notes, dur: float) -> np.ndarray:
    out = np.zeros(int(SR * dur))
    for n in notes:
        out += saw(note(n), dur) + 0.5 * saw(note(n) * 1.005, dur)
    out = lowpass(out / max(1, len(notes)), 2200)
    return out * env_adsr(len(out), 0.004, 0.12, 0.35, 0.08)


def bass_voice(n: float, dur: float) -> np.ndarray:
    f = note(n)
    v = square(f, dur, 5) * 0.6 + sine(f, dur) * 0.8
    return lowpass(v, 900) * env_adsr(len(v), 0.003, 0.05, 0.8, 0.03)


def kick_punch(dur: float = 0.32) -> np.ndarray:
    body = sine(lambda t: 150 * np.exp(-t * 32) + 48, dur) * env_perc(int(dur * SR), 0.001, 0.16)
    click = highpass(noise(0.012), 3000) * env_perc(int(0.012 * SR), 0.0002, 0.003)
    out = body.copy()
    out[: len(click)] += click * 0.4
    return out


def snare_crack(dur: float = 0.2) -> np.ndarray:
    n = highpass(noise(dur), 1500) * env_perc(int(dur * SR), 0.0008, 0.07)
    tone = sine(lambda t: 240 * np.exp(-t * 18) + 170, dur) * env_perc(int(dur * SR), 0.001, 0.05)
    return n * 0.8 + tone * 0.45


def clap(dur: float = 0.18) -> np.ndarray:
    out = np.zeros(int(SR * dur))
    for k, off in enumerate((0.0, 0.011, 0.022)):
        i = int(off * SR)
        m = len(out) - i
        burst = highpass(noise(m / SR), 1200)[:m]
        out[i : i + len(burst)] += burst * env_perc(len(burst), 0.0005, 0.03 if k < 2 else 0.08) * 0.6
    return out


def riser(dur: float) -> np.ndarray:
    t = t_axis(dur)
    x = highpass(noise(dur), 800) * (t / dur) ** 2
    return lowpass(x, 1500 + 8000 * (t / dur)) * 0.6


def crash(dur: float = 1.6) -> np.ndarray:
    return highpass(noise(dur), 4500) * env_perc(int(dur * SR), 0.001, 0.5) * 0.5


def arena_track(
    bpm: float,
    bars: int,
    chords,
    *,
    melody,
    kick_steps,
    snare_steps,
    hat16: float,
    arp: bool,
    stabs: bool,
    bass_pattern,
    riser_every: int = 8,
    peak: float = 0.82,
):
    """chords: list of (root_midi, [chord notes]) per bar. melody: (bar, step16, midi, len16) events."""
    s16 = 60 / bpm / 4
    bar = s16 * 16
    tail = bar
    out = canvas(bar * bars + tail)
    for b in range(bars):
        root, notes = chords[b % len(chords)]
        t0 = b * bar
        for st in range(16):
            at = t0 + st * s16
            if st in kick_steps:
                place(out, kick_punch(), at, 0.75)
            if st in snare_steps:
                place(out, snare_crack(), at, 0.32)
                place(out, clap(), at, 0.22)
            if hat16:
                place(out, drum_hat(0.05 if st % 4 != 2 else 0.09), at, hat16 * (1.0 if st % 2 == 0 else 0.55))
            bp = bass_pattern[st]
            if bp is not None:
                place(out, bass_voice(root - 24 + bp, s16 * 1.8), at, 0.42)
            if arp:
                place(out, arp_voice(notes[st % len(notes)] + 12, s16 * 1.4), at, 0.13)
        if stabs:
            for st in (0, 6, 12):
                place(out, stab_voice(notes, s16 * 2.5), t0 + st * s16, 0.2)
        if riser_every and (b + 1) % riser_every == 0:
            place(out, riser(bar), t0, 0.35)
        if riser_every and b % riser_every == 0:
            place(out, crash(), t0, 0.35)
    for b, st, n, ln in melody:
        place(out, lead_voice(n, s16 * ln), b * bar + st * s16, 0.3)
    return finish(reverb(loop_wrap(out, tail), 0.25, 0.12), peak, tail=0)


def _hook(bars_offset: int, phrase):
    return [(bars_offset + b, st, n, ln) for (b, st, n, ln) in phrase]


def bgm_lobby():
    # C major, I-V-vi-IV, 112 bpm: bright and bouncy for the lobby
    chords = [(60, [60, 64, 67, 72]), (55, [55, 59, 62, 67]), (57, [57, 60, 64, 69]), (53, [53, 57, 60, 65])]
    phrase = [
        (0, 0, 76, 3), (0, 4, 79, 2), (0, 6, 76, 2), (0, 8, 74, 4), (0, 12, 72, 4),
        (1, 0, 74, 3), (1, 4, 74, 2), (1, 6, 76, 2), (1, 8, 79, 6), (1, 14, 77, 2),
        (2, 0, 76, 3), (2, 4, 72, 2), (2, 6, 76, 2), (2, 8, 81, 4), (2, 12, 79, 4),
        (3, 0, 77, 3), (3, 4, 76, 2), (3, 6, 74, 2), (3, 8, 72, 8),
    ]
    melody = _hook(4, phrase) + _hook(12, phrase)
    bass = [0, None, 12, None, 0, None, 12, None, 0, None, 12, None, 0, None, 12, 7]
    return arena_track(
        112, 16, chords, melody=melody, kick_steps=(0, 4, 8, 12), snare_steps=(4, 12), hat16=0.07,
        arp=False, stabs=True, bass_pattern=bass,
    )


def bgm_stage():
    # A minor, i-VI-III-VII, 140 bpm: the main battle loop, arpeggio drive and a call-and-response hook
    chords = [(57, [57, 60, 64, 69]), (53, [53, 57, 60, 65]), (60, [60, 64, 67, 72]), (55, [55, 59, 62, 67])]
    phrase = [
        (0, 0, 81, 2), (0, 2, 81, 2), (0, 4, 84, 4), (0, 8, 83, 2), (0, 10, 81, 2), (0, 12, 79, 4),
        (1, 0, 77, 2), (1, 2, 77, 2), (1, 4, 81, 4), (1, 8, 79, 4), (1, 12, 77, 2), (1, 14, 76, 2),
        (2, 0, 76, 2), (2, 2, 79, 2), (2, 4, 84, 4), (2, 8, 86, 4), (2, 12, 84, 4),
        (3, 0, 83, 4), (3, 4, 79, 4), (3, 8, 83, 2), (3, 10, 86, 6),
    ]
    melody = _hook(8, phrase) + _hook(12, phrase)
    bass = [0, 0, 12, 0, 0, 12, 0, 12, 0, 0, 12, 0, 0, 12, 7, 12]
    return arena_track(
        140, 16, chords, melody=melody, kick_steps=(0, 4, 8, 12), snare_steps=(4, 12), hat16=0.09,
        arp=True, stabs=False, bass_pattern=bass,
    )


def bgm_battle():
    # D minor, 152 bpm: the high-pressure alternative battle loop (music settings 「決戰」)
    chords = [(62, [62, 65, 69, 74]), (58, [58, 62, 65, 70]), (60, [60, 64, 67, 72]), (57, [57, 61, 64, 69])]
    phrase = [
        (0, 0, 86, 2), (0, 3, 86, 1), (0, 4, 89, 2), (0, 6, 88, 2), (0, 8, 86, 4), (0, 12, 81, 4),
        (1, 0, 82, 2), (1, 3, 82, 1), (1, 4, 86, 2), (1, 6, 84, 2), (1, 8, 82, 4), (1, 12, 77, 4),
        (2, 0, 79, 2), (2, 2, 84, 2), (2, 4, 88, 4), (2, 8, 91, 4), (2, 12, 88, 4),
        (3, 0, 85, 4), (3, 4, 88, 4), (3, 8, 89, 8),
    ]
    melody = _hook(4, phrase) + _hook(12, phrase)
    bass = [0, 12, 0, 12, 0, 12, 0, 12, 0, 12, 0, 12, 3, 15, 5, 17]
    return arena_track(
        152, 16, chords, melody=melody, kick_steps=(0, 4, 8, 10, 12), snare_steps=(4, 12), hat16=0.1,
        arp=True, stabs=True, bass_pattern=bass, riser_every=4,
    )


def bgm_results():
    # F major fanfare, 120 bpm: stabs and a rising lead for the result screen
    chords = [(65, [65, 69, 72, 77]), (58, [58, 62, 65, 70]), (60, [60, 64, 67, 72]), (65, [65, 69, 72, 77])]
    phrase = [
        (0, 0, 77, 2), (0, 2, 81, 2), (0, 4, 84, 6), (0, 10, 81, 2), (0, 12, 84, 4),
        (1, 0, 82, 4), (1, 4, 81, 2), (1, 6, 79, 2), (1, 8, 77, 8),
        (2, 0, 79, 2), (2, 2, 81, 2), (2, 4, 84, 4), (2, 8, 88, 8),
        (3, 0, 89, 12),
    ]
    bass = [0, None, None, None, 0, None, 12, None, 0, None, None, None, 0, None, 12, None]
    return arena_track(
        120, 8, chords, melody=_hook(0, phrase) + _hook(4, phrase), kick_steps=(0, 8), snare_steps=(4, 12),
        hat16=0.05, arp=False, stabs=True, bass_pattern=bass, riser_every=0,
    )


# ---------------------------------------------------------------- catalogue

CATALOG: dict[str, tuple[str, str, object]] = {
    # id: (zh-TW label, kind, generator)
    "ui_tap": ("按鈕", "sfx", sfx_ui_tap),
    "buzz_in": ("搶答", "sfx", sfx_buzz_in),
    "lock": ("鎖定", "sfx", sfx_lock),
    "correct": ("答對", "sfx", sfx_correct),
    "wrong": ("答錯", "sfx", sfx_wrong),
    "fast_correct": ("快速答對", "sfx", sfx_fast_correct),
    "combo_start": ("Combo 起始", "sfx", sfx_combo_start),
    "combo_up": ("Combo 升級", "sfx", sfx_combo_up),
    "fever_start": ("Fever 啟動", "sfx", sfx_fever_start),
    "fever_end": ("Fever 結束", "sfx", sfx_fever_end),
    "game_start": ("開局", "sfx", sfx_game_start),
    "countdown_tick": ("倒數", "sfx", sfx_countdown_tick),
    "final_question": ("最後一題", "sfx", sfx_final_question),
    "victory": ("勝利", "sfx", sfx_victory),
    "defeat": ("落敗", "sfx", sfx_defeat),
    "draw": ("平局", "sfx", sfx_draw),
    "level_up": ("升級", "sfx", sfx_level_up),
    "achievement": ("解鎖成就", "sfx", sfx_achievement),
    "personal_best": ("突破紀錄", "sfx", sfx_personal_best),
    "coin_claim": ("柯基幣領取", "sfx", sfx_coin_claim),
    "gem_claim": ("汪鑽領取", "sfx", sfx_gem_claim),
    "gift_open": ("禮盒開啟", "sfx", sfx_gift_open),
    "purchase_success": ("購買成功", "sfx", sfx_purchase_success),
    "rank_up": ("排位晉升", "sfx", sfx_rank_up),
    "match_found": ("配對成功", "sfx", sfx_match_found),
    "question_enter": ("題卡進場", "sfx", sfx_question_enter),
    "reveal": ("公布答案", "sfx", sfx_reveal),
    "timeout": ("時間到", "sfx", sfx_timeout),
    "equip": ("裝備造型", "sfx", sfx_equip),
    "spark_gain": ("獲得靈感", "sfx", sfx_spark_gain),
    "opponent_overtaken": ("超越對手", "sfx", sfx_opponent_overtaken),
    "streak_breaker": ("連勝終結", "sfx", sfx_streak_breaker),
    "cs_category_reveal": ("逛三園：類別揭曉", "sfx", sfx_cs_category_reveal),
    "cs_your_turn": ("逛三園：輪到你", "sfx", sfx_cs_your_turn),
    "cs_spotlight": ("逛三園：聚光燈轉移", "sfx", sfx_cs_spotlight),
    "cs_valid": ("逛三園：有效答案", "sfx", sfx_cs_valid),
    "cs_duplicate": ("逛三園：重複答案", "sfx", sfx_cs_duplicate),
    "cs_invalid": ("逛三園：無效答案", "sfx", sfx_cs_invalid),
    "cs_last_three": ("逛三園：最後三秒", "sfx", sfx_cs_last_three),
    "cs_eliminated": ("逛三園：淘汰", "sfx", sfx_cs_eliminated),
    "cs_final_duel": ("逛三園：最終對決", "sfx", sfx_cs_final_duel),
    "cs_survivor": ("逛三園：生存冠軍", "sfx", sfx_cs_survivor),
    "cs_first_out": ("逛三園：第一位淘汰", "sfx", sfx_cs_first_out),
    "cs_record": ("逛三園：類別紀錄", "sfx", sfx_cs_record),
    "bgm_lobby": ("大廳配樂（循環）", "music", bgm_lobby),
    "bgm_stage": ("競技舞台配樂（循環）", "music", bgm_stage),
    "bgm_results": ("結算配樂（循環）", "music", bgm_results),
    "bgm_battle": ("決戰配樂（循環）", "music", bgm_battle),
}


def pcm16(x: np.ndarray) -> bytes:
    return (np.clip(x, -1, 1) * 32767).astype("<i2").tobytes()


def write_wav(path: Path, x: np.ndarray) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm16(x))


def encode(src: Path, dst: Path, kind: str) -> None:
    bitrate = "64k" if kind == "music" else "48k"
    rate = "32000" if kind == "music" else "24000"
    dst.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-i", str(src), "-ac", "1", "-ar", rate, "-c:a", "aac", "-b:a", bitrate,
         "-map_metadata", "-1", "-fflags", "+bitexact", "-flags:a", "+bitexact", str(dst)],
        check=True,
    )


def main() -> int:
    check = "--check" in sys.argv
    manifest_path = OUT_APP / "manifest.json"
    old = json.loads(manifest_path.read_text()) if manifest_path.exists() else {"cues": {}}
    cues = {}
    bad = []
    for cid, (label, kind, gen) in CATALOG.items():
        global RNG
        RNG = np.random.default_rng(abs(hash_seed(cid)))
        x = gen()  # type: ignore[operator]
        pcm_hash = hashlib.sha256(pcm16(x)).hexdigest()[:16]
        entry = {"label": label, "kind": kind, "file": f"{cid}.m4a", "durationMs": round(len(x) / SR * 1000), "pcmSha256": pcm_hash}
        if check:
            prev = old["cues"].get(cid)
            if not prev or prev["pcmSha256"] != pcm_hash:
                bad.append(cid)
            continue
        wav = OUT_MASTER / f"{cid}.wav"
        write_wav(wav, x)
        m4a = OUT_APP / f"{cid}.m4a"
        encode(wav, m4a, kind)
        entry["bytes"] = m4a.stat().st_size
        entry["fileSha256"] = hashlib.sha256(m4a.read_bytes()).hexdigest()[:16]
        cues[cid] = entry
    if check:
        if bad:
            print("changed or missing:", ", ".join(bad))
            return 1
        print(f"{len(CATALOG)} cues match the manifest")
        return 0
    manifest = {
        "version": 1,
        "generator": "tools/audio/synth.py",
        "rights": "Original, synthesised in this repo; no samples or third-party sounds (docs/ASSET_RIGHTS.md)",
        "sampleRateMaster": SR,
        "cues": cues,
    }
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
    total = sum(c["bytes"] for c in cues.values())
    print(f"wrote {len(cues)} cues, {total / 1024:.0f} KiB")
    return 0


def hash_seed(cid: str) -> int:
    return int(hashlib.sha256(cid.encode()).hexdigest()[:8], 16)


if __name__ == "__main__":
    sys.exit(main())
