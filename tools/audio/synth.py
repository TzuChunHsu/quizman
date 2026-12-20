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
# The three Studio Stage beds share a felt-key, soft-string and low-drum palette.
# Event tails and room reflections mix modulo the bar grid, not over a silence gap.


def loop_note(out, x, at, gain):
    i = round(at * SR) % len(out)
    split = min(len(x), len(out) - i)
    out[i:i + split] += gain * x[:split]
    out[:len(x) - split] += gain * x[split:]


def cabinet_key(n, dur, *, bite=0.35, decay=4.0):
    """A clipped analog cabinet voice, not a sampled piano or brass section."""
    f = note(n)
    t = t_axis(dur)
    ph = 2 * np.pi * f * t
    x = np.sin(ph + bite * np.sin(ph * 2.0) * np.exp(-t * 6))
    x += 0.23 * np.sin(ph * 2) + 0.11 * np.sin(ph * 3)
    envelope = env_adsr(len(x), 0.007, 0.06, 0.84, min(0.12, dur * 0.31))
    return x * envelope * np.exp(-t * decay)


def arena_bass(n, dur, bright=0.27):
    f = note(n)
    t = t_axis(dur)
    ph = 2 * np.pi * f * t
    x = np.sin(ph) + bright * np.sin(2 * ph) + (bright * 0.62) * np.sin(3 * ph)
    # A clear octave on small phone speakers, short tails and no sub-only pulse.
    return np.tanh(1.15 * x) * env_adsr(len(x), 0.009, 0.065, 0.59, min(0.09, dur * 0.35))


def arena_kick():
    dur = 0.25
    t = t_axis(dur)
    x = sine(lambda q: 49 + 98 * np.exp(-43 * q), dur) + 0.12 * sine(135, dur) * np.exp(-49 * t)
    return x * env_perc(len(x), 0.004, 0.053) * env_adsr(len(x), 0.002, 0.03, 0.8, 0.075)


def arena_snare():
    dur = 0.19
    t = t_axis(dur)
    fizz = lowpass(highpass(noise(dur), 490), 4900)
    x = 0.64 * fizz + 0.46 * sine(182, dur) * np.exp(-23 * t)
    return x * env_perc(len(x), 0.003, 0.047) * env_adsr(len(x), 0.002, 0.012, 0.8, 0.035)


def cymbal_brush():
    dur = 0.09
    x = lowpass(highpass(noise(dur), 3100), 7000)
    return x * env_perc(len(x), 0.002, 0.020) * env_adsr(len(x), 0.002, 0.015, 0.8, 0.031)


def cabinet_score(bpm, score, style):
    """Original four-beat scores. Separate bass/chops, drum accents and call/response leads."""
    beat = 60 / bpm
    out = canvas(4 * beat * len(score))
    key_bus = np.zeros_like(out)
    kick, snare, hat = arena_kick(), arena_snare(), cymbal_brush()
    for bar, (root, chord, lead) in enumerate(score):
        downbeat = 4 * beat * bar

        def put(data, step, gain, target=out):
            loop_note(target, data, downbeat + step * beat, gain)

        if style == "stage":
            bass_grid = ((0, 0, .70), (0.75, 0, .28), (1.50, 12, .28), (2.25, 0, .53), (3.25, 7, .30))
            if bar % 4 == 3:
                bass_grid = ((0, 0, .78), (1.50, 0, .45), (2.5, 7, .32), (3.25, 12, .30), (3.75, 7, .17))
            kick_grid = (0, 1.5, 2.25) if bar % 2 == 0 else (0, 0.75, 2, 3.5)
            for step in kick_grid:
                put(kick, step, 0.51 if step == 0 else 0.36)
            put(snare, 1, .30)
            put(snare, 3, .35)
            if bar % 8 not in (3, 7):
                for step in (0.52, 1.73, 2.75, 3.52):
                    # No steady ticking in the BGM; leave space for the real timer cue.
                    put(hat, step, 0.102 if step > 1 else 0.068)
            chop_grid, chop_length, gain, bite = ((0, .22), (2.75, .17)), .47, .53, .82
            bass_gain = .38
        elif style == "lobby":
            bass_grid = ((0, 0, .58), (1.5, 7, .33), (2.75, 12, .35))
            put(kick, 0, .25)
            if bar % 2 == 0:
                put(kick, 2.5, .14)
            put(snare, 3, .14)
            put(hat, 1.6, .08)
            chop_grid, chop_length, gain, bite = ((0.53, .20), (2.25, .15), (3.55, .12)), .64, .42, .29
            bass_gain = .28
        else:
            # A short camera-cut closer, not a winner-only fanfare. A soft measure follows each accent.
            bass_grid = ((0, 0, .85), (2.25, 7, .52)) if bar % 2 == 0 else ((0, 0, .74),)
            if bar == 0:
                put(kick, 0, .26)
                put(snare, 0.75, .15)
            if bar == 2:
                put(kick, 0, .18)
            chop_grid, chop_length, gain, bite = ((0.26, .31), (1.75, .14)), 1.1, .38, .16
            bass_gain = .24
        for step, degree, duration in bass_grid:
            put(arena_bass(root + degree, duration * beat, bright=.53 if style == "stage" else .27), step, bass_gain)
        for step, level in chop_grid:
            for n in chord:
                put(cabinet_key(n, beat * chop_length, bite=bite), step, level * gain, key_bus)
        for step, n, accent in lead:
            put(cabinet_key(n, beat * (0.64 if style == "stage" else 1.06), bite=bite, decay=2.6), step, accent, key_bus)
    # Deliberately little room wash: the old three beds shared a sustained pad and long reflection.
    out += key_bus + (0.08 if style == "stage" else 0.114) * np.roll(key_bus, int(SR * .071))
    peak = {"lobby": .68, "stage": .75, "results": .61}[style]
    # Place the AAC seam a fraction ahead of the downbeat. Any preceding tails wrap in loop_note.
    return np.roll(finish(out, peak, tail=0), round(SR * .011))


