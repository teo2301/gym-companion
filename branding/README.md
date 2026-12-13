# Sollevo brand assets

Sollevo ("I lift", Italian). Brand surface generated from one source image so the colours and the mark
stay consistent everywhere.

## Files

| File | Size | Use |
|---|---|---|
| `sollevo-brand.jpg` | 2048×1000 | master image; edit this one, regenerate the rest |
| `feature-1024x500.jpg` | 1024×500 | Google Play feature graphic (2.048:1, Play's required size) |
| `github-1280x640.jpg` | 1280×640 | GitHub repo preview / social card |
| `icon-512.png` | 512×512 | app icon, cropped to the plate inside its lime ring |

Regenerate after a new master (needs Pillow):

```bash
python3 - <<'PY'
from PIL import Image
src = Image.open('branding/sollevo-brand.jpg').convert('RGB')
src.resize((1024, 500), Image.LANCZOS).save('branding/feature-1024x500.jpg', quality=92)
gh = 640; w = round(src.width * gh / src.height); t = src.resize((w, gh), Image.LANCZOS)
l = (w - 1280) // 2
t.crop((l, 0, l + 1280, gh)).save('branding/github-1280x640.jpg', quality=92)
src.crop((692, 300, 1352, 960)).resize((512, 512), Image.LANCZOS).save('branding/icon-512.png')
PY
```

The icon crop box is tuned to this master: it starts below the tagline (which sits at y≈230-260) and
keeps the plate's glow. If the master changes, re-check the box visually.

## Rules

- **Colour:** accent lime `#d7ff3e` on near-black `#0c0e12` / `#12151b`. One accent only. App UI uses the
  same two values, so a cover that uses a different green looks like a different product.
- **Tagline:** "Lift. Log. Progress." — one tagline everywhere. Do not reintroduce "companion".
- **Wordmark:** plain geometric sans, all caps, off-white `#eef0f3` (Inter is the in-app face).
- **The mark is the plate inside the ring.** The ring reads as progress, matching the app's charts and PR
  moments. It is the one element worth repeating (icon, loading, PR celebration).
- **Wordmark does not go inside the icon** — at 48px it turns to mud. Icon = plate + ring only.
- **Don't brand the plate face** in photographic art. The arced "SOLLEVO" across the plate read as
  "SOL LEVO" and made the photo look like merchandise.
- **Two registers, kept apart:** dark/photographic for store, landing page, repo; cartoon (cream, orange,
  lime) only for share cards and social, where the app's illustrated lifter already lives.

## Not done yet

- App icons (`docs/icon-180/192/512.png`, Android launcher and Wear icons) are still the old ones.
  Switching them changes what installed users see, so it is a separate, deliberate step.
