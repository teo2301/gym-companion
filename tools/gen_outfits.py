#!/usr/bin/env python3
"""Generate the outfit edits with the Gemini API in one command, straight into the art inbox.

    export GEMINI_API_KEY=...          # Google AI Studio key (https://aistudio.google.com/apikey)
    tools/gen_outfits.py --batch 1                       # the hoodie + joggers for every sprite still missing
    tools/gen_outfits.py --batch 2 --sprites m3,f3       # the batch-2 test set (20 images)
    tools/gen_outfits.py --items varsity --sprites m1,m2,m4,m5,f1,f2,f4,f5
    tools/gen_outfits.py --batch 1 --dry-run             # list what would be generated

Each edit starts from the ORIGINAL sprite (outfit-art/source/<sprite>.png), one garment per request,
and is saved as inbox/<sprite>-<item>.png. Existing files are skipped (use --force to redo them), so
a run can be repeated after a failure. Then: tools/outfit_layer.py --batch <inbox> <lifter dir>
rejects any edit whose character moved; delete those and run this again.
Standard library only (no installs)."""
import argparse, base64, json, os, sys, time, urllib.error, urllib.request

# art folder: $OUTFIT_ART, or outfit-art/ next to the repo
ART = os.environ.get('OUTFIT_ART') or os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), '..', 'outfit-art')
ART = os.path.normpath(ART)
SPRITES = ['m1', 'm2', 'm3', 'm4', 'm5', 'f1', 'f2', 'f3', 'f4', 'f5']
KEEP = ('Keep everything else pixel-identical: same pose, same flexing arms, same position and scale, same face, '
        'hair, headband and wristbands, same cartoon line style and black outline weight, same plain white '
        'background, same image size. Do not move, resize or redraw the character. Leave every other garment '
        'exactly as it is.')
GREY = 'flat mid-grey (about #8a8a8a) with simple cel shading in slightly darker grey'
ARMS = 'so the flexed biceps and forearms stay visible'
CROP = 'ending just above the navel so the abs stay visible'