def bgm_lobby():
    # Sign-on Lights: lean late-night arcade funk, offbeat keys with space between phrases.
    score = [
        (45, (57, 60, 64, 67), ((1.08, 72, .23), (1.58, 76, .19), (3.08, 79, .17))),
        (43, (55, 59, 62, 65), ((1.58, 74, .19),)),
        (41, (57, 60, 64, 67), ((.32, 72, .21), (2.08, 77, .19))),
        (40, (56, 62, 65, 69), ((2.72, 71, .16), (3.42, 68, .18))),
        (45, (57, 60, 64, 67), ((1.08, 72, .23), (1.58, 76, .19), (3.08, 81, .17))),
        (48, (55, 59, 62, 64), ((1.8, 79, .19), (2.72, 76, .16))),
        (41, (57, 60, 64, 67), ((.32, 72, .21), (1.82, 74, .16), (2.33, 77, .19))),
        (40, (56, 62, 65, 69), ((2.72, 71, .16), (3.42, 68, .18))),
    ]
    return cabinet_score(104, score, "lobby")


def bgm_stage():
    # Lights Locked: 128 BPM competitive beat, brief brass-like calls over a shifting bass hook.
    score = [
        (38, (57, 62, 65), ((.25, 65, .29), (.75, 62, .24), (1.5, 69, .19))),
        (38, (55, 60, 64), ()),
        (34, (53, 58, 62), ((.25, 65, .28), (1.5, 70, .20), (2, 69, .19))),
        (36, (55, 60, 67), ((2.75, 67, .24), (3.25, 64, .16))),
        (38, (57, 62, 65), ((.25, 65, .29), (.75, 62, .24), (1.5, 69, .19))),
        (41, (57, 60, 65), ((1.75, 72, .20),)),
        (34, (53, 58, 62), ((.25, 70, .23), (2.75, 65, .18))),
        (33, (55, 57, 61), ((1.5, 67, .21), (2.75, 61, .20))),
        (38, (53, 57, 62), ((1.5, 62, .25), (2.75, 65, .21))),
        (36, (55, 60, 64), ((2.25, 67, .20),)),
        (34, (53, 58, 62), ((1.5, 58, .22), (.75, 65, .17))),
        (33, (55, 57, 61), ((3.25, 61, .19),)),
        (38, (57, 62, 65), ((.25, 65, .29), (.75, 62, .24), (1.5, 69, .22))),
        (41, (57, 60, 65), ((.25, 72, .23), (2.75, 77, .20))),
        (34, (53, 58, 62), ((.25, 70, .23), (2.75, 65, .18))),
        (33, (55, 57, 61), ((1.5, 67, .21), (2.75, 61, .20))),
    ]
    return cabinet_score(128, score, "stage")


def bgm_results():
    # Scoreboard Cut: major-sixth coda, spaced voicings, and a nine-second return to the close.
    score = [
        (48, (55, 60, 64, 69), ((.2, 67, .23), (.73, 72, .24), (1.3, 76, .19))),
        (45, (55, 60, 64, 71), ((1.72, 74, .17),)),
        (41, (53, 60, 64, 69), ((.3, 72, .21), (1.8, 69, .17))),
        (43, (55, 59, 62, 67), ((1.8, 67, .17), (2.95, 62, .14))),
    ]
    return cabinet_score(110, score, "results")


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
    bitrate = "46k" if kind == "music" else "48k"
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
