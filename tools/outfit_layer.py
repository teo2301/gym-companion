#!/usr/bin/env python3
"""Garment layer from a Gemini edit of a lifter sprite.
usage: outfit_layer.py base.webp gen.(jpg|png) out.webp [--preview prev.png]
       outfit_layer.py --batch <inbox dir> <lifter dir> [--previews <dir>]
         inbox files are named <sprite>-<item>.(png|jpg), e.g. m3-hoodie.jpg; the slot comes from ITEMS.
         Writes <lifter>/<sprite>.<top|bot>-<item>.webp; refuses edits whose head moved (alignment error).

gen is resized onto the base canvas (the edits keep the framing; align.py checks that). The garment is
where gen differs from the base, drawn on white, by a clear colour distance. Pieces are cleaned with an
open/close, only big components survive, near-white pixels are dropped unless enclosed (drawstrings),
holes are filled. Output: RGBA, the gen pixels inside the mask, 1 px soft edge. The app recolours it by
luminance, so it stays grey here."""
import os, sys
import numpy as np
from PIL import Image, ImageFilter
from collections import deque

class ndi:  # the few morphology helpers needed, on PIL + numpy (no scipy on the box)
    @staticmethod
    def _f(m, f, it):
        im = Image.fromarray((m * 255).astype(np.uint8))
        for _ in range(it): im = im.filter(f(3))
        return np.array(im) > 127
    @staticmethod
    def binary_dilation(m, iterations=1): return ndi._f(m, ImageFilter.MaxFilter, iterations)
    @staticmethod
    def binary_erosion(m, iterations=1): return ndi._f(m, ImageFilter.MinFilter, iterations)
    @staticmethod
    def binary_opening(m, iterations=1): return ndi.binary_dilation(ndi.binary_erosion(m, iterations), iterations)
    @staticmethod
    def binary_closing(m, iterations=1): return ndi.binary_erosion(ndi.binary_dilation(m, iterations), iterations)
    @staticmethod
    def label(m):
        H, W = m.shape; lab = np.zeros((H, W), np.int32); n = 0
        for y0, x0 in zip(*np.nonzero(m)):
            if lab[y0, x0]: continue
            n += 1; lab[y0, x0] = n; q = deque([(y0, x0)])
            while q:
                y, x = q.popleft()
                for yy, xx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
                    if 0 <= yy < H and 0 <= xx < W and m[yy, xx] and not lab[yy, xx]:
                        lab[yy, xx] = n; q.append((yy, xx))
        return lab, n
    @staticmethod
    def sum(m, lab, idx): return np.bincount(lab.ravel(), minlength=max(idx) + 1)[list(idx)] if len(idx) else np.array([])
    @staticmethod
    def binary_fill_holes(m):
        bg, n = ndi.label(~m); edge = set(np.unique(np.concatenate([bg[0], bg[-1], bg[:, 0], bg[:, -1]])))
        outside = np.isin(bg, list(edge - {0}))
        return ~outside

ITEMS = {'hoodie': 'top', 'varsity': 'top', 'tech': 'top', 'stringer': 'top', 'bomber': 'top', 'camo': 'top',
         'goldtrim': 'top', 'joggers': 'bot', 'cargo': 'bot', 'techpants': 'bot', 'camopants': 'bot', 'goldtrimpants': 'bot'}
MAX_HEAD_ERR = 20.0   # mean grey-level error on the head; good edits score 5-16, a shifted one ~70

def head_err(bp, gp, shift=(0, 0)):
    bim = Image.open(bp).convert('RGBA'); W, H = bim.size
    wb = Image.new('RGBA', (W, H), 'white'); wb.alpha_composite(bim)
    base = np.array(wb.convert('L')).astype(np.float32); a = np.array(bim)[..., 3]
    g = Image.open(gp).convert('L').resize((W, H), Image.LANCZOS)
    c = Image.new('L', (W, H), 255); c.paste(g, shift); g = np.array(c).astype(np.float32)
    ys = np.where(a.any(1))[0]; top, bot = ys[0], ys[-1]
    z = np.zeros(base.shape, bool); z[top: top + int((bot - top) * 0.33), 150:340] = True; z &= a > 0
    return float(np.abs(base[z] - g[z]).mean())

def aligned(bp, gp):
    e0 = head_err(bp, gp)
    best = min(head_err(bp, gp, (dx, dy)) for dx in (-3, 0, 3) for dy in (-3, 0, 3))
    return e0 <= MAX_HEAD_ERR and e0 <= best + 0.5, e0

