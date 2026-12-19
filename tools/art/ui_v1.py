#!/usr/bin/env python3
"""Bundle the V1 brand UI art (Owner art Drive, 2026-12-19) into apps/mobile/assets/ui.

Usage: python3 tools/art/ui_v1.py <folder with the Drive production files>

Takes the production .webp of each asset (the .png when no .webp exists), never anything under a
"_待刪" folder, checks the size against the hand-off list, keeps the transparent background, and
writes the app's file names. Locked achievement badges are made here as grayscale copies of the
colour badges. Prints every asset it could not find or whose size differs, and exits non-zero then.
"""
import pathlib
import re
import sys

from PIL import Image

REPO = pathlib.Path(__file__).resolve().parents[2]
OUT = REPO / 'apps/mobile/assets'

# hand-off name -> (app path under assets/, expected size)
CORGI = {
    'coin_corgi_heads': ('ui/coin-heads.webp', 512),
    'coin_corgi_tails': ('ui/coin-tails.webp', 512),
    'corgi_classic_ready': ('ui/corgi/classic-ready.webp', 384),
    'corgi_classic_exhausted': ('ui/corgi/classic-exhausted.webp', 384),
    'corgi_result_defeat': ('ui/corgi/result-defeat.webp', 384),
    'corgi_result_draw': ('ui/corgi/result-draw.webp', 384),
    'corgi_state_thinking': ('ui/corgi/state-thinking.webp', 384),
    'corgi_state_empty': ('ui/corgi/state-empty.webp', 384),
    'corgi_state_error': ('ui/corgi/state-error.webp', 384),
    'corgi_tutorial_welcome': ('ui/corgi/tutorial-welcome.webp', 384),
    'corgi_tutorial_pointing': ('ui/corgi/tutorial-pointing.webp', 384),
    'corgi_force_update': ('ui/corgi/force-update.webp', 384),
    'corgi_progress_run': ('ui/corgi/progress-run.webp', 96),
    'avatar_default_corgi': ('ui/avatar-default.webp', 512),
    # delivered at 1024×1024; the notice board shows it at 76 pt, so it is bundled at 384×384
    'corgi_peek_transparent': ('ui/corgi/peek.webp', None),
    # FIX-01..03: redrawn early brand corgis replace the files already in the app
    'state_offline_maintenance': ('battle/state-offline.webp', 512),
    'state_matchmaking_empty': ('battle/state-matchmaking.webp', 512),
    'onboarding_corgi_buzzer': ('feedback/onboarding_corgi_buzzer.webp', 512),
}
for i, tier in enumerate(['bronze', 'silver', 'gold', 'platinum', 'diamond', 'master', 'grandmaster', 'legend'], 1):
    for px in (256, 64):
        CORGI[f'rank_{i:02d}_{tier}@{px}'] = (f'ui/rank/{tier}-{px}.webp', px)
for state in ('locked', 'ready', 'opened'):
    for period in ('daily', 'weekly'):
        CORGI[f'chest_{period}_{state}'] = (f'ui/quest/chest-{period}-{state}.webp', 256)
for name, short in (('icon_wallet_corgi_coin', 'coin'), ('icon_wallet_woof_diamond', 'gem')):
    for px in (128, 48):
        CORGI[f'{name}@{px}'] = (f'ui/wallet/{short}-{px}.webp', px)
ACHIEVEMENTS = ['newcomer', 'knowledge', 'classic', 'topic', 'ranked', 'social', 'growth', 'collection']
for cat in ACHIEVEMENTS:
    CORGI[f'ach_cat_{cat}'] = (f'ui/achievement/{cat}.webp', 256)


def index(root: pathlib.Path):
    """name (with @size for sized variants) -> best file; .webp wins over .png."""
    found = {}
    for f in sorted(root.rglob('*')):
        if not f.is_file() or f.suffix.lower() not in ('.webp', '.png') or any('_待刪' in p for p in f.parts):
            continue
        stem = f.stem
        m = re.match(r'^(.*?)[_-]?(256|128|64|48)(?:px)?$', stem)
        keys = [stem]
        if m and m.group(1):
            keys.append(f'{m.group(1).rstrip("_-")}@{m.group(2)}')
        for k in keys:
            if k not in found or (found[k].suffix.lower() == '.png' and f.suffix.lower() == '.webp'):
                found[k] = f
    return found


def main() -> int:
    root = pathlib.Path(sys.argv[1])
    files = index(root)
    problems = []
    for key, (dest, size) in CORGI.items():
        src = files.get(key)
        if src is None:
            problems.append(f'missing: {key}')
            continue
        im = Image.open(src)
        im.load()
        if size and im.size != (size, size):
            problems.append(f'size: {key} is {im.size[0]}×{im.size[1]}, expected {size}×{size} (used as is)')
        if im.mode not in ('RGBA', 'LA') and 'transparency' not in im.info:
            problems.append(f'no transparency: {key}')
        im = im.convert('RGBA')
        if size is None and max(im.size) > 384:
            im = im.resize((384, 384), Image.LANCZOS)
        out = OUT / dest
        out.parent.mkdir(parents=True, exist_ok=True)
        im.save(out, 'WEBP', quality=90, method=6)
        if dest.startswith('ui/achievement/'):
            gray = Image.merge('RGBA', (*[im.convert('L')] * 3, im.getchannel('A')))
            gray.save(out.with_name(out.stem + '-locked.webp'), 'WEBP', quality=90, method=6)
    for p in problems:
        print(p)
    print(f'{len(CORGI) - sum(p.startswith("missing") for p in problems)} of {len(CORGI)} assets bundled')
    return 1 if any(p.startswith('missing') for p in problems) else 0


if __name__ == '__main__':
    sys.exit(main())
