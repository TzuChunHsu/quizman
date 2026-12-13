"""Exact inclusion probabilities for an indexed uniform hash-space seek on synthetic families."""

from __future__ import annotations

import hashlib
import statistics

KEY_SPACE = 1 << 128


def ring_inclusion_ratios(families: int, window: int) -> list[float]:
    """Divide each family's inclusion probability by the ideal uniform probability window/families."""
    points = sorted(int.from_bytes(hashlib.md5(f"family:{n}".encode(), usedforsecurity=False).digest())
                    for n in range(families))
    return sorted(((point - points[i - window]) % KEY_SPACE) * families / (KEY_SPACE * window)
                  for i, point in enumerate(points))


def main() -> None:
    for families in (100, 5_000, 50_000):
        for window in (8, 16, 32, 64):
            if window >= families:
                continue
            ratios = ring_inclusion_ratios(families, window)
            assert abs(statistics.mean(ratios) - 1) < 1e-12
            print(f"{families:>6} families, {window:>2} candidates: "
                  f"p05={ratios[len(ratios) // 20]:.3f}, "
                  f"median={statistics.median(ratios):.3f}, "
                  f"p95={ratios[19 * len(ratios) // 20]:.3f}, "
                  f"range={ratios[0]:.3f}–{ratios[-1]:.3f}")


if __name__ == "__main__":
    main()