# item -> (batch, {'m': prompt, 'f': prompt})   (one prompt for both bodies when they are the same)
ITEMS = {
    'hoodie': (1, {
        'm': 'Edit this cartoon image: dress the lifter in a plain pullover hoodie, ' + GREY + '; no logos, no print, '
             'no colour. Hood down, resting behind the neck. Front kangaroo pocket. Sleeves pushed up above the elbows '
             + ARMS + '. Fitted so his muscular shape still reads through it. Leave the shorts exactly as they are.',
        'f': 'Edit this cartoon image: dress the lifter in a plain cropped pullover hoodie, ' + GREY + '; no logos, '
             'no print, no colour, worn over her sports top, ' + CROP + '. Hood down, resting behind the neck. Sleeves '
             'pushed up above the elbows, bare forearms and biceps visible. Fitted so her muscular shape still reads. '
             'Leave the shorts exactly as they are, and keep her hair falling naturally over the hoodie.'}),
    'joggers': (1, {
        'mf': 'Edit this cartoon image: replace the shorts with plain jogger sweatpants, ' + GREY + '; no logos, no '
              'stripes, no colour. Elastic waistband with white drawstrings, relaxed fit tapering to the ankle, '
              'continuing straight down to the bottom edge of the image. Leave the upper body exactly as it is.'}),
    'varsity': (2, {
        'm': 'Edit this cartoon image: dress the lifter in an open varsity jacket over his bare chest. The body of the '
             'jacket is flat mid-grey (about #8a8a8a) and the sleeves are a much lighter grey (about #d0d0d0), with '
             'simple cel shading in slightly darker tones. Striped ribbed collar, cuffs and hem in dark grey. Snap '
             'buttons down the open front. No letters, no logos, no patches, no text. Sleeves pushed up above the '
             'elbows ' + ARMS + '.',
        'f': 'Edit this cartoon image: dress the lifter in a cropped open varsity jacket over her sports top, ' + CROP +
             '. The body of the jacket is flat mid-grey (about #8a8a8a) and the sleeves are a much lighter grey (about '
             '#d0d0d0), with simple cel shading in slightly darker tones. Striped ribbed collar, cuffs and hem in dark '
             'grey. No letters, no logos, no patches, no text. Sleeves pushed up above the elbows ' + ARMS + '.'}),
    'tech': (2, {
        'm': 'Edit this cartoon image: dress the lifter in a fitted athletic half-zip running top, ' + GREY + ', with a '
             'slight sheen. A short zip at the collar, thin seam lines following the muscles. No logos, no text, no '
             'stripes. Short sleeves that end above the elbow ' + ARMS + '. Skin-tight, so his muscular shape reads.',
        'f': 'Edit this cartoon image: dress the lifter in a cropped fitted athletic half-zip running top, ' + GREY +
             ', with a slight sheen, ' + CROP + '. A short zip at the collar, thin seam lines. No logos, no text, no '
             'stripes. Short sleeves that end above the elbow ' + ARMS + '.'}),
    'stringer': (2, {
        'm': 'Edit this cartoon image: dress the lifter in a classic bodybuilding stringer tank top, ' + GREY + ': very '
             'thin shoulder straps, deep cut arm holes and a low scoop neck, so the shoulders, arms, chest edges and '
             'lats are all visible. Hem at the waistband of the shorts. No logos, no text.',
        'f': 'Edit this cartoon image: replace her sports top with a cropped racerback muscle tank, ' + GREY + ', with '
             'deep cut arm holes so the shoulders and arms are fully visible, ' + CROP + '. No logos, no text.'}),
    'bomber': (2, {
        'm': 'Edit this cartoon image: dress the lifter in a satin bomber jacket, zipped halfway up the chest, ' + GREY +
             ' and a soft satin sheen. Dark grey ribbed collar, cuffs and waistband, a small zip pocket on the left '
             'sleeve. No logos, no patches, no text. Sleeves pushed up above the elbows ' + ARMS + '.',
        'f': 'Edit this cartoon image: dress the lifter in a cropped satin bomber jacket, zipped halfway, ' + GREY +
             ' and a soft satin sheen, ' + CROP + '. Dark grey ribbed collar and cuffs. No logos, no patches, no text. '
             'Sleeves pushed up above the elbows ' + ARMS + '.'}),
    'camo': (2, {
        'm': 'Edit this cartoon image: dress the lifter in a pullover hoodie with an all-over camouflage pattern made '
             'only of greys (light, mid and dark grey blotches, no colour at all), with simple cel shading. Hood down, '
             'resting behind the neck. Front kangaroo pocket, white drawstrings. No logos, no text. Short sleeves '
             'rolled up above the elbows ' + ARMS + '.',
        'f': 'Edit this cartoon image: dress the lifter in a cropped pullover hoodie with an all-over camouflage '
             'pattern made only of greys (light, mid and dark grey blotches, no colour at all), with simple cel '
             'shading, ' + CROP + '. Hood down. White drawstrings. No logos, no text. Short sleeves rolled up above the '
             'elbows ' + ARMS + '.'}),
    'goldtrim': (2, {
        'm': 'Edit this cartoon image: dress the lifter in a retro zip-up track jacket, zipped halfway, ' + GREY + '. Two '
             'thin bright metallic gold stripes (#d4a017) run down the outside of each sleeve and around the collar, '
             'and the zip is gold. No logos, no text. Sleeves pushed up above the elbows ' + ARMS + '.',
        'f': 'Edit this cartoon image: dress the lifter in a cropped retro zip-up track jacket, zipped halfway, ' + GREY +
             ', ' + CROP + '. Two thin bright metallic gold stripes (#d4a017) run down the outside of each sleeve and '
             'around the collar, and the zip is gold. No logos, no text. Sleeves pushed up above the elbows ' + ARMS + '.'}),
    'cargo': (2, {
        'mf': 'Edit this cartoon image: replace the shorts with relaxed cargo jogger pants, ' + GREY + ': elastic '
              'waistband with white drawstrings, a large flap pocket on the side of each thigh, slightly baggy legs '
              'tapering to the ankle, continuing straight down to the bottom edge of the image. No logos, no text.'}),
    'techpants': (2, {
        'mf': 'Edit this cartoon image: replace the shorts with slim, tapered athletic tech pants, ' + GREY + ' and a '
              'slight sheen: flat waistband, thin seam lines curving down the thighs, a small zip pocket on one thigh, '
              'continuing straight down to the bottom edge of the image. No logos, no text.'}),
    'camopants': (2, {
        'mf': 'Edit this cartoon image: replace the shorts with jogger sweatpants with an all-over camouflage pattern '
              'made only of greys (light, mid and dark grey blotches, no colour at all), with simple cel shading. '
              'Elastic waistband with white drawstrings, relaxed fit tapering to the ankle, continuing straight down '
              'to the bottom edge of the image. No logos, no text.'}),
    'goldtrimpants': (2, {
        'mf': 'Edit this cartoon image: replace the shorts with retro track pants, ' + GREY + '. Two thin bright '
              'metallic gold stripes (#d4a017) run down the outside of each leg. Elastic waistband with white '
              'drawstrings, straight legs continuing down to the bottom edge of the image. No logos, no text.'}),
}