def main(bp, gp, op, prev=None):
    bim = Image.open(bp).convert('RGBA'); W, H = bim.size
    white = Image.new('RGBA', (W, H), 'white'); white.alpha_composite(bim)
    base = np.array(white.convert('RGB')).astype(np.int32)
    gen = np.array(Image.open(gp).convert('RGB').resize((W, H), Image.LANCZOS)).astype(np.int32)
    d = np.sqrt(((gen - base) ** 2).sum(-1))
    g = gen
    luma = (g[..., 0] * 299 + g[..., 1] * 587 + g[..., 2] * 114) / 1000
    mx, mn = g.max(-1), g.min(-1); sat = (mx - mn) / np.maximum(mx, 1)
    greyish = (sat < 0.17) & (luma < 238)          # fabric + outline in the grey edit
    m = (d > 45) & greyish
    m = ndi.binary_opening(m, iterations=1)
    m = ndi.binary_closing(m, iterations=2)
    lab, n = ndi.label(m)
    if n:
        sizes = ndi.sum(m, lab, range(1, n + 1))
        keep = np.isin(lab, 1 + np.where(sizes >= max(400, sizes.max() * 0.02))[0])
    else:
        keep = m
    keep = ndi.binary_fill_holes(keep)               # drawstrings, small details inside the garment
    # grow 1 px into the dark outline that rings the garment (outline pixels match the base's outline -> no diff)
    ring = ndi.binary_dilation(keep, iterations=2) & (luma < 90) & greyish
    keep |= ring
    # white-background halo: light pixels in the outer 3 px band are background bleed, not fabric
    band = keep & ~ndi.binary_erosion(keep, iterations=3)
    keep &= ~(band & (luma > 215))
    keep = ndi.binary_opening(keep, iterations=1) | (keep & ~band)
    if '.bot-' in os.path.basename(op):
        # Bottoms are drawn OVER the kit shorts / leggings, so where Gemini drew the new legs a little
        # narrower, the old kit peeks out beside them (a layer can't erase). Absorb every non-skin base
        # pixel just outside the garment (below its waistline) into the layer as dark outline.
        skin_p = bp[:-5] + '.skin.png'
        skin = np.array(Image.open(skin_p).convert('L')) > 40 if os.path.exists(skin_p) else np.zeros(keep.shape, bool)
        solid = np.array(bim)[..., 3] > 128
        rows = np.where(keep.any(1))[0]
        if len(rows):
            resid = solid & ~skin & ~keep & ndi.binary_dilation(keep, iterations=14)
            resid[: rows[0] + 3] = False
            edge = keep & ~ndi.binary_erosion(keep, iterations=2) & (luma < 90)
            ink = np.median(gen[edge], axis=0).astype(np.int32) if edge.any() else np.array([30, 30, 32])
            gen = gen.copy(); gen[resid] = ink; keep |= resid
            print('  covered %d px of the old kit beside the garment' % resid.sum())
    alpha = np.array(Image.fromarray((keep * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.6)))
    alpha[~ndi.binary_dilation(keep, iterations=1)] = 0
    out = np.dstack([gen.astype(np.uint8), alpha])
    im = Image.fromarray(out, 'RGBA')
    if op.endswith('.webp'): im.save(op, 'WEBP', quality=88, method=6, alpha_quality=100)
    else: im.save(op, optimize=True)
    print('%s: %d px garment (%.1f%% of canvas)' % (op, keep.sum(), 100 * keep.mean()))
    if prev:
        lay = Image.fromarray(out, 'RGBA')
        a = bim.copy(); a.alpha_composite(lay)                      # composite as the app will
        t = Image.new('RGBA', (W, H), (255, 0, 255, 255)); t.alpha_composite(lay)  # layer alone on magenta
        sheet = Image.new('RGBA', (W * 3, H), (40, 40, 44, 255))
        sheet.alpha_composite(bim, (0, 0)); sheet.alpha_composite(a, (W, 0)); sheet.paste(t, (W * 2, 0))
        sheet.save(prev)

def batch(inbox, lifter, previews=None):
    import glob, os, re
    bad = 0
    for gp in sorted(glob.glob(os.path.join(inbox, '*.*'))):
        m = re.match(r'^([mf][1-5])-([a-z]+)\.(png|jpe?g|webp)$', os.path.basename(gp))
        if not m or m.group(2) not in ITEMS: print('skip', gp); continue
        sp, item = m.group(1), m.group(2)
        bp = os.path.join(lifter, sp + '.webp')
        ok, e = aligned(bp, gp)
        if not ok: print('REJECT %s: head moved (err %.1f) - regenerate' % (gp, e)); bad += 1; continue
        name = item.replace('pants', '') if ITEMS[item] == 'bot' and item.endswith('pants') and item != 'techpants' else item
        out = os.path.join(lifter, '%s.%s-%s.webp' % (sp, ITEMS[item], name))
        main(bp, gp, out, prev=os.path.join(previews, 'prev-%s-%s.png' % (sp, item)) if previews else None)
    return bad

if __name__ == '__main__':
    a = sys.argv[1:]; prev = None
    if a and a[0] == '--batch':
        pv = a[a.index('--previews') + 1] if '--previews' in a else None
        sys.exit(1 if batch(a[1], a[2], pv) else 0)
    if '--preview' in a: i = a.index('--preview'); prev = a[i + 1]; del a[i:i + 2]
    main(*a, prev=prev)
