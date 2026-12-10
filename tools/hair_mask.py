#!/usr/bin/env python3
"""Hair masks for the lifter sprites: lifter/<stem>.webp -> lifter/<stem>.hair.png (L, 255 = hair).

The art has no hair layer, so hair is found by colour + position:
  candidate = opaque, not skin (the .skin.png mask), dark (luma 26..135), not bluish (the kit is navy/slate),
              not saturated-bright (headband / wristbands)
  hair      = candidate areas reachable from candidates in the head zone (top 45% of the figure),
              growing only through candidates; then 2 px into the dark shading/outline pixels next to it.
The app recolours by luminance (character.js), so outline pixels caught at the edge stay near-black.
Usage: hair_mask.py <lifter dir> [stem ...]   (default: every sprite)   --preview out.png
"""
import sys, glob, os
import numpy as np
from PIL import Image, ImageFilter

def dil(m, n):
    im = Image.fromarray((m * 255).astype(np.uint8))
    for _ in range(n): im = im.filter(ImageFilter.MaxFilter(3))
    return np.array(im) > 127

def mask(stem):
    rgba = np.array(Image.open(stem + '.webp').convert('RGBA')).astype(np.int32)
    skin = np.array(Image.open(stem + '.skin.png').convert('L')) > 40
    r, g, b, a = rgba[..., 0], rgba[..., 1], rgba[..., 2], rgba[..., 3]
    luma = (r * 299 + g * 587 + b * 114) // 1000
    mx, mn = np.maximum(np.maximum(r, g), b), np.minimum(np.minimum(r, g), b)
    sat = (mx - mn) / np.maximum(mx, 1)
    opaque = a > 160
    bluish = b > r + 6
    loud = (sat > 0.55) & (mx > 150)
    cand = opaque & ~skin & ~bluish & ~loud & (luma >= 26) & (luma <= 135)
    ys = np.where(opaque.any(1))[0]
    top, bot = ys[0], ys[-1]
    zone = np.zeros_like(cand); zone[: top + int((bot - top) * 0.45)] = True
    # the original female ponytail is drawn blue-black: allow bluish dark pixels high up only (the kit starts lower)
    hi = np.zeros_like(cand); hi[: top + int((bot - top) * 0.30)] = True
    cand = cand | (opaque & ~skin & ~loud & bluish & hi & (luma >= 26) & (luma <= 135))
    # outlines are thin lines that run down the arms and body: grow only through areas at least 5 px thick
    thick = dil(np.array(Image.fromarray((cand * 255).astype(np.uint8)).filter(ImageFilter.MinFilter(5))) > 127, 2) & cand
    # each sprite's hair colour, learnt from the thick dark areas at the very top of the head; candidates whose
    # chroma is far from it (the olive halo round the original level 4-5 bodies) are dropped
    cap = np.zeros_like(cand); cap[: top + int((bot - top) * 0.12)] = True
    seed = thick & cap
    if seed.sum() > 50:
        rg, bg = r - g, b - g
        mrg, mbg = np.median(rg[seed]), np.median(bg[seed])
        near = np.hypot(rg - mrg, bg - mbg) <= 22
        thick &= near; cand &= near
    full = cand
    cand = thick
    grown = cand & zone
    for _ in range(400):
        nxt = dil(grown, 1) & cand
        if (nxt == grown).all(): break
        grown = nxt
    # drop specks (< 12 px within a 9x9 window)
    dens = np.array(Image.fromarray((grown * 255).astype(np.uint8)).filter(ImageFilter.BoxBlur(4))) / 255.0
    grown &= dens > 12 / 81
    grown = dil(grown, 1) & full
    dark_edge = dil(grown, 2) & opaque & ~skin & ~bluish & ~loud & (luma < 135)
    out = grown | dark_edge
    m = Image.fromarray((out * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.6))
    return m

def recolour(stem, m, hexc):
    im = np.array(Image.open(stem + '.webp').convert('RGBA')).astype(float)
    k = np.array(m).astype(float) / 255
    t = np.array([int(hexc[i:i + 2], 16) for i in (1, 3, 5)], float)
    L = im[..., :3] @ [0.299, 0.587, 0.114]
    ref = np.median(L[k > 0.5]) if (k > 0.5).any() else 60
    ratio = L / max(ref, 1)
    low = t * np.minimum(ratio, 1)[..., None]
    hi = t + (255 - t) * np.clip((L - ref) / max(255 - ref, 1), 0, 1)[..., None]
    new = np.where((ratio > 1)[..., None], hi, low)
    im[..., :3] += (new - im[..., :3]) * k[..., None]
    return Image.fromarray(im.clip(0, 255).astype(np.uint8))

if __name__ == '__main__':
    args = [x for x in sys.argv[1:] if not x.startswith('--')]
    prev = sys.argv[sys.argv.index('--preview') + 1] if '--preview' in sys.argv else None
    if prev: args = [x for x in args if x != prev]
    d = args[0]
    stems = [os.path.join(d, s) for s in args[1:]] or sorted(f[:-5] for f in glob.glob(os.path.join(d, '*.webp')))
    rows = []
    for s in stems:
        m = mask(s)
        if prev:
            cols = [Image.open(s + '.webp').convert('RGBA')] + [recolour(s, m, c) for c in ('#e8c872', '#b0461f', '#c9c9cf', '#e04fa0')]
            rows.append(cols)
        else:
            m.save(s + '.hair.png', optimize=True)
            print(os.path.basename(s), int((np.array(m) > 127).sum()))
    if prev:
        w, h = 160, 160
        sheet = Image.new('RGBA', (w * 5, h * len(rows)), (28, 33, 41, 255))
        for i, cols in enumerate(rows):
            for j, c in enumerate(cols):
                c = c.copy(); c.thumbnail((w, h)); sheet.alpha_composite(c, (j * w, i * h + h - c.height))
        sheet.save(prev)
