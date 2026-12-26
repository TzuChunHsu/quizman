"""Prepares one tug-of-war animal for the app.

    python3 tools/cosmetics/tug_sprite.py <sprite.png|webp> <out-dir> <name> [beak|mouth] [still.png]

Input: eight 512x512 poses in one row, facing right, each with a short level piece of rope leaving to the right.
That piece only marks where the rope is held: it is cut off at the muzzle (or paw), and the app draws the whole rope
from there, so it can never look glued on. Writes <name>.webp (8 x 288), <name>-still.webp (224) and prints the grip
points for `render.rope`. Needs Pillow and numpy. `beak`: a bird holds the rope in a beak as thin as the rope itself, so
the cut ends where the colour is no longer the rope's. Without a still picture the first pose is used.
"""

import json
import sys

import numpy as np
from PIL import Image

POSE = 512
ROPE_MAX = 44  # a column whose piece is taller than this is the animal, not the rope


def rope_like(px: np.ndarray) -> np.ndarray:
    """Tan: green well above half of red. A beak is red or orange."""
    return px[:, 1].astype(int) * 100 > px[:, 0].astype(int) * 58


def cut(pose: np.ndarray, beak: bool = False) -> tuple[np.ndarray, tuple[float, float]]:
    solid = pose[..., 3] > 40
    right = int(np.where(solid.any(axis=0))[0].max())
    # paws can reach as far right as the rope, so follow the piece itself, starting from its own row
    rows = np.where(solid[:380, right])[0]
    if not len(rows):
        raise SystemExit("no rope reaches the right side above the paws")
    y = int(rows.mean())
    out = pose.copy()
    x = right
    centres = []
    while x > 0:
        col = solid[:, x]
        if not col[y]:
            near = [r for r in range(max(0, y - 6), y + 7) if col[r]]
            if not near:
                break
            y = near[len(near) // 2]
        top = y
        while top > 0 and col[top - 1]:
            top -= 1
        low = y
        while low < POSE - 1 and col[low + 1]:
            low += 1
        if low - top > ROPE_MAX and right - x > 12:
            break
        if beak and right - x > 12 and rope_like(pose[top + 2 : low - 1, x]).mean() < 0.6:
            break
        if right - x > 6:
            centres.append((top + low) / 2)
        out[max(0, top - 2) : low + 3, x, 3] = 0
        y = (top + low) // 2
        x -= 1
    row = int(np.median(centres))
    # specks the cut left behind; whiskers stay, and so does a bird's open wing
    reach = 14 if beak else 60
    out[max(0, row - reach) : row + reach, x + 16 :, 3] = 0
    # hold the rope a little inside the muzzle: the app draws it behind the animal
    return out, ((x - 14) / POSE, row / POSE)


def main(src: str, out_dir: str, name: str, mouth: str = "", rest: str = "") -> None:
    im = np.array(Image.open(src).convert("RGBA"))
    if im.shape[:2] != (POSE, POSE * 8):
        raise SystemExit(f"expected {POSE * 8}x{POSE}, got {im.shape[1]}x{im.shape[0]}")
    grips = []
    for i in range(8):
        pose, grip = cut(im[:, i * POSE : (i + 1) * POSE], mouth == "beak")
        if pose[:, 0, 3].max() > 40:  # a tail the cell cuts off ends soft instead of in a straight line
            pose[:, :24, 3] = (pose[:, :24, 3] * np.linspace(0, 1, 24)).astype(np.uint8)
        im[:, i * POSE : (i + 1) * POSE] = pose
        grips.append({"x": round(grip[0], 3), "y": round(grip[1], 3)})
    sheet = Image.fromarray(im)
    strip = Image.new("RGBA", (288 * 8, 288))
    for i in range(8):  # one pose at a time, so nothing bleeds into its neighbour
        pose = sheet.crop((i * POSE, 0, (i + 1) * POSE, POSE)).resize((288, 288), Image.LANCZOS)
        strip.paste(pose, (i * 288, 0))
    strip.save(f"{out_dir}/{name}.webp", quality=88, method=6)
    still = Image.open(rest).convert("RGBA") if rest else sheet.crop((0, 0, POSE, POSE))
    still.resize((224, 224), Image.LANCZOS).save(
        f"{out_dir}/{name}-still.webp", quality=86, method=6
    )
    print(json.dumps(grips))


if __name__ == "__main__":
    main(*sys.argv[1:6])
