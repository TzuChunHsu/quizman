#!/usr/bin/env python3
"""Derive QuizMan icon, adaptive icon, monochrome, splash and web sizes from the Owner-supplied 2048px source.

Usage: python3 tools/brand/make-icons.py <source.jpg> <out-dir>   (needs Pillow)
See docs/ASSET_RIGHTS.md and docs/adr/0016-brand-icon-and-splash.md.
"""
import sys
from PIL import Image, ImageDraw, ImageFilter
src, out = sys.argv[1], sys.argv[2]
im = Image.open(src).convert('RGB')
assert im.size == (2048, 2048)
CREAM = (251, 243, 220)
def save(img, name): img.save(f'{out}/{name}', optimize=True); print(name, img.size, img.mode)
# iOS / Expo icon: 1024 opaque, no alpha
save(im.resize((1024,1024), Image.LANCZOS), 'icon.png')
# Android adaptive: full art scaled into the 66% safe zone, transparent around it; background colour fills the rest
fg = Image.new('RGBA', (1024,1024), (0,0,0,0))
s = 720
art = im.resize((s,s), Image.LANCZOS).convert('RGBA')
mask = Image.new('L', (s,s), 0); ImageDraw.Draw(mask).rounded_rectangle((0,0,s-1,s-1), radius=150, fill=255)
art.putalpha(mask)
fg.paste(art, ((1024-s)//2,(1024-s)//2), art)
save(fg, 'adaptive-icon.png')
# Android 13 themed (monochrome) icon: silhouette from dark outline pixels
g = im.convert('L').resize((720,720), Image.LANCZOS)
mono = g.point(lambda v: 255 if v < 110 else 0).filter(ImageFilter.MaxFilter(3))
m = Image.new('RGBA', (1024,1024), (0,0,0,0)); white = Image.new('RGBA',(720,720),(255,255,255,255))
m.paste(white, (152,152), mono)
save(m, 'adaptive-icon-monochrome.png')
# Splash: centred art with rounded corners on transparent, shown over CREAM
sp = im.resize((1024,1024), Image.LANCZOS).convert('RGBA')
mk = Image.new('L', (1024,1024), 0); ImageDraw.Draw(mk).rounded_rectangle((0,0,1023,1023), radius=220, fill=255)
sp.putalpha(mk); save(sp, 'splash-icon.png')
# Store / web sizes
save(im.resize((512,512), Image.LANCZOS), 'play-store-512.png')
save(im.resize((180,180), Image.LANCZOS), 'apple-touch-icon-180.png')
save(im.resize((48,48), Image.LANCZOS), 'favicon-48.png')