def prompt_for(item, sprite):
    p = ITEMS[item][1]
    return (p.get('mf') or p[sprite[0]]) + '\n\n' + KEEP


def edit(key, model, src, prompt):
    body = {'contents': [{'role': 'user', 'parts': [
        {'text': prompt},
        {'inlineData': {'mimeType': 'image/png', 'data': base64.b64encode(open(src, 'rb').read()).decode()}}]}],
        'generationConfig': {'responseModalities': ['IMAGE']}}
    url = 'https://generativelanguage.googleapis.com/v1beta/models/%s:generateContent' % model
    req = urllib.request.Request(url, json.dumps(body).encode(), {'Content-Type': 'application/json', 'x-goog-api-key': key})
    with urllib.request.urlopen(req, timeout=180) as r:
        res = json.load(r)
    for c in res.get('candidates') or []:
        for part in (c.get('content') or {}).get('parts') or []:
            d = part.get('inlineData') or part.get('inline_data')
            if d and d.get('data') and not part.get('thought'):
                return base64.b64decode(d['data'])
    raise RuntimeError('no image in the reply: ' + json.dumps(res)[:300])


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--batch', type=int, choices=[1, 2], help='every item of batch 1 or 2')
    ap.add_argument('--items', help='comma list of items (default: the --batch items)')
    ap.add_argument('--sprites', help='comma list, e.g. m3,f3 (default: all ten)')
    ap.add_argument('--model', default=os.environ.get('GEMINI_IMAGE_MODEL', 'gemini-nano-banana-2.1'))
    ap.add_argument('--art', default=ART, help='folder with source/ and inbox/')
    ap.add_argument('--force', action='store_true', help='redo files that already exist')
    ap.add_argument('--dry-run', action='store_true')
    a = ap.parse_args()
    items = a.items.split(',') if a.items else [k for k, v in ITEMS.items() if a.batch and v[0] == a.batch]
    sprites = a.sprites.split(',') if a.sprites else SPRITES
    bad = [i for i in items if i not in ITEMS] + [s for s in sprites if s not in SPRITES]
    if bad or not items:
        sys.exit('unknown or missing: %s (items: %s)' % (', '.join(bad) or '--batch / --items', ', '.join(ITEMS)))
    key = os.environ.get('GEMINI_API_KEY')
    if not key and not a.dry_run:
        sys.exit('set GEMINI_API_KEY (a Google AI Studio key) first')
    os.makedirs(os.path.join(a.art, 'inbox'), exist_ok=True)
    jobs = []
    for it in items:
        for sp in sprites:
            out = os.path.join(a.art, 'inbox', '%s-%s.png' % (sp, it))
            have = [f for f in os.listdir(os.path.join(a.art, 'inbox')) if f.rsplit('.', 1)[0] == '%s-%s' % (sp, it)]
            if have and not a.force: continue
            jobs.append((it, sp, out))
    print('%d image(s) to make with %s%s' % (len(jobs), a.model, ' (dry run)' if a.dry_run else ''))
    fails = 0
    for n, (it, sp, out) in enumerate(jobs, 1):
        print('[%d/%d] %s-%s' % (n, len(jobs), sp, it), end=' ', flush=True)
        if a.dry_run: print(); continue
        for attempt in range(3):
            try:
                img = edit(key, a.model, os.path.join(a.art, 'source', sp + '.png'), prompt_for(it, sp))
                open(out, 'wb').write(img); print('ok'); break
            except urllib.error.HTTPError as e:
                msg = e.read().decode('utf-8', 'replace')[:200]
                if e.code in (429, 500, 503) and attempt < 2: time.sleep(20 * (attempt + 1)); continue
                print('FAILED %s %s' % (e.code, msg)); fails += 1; break
            except Exception as e:
                if attempt < 2: time.sleep(5); continue
                print('FAILED', e); fails += 1; break
    if not a.dry_run:
        print('done, %d failed. Next: tools/outfit_layer.py --batch %s/inbox <lifter dir>' % (fails, a.art))
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
