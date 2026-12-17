"""End-to-end check of the public web app in real browser engines (Playwright).

Serves docs/ on localhost and, per engine (WebKit as iPhone Safari, Chromium as Android Chrome):
onboarding -> level shown -> start workout -> log a set -> finish -> data survives a reload ->
backup export contains the workout -> app loads OFFLINE from the service worker. Fails on any
page error. Screenshots go to tools/shots/.

Usage: <venv with playwright>/bin/python tools/e2e.py
"""
import datetime as dt
import functools
import shutil
import tempfile
import http.server
import json
import os
import re
import sys
import traceback
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
DOCS, SHOTS = ROOT / "docs", ROOT / "tools" / "shots"


SITE = Path(tempfile.mkdtemp(prefix="gym-e2e-"))
BODY_JPG = SITE.parent / "gym-e2e-body.jpg"



def tone_shown(page, tone):
    """The character is a picture recoloured on a canvas: the tone must be active and the drawn image must be the
    recoloured copy (a data: URL), not the stock sprite."""
    try:
        page.wait_for_function("Lifter.tone() === '%s' && /^data:/.test((document.querySelector('#lifterFig image') || {getAttribute: function () { return '' }}).getAttribute('href') || '')" % tone, timeout=5000)
        return True
    except Exception:
        return False

def body_photo():
    """A plain full-body silhouette on a light background, used as the photo character."""
    from PIL import Image, ImageDraw
    im = Image.new("RGB", (600, 900), (225, 228, 232)); d = ImageDraw.Draw(im)
    skin, shirt, legs = (205, 150, 120), (40, 90, 160), (40, 40, 50)
    d.ellipse((250, 60, 350, 170), fill=skin); d.rectangle((285, 165, 315, 195), fill=skin)
    d.rounded_rectangle((205, 190, 395, 480), 40, fill=shirt)
    d.rounded_rectangle((150, 200, 200, 470), 25, fill=skin); d.rounded_rectangle((400, 200, 450, 470), 25, fill=skin)
    d.rounded_rectangle((215, 470, 295, 850), 30, fill=legs); d.rounded_rectangle((305, 470, 385, 850), 30, fill=legs)
    im.save(BODY_JPG, "JPEG", quality=90)   # a copy of docs/, so the update test can change it


def serve() -> tuple[http.server.ThreadingHTTPServer, str]:
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass
    shutil.copytree(DOCS, SITE, dirs_exist_ok=True)
    handler = functools.partial(Quiet, directory=str(SITE))
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f"http://localhost:{srv.server_address[1]}/"


def tap(page, sel: str) -> None:
    """Dismiss the level-up celebration if it is up, then tap [sel] like a finger would."""
    if page.locator("#lvup.on").count():
        page.click("#lvup")
        page.wait_for_function("!document.getElementById('lvup').classList.contains('on')", timeout=5000)
    if page.locator("#rest.on").count() and sel != "#restSkip":
        page.click("#restSkip")
        page.wait_for_function("!document.getElementById('rest').classList.contains('on')", timeout=5000)
    if sel == "#lvup":
        return
    page.locator(sel).scroll_into_view_if_needed()
    page.click(sel)


def go(page, name: str) -> None:
    """Switch tabs like a thumb would (the nav phase moved Progress / Me / Friends into tabs)."""
    ids = {"Home": "#tabHome", "Progress": "#tabProgress", "Friends": "#tabFriends", "Me": "#tabMe"}
    page.locator("#tabbar").wait_for(state="visible", timeout=10000)
    page.click(ids[name])
    page.wait_for_timeout(450)


def open_settings(page) -> None:
    """Settings replaced the Home gear: it now lives in Me, one tap from the bar."""
    go(page, "Me")
    page.locator("#settingsBtn").scroll_into_view_if_needed()
    page.click("#settingsBtn")
    page.wait_for_selector("#themeRow", state="visible", timeout=5000)


def run(pw, engine: str, device: str, url: str) -> list[str]:
    problems: list[str] = []
    browser = getattr(pw, engine).launch()
    # en-GB: this run checks kilograms; run_units() covers a US phone, which starts in pounds
    ctx = browser.new_context(**pw.devices[device], accept_downloads=True, service_workers="allow", locale="en-GB")
    page = ctx.new_page()

    def console_error(m):
        if m.type != "error" or m.text.startswith("INFO:"):   # MediaPipe logs INFO via console.error
            return
        # A clothes layer that has not been cut yet is requested once and skipped (phase S). Browsers
        # log any 404 themselves, before the app sees it, so those one-off lines are expected; every
        # other console error still fails the run.
        url = (m.location or {}).get("url", "")
        if re.search(r"/lifter/[mf]\d\.(top|bot)-[a-z]+\.webp$", url) and "Failed to load resource" in m.text:
            return
        problems.append(f"console: {m.text}")
    page.on("pageerror", lambda e: problems.append(f"pageerror: {e}"))
    page.on("console", console_error)
    tag = engine
    page.goto(url)

    page.wait_for_selector("#onSave", state="visible", timeout=15000)
    page.click('#toneRow [data-tone="brown"]')                      # pick a look during onboarding
    page.screenshot(path=SHOTS / f"{tag}-1-onboarding.png")
    page.fill("#onBw", "80")
    page.fill('.cxw[data-ex="Bench Press (Barbell)"]', "80")
    page.fill('.cxw[data-ex="Squat (Barbell)"]', "100")
    page.fill('.cxw[data-ex="Deadlift (Barbell)"]', "120")
    tap(page, "#onSave")
    page.wait_for_function("document.getElementById('lvNum').textContent.trim() !== '–'", timeout=10000)
    lv = page.inner_text("#lvNum")
    page.wait_for_timeout(1500)
    page.screenshot(path=SHOTS / f"{tag}-2-levelup.png")
    tap(page, "#lvup")  # only dismisses the level-up screen, if shown
    page.wait_for_timeout(500)
    page.screenshot(path=SHOTS / f"{tag}-2-home.png")

    # Settings pill: visible, on screen, not overlapping the greeting
    sb, hb, vw = page.locator("#navSearch").bounding_box(), page.locator("#hello").bounding_box(), page.viewport_size["width"]
    if not sb or sb["x"] < 0 or sb["x"] + sb["width"] > vw or sb["height"] < 40:
        problems.append(f"search button off-screen or too small: {sb}")
    elif hb and hb["x"] + hb["width"] > sb["x"] and hb["y"] < sb["y"] + sb["height"] and sb["y"] < hb["y"] + hb["height"]:
        problems.append("search button overlaps the greeting")
    # ---- Header (1.19): logo + "Sollevo", live date/time, "Hi <name>" (asked once), no time-of-day greeting
    brand = page.locator("#brand")
    if "Sollevo" not in brand.inner_text() or not page.locator("#brand svg.logo").is_visible() \
            or (page.locator("#brand svg.logo").bounding_box() or {}).get("width", 0) < 20:
        problems.append("header should show the Sollevo logo + name")
    import re as _re
    now_line = page.inner_text("#nowLine")
    if not _re.fullmatch(r"[A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2,3} · W\d{1,2} · \d{2}:\d{2}", now_line):
        problems.append(f"header date/time looks wrong: {now_line!r}")
    head_txt = page.inner_text("#home .wrap > h1") + page.inner_text("#brand")
    if _re.search(r"morning|afternoon|evening", head_txt, _re.I):
        problems.append(f"header still has a time-of-day greeting: {head_txt!r}")
    if page.inner_text("#hello").strip() != "Hi" or not page.locator("#npIn").is_visible():
        problems.append("without a name the header says plain 'Hi' and asks once for a name")
    page.fill("#npIn", "Sam"); page.click("#npOk"); page.wait_for_timeout(400)
    if page.inner_text("#hello").strip() != "Hi Sam" or page.locator("#npIn").count():
        problems.append(f"setting a name should show 'Hi Sam': {page.inner_text('#hello')!r}")
    if page.evaluate("Store.backupData().then(function (b) { return b.settings.userName; })") != "Sam":
        problems.append("the name must be stored on the device (in backups)")
    page.screenshot(path=SHOTS / f"{tag}-2b-header.png")
    small = dict(page.viewport_size); page.set_viewport_size({"width": 320, "height": small["height"]}); page.wait_for_timeout(300)
    bb, sb2 = page.locator("#brand").bounding_box(), page.locator("#navSearch").bounding_box()
    clipped = page.evaluate("['nowLine','hello','brand'].some(function (i) { var e = document.getElementById(i); return e.scrollWidth > e.clientWidth + 1; })")
    if not bb or not sb2 or bb["x"] + bb["width"] > sb2["x"] + 1 or sb2["x"] + sb2["width"] > 320 or clipped:
        problems.append(f"header clips/overlaps at 320px wide: brand {bb} search {sb2} clipped {clipped}")
    page.screenshot(path=SHOTS / f"{tag}-2b-header-320.png")
    page.set_viewport_size(small); page.wait_for_timeout(200)

    # ---- Nav (nav phase): five tabs with labels and a raised Start in the middle, Home current.
    bar = page.locator("#tabbar")
    if bar.locator(".tab[data-tab]").count() != 4 or bar.locator("#tabStart").count() != 1:
        problems.append("the tab bar should have Home, Progress, Start, Friends and Me")
    for t in ("#tabHome", "#tabProgress", "#tabStart", "#tabFriends", "#tabMe"):
        b = page.locator(t).bounding_box()
        if not b or b["height"] < 44:
            problems.append(f"{t} is missing or under 44 px: {b}")
    if page.get_attribute("#tabHome", "aria-current") != "page":
        problems.append("the active tab should carry aria-current=page")
    if "Home" not in page.inner_text("#tabHome") or "Progress" not in page.inner_text("#tabProgress"):
        problems.append("every tab should show its text label")
    page.screenshot(path=SHOTS / f"{tag}-2d-tabs.png")

    # ---- Feature search (nav phase): lands on Wrap-up, Settings and the theme row; Esc closes it.
    page.click("#navSearch")
    page.wait_for_selector("#navSearchDlg[open]", timeout=5000)
    if not page.evaluate("document.getElementById('navQ') === document.activeElement"):
        problems.append("the search field should be focused when the sheet opens")
    page.fill("#navQ", "wrap")
    page.wait_for_timeout(300)
    if page.locator('#navResults .nres[data-nav-id="wrap"]').count() != 1:
        problems.append(f"searching 'wrap' should list Wrap-up: {page.inner_text('#navResults')!r}")
    page.screenshot(path=SHOTS / f"{tag}-2e-search.png")
    page.click('#navResults .nres[data-nav-id="wrap"]')
    page.wait_for_selector("#wrap.on", timeout=8000)
    page.evaluate("GymBack()"); page.wait_for_timeout(500)
    page.evaluate("Nav.openSearch()"); page.fill("#navQ", "backup"); page.wait_for_timeout(300)
    page.click('#navResults .nres[data-nav-id="settings"]')
    page.wait_for_selector("#sheet.on", timeout=5000)
    if page.locator("#themeRow").count() != 1:
        problems.append("searching 'backup' should land on Settings (the theme row must be there)")
    page.evaluate("closeSheet()"); page.wait_for_timeout(300)
    page.evaluate("Nav.openSearch()"); page.fill("#navQ", "theme"); page.wait_for_timeout(300)
    page.click('#navResults .nres[data-nav-id="theme"]')
    page.wait_for_selector("#themeRow", state="visible", timeout=5000)
    if page.locator('#themeRow [data-theme="volt"]').count() != 1:
        problems.append("searching 'theme' should open Settings at the theme picker")
    page.evaluate("closeSheet()"); page.wait_for_timeout(300)
    go(page, "Home")
    page.wait_for_timeout(200)

    # Edit routine from the routine list: add a preset by search, save, check it stuck
    if page.get_attribute("#fRoutines", "aria-expanded") != "false":
        problems.append("All routines should start folded")
    page.locator("#fRoutines").scroll_into_view_if_needed(); page.click("#fRoutines"); page.wait_for_timeout(450)
    if page.get_attribute("#fRoutines", "aria-expanded") != "true" or not page.locator(".redit").first.is_visible():
        problems.append("tapping All routines did not open the list")
    page.locator(".redit").first.scroll_into_view_if_needed()
    rname = page.locator(".rrow .rcard b").first.inner_text()
    page.locator(".redit").first.click()
    page.wait_for_selector("#eSearch", state="visible", timeout=5000)
    page.fill("#eSearch", "face pull")
    page.locator("#ePick .it").first.click()
    page.click("#eSave")
    page.wait_for_function("!document.getElementById('sheet').classList.contains('on')", timeout=5000)
    has_fp = page.evaluate("Store.plan().then(function (p) { var r = p.routines.filter(function (x) { return x.name === %r; })[0];"
                           " return !!r && r.exercises.some(function (e) { return e.name === 'Face Pull'; }); })" % rname)
    if not has_fp:
        problems.append(f"editing routine {rname!r} did not save the added exercise")
    page.wait_for_timeout(400)
    page.screenshot(path=SHOTS / f"{tag}-2c-routines.png", full_page=False)
    tap(page, "#goSug")
    page.wait_for_selector("#work.on", timeout=10000)
    page.wait_for_timeout(500)
    # Weight steps are 0.5 kg; tapping the kg / reps number lets you type an exact value
    w0, r0 = page.inner_text("#wVal"), page.inner_text("#rVal")
    page.tap("#wPlus"); page.wait_for_timeout(150)   # the steppers listen for touches
    if abs(float(page.inner_text("#wVal")) - float(w0) - 0.5) > 1e-9:
        problems.append(f"+ moved kg {w0} -> {page.inner_text('#wVal')}, expected +0.5")
    page.click("#wVal"); page.fill("#wVal input", "61.5"); page.keyboard.press("Enter"); page.wait_for_timeout(150)
    if page.inner_text("#wVal") != "61.5":
        problems.append(f"typing 61.5 kg gave {page.inner_text('#wVal')!r}")
    page.click("#rVal"); page.fill("#rVal input", "7"); page.locator("#wTitle").click(); page.wait_for_timeout(150)
    if page.inner_text("#rVal") != "7":
        problems.append(f"typing 7 reps (then tapping away) gave {page.inner_text('#rVal')!r}")
    page.click("#wVal"); page.screenshot(path=SHOTS / f"{tag}-3a-type-kg.png"); page.keyboard.press("Escape")
    page.click("#wVal"); page.fill("#wVal input", w0); page.keyboard.press("Enter")       # back to the suggestion
    page.click("#rVal"); page.fill("#rVal input", r0); page.keyboard.press("Enter"); page.wait_for_timeout(150)
    page.screenshot(path=SHOTS / f"{tag}-3b-exercise.png")
    page.evaluate("applyTheme('violet')"); page.wait_for_timeout(300)
    page.screenshot(path=SHOTS / f"{tag}-3c-violet-exercise.png")
    page.evaluate("applyTheme('volt')")
    tap(page, "#logBtn")
    page.wait_for_timeout(800)
    page.screenshot(path=SHOTS / f"{tag}-3-workout.png")
    # Coach: rate the set on the rest screen -> tip + "Use" button sets the next set; the rating is stored
    if page.locator("#restRate [data-v]").count() != 5:
        problems.append("effort picker should have 5 buttons")
    page.wait_for_selector("#restRate [data-v='1']", timeout=5000)
    page.click("#restRate [data-v='1']"); page.wait_for_timeout(400)
    tip = page.inner_text("#restRate .tip") if page.locator("#restRate .tip").count() else ""
    if "easy" not in tip.lower():
        problems.append(f"effort 1 (RPE 6) on a full set gave tip {tip!r}")
    page.screenshot(path=SHOTS / f"{tag}-3d-rate.png")
    if page.locator("#restRate [data-apply]").count():
        page.click("#restRate [data-apply]"); page.wait_for_timeout(200)
    else:
        problems.append("no 'Use' button on the coach tip")
    tap(page, "#restSkip"); page.wait_for_timeout(400)
    if abs(float(page.inner_text("#wVal")) - float(w0) - 1.0) > 1e-9:
        problems.append(f"applying the tip set kg to {page.inner_text('#wVal')}, expected {w0}+1")
    rpe = page.evaluate("Store.live(-1).then(function (st) { return st.session.exercises[st.session.current].done[0].rpe; })")
    if rpe != 6:
        problems.append(f"stored RPE {rpe!r}, expected 6 (effort 1)")
    if "Easy" not in page.inner_text("#exSets"):
        problems.append("logged set does not show its effort")
    page.screenshot(path=SHOTS / f"{tag}-3e-tip-applied.png")
    tap(page, "#finishBtn")
    page.wait_for_selector("#fYes", state="visible", timeout=5000)
    tap(page, "#fYes")
    page.wait_for_selector("#done.on", timeout=10000)
    page.wait_for_timeout(800)
    page.screenshot(path=SHOTS / f"{tag}-4-summary.png")
    # Workout evaluation (phase W): a calm card with what went well / can improve / next time + goals
    try:
        page.wait_for_selector("#workoutEval .we-lead", timeout=8000)
    except Exception:
        problems.append("the done screen should show a workout evaluation")
    else:
        ev = page.inner_text("#workoutEval")
        for label in ("How it went", "What went well", "What can improve", "Next session"):
            if label not in ev:
                problems.append(f"the workout evaluation is missing {label!r}")
        if not page.inner_text("#workoutEval .we-lead").strip():
            problems.append("the workout evaluation has no headline")
        if page.locator("#workoutEval .we-item").count() < 2:
            problems.append("the workout evaluation should list at least one went-well and one improve line")
        fits = page.evaluate("(function(){var n=document.querySelector('#workoutEval .we');if(!n)return false;" +
                             "var r=n.getBoundingClientRect();return r.left>=-1&&r.right<=window.innerWidth+1&&n.scrollWidth<=n.clientWidth+1;})()")
        if not fits:
            problems.append("the workout evaluation card overflows its width")
        page.locator("#workoutEval").scroll_into_view_if_needed()
        page.screenshot(path=SHOTS / f"{tag}-4e-evaluation.png")
        page.wait_for_timeout(200)
    # Next time (phase N): one row per logged lift, wording is one of the coach's four plain shapes
    np_rows = page.locator("#nextPlan .nprow").count()
    if np_rows < 1:
        problems.append("the done screen should show a Next time plan for the logged lift")
    else:
        npv = [v.strip() for v in page.locator("#nextPlan .npv").all_inner_texts()]
        shape = re.compile(r"^(\+\d+(\.\d+)? kg( on every set)?|same weight, \+\d+ reps?|drop to \d+(\.\d+)? kg|same again)$")
        bad = [v for v in npv if not shape.match(v)]
        if bad:
            problems.append(f"next-time wording {bad!r} is not one of the plain shapes")
        if not page.inner_text("#nextPlan .npn").strip():
            problems.append("a Next time row has no exercise name")
        fits = page.evaluate("(function(){var n=document.querySelector('#nextPlan .np');if(!n)return false;" +
                             "var r=n.getBoundingClientRect();return r.left>=-1&&r.right<=window.innerWidth+1&&n.scrollWidth<=n.clientWidth+1;})()")
        if not fits:
            problems.append("the Next time card overflows its width")
        page.locator("#nextPlan").scroll_into_view_if_needed()
        page.screenshot(path=SHOTS / f"{tag}-4n-next-time.png")
        page.wait_for_timeout(200)
    # Session rating (phase R): five stars on the done screen, saved on this device, tap again to clear
    if page.locator("#doneRate .rtsb").count() != 5:
        problems.append("the done screen should offer five stars")
    page.click('#doneRate [data-v="4"]'); page.wait_for_timeout(400)
    if "4 out of 5" not in page.inner_text("#doneRate .rts-t"):
        problems.append(f"tapping the fourth star should read '4 out of 5': {page.inner_text('#doneRate')!r}")
    rt = page.evaluate("Store.get('workoutRatings')")
    if len(rt or {}) != 1 or list((rt or {}).values())[0] != 4:
        problems.append(f"the session rating should be saved for this workout: {rt!r}")
    page.click('#doneRate [data-v="4"]'); page.wait_for_timeout(350)       # tap the same star again: clear
    if "Not rated" not in page.inner_text("#doneRate .rts-t") or len(page.evaluate("Store.get('workoutRatings')") or {}):
        problems.append("tapping the same star again should clear the rating")
    page.click('#doneRate [data-v="5"]'); page.wait_for_timeout(400)
    if not page.evaluate("(function(){var n=document.querySelector('#doneRate .rts');if(!n)return false;" +
                         "var r=n.getBoundingClientRect();return r.left>=-1&&r.right<=window.innerWidth+1&&n.scrollWidth<=n.clientWidth+1;})()"):
        problems.append("the rating card overflows its width")
    page.locator("#doneRate").scroll_into_view_if_needed(); page.wait_for_timeout(200)
    page.screenshot(path=SHOTS / f"{tag}-4r-rating.png")
    tap(page, "#homeBtn")
    page.wait_for_timeout(1500)
    # This week (phase D): one Home card, three quests fixed for the week, one See all button
    page.wait_for_selector("#weekQuests .tw", state="visible", timeout=10000)
    tw = page.inner_text("#weekQuests")
    if "This week" not in tw or not (1 <= page.locator("#weekQuests .twrow").count() <= 3):
        problems.append(f"the 'This week' card should show three quiet rows (quests now, goals later): {tw!r}")
    if page.locator("#weekQuests .twbtn").count() != 1:
        problems.append("the 'This week' card needs exactly one See all button")
    fits = page.evaluate("(function(){var n=document.querySelector('#weekQuests .tw');if(!n)return false;" +
                         "var r=n.getBoundingClientRect();return r.left>=-1&&r.right<=window.innerWidth+1&&n.scrollWidth<=n.clientWidth+1;})()")
    if not fits:
        problems.append("the 'This week' card overflows its width")
    page.locator("#weekQuests").scroll_into_view_if_needed()
    page.screenshot(path=SHOTS / f"{tag}-4q-this-week.png")
    # Settings -> Home cards (nav phase polish): each quiet card can be hidden, the choice persists,
    # and turning it back on fills it again. Uses the real sheet + rows, then restores Show.
    page.evaluate("settingsSheet()"); page.wait_for_selector("#weekcardRow [data-weekcard='hide']", state="visible", timeout=5000)
    page.click("#weekcardRow [data-weekcard='hide']"); page.click("#focuscardRow [data-focuscard='hide']"); page.wait_for_timeout(250)
    if page.evaluate("Store.get('weekcard')") != "hide" or page.evaluate("Store.get('focuscard')") != "hide":
        problems.append("hiding a Home card should be remembered")
    page.evaluate("closeSheet()"); page.wait_for_timeout(300)
    if page.locator("#weekQuests").is_visible() or page.locator("#focusCard").is_visible():
        problems.append("hidden Home cards should leave the page")
    page.screenshot(path=SHOTS / f"{tag}-4q2-home-hidden.png")
    page.evaluate("settingsSheet()"); page.wait_for_selector("#weekcardRow [data-weekcard='show']", state="visible", timeout=5000)
    page.click("#weekcardRow [data-weekcard='show']"); page.click("#focuscardRow [data-focuscard='show']"); page.wait_for_timeout(500)
    page.evaluate("closeSheet()"); page.wait_for_timeout(300)
    if not page.locator("#weekQuests .tw").is_visible():
        problems.append("showing the This week card again should bring it back")
    # The Home level card must not look like a second level: a timeline replay is labelled and has a
    # "Back to now", and leaving Home ends it (Me always shows the current level).
    page.evaluate("tlShow(0)"); page.wait_for_timeout(300)
    if not page.locator("#lvNow").is_visible() or "Replaying" not in page.inner_text("#lvNext"):
        problems.append("a week replay should label the level card and offer Back to now")
    page.click("#lvNow"); page.wait_for_timeout(400)
    if page.locator("#lvNow").is_visible() or "Replaying" in page.inner_text("#lvNext"):
        problems.append("Back to now should end the replay")
    page.evaluate("tlShow(0)"); page.wait_for_timeout(300)
    go(page, "Me"); go(page, "Home"); page.wait_for_timeout(500)
    if page.locator("#lvNow").is_visible() or "Replaying" in page.inner_text("#lvNext"):
        problems.append("leaving Home should end the replay (one level everywhere)")
    # A long toast (the 'log a set first' message) must wrap instead of running off the screen.
    page.evaluate("toast('Log a set of Bench Press (Close Grip) (Barbell) first — the table follows your best 1RM')")
    page.wait_for_timeout(400)
    tf = page.evaluate("""(function(){var t=document.getElementById('toast'),r=t.getBoundingClientRect();
      return {fit:r.left>=-1&&r.right<=window.innerWidth+1&&t.scrollWidth<=t.clientWidth+1,h:r.height};})()""")
    if not tf["fit"] or tf["h"] < 30:
        problems.append(f"a long toast should wrap inside the screen: {tf}")
    page.evaluate("document.getElementById('toast').classList.remove('on')")
    page.evaluate("applyTheme('violet')"); page.wait_for_timeout(300)
    page.screenshot(path=SHOTS / f"{tag}-4v-violet-home.png")
    page.evaluate("applyTheme('volt')")

    # Search also finds saved workouts (phase V's engine, shown as the sheet's second section).
    wtitle = page.evaluate("Store.workouts().then(function (l) { return l[0].title; })")
    page.click("#navSearch"); page.fill("#navQ", wtitle); page.wait_for_timeout(600)
    if page.locator("#navResults .nres-w").count() < 1:
        problems.append(f"searching a workout title should list it in Workouts: {page.inner_text('#navResults')!r}")
    page.screenshot(path=SHOTS / f"{tag}-2f-search-workouts.png")
    page.evaluate("Nav.closeSearch()"); page.wait_for_timeout(250)

    # Progress & charts: opens offline, counts the workout, logs bodyweight, exercise detail, table view, Back
    go(page, "Progress")
    page.wait_for_selector("#pg_train svg", timeout=10000)
    tiles = page.inner_text(".pgtiles")
    if "Workouts\n1" not in tiles:
        problems.append("progress tiles don't count the workout: %r" % tiles[:80])
    if tiles.count("first 3M") != 6 or "vs the previous 3M" not in page.inner_text("#pgCmpNote"):
        problems.append("tiles should say 'first 3M' with no earlier workouts: %r" % tiles)
    page.click('#pgRange [data-r="all"]'); page.wait_for_timeout(300)
    if "prev" in page.inner_text(".pgtiles") or "first" in page.inner_text(".pgtiles") or page.locator("#pgCmpNote").count():
        problems.append("All period must not compare with a previous period")
    page.click('#pgRange [data-r="3m"]'); page.wait_for_timeout(300)
    page.click('#pgSeg [data-s="body"]'); page.wait_for_timeout(450)     # the weigh-in sits in the Body section
    page.fill("#pgBwIn", "81.5"); page.click("#pgBwGo"); page.wait_for_timeout(800)
    if "81.5" not in page.inner_text("#pgn_bw"):
        problems.append("bodyweight log not shown")
    page.click('#pgSeg [data-s="charts"]'); page.wait_for_timeout(450)
    # Session rating (phase R): the Best workouts card shows the period average and the rated row its stars
    rate_txt = page.inner_text("#pg_bestRate")
    if "Session rating" not in rate_txt or "5.0 / 5" not in rate_txt:
        problems.append(f"Progress should show the session rating average: {rate_txt!r}")
    if page.locator("#pg_best .pgrow span[role='img']").count() != 1:
        problems.append("the rated workout row should carry its stars")
    page.locator("#pg_best").scroll_into_view_if_needed(); page.wait_for_timeout(200)
    page.screenshot(path=SHOTS / f"{tag}-4r-progress-rating.png")

    # Body measurements (phase K) live in the Progress → Body segment now (nav phase).
    page.click('#pgSeg [data-s="body"]'); page.wait_for_timeout(500)
    page.click('#pgBodySeg [data-b="waist"]'); page.wait_for_timeout(350)
    if page.locator("#pgBodyLog").count() != 1:
        problems.append("the Waist view should offer Log measurements")
    page.click("#pgBodyLog"); page.wait_for_selector('#sheetBody [data-k="waist"]', timeout=5000)
    page.fill('#sheetBody [data-k="waist"]', "300")
    page.click("#bmSave"); page.wait_for_timeout(300)
    if page.evaluate("Store.get('bodyLog')"):
        problems.append("an impossible waist (300 cm) must not be saved")
    page.fill('#sheetBody [data-k="waist"]', "84.5")
    page.fill('#sheetBody [data-k="chest"]', "104")
    page.locator("#sheet").screenshot(path=SHOTS / f"{tag}-21-body-sheet.png")
    page.click("#bmSave")
    page.wait_for_function("!document.getElementById('sheet').classList.contains('on')", timeout=5000)
    page.wait_for_timeout(600)
    log = page.evaluate("Store.get('bodyLog')")
    if not log or abs(float(log[-1].get("waist")) - 84.5) > 1e-9 or abs(float(log[-1].get("chest")) - 104) > 1e-9:
        problems.append(f"the measurements should be saved for today: {log!r}")
    if "84.5" not in page.inner_text("#pgn_bw"):
        problems.append(f"the Waist note should show the latest value: {page.inner_text('#pgn_bw')!r}")
    older = (dt.date.today() - dt.timedelta(days=21)).isoformat()      # a second point so the line draws
    page.evaluate("Store.get('bodyLog').then(function (l) { l.push({date: %r, waist: 87.2, chest: 103}); return Store.set('bodyLog', l); })" % older)
    page.evaluate("Progress.refreshBody()"); page.wait_for_timeout(700)
    if page.locator("#pg_bw svg").count() != 1:
        problems.append("the Waist chart should draw a line once there are two measurements")
    page.click('[data-tab="bw"]'); page.wait_for_timeout(450)
    rows = page.evaluate("document.querySelectorAll('#pg_bw table tr').length")
    table = page.inner_text("#pg_bw")
    if rows < 3 or "84.5" not in table or "87.2" not in table:
        problems.append(f"the Body table should list both measurements: rows={rows} {table!r}")
    page.locator("#pg_bw").scroll_into_view_if_needed(); page.wait_for_timeout(250)
    page.screenshot(path=SHOTS / f"{tag}-21b-body-table.png")
    page.click('[data-tab="bw"]'); page.wait_for_timeout(350)
    bk = page.evaluate("Store.backupData()")
    if not (bk.get("bodyLog") or []):
        problems.append("a backup should carry the body measurements")
    if not (bk.get("workoutRatings") or {}):
        problems.append("a backup should carry the session ratings")
    page.evaluate("Store.set('bodyLog', [])")
    page.evaluate("Store.set('workoutRatings', {})")
    page.evaluate("Store.restore(%s, 'merge')" % json.dumps(bk)); page.wait_for_timeout(600)
    back = page.evaluate("Store.get('bodyLog')")
    if not back or len(back) != 2 or abs(float(back[-1].get("waist")) - 84.5) > 1e-9:
        problems.append(f"restoring a backup should bring the measurements back: {back!r}")
    rtr = page.evaluate("Store.get('workoutRatings')") or {}
    if len(rtr) != 1 or list(rtr.values())[0] != 5:
        problems.append(f"restoring a backup should bring the session rating back: {rtr!r}")
    page.evaluate("Progress.refreshBody()"); page.wait_for_timeout(450)
    page.click('#pgBodySeg [data-b="chest"]'); page.wait_for_timeout(350)
    if page.locator("#pgBodyLog").count() != 1 or "104" not in page.inner_text("#pgn_bw"):
        problems.append(f"the Chest view should log and show measurements: {page.inner_text('#pgn_bw')!r}")
    page.screenshot(path=SHOTS / f"{tag}-21c-body-chest.png")
    page.click('#pgBodySeg [data-b="weight"]'); page.wait_for_timeout(350)
    page.click('#pgSeg [data-s="charts"]'); page.wait_for_timeout(450)

    page.click('[data-tab="train"]'); page.wait_for_selector("#pg_train table", timeout=3000); page.click('[data-tab="train"]')
    # Only meaningful charts: the noisy / duplicate ones were removed in 1.36
    for gone in ("qual", "lvl", "grp"):
        if page.locator("#pg_" + gone).count():
            problems.append(f"removed Progress card #pg_{gone} is back")
    page.locator("#pg_ex .pgrow").first.scroll_into_view_if_needed(); page.locator("#pg_ex .pgrow").first.click()
    page.wait_for_selector("#exReps table", timeout=8000)
    page.screenshot(path=SHOTS / f"{tag}-4c-exercise.png")
    page.evaluate("closeSheet()"); page.wait_for_timeout(300)
    page.evaluate("document.getElementById('pg_train').scrollIntoView({block:'center'})"); page.wait_for_timeout(200)
    page.screenshot(path=SHOTS / f"{tag}-4d-progress.png")
    if not page.evaluate("GymBack()") or page.evaluate("cur") != "home":
        problems.append("Back from Progress did not return home")
    page.wait_for_timeout(600)

    # Edit the finished workout from Recent workouts: change reps, add a set, save
    if page.get_attribute("#fWorkouts", "aria-expanded") != "true":
        page.locator("#fWorkouts").scroll_into_view_if_needed(); page.click("#fWorkouts"); page.wait_for_timeout(450)
    page.locator("#workouts .wcard").first.scroll_into_view_if_needed()
    page.locator("#workouts .wcard").first.click()
    page.wait_for_selector("#wSave", state="visible", timeout=5000)
    page.locator('#wBody input[data-k="r"]').first.fill("12")
    page.locator('#wBody [data-a="aset"]').first.click()
    page.screenshot(path=SHOTS / f"{tag}-4b-edit-workout.png")
    tap(page, "#wSave")
    page.wait_for_function("!document.getElementById('sheet').classList.contains('on')", timeout=5000)
    wk = page.evaluate("Store.workouts().then(function (l) { return Store.workout(l[0].id); })")
    first = wk["exercises"][0]["sets"]
    if not any(x["r"] == 12 for x in first) or wk["total_sets"] < 2:
        problems.append(f"workout edit did not stick: {wk}")

    # Set tags (phase B): the set-number cell cycles normal -> warm-up -> failure -> ... -> drop -> normal.
    # A live-logged set starts as normal, so two taps make it a failure set, and the tag must survive the save.
    page.evaluate("workoutEditor(%r)" % wk["id"]); page.wait_for_selector('#wBody [data-a="stag"]', timeout=5000)
    cell = page.locator('#wBody [data-a="stag"]').first
    if cell.inner_text().strip() != "1":
        problems.append(f"the set-number cell should start as the set number, not {cell.inner_text()!r}")
    cell.click(); cell.click()
    if cell.inner_text().strip() != "F" or "failure" not in (cell.get_attribute("class") or ""):
        problems.append(f"set tag did not cycle to failure: {cell.inner_text()!r} {cell.get_attribute('class')}")
    page.locator("#wBody").screenshot(path=SHOTS / f"{tag}-8d-set-tags.png")
    tap(page, "#wSave")
    page.wait_for_function("!document.getElementById('sheet').classList.contains('on')", timeout=5000)
    tagged = page.evaluate("Store.workout(%r).then(function (w) { return w.exercises[0].sets.map(function (x) { return x.type; }); })" % wk["id"])
    if "failure" not in tagged:
        problems.append(f"the failure tag did not survive the save: {tagged}")
    page.evaluate("workoutEditor(%r)" % wk["id"]); page.wait_for_selector('#wBody [data-a="stag"]', timeout=5000)
    cell = page.locator('#wBody [data-a="stag"]').first
    for _ in range(4):                                   # failure -> rest-pause -> back-off -> drop -> normal
        cell.click()
    if cell.inner_text().strip() != "1" or "normal" not in (cell.get_attribute("class") or ""):
        problems.append(f"the tag cycle did not return to the set number: {cell.inner_text()!r} {cell.get_attribute('class')}")
    tap(page, "#wSave")
    page.wait_for_function("!document.getElementById('sheet').classList.contains('on')", timeout=5000)
    untagged = page.evaluate("Store.workout(%r).then(function (w) { return w.exercises[0].sets.map(function (x) { return x.type; }); })" % wk["id"])
    if untagged[0] != "normal":
        problems.append(f"the set did not go back to normal: {untagged}")

    # Preset library: the add-exercise picker must offer the common lifts with no custom setup
    n_ex = page.evaluate("Store.plan().then(function (p) { return p.exercises.length; })")
    if n_ex < 150:
        problems.append(f"only {n_ex} exercises offered; preset library missing")
    hip = page.evaluate("Store.plan().then(function (p) { var e = p.exercises.filter(function (x) { return x.name === 'Hip Thrust (Barbell)'; })[0]; return e && e.muscles.primary; })")
    if hip != ["glutes"]:
        problems.append(f"preset muscles wrong for Hip Thrust: {hip}")
    # Skin tone: change it in Settings, it must redraw and survive a reload
    open_settings(page)
    page.wait_for_selector('#toneRow [data-tone="deep"]', state="visible", timeout=5000)
    page.click('#toneRow [data-tone="deep"]')
    page.wait_for_timeout(300)
    page.screenshot(path=SHOTS / f"{tag}-2b-settings-tone.png")
    page.evaluate("closeSheet()")

    page.reload()
    page.wait_for_function("window.Store && document.getElementById('lvNum').textContent.trim() !== '–'", timeout=10000)
    page.wait_for_timeout(500)
    if not tone_shown(page, "deep"):
        problems.append(f"skin tone not kept after reload (tone={page.evaluate('Lifter.tone()')})")
    data = page.evaluate("Store.backupData()")
    if (data.get("settings") or {}).get("skinTone") != "deep":
        problems.append("skin tone missing from backup")
    sessions = data.get("sessions") or []
    if len(sessions) != 1:
        problems.append(f"expected 1 saved workout after reload, found {len(sessions)}")
    if not data.get("seedBests"):
        problems.append("onboarding maxes were not saved")

    # Export through the real UI path (download on desktop engines; share sheet on a real iPhone)
    with page.expect_download(timeout=10000) as dl:
        page.evaluate("Backup.exportJson()")
    exported = json.loads(Path(dl.value.path()).read_text())
    if len(exported.get("sessions") or []) != 1:
        problems.append("exported backup does not contain the workout")

    # Offline: service worker must serve the whole app with the network gone
    page.evaluate("navigator.serviceWorker.ready")
    page.wait_for_timeout(1500)
    ctx.set_offline(True)
    page.reload()
    page.wait_for_function("window.Store && document.getElementById('lvNum').textContent.trim() !== '–'", timeout=10000)
    lv_off = page.inner_text("#lvNum")
    if not tone_shown(page, "deep"):
        problems.append("skin tone lost offline")
    page.screenshot(path=SHOTS / f"{tag}-5-offline.png")
    ctx.set_offline(False)
    if page.evaluate("Store.workouts().then(function (l) { return l.length; })") != 1:
        problems.append("workout missing after offline reload")

    # A new version is published while the app is open: the update pill appears, Update keeps the data
    sw = SITE / "sw-public.js"
    sw.write_text(sw.read_text().replace("var CACHE = 'gym-public-", "var CACHE = 'gym-public-next-"))
    page.reload()
    page.wait_for_selector("#updPill", state="visible", timeout=20000)
    page.screenshot(path=SHOTS / f"{tag}-6-update.png")
    page.click('#updPill [data-a="go"]')
    page.wait_for_function("window.Store && document.getElementById('lvNum').textContent.trim() !== '–'", timeout=10000)
    page.wait_for_timeout(500)
    after = page.evaluate("Store.workouts().then(function (l) { return l.length ? Store.workout(l[0].id) : null; })")
    if not after or not any(x["r"] == 12 for x in after["exercises"][0]["sets"]):
        problems.append("data (or the edit) lost after updating")
    shutil.copy(DOCS / "sw-public.js", sw)   # next engine starts from the real build

    # ---- Cardio: quick start, timer, sprint + jog intervals, persistence, finish + benefits, backup/CSV, editor
    page.goto(url); page.wait_for_function("window.Store && window.plan", timeout=15000); page.wait_for_timeout(800)
    page.click("#tabStart")
    page.wait_for_selector("#nsCardio", state="visible", timeout=5000)
    page.click("#nsCardio")
    page.wait_for_selector("#cdPick .it", timeout=5000); page.locator("#cdPick .it", has=page.locator("b", has_text=re.compile(r"^Treadmill$"))).first.click()
    page.wait_for_selector("#cardioPanel #cdGo", state="visible", timeout=10000)
    # Treadmill -> Intervals: the sprint tabs open on a normal machine, and come back to the cardio timer
    page.click("#cdIntervals"); page.wait_for_selector("#sprintPanel #spMode", state="visible", timeout=5000)
    if page.locator("#spMode button").count() != 4:
        problems.append("treadmill intervals: expected 4 sprint mode tabs")
    page.click("#spTimer"); page.wait_for_selector("#cardioPanel #cdGo", state="visible", timeout=5000)
    # Sprint on a machine: preset chips appear, one tap starts a repeating work/rest timer
    page.click('#cdMode [data-m="sprint"]'); page.wait_for_selector("#cdPre button", state="visible", timeout=5000)
    page.click('#cdPre button[data-on="20"]'); page.wait_for_selector("#sprintPanel #spEnd", state="visible", timeout=5000)
    ph = page.inner_text("#spPhase")
    if "round 1" not in ph.lower() or "work" not in ph.lower():
        problems.append(f"preset tap should start round 1 of work, got {ph!r}")
    page.click("#spEnd"); page.wait_for_selector("#sprintPanel #spStart", state="visible", timeout=5000)
    # the rest phase keeps a visible countdown in the panel (a stray .rest class once hid it behind the overlay)
    n_done = page.evaluate("(curEx().done || []).length")
    page.evaluate("Intervals.force(curEx(), live.current, [1, 4]); window.render()")
    page.wait_for_function("/rest/i.test(document.getElementById('spPhase').textContent)", timeout=5000)
    r1 = page.evaluate("[document.getElementById('spClock').offsetParent !== null, document.getElementById('spClock').textContent]")
    page.wait_for_timeout(1300)
    r2 = page.evaluate("document.getElementById('spClock').textContent")
    if not r1[0] or not (r1[1].isdigit() and r2.isdigit() and int(r2) < int(r1[1])):
        problems.append(f"interval rest countdown should be visible and ticking, got {r1!r} -> {r2!r}")
    page.click("#spEnd"); page.wait_for_selector("#sprintPanel #spStart", state="visible", timeout=5000)
    page.evaluate("""(async function (n) { while ((curEx().done || []).length > n) await op({op: 'undo', ex: live.current}); })(%d)""" % n_done)
    page.wait_for_timeout(300)
    page.click("#spTimer"); page.wait_for_selector("#cardioPanel #cdGo", state="visible", timeout=5000)
    page.click('#cdMode [data-m="run"]')
    page.click("#cdGo"); page.wait_for_timeout(2300); page.click("#cdGo"); page.wait_for_timeout(500)
    clock = page.inner_text("#cdClock")
    if clock in ("0:00", "0:01"):
        problems.append(f"cardio timer did not run ({clock})")
    page.click('#cdMode [data-m="sprint"]'); page.fill("#cdKmh", "15"); page.fill("#cdKm", "0.5")
    page.click("#logBtn"); page.wait_for_selector("#exSets .cdset", timeout=5000)
    page.click('#cdMode [data-m="jog"]'); page.fill("#cdMin", "10"); page.fill("#cdKmh", "8"); page.fill("#cdKcal", "99")
    page.click("#logBtn"); page.wait_for_function("document.querySelectorAll('#exSets .cdset').length === 2", timeout=5000)
    page.screenshot(path=SHOTS / f"{tag}-7-cardio.png")
    page.reload(); page.wait_for_selector("#cardioPanel", state="visible", timeout=15000); page.wait_for_timeout(600)
    if page.locator("#exSets .cdset").count() != 2:
        problems.append("cardio intervals not kept after reload")
    page.click("#finishBtn"); page.wait_for_selector("#fYes", state="visible", timeout=5000); page.click("#fYes")
    page.wait_for_selector("#done.on", timeout=10000); page.wait_for_selector("#sBenefits .hb", timeout=5000)
    ben = page.inner_text("#sBenefits")
    if "Cardiorespiratory" not in ben or "Sprints" not in ben or "not medical advice" not in ben:
        problems.append("benefits card incomplete: %r" % ben[:120])
    page.locator("#sBenefits").scroll_into_view_if_needed(); page.screenshot(path=SHOTS / f"{tag}-8-benefits.png")
    page.click("#homeBtn"); page.wait_for_timeout(1500)
    sess = page.evaluate("Store.backupData().then(function (d) { return d.sessions; })")
    cs = [d for s in sess for e in (s.get("exercises") or []) if isinstance(e, dict) for d in (e.get("done") or []) if d.get("mode")]
    if sorted(d["mode"] for d in cs) != ["jog", "sprint"] or not any(d["km"] == 0.5 and d["kmh"] == 15 for d in cs) or not any(d["kcal"] == 99 and d["sec"] == 600 for d in cs):
        problems.append("backup lacks cardio fields: %r" % cs)
    csv = page.evaluate("Store.backupData().then(function (d) { return GymCore.csv(d.sessions); })")
    if ",0.5," not in csv or ",600," not in csv or "mode=sprint" not in csv or "kcal=99" not in csv:
        problems.append("CSV lacks cardio distance/duration/notes")
    wk = page.evaluate("Store.workouts().then(function (l) { return Store.workout(l[0].id); })")
    page.evaluate("workoutEditor(%r)" % wk["id"]); page.wait_for_selector("#wSave", timeout=5000)
    if "sprint" not in page.eval_on_selector_all("#wBody select[data-k=mode]", "els => els.map(e => e.value)") or not page.locator("#wBenefits .hb").count():
        problems.append("workout editor doesn't show cardio intervals / benefits")
    page.click("#wSave"); page.wait_for_function("!document.getElementById('sheet').classList.contains('on')", timeout=5000)
    wk2 = page.evaluate("Store.workout(%r)" % wk["id"])
    if sum(1 for e in wk2["exercises"] for x in e["sets"] if x.get("type") == "cardio") != 2:
        problems.append("saving the edited workout dropped cardio intervals")

    # ---- Editor: add a cardio machine to a past workout, fill minutes + distance, the rest is worked out
    page.evaluate("workoutEditor(%r)" % wk["id"]); page.wait_for_selector("#wSave", timeout=5000)
    page.fill("#wSearch", "rowing machine"); page.wait_for_selector("#wPick .it", timeout=5000); page.click("#wPick .it")
    n_ex = page.evaluate("document.querySelectorAll('#wBody .wex').length")
    page.fill("#wBody .wex:last-child input[data-k=min]", "20")
    page.fill("#wBody .wex:last-child input[data-k=km]", "3")
    page.select_option("#wBody .wex:last-child select[data-k=mode]", "jog")
    page.click("#wBody .wex:last-child [data-a=aset]")          # + Add interval, left empty -> must be refused
    if page.locator("#wBody .wex:last-child select[data-k=mode]").count() != 2:
        problems.append("editor: + Add interval didn't add a cardio interval")
    page.click("#wSave"); page.wait_for_timeout(400)
    if not page.evaluate("document.getElementById('sheet').classList.contains('on')"):
        problems.append("editor saved an empty cardio interval")
    page.click("#wBody .wex:last-child .wset:nth-last-of-type(2) [data-a=dset]")
    page.locator("#wBody .wex:last-child").screenshot(path=SHOTS / f"{tag}-8c-editor-cardio.png")
    page.click("#wSave"); page.wait_for_function("!document.getElementById('sheet').classList.contains('on')", timeout=5000)
    wk3 = page.evaluate("Store.workout(%r)" % wk["id"])
    tm = [x for e in wk3["exercises"] if e["name"] == "Rowing Machine" for x in e["sets"]]
    if len(tm) != 1 or tm[0].get("type") != "cardio" or tm[0].get("sec") != 1200 or tm[0].get("km") != 3 \
            or tm[0].get("kmh") != 9 or not tm[0].get("kcal") or tm[0].get("mode") != "jog":
        problems.append(f"editor cardio interval saved wrong: {tm}")
    if len(wk3["exercises"]) != n_ex:
        problems.append("editor lost or duplicated exercises when adding cardio")
    page.evaluate("workoutEditor(%r)" % wk["id"]); page.wait_for_selector("#wSave", timeout=5000)
    page.fill("#wBody .wex:last-child input[data-k=min]", "25"); page.fill("#wBody .wex:last-child input[data-k=kcal]", "")
    page.click("#wSave"); page.wait_for_function("!document.getElementById('sheet').classList.contains('on')", timeout=5000)
    tm2 = [x for e in page.evaluate("Store.workout(%r)" % wk["id"])["exercises"] if e["name"] == "Rowing Machine" for x in e["sets"]]
    if not tm2 or tm2[0].get("sec") != 1500:
        problems.append(f"editing a cardio interval's minutes didn't save: {tm2}")

    # ---- Editor: an incline walk is in the library, defaults to Walk, and keeps its incline after the fact
    page.evaluate("workoutEditor(%r)" % wk["id"]); page.wait_for_selector("#wSave", timeout=5000)
    page.fill("#wSearch", "incline walk"); page.wait_for_selector("#wPick .it", timeout=5000); page.click("#wPick .it")
    if page.eval_on_selector("#wBody .wex:last-child select[data-k=mode]", "el => el.value") != "walk":
        problems.append("editor: incline walk didn't default to Walk")
    page.fill("#wBody .wex:last-child input[data-k=min]", "30")
    page.fill("#wBody .wex:last-child input[data-k=inc]", "8")
    page.click("#wSave"); page.wait_for_function("!document.getElementById('sheet').classList.contains('on')", timeout=5000)
    iw = [x for e in page.evaluate("Store.workout(%r)" % wk["id"])["exercises"] if e["name"] == "Incline Walk (Treadmill)" for x in e["sets"]]
    if len(iw) != 1 or iw[0].get("mode") != "walk" or iw[0].get("inc") != 8 or iw[0].get("sec") != 1800 or not iw[0].get("kcal"):
        problems.append(f"editor incline walk saved wrong: {iw}")

    # ---- Photo character: a framed full-body picture (no background removal), shown on home, in backups; crafted backups can't inject
    open_settings(page); page.wait_for_selector("#charNew", timeout=5000); page.click("#charNew")
    page.wait_for_selector("#phFile", state="attached", timeout=5000)
    page.set_input_files("#phFile", str(BODY_JPG))
    page.wait_for_function("!document.getElementById('phSave').disabled", timeout=10000)
    page.click("#phSave")
    page.wait_for_function("!document.getElementById('sheet').classList.contains('on')", timeout=90000)
    page.wait_for_selector("#lifterFig .char-photo img", timeout=10000)
    page.wait_for_timeout(600); page.locator("#lifterFig").screenshot(path=SHOTS / f"{tag}-9a-photo-card.png")
    ph = page.evaluate("GymPhoto.data()")
    if not ph["photos"] or not ph["photos"][0]["img"].startswith("data:image/jpeg;base64,") or ph["mode"] != "photo":
        problems.append("photo character not saved")
    if not page.evaluate("Store.backupData && Backup ? true : false"):
        problems.append("backup module missing")
    page.evaluate("""GymPhoto.saveData({mode: 'photo', photos: [{id: 'evil', img: 'x" onerror="window.__pwned=1', date: '2026-01-01', lv: 3}]})
      .then(function () { renderLifter(); })""")
    page.wait_for_timeout(800)
    if page.evaluate("window.__pwned") or page.evaluate("GymPhoto.data().then(function (d) { return d.photos.length; })") != 0:
        problems.append("crafted photo data was not rejected")
    page.screenshot(path=SHOTS / f"{tag}-9-photo.png")

    # ---- Compare with the previous period: 40 days later, the 1M tiles show the drop as text (arrow + %)
    page.evaluate("closeSheet && closeSheet()"); page.wait_for_timeout(300)
    page.clock.set_system_time(dt.datetime.now() + dt.timedelta(days=40))
    go(page, "Progress")
    page.wait_for_selector("#pg_train svg", timeout=10000)
    page.click('#pgRange [data-r="1m"]'); page.wait_for_timeout(400)
    tiles = page.inner_text(".pgtiles")
    if tiles.count("▼ 100%") < 3 or "Workouts\n0\n" not in tiles:
        problems.append("1M tiles 40 days later should read '▼ 100%%': %r" % tiles)
    page.screenshot(path=SHOTS / f"{tag}-10-prev-period.png")
    page.click('#pgRange [data-r="3m"]'); page.wait_for_timeout(300)

    # ---- Exercise detail: own period filter (default All), strength-standard lines, projection text.
    # Five rising Bench Press (Barbell) sessions over the last 5 weeks (throwaway browser data only).
    page.evaluate("""Store.backupData().then(function (b) {
      var now = Date.now(), add = [];
      [35, 28, 21, 14, 7].forEach(function (d, i) {
        var st = now - d * 864e5;
        add.push({id: 'e2e-bench-' + i, start: st, end: st + 3600e3, title: 'E2E Push',
          exercises: {'Bench Press (Barbell)': [{weight_kg: 70 + 2.5 * i, reps: 5}, {weight_kg: 70 + 2.5 * i, reps: 5}]}});
      });
      b.sessions = add; return Store.restore(b, 'merge');
    })""")
    page.evaluate("Progress.exercise('Bench Press (Barbell)')")
    page.wait_for_selector("#exChart svg", timeout=8000); page.wait_for_timeout(400)
    if page.locator('#exRange button.on').inner_text() != "All":
        problems.append("exercise detail should open on All")
    refs = page.locator("#exChart text.cref").all_text_contents()
    if not refs or not any("Intermediate" in r or "Novice" in r or "Advanced" in r for r in refs):
        problems.append(f"no strength-standard lines on the 1RM chart: {refs}")
    std = page.inner_text("#exStd")
    if "Estimated benchmarks at 81.5 kg bodyweight" not in std or "Elite" not in std:
        problems.append(f"standards text wrong: {std!r}")
    proj = page.inner_text("#exProj")
    if not proj.startswith("At your recent rate") or " by " not in proj:
        problems.append(f"no projection text: {proj!r}")
    page.locator("#sheet").screenshot(path=SHOTS / f"{tag}-11-exercise-detail.png")
    page.evaluate("document.getElementById('exProj').scrollIntoView({block:'end'})"); page.wait_for_timeout(200)
    page.screenshot(path=SHOTS / f"{tag}-11b-exercise-notes.png")
    n_all = page.locator("#exSess .pgrow").count()
    page.click('#exRange [data-r="1m"]'); page.wait_for_timeout(300)
    n_1m = page.locator("#exSess .pgrow").count()
    if not (n_all in (5, 6) and n_1m == 4):
        problems.append(f"exercise period filter: All {n_all} sessions, 1M {n_1m} (want 5-6 / 4)")
    if "in this period" not in page.inner_text("#exNote"):
        problems.append("exercise note should talk about the period")
    page.click("#exTab"); page.wait_for_timeout(200)
    if page.locator("#exChart table tr").count() != n_1m + 1:
        problems.append("exercise chart Table view rows don't match the period")
    page.click("#exTab"); page.click('#exMetric [data-m="volume"]'); page.wait_for_timeout(200)
    if page.inner_text("#exStd") or page.inner_text("#exProj"):
        problems.append("standards/projection should only show on Est. 1RM")
    # Strength per kg bodyweight (phase T): the same 1RM chart gets a kg / ÷ bodyweight toggle (no new
    # chart). Each point sits over the nearest weigh-in within 14 days; today's weight is marked approx.
    page.click('#exMetric [data-m="e1rm"]'); page.wait_for_timeout(250)
    if page.locator('#exUnit [data-u="bw"]').count() != 1 or page.locator("#exUnit button.on").inner_text() != "kg":
        problems.append("the 1RM chart should offer a kg / ÷ bodyweight toggle, starting on kg")
    page.click('#exUnit [data-u="bw"]'); page.wait_for_timeout(400)
    if page.locator("#exChart svg").count() != 1:
        problems.append("the per-bodyweight chart should draw a line")
    bwnote = page.inner_text("#exNote")
    if "Estimated 1RM ÷ bodyweight" not in bwnote or "today’s weight" not in bwnote:
        problems.append(f"the per-bodyweight note is wrong: {bwnote!r}")
    if "× bodyweight" not in page.inner_text("#exStd"):
        problems.append(f"the benchmarks should read as × bodyweight: {page.inner_text('#exStd')!r}")
    if page.inner_text("#exProj"):
        problems.append("the kg projection should hide on the per-bodyweight view")
    page.locator("#exUnit").scroll_into_view_if_needed(); page.wait_for_timeout(200)
    page.screenshot(path=SHOTS / f"{tag}-28-bw-chart.png")
    page.click("#exTab"); page.wait_for_timeout(300)
    if "1RM ÷ bodyweight" not in page.inner_text("#exChart table"):
        problems.append("the per-bodyweight table should name its 1RM ÷ bodyweight column")
    page.click("#exTab"); page.wait_for_timeout(200)
    page.click('#exUnit [data-u="kg"]'); page.wait_for_timeout(300)
    if "Estimated 1-rep max" not in page.inner_text("#exNote"):
        problems.append("switching back to kg should bring the old note back")
    page.evaluate("closeSheet()"); page.wait_for_timeout(300)
    page.evaluate("GymBack()"); page.wait_for_timeout(300)

    # Strength per kg bodyweight (phase T), the card line: reopening Progress refetches after the seeded
    # Bench sessions, so a main lift is rated at the 81.5 kg logged above.
    page.evaluate("Progress.open()"); page.wait_for_timeout(1400)
    if page.locator("#pg_strBw").count() != 1:
        problems.append("the Strength card should carry one strength-per-kg-bodyweight line")
    else:
        bw_txt = page.inner_text("#pg_strBw")
        if "× bodyweight" not in bw_txt:
            problems.append(f"the strength-per-bodyweight line is wrong: {bw_txt!r}")
        page.locator("#pg_strBw").scroll_into_view_if_needed(); page.wait_for_timeout(300)
        page.screenshot(path=SHOTS / f"{tag}-28b-bw-strength.png")
    page.evaluate("GymBack()"); page.wait_for_timeout(300)

    # ---- Lift goals (phase L): set one from the exercise card, then check the goal row on Home's
    # "This week" card (the same card the quests use). The pace itself is unit-tested; here the point is
    # that the button, the sheet, the store, the exercise card and the Home row are wired together.
    page.evaluate("Progress.exercise('Bench Press (Barbell)')")
    page.wait_for_selector("#exGoalSet", timeout=8000); page.wait_for_timeout(400)
    if "Set goal" not in page.inner_text("#exGoal"):
        problems.append(f"the exercise card should offer Set goal: {page.inner_text('#exGoal')!r}")
    page.click("#exGoalSet")
    page.wait_for_selector("#glKg", state="visible", timeout=5000); page.wait_for_timeout(350)
    page.fill("#glKg", "95")
    page.locator("#sheet").screenshot(path=SHOTS / f"{tag}-23-goal-sheet.png")
    page.click("#glSave")
    # the exercise sheet reopens with the new card straight away, so wait on the stored goal, not on the sheet
    page.wait_for_function("Store.get('liftGoals').then(function (l) { return !!(l && l.length === 1 && l[0].kg === 95); })", timeout=8000)
    page.wait_for_timeout(800)
    goal = page.evaluate("Store.get('liftGoals')")
    if not goal or goal[0].get("ex") != "Bench Press (Barbell)" or abs(goal[0].get("kg") - 95) > 1e-9 \
            or not goal[0].get("by") or not goal[0].get("set"):
        problems.append(f"the goal should be stored with its date: {goal!r}")
    if page.locator("#exGoalSet").count() != 1 or "95" not in page.inner_text("#exGoal"):
        problems.append(f"the exercise card should show the new goal: {page.inner_text('#exGoal')!r}")
    page.evaluate("document.getElementById('exGoal').scrollIntoView({block:'center'})"); page.wait_for_timeout(350)
    page.locator("#sheet").screenshot(path=SHOTS / f"{tag}-23b-exercise-goal.png")
    # the sheet always dates a new goal today, so date it back to the first of the five Bench sessions:
    # the bar then starts where that lift actually started and the pace line has sessions to read
    page.evaluate("""Store.sessions().then(function (s) {
      var h = GymCore.history('Bench Press (Barbell)', {sessions: s}).sessions.slice(-5);
      var best = Math.max.apply(null, h.map(function (p) { return p.e1rm; }));
      var kg = Math.round((best + 0.7) * 10) / 10;
      return Store.set('liftGoals', [{ex: 'Bench Press (Barbell)', kg: kg, by: %s, set: h[0].date}]);
    })""" % json.dumps((dt.date.today() + dt.timedelta(days=365)).isoformat()))
    page.evaluate("closeSheet()"); page.wait_for_timeout(200)
    page.evaluate("GymBack()"); page.wait_for_timeout(300)
    page.evaluate("renderHome()")
    page.wait_for_timeout(1200)
    if page.locator("#weekQuests .glrow").count() != 1:
        problems.append(f"the Home 'This week' card should show the goal: {page.inner_text('#weekQuests')!r}")
    tw = page.inner_text("#weekQuests")
    if "Bench Press" not in tw or "kg by" not in tw:
        problems.append(f"the goal row should read '<start> → <target> kg by <date>': {tw!r}")
    if not any(w in tw for w in ("On pace", "Behind", "Log 4 sessions to see your pace", "Done")):
        problems.append(f"a goal row should say how the pace is going: {tw!r}")
    if page.locator("#weekQuests .twrow").count() > 3:
        problems.append("the 'This week' card must stay at three rows with goals on it")
    fits = page.evaluate("(function(){var n=document.querySelector('#weekQuests .tw');if(!n)return false;" +
                         "var r=n.getBoundingClientRect();return r.left>=-1&&r.right<=window.innerWidth+1&&n.scrollWidth<=n.clientWidth+1;})()")
    if not fits:
        problems.append("the 'This week' card overflows its width with a goal row")
    page.locator("#weekQuests").scroll_into_view_if_needed(); page.wait_for_timeout(200)
    page.screenshot(path=SHOTS / f"{tag}-23c-goal-home.png")
    # the sheet behind See all lists the goal too, and a tap opens that exercise
    page.evaluate("Achieve.openAll(Achieve.state())"); page.wait_for_selector("#sheet .glsr", timeout=5000); page.wait_for_timeout(300)
    if page.locator("#sheet .glsr").count() != 1:
        problems.append("the See all sheet should list the lift goal")
    page.locator("#sheet").screenshot(path=SHOTS / f"{tag}-23d-goal-sheet-list.png")
    page.click("#sheet .glsr"); page.wait_for_timeout(700)
    if page.locator("#exGoalSet").count() != 1:
        problems.append("tapping a goal in the sheet should open that exercise")
    page.evaluate("closeSheet()"); page.wait_for_timeout(300)
    # three rows is the most, so the goal is cleared again: the rest of the run must stay about the
    # features it is checking (and a goal reached mid-run would open the celebration sheet)
    page.evaluate("Store.set('liftGoals', []).then(function () { Goals.refresh(); return Achieve.refresh(); })")
    page.wait_for_timeout(700)
    if page.locator("#weekQuests .glrow").count():
        problems.append("clearing the last goal should remove its Home row")

    # ---- Solo challenges (phase P): make one from the sheet behind "This week" -> See all, check its
    # ring row on Home and in the list, then remove it. The window is filled with the five seeded
    # sessions (the clock is 40 days ahead by now, so "today" is not the day those were logged).
    shifted = dt.date.today() + dt.timedelta(days=40)
    sc_from, sc_to = (shifted - dt.timedelta(days=35)).isoformat(), shifted.isoformat()
    page.evaluate("Achieve.openAll(Achieve.state())")
    page.wait_for_selector("#scNew", timeout=8000); page.wait_for_timeout(300)
    if "Solo challenges" not in page.inner_text("#sheet"):
        problems.append("the See all sheet should have a Solo challenges group")
    page.click("#scNew")
    page.wait_for_selector("#scTpl-custom", state="visible", timeout=5000)
    page.locator("#sheet").screenshot(path=SHOTS / f"{tag}-24-solo-templates.png")
    page.click("#scTpl-custom")
    page.wait_for_selector("#scSave", state="visible", timeout=5000); page.wait_for_timeout(250)
    page.fill("#scTarget", "4")
    page.fill("#scFrom", sc_from)
    page.fill("#scTo", sc_to)
    page.locator("#sheet").screenshot(path=SHOTS / f"{tag}-24b-solo-form.png")
    page.click("#scSave")
    page.wait_for_function("Store.get('soloChallenges').then(function (c) { return !!(c && c.length === 1 && c[0].kind === 'workouts' && c[0].target === 4); })", timeout=8000)
    page.wait_for_timeout(900)
    sc = page.evaluate("Store.get('soloChallenges')")
    if not sc or sc[0].get("from") != sc_from or sc[0].get("to") != sc_to:
        problems.append(f"the solo challenge should be stored with its window: {sc!r}")
    if page.locator("#weekQuests .solrow").count() != 1:
        problems.append(f"the Home 'This week' card should show the solo challenge: {page.inner_text('#weekQuests')!r}")
    tw = page.inner_text("#weekQuests")
    if "workouts" not in tw or "Done" not in tw:
        problems.append(f"a finished solo challenge should read Done: {tw!r}")
    if page.locator("#weekQuests .solrow .soringwrap svg").count() != 1:
        problems.append("a solo challenge row needs its progress ring")
    if page.locator("#weekQuests .twrow").count() > 3:
        problems.append("the 'This week' card must stay at three rows with a challenge on it")
    fits = page.evaluate("(function(){var n=document.querySelector('#weekQuests .tw');if(!n)return false;" +
                         "var r=n.getBoundingClientRect();return r.left>=-1&&r.right<=window.innerWidth+1&&n.scrollWidth<=n.clientWidth+1;})()")
    if not fits:
        problems.append("the 'This week' card overflows its width with a challenge row")
    page.locator("#weekQuests").scroll_into_view_if_needed(); page.wait_for_timeout(200)
    page.screenshot(path=SHOTS / f"{tag}-24c-solo-home.png")
    # the See all sheet lists it, and Remove takes it off Home again
    page.evaluate("Achieve.openAll(Achieve.state())")
    page.wait_for_selector("#sheet .solsr", timeout=5000); page.wait_for_timeout(300)
    if page.locator("#sheet .solsr").count() != 1 or "workouts" not in page.inner_text("#sheet .solsr"):
        problems.append(f"the See all sheet should list the solo challenge: {page.inner_text('#sheet')!r}")
    page.locator("#sheet").screenshot(path=SHOTS / f"{tag}-24d-solo-sheet.png")
    page.click("#sheet .scdel")
    page.wait_for_function("Store.get('soloChallenges').then(function (c) { return !!(c && c.length === 0); })", timeout=8000)
    page.wait_for_timeout(600)
    page.evaluate("closeSheet()"); page.wait_for_timeout(300)
    if page.locator("#weekQuests .solrow").count():
        problems.append("removing the challenge should remove its Home row")

    # ---- Wrap-up: home tile (above Progress), Week/Month/Year tabs, ‹ › browsing, table view, Back.
    # Data is the five E2E Push sessions + the quick workout, spread over the last five weeks.
    if page.evaluate("cur") == "prog":
        page.evaluate("GymBack()"); page.wait_for_timeout(300)
    page.wait_for_timeout(400)
    if not page.evaluate("!!(window.Store && Store.wrap)"):
        problems.append("Store.wrap is missing from the public build")
    go(page, "Progress")
    if not page.locator("#openWrap").is_visible():
        problems.append("the Wrap-up entry is not visible in Progress")
    else:
        wt = page.locator("#openWrap").bounding_box()
        if not wt or wt["x"] < 0 or wt["x"] + wt["width"] > page.viewport_size["width"] + 1:
            problems.append(f"the Wrap-up entry is off-screen in Progress: {wt}")
        if "Wrap-up \u00b7 " not in page.inner_text("#openWrap"):
            problems.append(f"the Wrap-up tile should read 'Wrap-up · <week>': {page.inner_text('#openWrap')!r}")
        if not page.locator("#wrapNew").is_visible():
            problems.append("the Wrap-up tile should show a 'New' dot until the Week tab is opened")
    wkw = page.evaluate("Store.wrap('week', 0)")
    if wkw.get("kind") != "week" or len(wkw.get("by_sub") or []) != 7 or not wkw.get("available") or wkw.get("start") >= wkw.get("end"):
        problems.append(f"Store.wrap('week', 0) shape wrong: kind={wkw.get('kind')} start={wkw.get('start')} end={wkw.get('end')} available={wkw.get('available')}")
    page.locator("#openWrap").scroll_into_view_if_needed(); page.click("#openWrap")
    page.wait_for_selector("#wrap.on", timeout=5000)
    page.wait_for_selector("#wrBody .pgcard", timeout=10000)
    small_view = dict(page.viewport_size)
    for kind, extra, banned in (("week", [], ["Lifts that went up", "Your year"]),
                                ("month", ["Lifts that went up"], ["Your year"]),
                                ("year", ["Lifts that went up", "Your year"], [])):
        if kind != "week":
            page.click(f'#wrKind [data-k="{kind}"]')
        page.wait_for_function("document.body.innerText.indexOf('Focus for next %s') >= 0" % kind, timeout=10000)
        page.wait_for_timeout(400)
        txt = page.inner_text("#wrBody")
        for s in ["What went well", "Ready to go up", "Personal records", "Your training", "Muscles worked"] + extra:
            if s not in txt:
                problems.append(f"{kind} wrap is missing {s!r}")
        for s in banned:
            if s in txt:
                problems.append(f"{kind} wrap should not show {s!r}")
        if not page.locator("#wrBody .wrins").count():
            problems.append(f"{kind} wrap has no insights")
        if not page.locator("#wr_chart svg, #wr_chart table").count():
            problems.append(f"{kind} wrap has no training chart")
        if not page.locator("#wrMap svg path.mreg").count():
            problems.append(f"{kind} wrap has no muscle heat map")
        # must fit the Fold cover screen: nothing sticks out past 360 px
        page.set_viewport_size({"width": 360, "height": small_view["height"]}); page.wait_for_timeout(300)
        over = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        off = page.evaluate("""Array.from(document.querySelectorAll('#wrap .pgcard, #wrap .wrtiles > div, #wrap .wrnav')).filter(function (n) {
            var r = n.getBoundingClientRect(); return r.right > window.innerWidth + 1 || r.left < -1; }).length""")
        if over > 0 or off:
            problems.append(f"{kind} wrap overflows at 360 px (scrollWidth +{over}, {off} blocks off-screen)")
        page.set_viewport_size(small_view); page.wait_for_timeout(200)
        page.screenshot(path=SHOTS / f"wrap_{kind}.png", full_page=True)
        if tag == "webkit":
            page.screenshot(path=SHOTS / f"wrap_webkit_{kind}.png", full_page=True)
    # browse back and forth on the week tab (the fixture has workouts in earlier weeks), table view, Back
    page.click('#wrKind [data-k="week"]')
    page.wait_for_function("document.body.innerText.indexOf('Focus for next week') >= 0", timeout=10000)
    page.wait_for_timeout(300)
    if page.locator("#wrPrev").is_disabled():
        problems.append("‹ should be enabled when earlier weeks have workouts")
    if not page.locator("#wrNext").is_disabled():
        problems.append("› should be disabled on the newest period")
    lab0 = page.inner_text("#wrLabel")
    page.click("#wrPrev")
    page.wait_for_function("document.getElementById('wrLabel').textContent !== %r" % lab0, timeout=10000)
    page.wait_for_timeout(400)
    lab1 = page.inner_text("#wrLabel")
    if lab1 == lab0 or page.locator("#wrNext").is_disabled():
        problems.append(f"‹ did not move to an earlier period ({lab0!r} -> {lab1!r})")
    page.click("#wrNext")
    page.wait_for_function("document.getElementById('wrLabel').textContent === %r" % lab0, timeout=10000)
    page.wait_for_timeout(300)
    page.click("#wrTab"); page.wait_for_selector("#wr_chart table", timeout=3000)
    if page.locator("#wr_chart tr").count() < 2:
        problems.append("wrap training table view is empty")
    page.click("#wrTab"); page.wait_for_timeout(200)
    if not page.evaluate("GymBack()") or page.evaluate("cur") != "home":
        problems.append("Back from Wrap-up did not return home")
    page.wait_for_timeout(600)
    go(page, "Progress")
    if page.locator("#wrapNew").is_visible():
        problems.append("the 'New' dot should clear after opening the Week tab")

    # ---- Best workouts ranking (the five 60-min E2E Push sessions above are the longest).
    if page.evaluate("cur") == "prog":
        page.evaluate("GymBack()"); page.wait_for_timeout(300)
    go(page, "Progress")
    page.wait_for_selector("#pg_train svg", timeout=10000)
    page.click('#pgRange [data-r="3m"]'); page.wait_for_timeout(400)
    page.click('#pgBest [data-b="minutes"]'); page.wait_for_timeout(200)
    best = page.locator("#pg_best .pgrow").all_inner_texts()
    if not best or "60" not in best[0] or "E2E Push" not in best[0] or len(best) > 5:
        problems.append(f"best workouts (longest) wrong: {best}")
    page.click('#pgBest [data-b="volume"]'); page.wait_for_timeout(200)
    vols = page.evaluate("Array.from(document.querySelectorAll('#pg_best .pgrow .v')).map(function (v) { return v.firstChild.textContent; })")
    if not vols or vols != sorted(vols, key=lambda v: float(v.rstrip('kM').replace(',', '')) * (1000 if v.endswith('k') else 1), reverse=True):
        problems.append(f"best workouts (volume) not sorted: {vols}")
    # Long lists start short: 3 best workouts, then Show all expands to every row and Show less folds back.
    vis = lambda: page.evaluate("document.querySelectorAll('#pg_best .pgrow:not(.pgcut)').length")
    if page.locator("#pg_best .pgrow").count() > 4:
        n0 = vis(); page.click("#pg_best_more"); page.wait_for_timeout(450); n1 = vis()
        lab = page.inner_text("#pg_best_more"); page.click("#pg_best_more"); page.wait_for_timeout(450)
        if n0 != 3 or n1 != page.locator("#pg_best .pgrow").count() or lab != "Show less" or vis() != 3:
            problems.append(f"best workouts fold wrong: {n0} {n1} {lab!r} {vis()}")
    else:
        problems.append("best workouts: expected 5 rows to test the fold")
    page.locator("#pg_best").evaluate("n => n.closest('.pgcard').scrollIntoView({block:'start'})"); page.wait_for_timeout(200)
    page.screenshot(path=SHOTS / f"{tag}-12b-best.png")

    # ---- Training split: one segmented bar of set shares per group (labelled %, adds to 100), the
    # legend, a Table view, and the dominance note (the five bench-press sessions make Push > 45%).
    segs = page.evaluate("Array.from(document.querySelectorAll('#pg_split .pgsplit span')).map(function (s) {"
                         " return {g: s.getAttribute('data-g'), t: s.textContent, w: s.getBoundingClientRect().width}; })")
    leg = page.locator("#pg_split .pgsleg div").all_inner_texts()
    pcts = [int(x.split("%")[0].split()[-1]) for x in leg]
    if len(leg) != 4 or [x.split()[0] for x in leg] != ["Push", "Pull", "Legs", "Core"] or sum(pcts) != 100:
        problems.append(f"training split legend wrong: {leg}")
    elif not segs or segs[0]["g"] != "push" or "%" not in segs[0]["t"] or max(s["w"] for s in segs) != segs[0]["w"] \
            or str(pcts[0]) + "%" not in segs[0]["t"]:
        problems.append(f"training split bar wrong: {segs} {leg}")
    sn = page.inner_text("#pgn_split")
    if pcts and pcts[0] > 45 and ("Push dominates" not in sn or f"{pcts[0]}%" not in sn):
        problems.append(f"training split should note Push dominating: {sn!r} {leg}")
    # mixed split (pure function): whole-number shares add to 100, shades follow the ranking
    mix = page.evaluate("Progress._split([{groups: {push: 5, pull: 3, legs: 2, core: 1}}, {groups: {push: 1, pull: 0, legs: 0, core: 0}}])")
    if [i["pct"] for i in mix["items"]] != [50, 25, 17, 8] or [i["shade"] for i in mix["items"]] != [1, 0.72, 0.46, 0.28] \
            or page.evaluate("Progress._split([]).total") != 0:
        problems.append(f"training split shares wrong: {mix}")
    page.locator("#pg_split").evaluate("n => n.closest('.pgcard').scrollIntoView({block:'start'})"); page.wait_for_timeout(200)
    page.screenshot(path=SHOTS / f"{tag}-12c-split.png")
    page.click('[data-tab="split"]'); page.wait_for_selector("#pg_split table", timeout=3000)
    srows = page.evaluate("Array.from(document.querySelectorAll('#pg_split tr')).slice(1).map(function (r) {"
                          " return Array.from(r.cells).map(function (c) { return c.textContent; }); })")
    if [r[0] for r in srows] != ["Push", "Pull", "Legs", "Core"] or sum(int(r[2]) for r in srows) != 100:
        problems.append(f"training split table wrong: {srows}")
    page.click('[data-tab="split"]')
    page.evaluate("GymBack()"); page.wait_for_timeout(300)

    # ---- Own profile (1.19): training calendar + back-dating a workout, progress photos timeline
    if page.evaluate("cur") == "prog":
        page.evaluate("GymBack()"); page.wait_for_timeout(300)
    go(page, "Me")
    # Achievements (phase D + the phase L goal achievement): the card in My profile, the badge and every row
    page.wait_for_selector("#meAchCard .achrow", timeout=10000)
    ach = page.inner_text("#meAchCard")
    n_ach = page.locator("#meAch .achrow").count()
    if ("of %d" % len(page.evaluate("Achieve.DEFS.map(function (d) { return d.id; })"))) not in ach or n_ach < 1:
        problems.append(f"achievements card in My profile: {ach!r} ({n_ach} rows)")
    if "\U0001F3C5" not in page.inner_text("#meBadge"):
        problems.append("the profile head should carry the achievements badge (🏅 name)")
    page.locator("#meAch .twbtn").scroll_into_view_if_needed(); page.click("#meAch .twbtn")
    page.wait_for_selector("#sheetBody .achgrp", timeout=5000)
    n_defs = len(page.evaluate("Achieve.DEFS.map(function (d) { return d.id; })"))
    if page.locator("#sheetBody .achrow").count() != n_defs:
        problems.append(f"the achievements sheet should list all {n_defs}, earned or not")
    page.screenshot(path=SHOTS / f"{tag}-13b-achievements.png")
    page.evaluate("closeSheet()"); page.wait_for_timeout(250)
    # ---- Trophy wall (phase S): My profile's card, every all-time tile, a tap into the exercise the
    # heaviest lift belongs to, a week sheet, and Back returning to the profile. The numbers themselves
    # are unit-tested against the same engines; here the screen is wired together at 412 px.
    page.wait_for_selector("#meTrophyCard", state="visible", timeout=10000)
    page.locator("#meTrophy").scroll_into_view_if_needed(); page.click("#meTrophy")
    page.wait_for_selector("#trophy.on .trwtile", timeout=10000)
    tr = page.evaluate("""Trophy.load().then(function (d) {
      var by = function (id) { return d.tiles.filter(function (t) { return t.id === id; })[0]; };
      return {n: d.tiles.length, heaviest: by('heaviest'), week: by('week')}; })""")
    if tr["n"] < 3 or not tr["heaviest"] or not tr["week"]:
        problems.append(f"trophy wall tiles: {tr}")
    drawn = page.locator("#trwBody .trwtile").count()
    if drawn != tr["n"]:
        problems.append(f"trophy wall drew {drawn} of {tr['n']} tiles")
    if "Heaviest lift" not in page.inner_text("#trwBody") or "Longest workout" not in page.inner_text("#trwBody"):
        problems.append("trophy wall should show the heaviest lift and the longest workout")
    if not page.evaluate("(function(){var b=document.getElementById('trwBody');return b.scrollWidth<=b.clientWidth+1;})()"):
        problems.append("the trophy wall grid overflows its width")
    page.wait_for_timeout(600)                             # let the profile screen finish fading out
    page.screenshot(path=SHOTS / f"{tag}-25-trophy.png")
    page.locator("#trwBody .trwtile[data-tile='heaviest']").click()
    page.wait_for_selector("#sheet.on", timeout=5000)
    if tr["heaviest"]["ex"] not in page.inner_text("#sheetBody"):
        problems.append(f"the heaviest tile should open its exercise ({tr['heaviest']['ex']!r})")
    page.evaluate("closeSheet()"); page.wait_for_timeout(400)
    wk_tile = page.locator("#trwBody .trwtile[data-tile='week']")
    wk_tile.scroll_into_view_if_needed(); page.wait_for_timeout(500)
    wk_tile.click()
    page.wait_for_selector("#sheetBody .trwpr", timeout=8000)
    page.screenshot(path=SHOTS / f"{tag}-25b-trophy-week.png")
    page.click("#trwDone"); page.wait_for_timeout(250)
    page.click("#trwBack"); page.wait_for_selector("#me.on", timeout=8000)
    # The training calendar now lives in Progress → Charts (nav phase), still id #meCal.
    go(page, "Progress")
    page.wait_for_selector("#meCal .gcd[data-d]", timeout=10000)
    today = page.evaluate("todayStr()")
    target = page.evaluate("(function(){var d=new Date();d.setHours(12,0,0,0);d.setDate(d.getDate()-(d.getDay()+6)%7);return d.getFullYear()+'-'+('0'+(d.getMonth()+1)).slice(-2)+'-'+('0'+d.getDate()).slice(-2)})()")  # Monday this week
    def cal_state():
        return page.evaluate("""Promise.all([Store.workouts(), Store.stats(), Store.plan()]).then(function (v) {
          var cal = GymProfile.calList(v[0]);
          return {n: v[0].filter(function (w) { return w.date_str === %r; }).length, streak: GymCal.streaks(cal), week: v[2].week.workouts,
                  stats: v[1].workouts.filter(function (w) { return w.date === %r; }).length, total: v[0].length}; })""" % (target, target))
    def goto_month(ds):
        for _ in range(3):
            if page.locator(f'#meCal .gcd[data-d="{ds}"]').count():
                return
            page.click('#meCal [data-nav="-1"]'); page.wait_for_timeout(200)
    before = cal_state()
    if page.locator(f'#meCal .gcd[data-d="{today}"].today').count() != 1:
        problems.append("calendar should mark today")
    if before["n"] != 0:
        problems.append(f"calendar target day {target} should start empty: {before}")
    page.screenshot(path=SHOTS / f"{tag}-13-calendar.png")
    # future days: no add button; the store refuses future dates too
    fut = page.locator("#meCal .gcd.fut")
    if fut.count():
        fut.first.click(); page.wait_for_timeout(200)
        if page.locator("#meCal .gcadd").count() or "once the day has come" not in page.inner_text("#meCal .gcday"):
            problems.append("future calendar days must not offer 'Add workout'")
    tomorrow = page.evaluate("(function(){var d=new Date(Date.now()+864e5);return d.getFullYear()+'-'+('0'+(d.getMonth()+1)).slice(-2)+'-'+('0'+d.getDate()).slice(-2)})()")
    if page.evaluate("Store.addWorkout({date: %r, exercises: [{name: 'Squat (Barbell)', sets: [{w: 100, r: 5}]}]}).then(function (j) { return j.ok; })" % tomorrow):
        problems.append("the store accepted a workout on a future date")
    goto_month(target)
    page.click(f'#meCal .gcd[data-d="{target}"]'); page.wait_for_timeout(200)
    page.wait_for_selector(f'#meCal .gcadd[data-add="{target}"]', timeout=3000)
    page.click(f'#meCal .gcadd[data-add="{target}"]')
    page.wait_for_selector("#weTitle", state="visible", timeout=5000)
    page.fill("#weTitle", "Back-dated Legs"); page.fill("#weMin", "45"); page.fill("#weNote", "logged later")
    page.fill("#wSearch", "squat"); page.locator("#wPick .it").first.click(); page.wait_for_timeout(200)
    page.locator('#wBody input[data-k="w"]').first.fill("100"); page.locator('#wBody input[data-k="r"]').first.fill("5")
    page.screenshot(path=SHOTS / f"{tag}-14-backdate-editor.png")
    page.click("#wSave")
    page.wait_for_function("!document.getElementById('sheet').classList.contains('on')", timeout=8000)
    page.wait_for_timeout(1200)
    after = cal_state()
    cell = page.locator(f'#meCal .gcd[data-d="{target}"]')
    if after["n"] != 1 or after["stats"] != 1 or after["total"] != before["total"] + 1:
        problems.append(f"back-dated workout not saved/counted: {before} -> {after}")
    if not cell.count() or cell.get_attribute("data-n") != "1" or "l1" not in (cell.get_attribute("class") or ""):
        problems.append("the back-dated day should light up on the calendar")
    if after["week"] != before["week"] + 1 or after["streak"]["current"] < before["streak"]["current"] + (1 if before["week"] == 0 else 0):
        problems.append(f"weekly count / streak didn't change: {before} -> {after}")
    w = page.evaluate("Store.workouts().then(function (l) { var w = l.filter(function (x) { return x.title === 'Back-dated Legs'; })[0];"
                      " return w && Store.workout(w.id); })")
    if not w or w["date_str"] != target or w["duration_min"] != 45 or w.get("note") != "logged later":
        problems.append(f"back-dated workout fields wrong: {w and {k: w[k] for k in ('date_str', 'duration_min', 'note')}}")
    page.screenshot(path=SHOTS / f"{tag}-15-calendar-lit.png")
    # Table alternative
    page.click("#meCal [data-caltab]"); page.wait_for_selector("#meCal table", timeout=3000)
    if "Back-dated Legs" not in page.inner_text("#meCal"):
        problems.append("calendar table view should list the workout")
    # Workout history search (phase V): the Table view's box matches an exercise name and a note, and
    # says so when nothing matches (GymCore.search is the one rule for both places).
    page.fill("#meCal [data-calfind]", "squat")
    page.wait_for_timeout(300)
    if "Back-dated Legs" not in page.inner_text("#meCal") or "match" not in page.inner_text("#meCal .cfindnote"):
        problems.append(f"searching an exercise should find the back-dated workout: {page.inner_text('#meCal .cfindnote')!r}")
    page.fill("#meCal [data-calfind]", "logged later")
    page.wait_for_timeout(300)
    if "Back-dated Legs" not in page.inner_text("#meCal"):
        problems.append("searching a note should find the back-dated workout")
    page.fill("#meCal [data-calfind]", "zzz-no-such-workout")
    page.wait_for_timeout(300)
    if "No workouts match" not in page.inner_text("#meCal .cfindnote"):
        problems.append(f"an unmatched calendar search should say so: {page.inner_text('#meCal .cfindnote')!r}")
    page.locator("#meCal .cfindbox").scroll_into_view_if_needed(); page.wait_for_timeout(200)
    page.screenshot(path=SHOTS / f"{tag}-30-calendar-search.png")
    page.fill("#meCal [data-calfind]", "")
    page.wait_for_timeout(300)
    page.click("#meCal [data-caltab]"); page.wait_for_selector("#meCal .gcgrid", timeout=3000)
    # edit + delete that day's workout (the editor opens from its id; the calendar itself was checked above)
    goto_month(target)
    page.evaluate("workoutEditor(%r)" % w["id"]); page.wait_for_selector("#wDel", timeout=5000)
    # Session rating (phase R): a rating belongs to the workout, so deleting it drops the rating too
    page.evaluate("Store.set('workoutRatings', %s)" % json.dumps(
        dict(list((page.evaluate("Store.get('workoutRatings')") or {}).items()) + [(str(w["start"]), 3)])))
    page.once("dialog", lambda d: d.accept())
    page.click("#wDel")
    page.wait_for_function("!document.getElementById('sheet').classList.contains('on')", timeout=8000)
    page.wait_for_timeout(1000)
    left = page.evaluate("Store.get('workoutRatings')") or {}
    if str(w["start"]) in left or len(left) != 1:
        problems.append(f"deleting a workout should drop its rating and keep the others: {left!r}")
    gone = cal_state()
    if gone["n"] != 0 or gone["total"] != before["total"] or page.locator(f'#meCal .gcd[data-d="{target}"]').get_attribute("data-n") != "0":
        problems.append(f"deleting the back-dated workout didn't clear the day: {gone}")
    # progress photos live in Me
    go(page, "Me")
    # progress photos: private by default, timeline order toggle, tap to enlarge, in the backup with the flag
    page.set_input_files("#mePhIn", str(BODY_JPG))
    page.wait_for_selector('#mePh .tlrow[data-kind="progress"]', timeout=8000)
    if "only on this phone" not in page.inner_text('#mePh .tlrow[data-kind="progress"]'):
        problems.append("a new progress photo must be private (on this phone only)")
    # update a photo's picture in place (the Update button opens the file picker; the date and
    # Private flag stay) and add from the file manager's "From files" input
    page.click("#mePh [data-rep]")
    page.set_input_files("#mePhRep", str(BODY_JPG))
    page.wait_for_function("document.getElementById('toast').textContent.indexOf('Photo updated') >= 0", timeout=8000)
    if page.locator('#mePh .tlrow[data-kind="progress"]').count() != 1:
        problems.append("updating a photo must not add a second one")
    page.click('#mePh [data-order="old"]'); page.wait_for_timeout(200)
    days = page.evaluate("Array.from(document.querySelectorAll('#mePh [data-tlday]')).map(function (d) { return d.getAttribute('data-tlday'); })")
    if days != sorted(days):
        problems.append(f"oldest-first order wrong: {days}")
    page.click('#mePh [data-order="new"]'); page.wait_for_timeout(200)
    page.locator("#mePh .tlimg").first.click(); page.wait_for_selector("#lbox img", timeout=3000)
    page.screenshot(path=SHOTS / f"{tag}-16-photo-big.png")
    page.evaluate("GymBack()"); page.wait_for_timeout(200)
    if page.locator("#lbox").count():
        problems.append("Back should close the enlarged photo")
    ch = page.evaluate("Store.backupData().then(function () { return GymPhoto.data(); })")
    if len(ch.get("progress", [])) != 1 or ch["progress"][0].get("pub") is not False:
        problems.append("progress photo (with its private flag) should be in the photo store / backup")
    old = page.evaluate("GymPhoto.norm({mode: 'photo', photos: [{id: 'a', img: 'data:image/jpeg;base64,AAAA', date: '2026-01-01', lv: 3}]})")
    if old["progress"] != [] or old["photos"][0]["pub"] is not False:
        problems.append(f"old backups (no flags / no progress photos) must restore as private: {old}")
    page.locator("#mePh").evaluate("n => n.closest('.pgcard').scrollIntoView({block:'start'})"); page.wait_for_timeout(200)
    page.screenshot(path=SHOTS / f"{tag}-17-photos.png")
    page.evaluate("GymBack()"); page.wait_for_timeout(300)
    # remove a progress photo (confirm is accepted): the row goes away on this phone
    go(page, "Me")
    page.once("dialog", lambda d: d.accept())
    page.click("#mePh [data-del]")
    page.wait_for_function("document.querySelectorAll('#mePh .tlrow[data-kind=\"progress\"]').length === 0", timeout=8000)

    # ---- Progress photo compare (phase J): Character / Progress, Slider / Side by side, weight under each photo
    page.set_input_files("#mePhFiles", str(BODY_JPG))
    page.set_input_files("#mePhIn", str(BODY_JPG))
    page.wait_for_function("document.querySelectorAll('#mePh .tlrow[data-kind=\"progress\"]').length === 2", timeout=8000)
    page.evaluate("""(function () {
      return GymPhoto.data().then(function (d) {
        var img = d.progress[0].img;
        return GymPhoto.savePhoto(img, {date: '2026-10-10', lv: 12})
          .then(function () { return GymPhoto.savePhoto(img, {date: '2026-12-01', lv: 18}); });
      });
    })()""")
    page.evaluate("GymBack()"); page.wait_for_timeout(300)
    page.evaluate("Store.logBodyweight('81.5')")   # today, after the clock jump: the photo captions look for it
    go(page, "Progress")
    page.wait_for_selector("#pg_evo .evo", timeout=8000)
    evo = page.inner_text("#pg_evo")
    if "Character" not in evo or "Progress" not in evo:
        problems.append("photo compare needs a Character / Progress switch")
    if "Slider" not in evo or "Side by side" not in evo:
        problems.append("photo compare needs a Slider / Side by side switch")
    selbg = page.evaluate("getComputedStyle(document.getElementById('pcA')).backgroundColor")
    if selbg in ("rgb(255, 255, 255)", "rgba(0, 0, 0, 0)"):
        problems.append(f"the photo date selects must keep the card colour on every engine (got {selbg})")
    page.click('#pcKind [data-k="character"]'); page.wait_for_timeout(400)
    cap = page.inner_text("#pg_evo .pccap")
    if "10 Oct 2026" not in cap or "1 Dec 2026" not in cap:
        problems.append(f"the captions should date both character photos: {cap!r}")
    page.locator("#pg_evo").evaluate("n => n.closest('.pgcard').scrollIntoView({block:'start'})"); page.wait_for_timeout(200)
    page.screenshot(path=SHOTS / f"{tag}-18-photo-compare.png")
    page.click('#pcMode [data-m="side"]'); page.wait_for_timeout(300)
    if page.locator("#pg_evo .evo").count() or page.locator("#pg_evo .pcf").count() != 2:
        problems.append("side by side should replace the slider with two photos")
    page.screenshot(path=SHOTS / f"{tag}-18b-photo-side.png")
    page.click('#pcMode [data-m="slider"]')
    page.click('#pcKind [data-k="progress"]'); page.wait_for_timeout(400)
    if not page.locator("#pg_evo .evo").count():
        problems.append("switching to progress photos should keep the slider")
    if "81.5 kg" not in page.inner_text("#pg_evo .pccap"):
        problems.append(f"a progress photo taken today should show today's weigh-in: {page.inner_text('#pg_evo .pccap')!r}")
    if page.locator('#pcKind [data-k="character"]').get_attribute("disabled") is not None:
        problems.append("character photos are comparable, so that switch must stay enabled")
    if not page.evaluate("(function(){var c=document.getElementById('pg_evo').closest('.pgcard');"
                         "return c.scrollWidth <= c.clientWidth + 1;})()"):
        problems.append("the photo compare card overflows its width")
    page.evaluate("applyTheme('violet')"); page.wait_for_timeout(300)
    page.screenshot(path=SHOTS / f"{tag}-18c-photo-violet.png")
    page.evaluate("applyTheme('volt')")
    page.evaluate("GymBack()"); page.wait_for_timeout(300)
    # character photos in the Me timeline can be removed too (2 -> 1; the card keeps the other one)
    go(page, "Me")
    page.wait_for_function("document.querySelectorAll('#mePh .tlrow[data-kind=\"character\"]').length === 2", timeout=8000)
    if page.locator('#mePh .tlrow[data-kind="character"] [data-rep]').count():
        problems.append("character photos are re-framed in Settings, so they should have no Update button")
    page.once("dialog", lambda d: d.accept())
    page.click('#mePh .tlrow[data-kind="character"] [data-del]')
    page.wait_for_function("document.querySelectorAll('#mePh .tlrow[data-kind=\"character\"]').length === 1", timeout=8000)
    if page.evaluate("GymPhoto.data().then(function (d) { return d.mode + ':' + d.photos.length; })") != "photo:1":
        problems.append("removing one of two character photos should keep the other as the character")
    page.evaluate("GymBack()"); page.wait_for_timeout(300)

    # ---- % of max (phase I): a Working weights card on the exercise, then the same table in the live workout.
    # The bench sessions above put the base inside the last 8 weeks; rows run 95% -> 50% and each round-trips
    # through e1rm() within one 0.5 kg step.
    page.evaluate("Progress.exercise('Bench Press (Barbell)')")
    page.wait_for_selector("#exWw .wwrow", timeout=8000); page.wait_for_timeout(300)
    wwr = page.evaluate("Array.prototype.map.call(document.querySelectorAll('#exWw .wwrow'), function (r) {"
                        " return [+r.getAttribute('data-pct'), +r.getAttribute('data-kg'), +r.getAttribute('data-reps')]; })")
    if [r[0] for r in wwr] != [95, 90, 85, 80, 75, 70, 65, 60, 55, 50]:
        problems.append(f"working weights should run 95%..50%: {[r[0] for r in wwr]}")
    wwbase = float(page.get_attribute("#exWw", "data-base") or 0)
    if wwbase <= 0:
        problems.append(f"working weights needs a base 1RM (got {wwbase})")
    elif abs(wwr[0][1] - 0.95 * wwbase) > 0.02 * wwbase:
        problems.append(f"the 95% row ({wwr[0][1]} kg) should sit near 95% of {wwbase} kg")
    bad = [r for r in wwr if abs(r[1] * (1 + r[2] / 30.0) - wwbase) > 0.56]
    if bad:
        problems.append(f"rows that do not round-trip through e1rm(): {bad}")
    if "last 8 weeks" not in page.inner_text("#exWwSub"):
        problems.append(f"the base should be labelled with its window/date: {page.inner_text('#exWwSub')!r}")
    if page.locator("#exWw .wwrow:not(.pgcut)").count() != 5:
        problems.append("working weights should start with 5 rows")
    if "Show all" not in page.inner_text("#exWw_more"):
        problems.append("working weights needs a Show all button")
    if not page.evaluate("(function(){var c=document.getElementById('exWw').closest('.pgcard');return c.scrollWidth <= c.clientWidth + 1;})()"):
        problems.append("the working weights card overflows its width")
    page.locator("#exWw").evaluate("n => n.closest('.pgcard').scrollIntoView({block:'center'})"); page.wait_for_timeout(200)
    page.screenshot(path=SHOTS / f"{tag}-19-working-weights.png")
    tap(page, "#exWw_more"); page.wait_for_timeout(450)
    if page.locator("#exWw .wwrow:not(.pgcut)").count() != 10:
        problems.append("Show all should reveal every row")
    page.screenshot(path=SHOTS / f"{tag}-19b-working-weights-all.png")
    page.evaluate("applyTheme('violet')"); page.wait_for_timeout(250)
    page.screenshot(path=SHOTS / f"{tag}-19c-working-weights-violet.png")
    page.evaluate("applyTheme('volt')")
    page.evaluate("closeSheet()"); page.evaluate("GymBack()"); page.wait_for_timeout(400)
    # live workout: the target weight row opens the same table, and a row sets the next set's weight
    tap(page, "#goSug")
    page.wait_for_selector("#work.on", timeout=10000); page.wait_for_timeout(400)
    lv_name = page.inner_text("#exName")
    page.evaluate("(function () { var d = new Date(); d.setDate(d.getDate() - 3);"
                  " return Store.addWorkout({date: d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2),"
                  " exercises: [{name: %s, sets: [{w: 102.5, r: 5}]}]}); })()" % json.dumps(lv_name))
    page.wait_for_timeout(600)
    tap(page, "#exSets .set.cur"); page.wait_for_selector("#wwPick .wwrow", timeout=8000); page.wait_for_timeout(300)
    if page.locator("#wwPick .wwrow").count() != 10:
        problems.append("the live sheet should list every percentage")
    page.screenshot(path=SHOTS / f"{tag}-19d-live-percent.png")
    pick = page.evaluate("+document.querySelectorAll('#wwPick .wwrow')[2].getAttribute('data-kg')")
    tap(page, "#wwPick .wwrow >> nth=2"); page.wait_for_timeout(400)
    if abs(float(page.inner_text("#wVal")) - pick) > 1e-9:
        problems.append(f"picking {pick} kg in the % sheet gave {page.inner_text('#wVal')} kg")
    page.locator("#wVal").scroll_into_view_if_needed(); page.wait_for_timeout(250)   # show the stepper that changed
    page.screenshot(path=SHOTS / f"{tag}-19e-live-picked.png")
    page.click("#discardBtn"); page.wait_for_selector("#dYes", state="visible", timeout=5000)
    tap(page, "#dYes"); page.wait_for_timeout(600)

    # ---- Injury / sore flag (phase H): mark chest sore from the body map, check the hatch, the Home
    # line and a backup round trip; then start an upper-body workout: the quiet sore chip shows and
    # Swap puts the options that avoid the chest first.
    page.evaluate("renderBody()"); page.wait_for_timeout(300)
    if page.locator('#bodyMap path.mreg[data-m="chest"]').count() < 1:
        problems.append("the body map should still draw every muscle")
    page.evaluate("document.querySelector('#bodyMap path.mreg[data-m=\\'chest\\']').dispatchEvent(new MouseEvent('click', {bubbles: true}))")
    page.wait_for_timeout(250)
    if page.locator('#bodyInfo [data-inj="chest"]').count() != 1:
        problems.append(f"a tapped muscle should offer 'Mark sore or injured': {page.inner_text('#bodyInfo')!r}")
    page.click('#bodyInfo [data-inj="chest"]')
    page.wait_for_selector('#sheetBody [data-lvl="sore"]', timeout=5000)
    page.wait_for_timeout(450)
    page.locator("#sheet").screenshot(path=SHOTS / f"{tag}-20-injury-sheet.png")
    page.click('#sheetBody [data-lvl="sore"]')
    page.wait_for_function("!document.getElementById('sheet').classList.contains('on')", timeout=5000)
    page.wait_for_timeout(500)
    if page.locator("#bodyMap path.mhatch").count() < 1:
        problems.append("a flagged muscle should get a hatched overlay on the body map")
    line = page.inner_text("#injuryLine")
    if "Chest" not in line or "sore" not in line.lower():
        problems.append(f"the Home line should name the sore muscle: {line!r}")
    if not page.evaluate("(function(){var n=document.getElementById('injuryLine');return n.scrollWidth<=n.clientWidth+1;})()"):
        problems.append("the Home injury line overflows at 412px")
    inj = page.evaluate("Store.get('injuries')")
    if not inj or inj[0].get("muscle") != "chest" or inj[0].get("level") != "sore":
        problems.append(f"the sore flag should be stored: {inj!r}")
    page.locator("#injuryLine").scroll_into_view_if_needed(); page.wait_for_timeout(200)
    page.screenshot(path=SHOTS / f"{tag}-20b-injury-home.png")
    bk = page.evaluate("Store.backupData()")
    if not any((x or {}).get("muscle") == "chest" for x in (bk.get("injuries") or [])):
        problems.append("a backup should carry the injury flags")
    page.evaluate("Store.set('injuries', [])")
    page.evaluate("Store.restore(%s, 'merge')" % json.dumps(bk))
    page.wait_for_timeout(400)
    back = page.evaluate("Store.get('injuries')")
    if not back or back[0].get("muscle") != "chest":
        problems.append(f"restoring a backup should bring the flag back: {back!r}")
    page.evaluate("Injury.refresh()"); page.wait_for_timeout(400)
    page.evaluate("start('Upper')")
    page.wait_for_selector("#work.on", timeout=10000); page.wait_for_timeout(500)
    ex_name = page.inner_text("#exName")
    chip = page.locator("#exChips [data-sore]")
    if chip.count() != 1 or "Sore" not in chip.inner_text() or "chest" not in chip.inner_text().lower():
        problems.append(f"{ex_name} works the chest, so the sore chip should show: {page.inner_text('#exChips')!r}")
    page.screenshot(path=SHOTS / f"{tag}-20c-sore-chip.png")
    chip.click(); page.wait_for_selector("#swList .it", timeout=8000); page.wait_for_timeout(500)
    alt_name = page.locator("#swList .it b").first.inner_text()
    alt_prim = page.evaluate("(function (n) { var e = (plan.exercises || []).filter(function (x) { return x.name === n; })[0];"
                             " return e ? ((e.muscles || {}).primary || []) : GymCore.musclesFor(n).primary; })", alt_name)
    if "chest" in alt_prim:
        problems.append(f"Swap should list a non-chest option first while chest is sore, got {alt_name!r} ({alt_prim})")
    if page.locator("#swList .it small").first.inner_text().find("sore") >= 0:
        problems.append("the first swap option should not still be marked sore")
    page.screenshot(path=SHOTS / f"{tag}-20d-swap-ranked.png")
    page.evaluate("closeSheet()"); page.wait_for_timeout(200)
    page.click("#discardBtn"); page.wait_for_selector("#dYes", state="visible", timeout=5000)
    tap(page, "#dYes"); page.wait_for_timeout(700)
    page.evaluate("Injury.sheet('chest')")
    page.wait_for_selector("#injClear", timeout=5000)
    page.click("#injClear"); page.wait_for_timeout(600)
    if page.locator("#bodyMap path.mhatch").count():
        problems.append("clearing the flag should remove the body-map hatch")
    if page.locator("#injuryLine .injrow").count():
        problems.append("clearing the last flag should hide the Home line")

    # ---- Supersets (phase G): link two exercises in the routine editor, start the routine, and check
    # the hand-off order plus the group rest. The bracket is on the live card, the ids on the CSV.
    tap(page, "#newRoutine")
    page.wait_for_selector("#eSearch", state="visible", timeout=5000)
    page.fill("#eName", "Supersets")
    page.fill("#eSearch", "curl"); page.wait_for_timeout(250)
    page.locator("#ePick .it").first.click(); page.wait_for_timeout(200)
    page.fill("#eSearch", "row"); page.wait_for_timeout(250)
    page.locator("#ePick .it").first.click(); page.wait_for_timeout(250)
    if page.locator("#eList .erow").count() != 2 or page.locator("#eList .sslink").count() != 1:
        problems.append("a two-exercise routine should show one Link with next toggle")
    page.locator("#eList .sslink").click(); page.wait_for_timeout(250)
    if page.locator("#eList .sslink.on").count() != 1 or "Superset A" not in page.inner_text("#eList .erow"):
        problems.append(f"Link with next should label the group Superset A: {page.inner_text('#eList')!r}")
    page.locator("#sheet").screenshot(path=SHOTS / f"{tag}-22-superset-routine.png")
    page.click("#eSave")
    page.wait_for_function("!document.getElementById('sheet').classList.contains('on')", timeout=5000)
    page.wait_for_timeout(600)
    ss = page.evaluate("Store.plan().then(function (p) { var r = p.routines.filter(function (x) { return x.name === 'Supersets'; })[0];"
                       " return r ? r.exercises.map(function (e) { return e.ss || ''; }) : null; })")
    if ss != ["A", "A"]:
        problems.append(f"the saved routine should keep the group letter: {ss!r}")
    page.evaluate("start('Supersets')")
    page.wait_for_selector("#work.on", timeout=10000); page.wait_for_timeout(600)
    if "Superset A" not in page.inner_text("#exGrp") or "1 of 2" not in page.inner_text("#exGrp"):
        problems.append(f"the live card should say Superset A · 1 of 2: {page.inner_text('#exGrp')!r}")
    page.locator("#exCard").screenshot(path=SHOTS / f"{tag}-22b-superset-live.png")
    tap(page, "#logBtn"); page.wait_for_timeout(900)
    if "2 of 2" not in page.inner_text("#exGrp"):
        problems.append(f"after the first set the engine should be on station 2: {page.inner_text('#exGrp')!r}")
    if page.locator("#rest.on").count():
        problems.append("there should be no rest between the stations of a superset round")
    tap(page, "#logBtn"); page.wait_for_timeout(900)
    if not page.locator("#rest.on").count():
        problems.append("the last station of the round should start a rest")
    if "1 of 2" not in page.inner_text("#exGrp"):
        problems.append(f"after the round the engine should be back on station 1: {page.inner_text('#exGrp')!r}")
    rt = page.evaluate("Store.live(-1).then(function (st) { return st.session ? st.session.rest_total : null; })")
    if not rt:
        problems.append(f"the group rest should be stored, got {rt!r}")
    page.screenshot(path=SHOTS / f"{tag}-22c-superset-rest.png")
    tap(page, "#restSkip"); page.wait_for_timeout(400)
    page.click("#discardBtn"); page.wait_for_selector("#dYes", state="visible", timeout=5000)
    tap(page, "#dYes"); page.wait_for_timeout(700)

    # ---- Year story cards (phase O): the Year tab's full-screen deck. A deck needs 10+ workouts in the
    # year the wrap shows, so seed enough inside that year's own period first; then play it: dots,
    # next/back, Android Back, the shared picture and no overflow at 360 px.
    yw = page.evaluate("Store.wrap('year', 0)")
    need = 10 - int((yw.get("totals") or {}).get("workouts", 0))
    if need > 0:
        page.evaluate("""Store.wrap('year', 0).then(function (y) {
          return Store.backupData().then(function (b) {
            var s0 = new Date(y.start + 'T12:00:00').getTime(), e0 = new Date(y.end + 'T12:00:00').getTime();
            var step = Math.floor((e0 - s0) / %d), add = [];
            for (var i = 0; i < %d; i++) {
              var st = s0 + step * (i + 1);
              add.push({id: 'e2e-story-' + i, start: st, end: st + 3300e3, title: 'E2E Story',
                exercises: {'Squat (Barbell)': [{weight_kg: 60 + 5 * i, reps: 5}, {weight_kg: 60 + 5 * i, reps: 5}]}});
            }
            b.sessions = (b.sessions || []).concat(add);
            return Store.restore(b, 'merge');
          });
        })""" % (need + 1, need))
        page.wait_for_timeout(1000)
    go(page, "Progress")
    page.locator("#openWrap").scroll_into_view_if_needed(); page.click("#openWrap")
    page.wait_for_selector("#wrap.on", timeout=5000)
    page.click('#wrKind [data-k="year"]')
    page.wait_for_function("document.body.innerText.indexOf('Your year') >= 0", timeout=15000)
    page.wait_for_timeout(500)
    if page.locator("#storyLaunch").count() != 1:
        problems.append("the Year tab should offer Play your year when the year has 10+ workouts")
    else:
        page.locator("#storyLaunch").scroll_into_view_if_needed()
        page.screenshot(path=SHOTS / f"{tag}-26-story-launch.png")
        page.click("#storyLaunch")
        page.wait_for_selector("#story.on", timeout=5000); page.wait_for_timeout(500)
        n_cards = page.locator("#storyDots .stdot").count()
        if n_cards < 6 or ("1 of %d" % n_cards) not in page.inner_text("#storyCount"):
            problems.append(f"the deck should have 6-8 cards and say '1 of N': {n_cards} cards, "
                            f"{page.inner_text('#storyCount')!r}")
        if "Workouts" not in page.inner_text("#storyDeck") or not page.locator("#storyDeck .stcard").count():
            problems.append(f"the first card should be the workouts card: {page.inner_text('#storyDeck')!r}")
        page.locator("#story").screenshot(path=SHOTS / f"{tag}-26-story-1.png")
        first = page.inner_text("#storyDeck")
        page.click("#storyNext"); page.wait_for_timeout(450)
        if page.inner_text("#storyDeck") == first or ("2 of %d" % n_cards) not in page.inner_text("#storyCount"):
            problems.append("› should move to the second card")
        page.locator("#story").screenshot(path=SHOTS / f"{tag}-26b-story-2.png")
        page.locator("#storyDots .stdot").nth(n_cards - 1).click(); page.wait_for_timeout(400)
        if ("%d of %d" % (n_cards, n_cards)) not in page.inner_text("#storyCount") \
                or not page.locator("#storyNext").is_disabled():
            problems.append("the last dot should open the last card and disable ›")
        page.locator("#storyDots .stdot").first.click(); page.wait_for_timeout(400)
        if not page.locator("#storyPrev").is_disabled():
            problems.append("the first card should disable ‹")
        # a left swipe on the deck turns to the next card. Only where a script may build a TouchEvent:
        # this WebKit has the interface but refuses the constructor, so there the 40 px gesture maths is
        # unit-tested (Story.swipeDelta) instead. An empty answer means "could not build the gesture".
        swiped = page.evaluate("""(function () {
          try {
            var el = document.getElementById('storyDeck');
            function ev(type, x, list) {
              var t = new Touch({identifier: 1, target: el, clientX: x, clientY: 300});
              el.dispatchEvent(new TouchEvent(type, {touches: list ? [t] : [], changedTouches: [t], bubbles: true, cancelable: true}));
            }
            ev('touchstart', 240, true); ev('touchend', 140, false);
            return document.getElementById('storyCount').textContent;
          } catch (e) { return ''; }
        })()""")
        if swiped:
            if not swiped.startswith("2 of"):
                problems.append(f"a left swipe should turn to the second card, got {swiped!r}")
            page.locator("#storyDots .stdot").first.click(); page.wait_for_timeout(300)
        page.locator("#storyDots .stdot").nth(min(4, n_cards - 1)).click(); page.wait_for_timeout(400)
        page.locator("#story").screenshot(path=SHOTS / f"{tag}-26c-story-muscle.png")
        page.locator("#storyDots .stdot").nth(min(5, n_cards - 1)).click(); page.wait_for_timeout(400)
        page.locator("#story").screenshot(path=SHOTS / f"{tag}-26d-story-level.png")
        page.locator("#storyDots .stdot").first.click(); page.wait_for_timeout(400)
        size = page.evaluate("Story.canvas(Story.state().cards[0]).then(function (c) { return [c.width, c.height]; })")
        if size != [1080, 1920]:
            problems.append(f"a shared story card should be a 1080x1920 picture, got {size}")
        if not page.locator("#storyShare").is_visible():
            problems.append("every card needs a Share button")
        small_view = dict(page.viewport_size)
        page.set_viewport_size({"width": 360, "height": small_view["height"]}); page.wait_for_timeout(400)
        over = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        offd = page.evaluate("""Array.from(document.querySelectorAll('#story .stcard, #story .stnav, #story .stdots')).filter(function (n) {
            var r = n.getBoundingClientRect(); return r.right > window.innerWidth + 1 || r.left < -1; }).length""")
        if over > 0 or offd:
            problems.append(f"the story deck overflows at 360 px (scrollWidth +{over}, {offd} blocks off-screen)")
        page.set_viewport_size(small_view); page.wait_for_timeout(200)
        if not page.evaluate("GymBack()") or page.evaluate("cur") != "wrap":
            problems.append("Android Back should close the deck back to the wrap-up")

    # ---- Gym backgrounds (phase Q): a scene behind the character. Stored as charBg, applied to the
    # Home level card, picked in Settings next to Hair colour, drawn into the shared picture, and a
    # locked scene never takes the choice.
    page.evaluate("show('home')"); page.wait_for_timeout(400)   # the story deck left the wrap-up open
    # the e2e has a photo character by now, and a photo fills the frame: show the cartoon so the scene is visible
    page.evaluate("GymPhoto.useCartoon().then(function () { renderLifter(); })"); page.wait_for_timeout(400)
    page.evaluate("Store.set('charBg', 'garage').then(function () { return GymBg.load(); })")
    page.wait_for_function("String(document.getElementById('lifterFig').style.backgroundImage).indexOf('data:image/svg') >= 0",
                           timeout=5000)
    if "bgscene" not in (page.get_attribute("#lifterFig", "class") or ""):
        problems.append("the level card should carry the scene class once a scene is chosen")
    page.locator("#lifterFig").scroll_into_view_if_needed(); page.wait_for_timeout(250)
    page.locator("#home .lcard").screenshot(path=SHOTS / f"{tag}-27-scene-home.png")

    # my profile head wears the same scene, dimmed so the name stays readable
    tap(page, "#tabMe")
    page.wait_for_selector("#me.on", timeout=5000); page.wait_for_timeout(600)
    if "bgscene" not in (page.get_attribute("#meHead .mehead", "class") or ""):
        problems.append("My profile head should show the chosen scene")
    page.locator("#meHead").screenshot(path=SHOTS / f"{tag}-27f-scene-profile.png")
    page.evaluate("GymProfile.close()"); page.wait_for_timeout(500)

    tap(page, "#tabMe")
    page.wait_for_timeout(500)
    tap(page, "#settingsBtn")
    page.wait_for_selector("#bgRow", timeout=5000)
    if page.locator("#bgRow button").count() != 8:
        problems.append(f"the scene picker should list 8 choices, got {page.locator('#bgRow button').count()}")
    if page.locator('#bgRow button[data-bg="garage"].on').count() != 1:
        problems.append("the stored scene should show as the chosen one")
    if not page.locator('#bgRow button[data-bg="arena"].lock').count():
        problems.append("arena (level 40) should show as locked on a new account")
    if "unlock this scene" not in (page.get_attribute('#bgRow button[data-bg="arena"]', "title") or ""):
        problems.append("a locked scene should say what unlocks it")
    page.locator("#bgRow").scroll_into_view_if_needed(); page.wait_for_timeout(200)
    page.locator("#bgRow").screenshot(path=SHOTS / f"{tag}-27b-scene-picker.png")
    page.locator('#bgRow button[data-bg="arena"]').click(); page.wait_for_timeout(400)
    if page.evaluate("Store.get('charBg')") != "garage":
        problems.append("tapping a locked scene must not change the choice")
    if "Reach level" not in page.inner_text("#toast"):
        problems.append(f"a locked scene should say what it needs: {page.inner_text('#toast')!r}")
    # an unlocked pick sticks (and redraws Home without a reload)
    page.locator('#bgRow button[data-bg="none"]').click(); page.wait_for_timeout(400)
    if page.evaluate("Store.get('charBg')") not in ("", None):
        problems.append("Plain should store an empty scene")
    if page.evaluate("document.getElementById('lifterFig').style.backgroundImage") != "":
        problems.append("Plain should remove the picture behind the character")
    page.locator('#bgRow button[data-bg="garage"]').click(); page.wait_for_timeout(400)
    if page.evaluate("Store.get('charBg')") != "garage":
        problems.append("an unlocked scene should be stored")
    page.evaluate("closeSheet()"); page.wait_for_timeout(300)

    # the shared picture carries the scene: same card drawn with and without one must differ
    diff = page.evaluate("""(function () {
      function drawCard(bg) {
        var cv = document.createElement('canvas');
        return ShareCard.draw(cv, {title: 'Scene', start: Date.now(), exercises: ['Squat (Barbell)'],
          muscles: {quads: 3}, highlight: {kind: 'done', text: 'Another session in the bank'}, bg: bg})
          .then(function () { return cv; });
      }
      return drawCard('garage').then(function (a) {
        return drawCard('none').then(function (b) {
          var ca = a.getContext('2d').getImageData(0, 0, a.width, a.height).data;
          var cb = b.getContext('2d').getImageData(0, 0, b.width, b.height).data;
          var n = 0;
          for (var i = 0; i < ca.length; i += 4 * 397) if (ca[i] !== cb[i] || ca[i + 1] !== cb[i + 1] || ca[i + 2] !== cb[i + 2]) n++;
          var box = document.createElement('div'); box.id = 'e2eCardBox';
          box.style.cssText = 'position:fixed;left:0;top:0;z-index:9999;width:200px;background:#000';
          a.style.width = '200px'; a.style.height = 'auto';
          box.appendChild(a); document.body.appendChild(box);
          return [a.width, a.height, n];
        });
      });
    })()""")
    if diff[:2] != [1080, 1920] or diff[2] < 200:
        problems.append(f"the share picture should draw the scene over its whole 1080x1920 back (got {diff})")
    page.locator("#e2eCardBox").screenshot(path=SHOTS / f"{tag}-27c-scene-share.png")
    page.evaluate("document.getElementById('e2eCardBox').remove()")

    # the scene is a device setting: it travels in a backup and comes back on merge
    scene_bk = page.evaluate("Store.backupData()")
    if (scene_bk.get("settings") or {}).get("charBg") != "garage":
        problems.append("a backup should carry the chosen scene")
    page.evaluate("Store.set('charBg', '').then(function () { return GymBg.load(); })")
    page.evaluate("Store.restore(%s, 'merge')" % json.dumps(scene_bk)); page.wait_for_timeout(400)
    if page.evaluate("Store.get('charBg')") != "garage":
        problems.append("restoring a backup should bring the scene back")

    # a reload boots the stored scene without the picker ever being opened
    page.reload(wait_until="load")
    try:
        page.wait_for_function("document.getElementById('lifterFig') && "
                                "document.getElementById('lifterFig').className.indexOf('bgscene') >= 0", timeout=15000)
    except Exception:
        problems.append("a reload should bring the chosen scene back at boot")
    page.wait_for_timeout(500)

    # 412 px in two themes: the scene behind the character, no horizontal overflow
    big = dict(page.viewport_size)
    page.set_viewport_size({"width": 412, "height": big["height"]}); page.wait_for_timeout(400)
    for theme in ("volt", "midnight"):
        page.evaluate("applyTheme('%s')" % theme); page.wait_for_timeout(400)
        page.evaluate("GymBg.load()"); page.wait_for_timeout(300)
        over = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        if over > 0:
            problems.append(f"Home overflows at 412px with a scene ({theme}: +{over})")
        page.locator("#home .lcard").screenshot(path=SHOTS / f"{tag}-27d-scene-{theme}.png")
    page.locator("#home").screenshot(path=SHOTS / f"{tag}-27e-scene-home-412.png")
    page.evaluate("applyTheme('volt')")
    page.set_viewport_size(big); page.wait_for_timeout(200)

    # Clothes (phase S): a Top and a Bottoms row under the character in Settings. Picking saves the
    # choice, redraws Home at once, travels in a backup, and a locked item never takes the choice.
    tap(page, "#tabMe"); page.wait_for_timeout(500)
    tap(page, "#settingsBtn")
    page.wait_for_selector("#topRow", timeout=5000)
    # Draw a level that has layer art cut (level 3 today), so the check sees the pixels themselves
    # change, not just the cache key. Throwaway browser data; the real level comes back after.
    real_look = page.evaluate("[prog.overall.score, prog.overall.lv]")
    page.evaluate("prog.overall.score = 2.4; prog.overall.lv = 13; renderLifter()"); page.wait_for_timeout(1500)
    before_fig = page.evaluate("(document.querySelector('#lifterFig image') || {getAttribute: function () { return ''; }}).getAttribute('href')")
    if page.locator("#topRow button").count() != 8 or page.locator("#bottomRow button").count() != 6:
        problems.append(f"the clothes rows should list 8 tops and 6 bottoms, got "
                        f"{page.locator('#topRow button').count()} / {page.locator('#bottomRow button').count()}")
    if not page.locator('#topRow button[data-top="bomber"].lock').count():
        problems.append("the bomber (level 40) should show as locked on a new account")
    if "Reach level 40" not in (page.get_attribute('#topRow button[data-top="bomber"]', "title") or ""):
        problems.append("a locked top should say what unlocks it")
    if page.locator("#topColourRow, #bottomColourRow").count():
        problems.append("the gym kit should have no colour row")
    page.locator('#topRow button[data-top="hoodie"]').click(); page.wait_for_timeout(300)
    if page.locator("#topColourRow [data-colour]").count() != 8:
        problems.append(f"the hoodie (a free colour) should offer the eight colours, got "
                        f"{page.locator('#topColourRow [data-colour]').count()}")
    page.locator('#topColourRow [data-colour="#1d2a44"]').click(); page.wait_for_timeout(300)
    page.locator('#bottomRow button[data-bottom="joggers"]').click(); page.wait_for_timeout(300)
    if page.evaluate("Store.get('charTop')") != "hoodie" or page.evaluate("Store.get('charTopColor')") != "#1d2a44":
        problems.append(f"the hoodie in navy should be stored, got "
                        f"{page.evaluate('Store.get(\"charTop\")')} / {page.evaluate('Store.get(\"charTopColor\")')}")
    if page.evaluate("Store.get('charBottom')") != "joggers" or page.evaluate("Store.get('charBottomColor')") != "#3a3d44":
        problems.append("the joggers should be stored in their default charcoal")
    if page.evaluate("Lifter.top().id + Lifter.top().colour") != "hoodie#1d2a44":
        problems.append("the lifter should be wearing the picked top")
    page.locator("#clothesBox").scroll_into_view_if_needed(); page.wait_for_timeout(250)
    page.locator("#clothesBox").screenshot(path=SHOTS / f"{tag}-28-clothes-picker.png")
    page.locator('#topRow button[data-top="bomber"]').click(); page.wait_for_timeout(400)
    if page.evaluate("Store.get('charTop')") != "hoodie":
        problems.append("tapping a locked top must not change the choice")
    if "Reach level 40" not in page.inner_text("#toast"):
        problems.append(f"a locked top should say what it needs: {page.inner_text('#toast')!r}")
    # an unlocked item whose art is not cut yet is "Coming soon": dimmed, and tapping it changes nothing
    if "Coming soon" not in (page.get_attribute('#topRow button[data-top="varsity"]', "title") or ""):
        problems.append("an unlocked top without art should say Coming soon")
    page.locator('#topRow button[data-top="varsity"]').click(); page.wait_for_timeout(400)
    if page.evaluate("Store.get('charTop')") != "hoodie" or "Coming soon" not in page.inner_text("#toast"):
        problems.append("tapping a Coming soon top must not change the choice")
    page.evaluate("closeSheet()"); page.wait_for_timeout(400)
    page.evaluate("show('home')"); page.wait_for_timeout(300)
    try:
        page.wait_for_function("""(function () {
          var h = (document.querySelector('#lifterFig image') || {getAttribute: function () { return ''; }}).getAttribute('href') || '';
          return h.indexOf('data:') === 0 && h !== %s;
        })()""" % json.dumps(before_fig), timeout=8000)
    except Exception:
        problems.append("wearing clothes should redraw the Home character")
    page.wait_for_timeout(400)
    page.locator("#home .lcard").screenshot(path=SHOTS / f"{tag}-28b-clothes-home.png")
    clothes_bk = page.evaluate("Store.backupData()")
    if (clothes_bk.get("settings") or {}).get("charTop") != "hoodie" or \
            (clothes_bk.get("settings") or {}).get("charTopColor") != "#1d2a44":
        problems.append("a backup should carry the chosen clothes")
    # ... and it comes back on merge; an unknown id in an old file is dropped, not worn
    page.evaluate("Store.set('charTop', '').then(function () { return Store.set('charTopColor', ''); })")
    page.evaluate("Store.restore(%s, 'merge')" % json.dumps(clothes_bk)); page.wait_for_timeout(400)
    if page.evaluate("Store.get('charTop')") != "hoodie" or page.evaluate("Store.get('charTopColor')") != "#1d2a44":
        problems.append("restoring a backup should bring the clothes back")
    junk = json.loads(json.dumps(clothes_bk))
    junk.setdefault("settings", {})["charTop"] = "nonsense"
    junk["settings"]["charTopColor"] = "red"
    page.evaluate("Store.restore(%s, 'merge')" % json.dumps(junk)); page.wait_for_timeout(400)
    if page.evaluate("Store.get('charTop')") == "nonsense":
        problems.append("an unknown top in a backup should be ignored")
    page.evaluate("prog.overall.score = %s; prog.overall.lv = %s; renderLifter()" % (json.dumps(real_look[0]), json.dumps(real_look[1])))
    page.wait_for_timeout(600)   # back to the real level

    # Effort trend per lift (phase U): a weight rated easier than it felt 4+ weeks earlier is one quiet
    # "Feels easier" card on the exercise sheet (no new chart). Seeded last, so the two extra throwaway
    # sessions cannot disturb the counts every check above depends on.
    page.evaluate("""Store.backupData().then(function (b) {
      var now = Date.now(), add = [];
      [[42, 8.5], [7, 7]].forEach(function (x, i) {
        var st = now - x[0] * 864e5;
        add.push({id: 'e2e-effort-' + i, start: st, end: st + 3600e3, title: 'E2E Effort',
          exercises: {'Lateral Raise (Dumbbell)': [{weight_kg: 14, reps: 12, set_type: 'normal', rpe: x[1]}]}});
      });
      b.sessions = add; return Store.restore(b, 'merge');
    })""")
    page.evaluate("Progress.exercise('Lateral Raise (Dumbbell)')")
    page.wait_for_selector("#exSess", timeout=8000); page.wait_for_timeout(500)
    if page.locator("#exEffort").count() != 1:
        problems.append(f"the exercise sheet should show a Feels easier card: {page.inner_text('#sheet')[:200]!r}")
    else:
        eff = page.inner_text("#exEffort")
        if "14 kg × 12" not in eff or "Hard in" not in eff or "Moderate now" not in eff:
            problems.append(f"the Feels easier card is wrong: {eff!r}")
        if page.locator("#exEffort .effrow").count() != 1:
            problems.append("the Feels easier card should show one weight row")
        page.locator("#exEffort").scroll_into_view_if_needed(); page.wait_for_timeout(250)
        page.locator("#sheet").screenshot(path=SHOTS / f"{tag}-29-effort-trend.png")
    page.evaluate("closeSheet()"); page.wait_for_timeout(300)

    # Workout history search (phase V): the box at the top of Recent workouts -> See all matches a
    # workout title and an exercise name, newest first, and says so when nothing matches.
    page.evaluate("workoutsSheet()")
    page.wait_for_selector("#wFind", timeout=8000); page.wait_for_timeout(500)
    all_n = page.locator("#wAll .wcard").count()
    if all_n < 5:
        problems.append(f"All workouts should list the whole history, got {all_n}")
    page.fill("#wFind", "bench")
    page.wait_for_timeout(350)
    hits = page.locator("#wAll .wcard").count()
    if not 0 < hits < all_n:
        problems.append(f"searching an exercise should narrow the history ({all_n} -> {hits})")
    if "Matched: Bench Press" not in page.inner_text("#wAll"):
        problems.append(f"a row matched by an exercise should say which: {page.inner_text('#wAll')[:180]!r}")
    if "match" not in page.inner_text("#wFindNote"):
        problems.append(f"the search should say how many workouts match: {page.inner_text('#wFindNote')!r}")
    page.locator("#sheet").screenshot(path=SHOTS / f"{tag}-30-workout-search.png")
    page.fill("#wFind", "e2e push")
    page.wait_for_timeout(350)
    if "E2E Push" not in page.inner_text("#wAll"):
        problems.append("searching a workout title should find those workouts")
    page.fill("#wFind", "zzz-no-such-workout")
    page.wait_for_timeout(350)
    if page.locator("#wAll .wcard").count() or "No workouts match" not in page.inner_text("#wFindNote"):
        problems.append(f"an unmatched search should say No workouts match: {page.inner_text('#wFindNote')!r}")
    page.fill("#wFind", "")
    page.wait_for_timeout(350)
    if page.locator("#wAll .wcard").count() != all_n:
        problems.append("clearing the search should bring the whole history back")
    page.evaluate("closeSheet()"); page.wait_for_timeout(300)

    print(f"{engine:9} {device:18} LV {lv} -> offline LV {lv_off}, workouts {len(sessions)}, "
          f"{n_ex} exercises, tone {page.evaluate('Lifter.tone()')}, problems {len(problems)}")
    browser.close()
    return problems


def run_units(pw, engine: str, device: str, url: str) -> list[str]:
    """Settings → Units: a US phone starts in lb; lb is shown and typed (2.5 lb steps), kg is stored; switching
    back to kg survives a reload and never rewrites a logged set."""
    problems: list[str] = []
    browser = getattr(pw, engine).launch()
    ctx = browser.new_context(**pw.devices[device], service_workers="allow", locale="en-US")
    page = ctx.new_page()
    page.on("pageerror", lambda e: problems.append(f"units pageerror: {e}"))
    page.goto(url)
    page.wait_for_selector("#onSave", state="visible", timeout=15000)
    try:
        page.wait_for_selector('#unitsRow [data-units="lb"].on', timeout=5000)
    except Exception:
        problems.append("a US English phone should start onboarding in pounds")
    if page.get_attribute('.cxw[data-ex="Bench Press (Barbell)"]', "placeholder") != "lb":
        problems.append("onboarding lift boxes should say lb")
    page.fill("#onBw", "176")
    page.fill('.cxw[data-ex="Bench Press (Barbell)"]', "135")
    page.fill('.cxw[data-ex="Squat (Barbell)"]', "185")
    tap(page, "#onSave")
    page.wait_for_function("document.getElementById('lvNum').textContent.trim() !== '–'", timeout=10000)
    page.wait_for_timeout(1500)
    tap(page, "#lvup")
    bw = page.evaluate("Store.get('bodyweight')")
    if not bw or abs(bw - 79.83) > 0.06:
        problems.append(f"176 lb bodyweight stored as {bw!r} kg, expected ~79.83")
    seed = page.evaluate("Store.get('seedBests')") or {}
    bench = (seed.get("Bench Press (Barbell)") or {})
    if not bench or abs((bench.get("w") or 0) - 61.23) > 0.011:
        problems.append(f"135 lb bench stored as {bench!r}, expected 61.23 kg")
    tap(page, "#goSug")
    page.wait_for_selector("#work.on", timeout=10000)
    page.wait_for_timeout(400)
    if page.inner_text("#work [data-unit]").strip() != "lb":
        problems.append("the live stepper caption should read lb")
    page.click("#wVal"); page.fill("#wVal input", "135"); page.keyboard.press("Enter"); page.wait_for_timeout(150)
    if page.inner_text("#wVal") != "135":
        problems.append(f"typing 135 lb shows {page.inner_text('#wVal')!r}")
    page.tap("#wPlus"); page.wait_for_timeout(150)
    if page.inner_text("#wVal") != "137.5":
        problems.append(f"+ from 135 lb gave {page.inner_text('#wVal')!r}, expected 137.5")
    page.tap("#wMinus"); page.wait_for_timeout(150)
    tap(page, "#logBtn"); page.wait_for_timeout(600)
    w = page.evaluate("Store.live(-1).then(function (st) { return st.session.exercises[st.session.current].done[0].w; })")
    if w != 61.23:
        problems.append(f"a 135 lb set stored as {w!r} kg, expected 61.23")
    if "135 lb" not in page.inner_text("#exSets").replace("\xa0", " "):   # weights keep a no-break space before the unit
        problems.append(f"the logged set should read 135 lb: {page.inner_text('#exSets')!r}")
    tap(page, "#restSkip") if page.locator("#rest.on").count() else None
    tap(page, "#finishBtn"); page.wait_for_selector("#fYes", state="visible", timeout=5000); tap(page, "#fYes")
    page.wait_for_selector("#done.on", timeout=10000)
    if " lb" not in page.inner_text("#sStats"):
        problems.append("the summary volume should be in lb")
    csv = page.evaluate("Store.sessions().then(function (s) { return GymCore.csv(s); })")
    if "61.23" not in csv:
        problems.append("the CSV should keep the set in kg (61.23)")
    page.locator("#homeBtn").scroll_into_view_if_needed(); page.click("#homeBtn"); page.wait_for_timeout(600)
    page.reload(); page.wait_for_selector("#tabbar", timeout=15000); page.wait_for_timeout(800)
    if page.evaluate("GymCore.unit()") != "lb":
        problems.append("lb should survive a reload")
    page.evaluate("closeSheet && closeSheet()") if page.locator("#sheet.on").count() else None
    open_settings(page)
    page.click('#unitsRow [data-units="kg"]'); page.wait_for_timeout(400)
    page.evaluate("closeSheet()")
    page.reload(); page.wait_for_selector("#tabbar", timeout=15000); page.wait_for_timeout(800)
    if page.evaluate("GymCore.unit()") != "kg":
        problems.append("switching back to kg should survive a reload")
    kept = page.evaluate("Store.sessions().then(function (s) { return s[s.length - 1].exercises; })")
    flat = json.dumps(kept)
    if "61.23" not in flat:
        problems.append("switching units must not rewrite a logged set")
    if page.evaluate("fmtW(61.23)") != "61.23":
        problems.append("back in kg, 61.23 kg should read 61.23")
    browser.close()
    print(f"  {engine}: units ok" if not problems else f"  {engine}: units problems {len(problems)}")
    return problems


def run_autosave(pw, engine: str, device: str, url: str) -> list[str]:
    """Save as you go: Discard can be undone; a workout left open 3 h is finished for you, ending a minute after
    the last set (not when the app is reopened), and lands in the history."""
    problems: list[str] = []
    browser = getattr(pw, engine).launch()
    ctx = browser.new_context(**pw.devices[device], service_workers="allow", locale="en-GB")
    page = ctx.new_page()
    page.on("pageerror", lambda e: problems.append(f"autosave pageerror: {e}"))
    page.goto(url)
    page.wait_for_selector("#onSave", state="visible", timeout=15000)
    page.fill('.cxw[data-ex="Bench Press (Barbell)"]', "60")
    tap(page, "#onSave")
    page.wait_for_function("document.getElementById('lvNum').textContent.trim() !== '–'", timeout=10000)
    page.wait_for_timeout(1500); tap(page, "#lvup")

    # Discard -> Undo brings the same workout back, sets and all
    tap(page, "#goSug"); page.wait_for_selector("#work.on", timeout=10000); page.wait_for_timeout(300)
    tap(page, "#logBtn"); page.wait_for_timeout(500)
    if page.locator("#rest.on").count(): tap(page, "#restSkip")
    tap(page, "#discardBtn"); page.wait_for_selector("#dYes", state="visible", timeout=5000); tap(page, "#dYes")
    try:
        page.wait_for_selector("#toast.on .tact", timeout=5000)
        page.click("#toast .tact"); page.wait_for_selector("#work.on", timeout=5000)
    except Exception:
        problems.append("Discard should offer Undo, and Undo should reopen the workout")
    n = page.evaluate("Store.live(-1).then(function (st) { return st.session ? st.session.exercises.reduce(function (a, e) { return a + e.done.length; }, 0) : -1; })")
    if n != 1:
        problems.append(f"after Undo the workout should have its 1 set back, got {n}")

    # leave it open: 4 h later the app finishes it at the last set + 1 min
    before = page.evaluate("Store.sessions().then(function (s) { return s.length; })")
    last_t = page.evaluate("Store.live(-1).then(function (st) { var t = 0; st.session.exercises.forEach(function (e) { e.done.forEach(function (d) { t = Math.max(t, d.t); }); }); return t; })")
    page.evaluate("(function () { var real = Date.now; Date.now = function () { return real() + 4 * 3600e3; }; })()")
    try:
        page.wait_for_selector("#asOk", state="visible", timeout=8000)
    except Exception:
        problems.append("a workout left open 4 h should be saved, with a note saying so")
    else:
        if "1 set" not in page.inner_text("#sheetBody"):
            problems.append(f"the saved note should count the sets: {page.inner_text('#sheetBody')!r}")
        page.screenshot(path=SHOTS / f"{engine}-autosaved.png")
        tap(page, "#asOk")
    after = page.evaluate("Store.sessions().then(function (s) { var x = s[s.length - 1]; return {n: s.length, ended: x && (x.ended || x.end)}; })")
    if after["n"] != before + 1:
        problems.append(f"the open workout should be in the history ({before} -> {after['n']})")
    if after["ended"] != last_t + 60000:
        problems.append(f"it should end 1 min after the last set: ended {after['ended']} vs last set {last_t}")
    if page.evaluate("Store.live(-1).then(function (st) { return !!st.session; })"):
        problems.append("after saving, no workout should be left open")
    if not page.locator("#home.on, #home.active, #home:not([hidden])").count():
        problems.append("after saving the app should be on Home")
    browser.close()
    print(f"  {engine}: autosave ok" if not problems else f"  {engine}: autosave problems {len(problems)}")
    return problems


def run_addset(pw, engine: str, device: str, url: str) -> list[str]:
    """Extra sets: after an exercise's last planned set the rest screen offers "+1 set", which brings that exercise
    back with one more set; "+ Add set" under the sets adds another, and × on the last planned set takes it back."""
    problems: list[str] = []
    browser = getattr(pw, engine).launch()
    ctx = browser.new_context(**pw.devices[device], service_workers="allow", locale="en-GB")
    page = ctx.new_page()
    page.on("pageerror", lambda e: problems.append(f"addset pageerror: {e}"))
    page.goto(url)
    page.wait_for_selector("#onSave", state="visible", timeout=15000)
    page.fill('.cxw[data-ex="Bench Press (Barbell)"]', "60")
    tap(page, "#onSave")
    page.wait_for_function("document.getElementById('lvNum').textContent.trim() !== '–'", timeout=10000)
    page.wait_for_timeout(1500); tap(page, "#lvup")
    tap(page, "#goSug"); page.wait_for_selector("#work.on", timeout=10000); page.wait_for_timeout(300)
    live = "Store.live(-1).then(function (st) { var s = st.session, e = s.exercises[0]; return {cur: s.current, t: (e.target || []).length, d: e.done.length}; })"
    # the fresh routine is Bench only: add a second exercise so finishing Bench has somewhere to move on to
    tap(page, "#addEx"); page.wait_for_selector("#exPick .it", timeout=5000)
    page.fill("#exSearch", "Lat Pulldown"); page.wait_for_timeout(200)
    page.locator("#exPick .it").first.click(); page.wait_for_timeout(500)
    page.locator("#exList .it").first.click(); page.wait_for_timeout(500)
    n = page.evaluate(live)["t"]
    if page.evaluate(live)["cur"] != 0:
        problems.append("setup: Bench should be current again")
    for k in range(n):
        if k:
            tap(page, "#restSkip"); page.wait_for_timeout(300)
        page.click("#logBtn"); page.wait_for_timeout(500)
    page.wait_for_selector("#rest.on", timeout=5000)
    if page.evaluate(live)["cur"] == 0:
        problems.append("after the last planned set the workout should move to the next exercise")
    if not page.locator("#restMore").is_visible():
        problems.append("after the last planned set the rest screen should offer +1 set")
    else:
        page.screenshot(path=SHOTS / f"{engine}-addset-rest.png")
        page.click("#restMore"); page.wait_for_timeout(500)
        st = page.evaluate(live)
        if st != {"cur": 0, "t": n + 1, "d": n}:
            problems.append(f"+1 set should bring the exercise back with {n + 1} planned: {st}")
        if page.locator("#restMore").is_visible():
            problems.append("+1 set should hide once the extra set is planned")
        if not page.locator("#rest.on").count():
            problems.append("+1 set should keep the rest running")
    tap(page, "#restSkip"); page.wait_for_timeout(400)
    tap(page, "#exSets [data-addset]"); page.wait_for_timeout(500)
    if page.evaluate(live)["t"] != n + 2:
        problems.append(f"+ Add set should plan {n + 2} sets: {page.evaluate(live)}")
    if page.locator("#exSets [data-drop]").count() != 1:
        problems.append("the last planned set should have a × to take it back")
    else:
        page.screenshot(path=SHOTS / f"{engine}-addset-card.png")
        tap(page, "#exSets [data-drop]"); page.wait_for_timeout(500)
        if page.evaluate(live)["t"] != n + 1:
            problems.append(f"× should take the extra set back: {page.evaluate(live)}")
    page.click("#logBtn"); page.wait_for_timeout(500)
    st = page.evaluate(live)
    if st["d"] != n + 1 or st["cur"] == 0:
        problems.append(f"the extra set should log and the workout move on: {st}")
    # fix a logged set in place, then remove one from the middle (not only the last)
    if page.locator("#rest.on").count(): tap(page, "#restSkip")
    page.locator("#exList .it").first.click(); page.wait_for_timeout(500)
    reps = "Store.live(-1).then(function (st) { return st.session.exercises[0].done.map(function (d) { return d.r; }); })"
    before = page.evaluate(reps)
    tap(page, "#exSets [data-rate='0']"); page.wait_for_selector("#seR", state="visible", timeout=5000)
    page.fill("#seR", str(before[0] + 2)); page.dispatch_event("#seR", "input")
    tap(page, "#seSave"); page.wait_for_timeout(500)
    if page.evaluate(reps)[0] != before[0] + 2:
        problems.append(f"editing set 1 to {before[0] + 2} reps gave {page.evaluate(reps)}")
    tap(page, "#exSets [data-rate='1']"); page.wait_for_selector("#seDel", state="visible", timeout=5000)
    tap(page, "#seDel"); page.wait_for_timeout(200)
    if "again" not in page.inner_text("#seDel").lower():
        problems.append("Remove set should ask once before removing")
    tap(page, "#seDel"); page.wait_for_timeout(500)
    after = page.evaluate(reps)
    if len(after) != n or after[0] != before[0] + 2:
        problems.append(f"Remove set on set 2 should leave {n} sets with set 1 kept: {before} -> {after}")
    browser.close()
    print(f"  {engine}: add set ok" if not problems else f"  {engine}: add set problems {len(problems)}")
    return problems


def run_notes(pw, engine: str, device: str, url: str) -> list[str]:
    """Exercise notes (phase W): a "just today" note is saved with the workout, shows in History and once
    as "Last time" next session, is editable in the workout editor, and never replaces the sticky note."""
    problems: list[str] = []
    browser = getattr(pw, engine).launch()
    ctx = browser.new_context(**pw.devices[device], service_workers="allow", locale="en-GB")
    page = ctx.new_page()
    page.on("pageerror", lambda e: problems.append(f"notes pageerror: {e}"))
    page.goto(url)
    page.wait_for_selector("#onSave", state="visible", timeout=15000)
    page.fill('.cxw[data-ex="Bench Press (Barbell)"]', "60")
    tap(page, "#onSave")
    page.wait_for_function("document.getElementById('lvNum').textContent.trim() !== '–'", timeout=10000)
    page.wait_for_timeout(1500); tap(page, "#lvup")
    tap(page, "#goSug"); page.wait_for_selector("#work.on", timeout=10000); page.wait_for_timeout(300)
    name = page.evaluate("curEx().name")
    # a sticky note first, then a note for today
    tap(page, "#tNote"); page.wait_for_selector("#nTxt", state="visible", timeout=5000)
    page.fill("#nTxt", "Seat 4"); tap(page, "#nSave"); page.wait_for_timeout(600)
    tap(page, "#tNote"); page.wait_for_selector("#nkindRow", state="visible", timeout=5000)
    page.click('#nkindRow [data-nkind="today"]')
    if page.input_value("#nTxt") != "":
        problems.append("switching to Just today should show today's (empty) note, not the sticky one")
    page.fill("#nTxt", "Left shoulder clicky"); tap(page, "#nSave"); page.wait_for_timeout(600)
    txt = page.inner_text("#exNote")
    if "Seat 4" not in txt or "Today: Left shoulder clicky" not in txt:
        problems.append(f"under the exercise: the sticky note and today's note should both show: {txt!r}")
    tap(page, "#logBtn"); page.wait_for_timeout(500)
    if page.locator("#rest.on").count(): tap(page, "#restSkip")
    tap(page, "#finishBtn"); page.wait_for_selector("#fYes", state="visible", timeout=5000); tap(page, "#fYes")
    page.wait_for_selector("#done.on", timeout=10000)
    csv = page.evaluate("Store.sessions().then(function (s) { return GymCore.csv(s); })")
    if "Left shoulder clicky" not in csv:
        problems.append("the CSV should carry today's note in exercise_notes")
    page.locator("#homeBtn").scroll_into_view_if_needed(); page.click("#homeBtn"); page.wait_for_timeout(600)
    page.evaluate("historySheet(%r)" % name); page.wait_for_selector("#sheetBody .hnote", timeout=8000)
    if "Left shoulder clicky" not in page.inner_text("#sheetBody .hnote"):
        problems.append("History should show the session's note")
    page.screenshot(path=SHOTS / f"{engine}-notes-history.png")
    page.evaluate("closeSheet()"); page.wait_for_timeout(300)
    # next session: shown once as "Last time" until the first set
    tap(page, "#goSug"); page.wait_for_selector("#work.on", timeout=10000); page.wait_for_timeout(400)
    page.evaluate("op({op: 'select', ex: live.exercises.findIndex(function (e) { return e.name === %r; })})" % name)
    page.wait_for_timeout(400)
    txt = page.inner_text("#exNote")
    if "Last time: Left shoulder clicky" not in txt or "Seat 4" not in txt:
        problems.append(f"next session should show 'Last time' under the sticky note: {txt!r}")
    page.screenshot(path=SHOTS / f"{engine}-notes-lasttime.png")
    tap(page, "#discardBtn"); page.wait_for_selector("#dYes", state="visible", timeout=5000); tap(page, "#dYes")
    page.wait_for_timeout(600)
    # the editor: the note is there and an edit sticks
    wid = page.evaluate("Store.workouts().then(function (l) { return l[0].id; })")
    page.evaluate("workoutEditor(%r)" % wid); page.wait_for_selector('#wBody input[data-k="exnote"]', timeout=8000)
    inp = page.locator('#wBody input[data-k="exnote"]').first
    if inp.input_value() != "Left shoulder clicky":
        problems.append(f"the editor should show the note: {inp.input_value()!r}")
    inp.fill("Shoulder fine after warm-up"); tap(page, "#wSave")
    page.wait_for_function("!document.getElementById('sheet').classList.contains('on')", timeout=8000)
    note = page.evaluate("Store.workout(%r).then(function (w) { return (w.exercises.filter(function (e) { return e.note; })[0] || {}).note; })" % wid)
    if note != "Shoulder fine after warm-up":
        problems.append(f"an edited note should stick, got {note!r}")
    browser.close()
    print(f"  {engine}: notes ok" if not problems else f"  {engine}: notes problems {len(problems)}")
    return problems


def run_swap(pw, engine: str, device: str, url: str) -> list[str]:
    """Smarter swap (phase X): the busy filter limits the list, a never-done exercise starts from an estimate
    (not 20 kg x 10), and the done screen offers to keep the swap in the routine."""
    problems: list[str] = []
    browser = getattr(pw, engine).launch()
    ctx = browser.new_context(**pw.devices[device], service_workers="allow", locale="en-GB")
    page = ctx.new_page()
    page.on("pageerror", lambda e: problems.append(f"swap pageerror: {e}"))
    page.goto(url)
    page.wait_for_selector("#onSave", state="visible", timeout=15000)
    page.fill('.cxw[data-ex="Squat (Barbell)"]', "100")
    page.fill('.cxw[data-ex="Bench Press (Barbell)"]', "80")
    tap(page, "#onSave")
    page.wait_for_function("document.getElementById('lvNum').textContent.trim() !== '–'", timeout=10000)
    page.wait_for_timeout(1500); tap(page, "#lvup")
    tap(page, "#goSug"); page.wait_for_selector("#work.on", timeout=10000); page.wait_for_timeout(300)
    i = page.evaluate("live.exercises.findIndex(function (e) { return /Squat \\(Barbell\\)/.test(e.name); })")
    if i < 0:
        problems.append("the suggested routine should have a barbell squat"); browser.close(); return problems
    page.evaluate("op({op: 'select', ex: %d})" % i); page.wait_for_timeout(300)
    routine, before = page.evaluate("[live.routine, live.exercises[%d].target[0].w]" % i)
    tap(page, "#tSwap"); page.wait_for_selector("#swFilter", state="visible", timeout=5000)
    page.wait_for_selector("#swList .it", timeout=8000)
    page.click('#swFilter [data-swf="db"]'); page.wait_for_timeout(300)
    names = page.evaluate("Array.from(document.querySelectorAll('#swList .it b')).map(function (b) { return b.textContent; })")
    eqs = page.evaluate("Array.from(document.querySelectorAll('#swList .it b')).map(function (b) { return b.textContent; })"
                        ".map(function (n) { var e = plan.exercises.filter(function (x) { return exn(x.name) === n; })[0]; return e ? GymCore.equipmentOf(e.name) : '?'; })")
    if not names or any(e not in ("dumbbell", "kettlebell") for e in eqs):
        problems.append(f"Dumbbells only should list only dumbbell lifts: {list(zip(names, eqs))}")
    page.screenshot(path=SHOTS / f"{engine}-swap-filter.png")
    page.locator("#swList .it").first.click(); page.wait_for_timeout(600)
    new = page.evaluate("live.exercises[live.current]")
    if new.get("swapped_from") != page.evaluate("live.exercises[%d].name" % i) and new.get("swapped_from") is None:
        problems.append("a swapped-in exercise should remember what it replaced")
    w = (new.get("target") or [{}])[0].get("w")
    if not w or w == 20 or "estimated from" not in (new.get("why") or ""):
        problems.append(f"a never-done swap should start from an estimate, got {w} ({new.get('why')!r})")
    tap(page, "#logBtn"); page.wait_for_timeout(500)
    if page.locator("#rest.on").count(): tap(page, "#restSkip")
    tap(page, "#finishBtn"); page.wait_for_selector("#fYes", state="visible", timeout=5000); tap(page, "#fYes")
    page.wait_for_selector("#done.on", timeout=10000)
    try:
        page.wait_for_selector("#sSwap .swkeep .yes", timeout=5000)
    except Exception:
        problems.append("the done screen should offer to keep the swap")
    else:
        page.screenshot(path=SHOTS / f"{engine}-swap-keep.png")
        page.locator("#sSwap .swkeep .yes").scroll_into_view_if_needed(); page.click("#sSwap .swkeep .yes"); page.wait_for_timeout(800)
        got = page.evaluate("Store.plan().then(function (p) { var r = p.routines.filter(function (x) { return x.name === %r; })[0];"
                            " return r ? r.exercises.map(function (e) { return e.name; }) : []; })" % routine)
        if new["name"] not in got or any("Squat (Barbell)" == n for n in got):
            problems.append(f"keeping the swap should put {new['name']!r} in {routine!r} instead of the squat: {got}")
    browser.close()
    print(f"  {engine}: swap ok" if not problems else f"  {engine}: swap problems {len(problems)}")
    return problems


def run_import(pw, engine: str, device: str, url: str) -> list[str]:
    """Import from another app (phase Z): a Strong export through the real file picker, the unit question, a
    preview with totals, the import itself (in kg), a second import of the same file skips it all, and Undo."""
    problems: list[str] = []
    fix = Path(__file__).resolve().parent / "fixtures" / "import"
    browser = getattr(pw, engine).launch()
    ctx = browser.new_context(**pw.devices[device], service_workers="allow", locale="en-GB")
    page = ctx.new_page()
    page.on("pageerror", lambda e: problems.append(f"import pageerror: {e}"))
    page.on("dialog", lambda d: d.accept())
    page.goto(url)
    page.wait_for_selector("#onSave", state="visible", timeout=15000)
    tap(page, "#onSkip") if page.locator("#onSkip").count() else None
    page.wait_for_timeout(800)

    def start_import(name):
        open_settings(page)
        page.locator("#setImport").scroll_into_view_if_needed()
        with page.expect_file_chooser() as fc:
            page.click("#setImport")
        fc.value.set_files(str(fix / name))
        page.wait_for_selector("#impGo", state="visible", timeout=8000)

    start_import("strong.csv")
    if not page.locator('#impunitRow [data-impunit="lb"]').count():
        problems.append("a Strong file should ask kg or lb")
    else:
        page.click('#impunitRow [data-impunit="lb"]'); page.wait_for_timeout(200)
    summ = page.inner_text("#impSum")
    if "2 workouts" not in summ or "7 sets" not in summ:
        problems.append(f"the preview should count 2 workouts and 7 sets: {summ!r}")
    page.screenshot(path=SHOTS / f"{engine}-import-preview.png")
    tap(page, "#impGo")
    try:
        page.wait_for_selector("#impOk", state="visible", timeout=10000)
        tap(page, "#impOk")
    except Exception:
        problems.append("after importing, one 'Your history is in' sheet should show")
    got = page.evaluate("Store.sessions().then(function (l) { return l.filter(function (s) { return s.import_id; }).map(function (s) {"
                        " return [s.title, (s.exercises['Bench Press (Barbell)'] || []).map(function (x) { return x.weight_kg; })]; }); })")
    if len(got) != 2 or got[0][1][:2] != [43.09, 61.23]:
        problems.append(f"the import should hold 2 workouts with 95/135 lb bench in kg: {got}")
    # the same file again: everything is already there
    page.wait_for_timeout(300)
    start_import("strong.csv")
    page.click('#impunitRow [data-impunit="lb"]'); page.wait_for_timeout(200)
    summ = page.inner_text("#impSum")
    if "2 already in Sollevo" not in summ or not page.locator("#impGo[disabled]").count():
        problems.append(f"importing the same file twice should skip both workouts: {summ!r}")
    page.evaluate("closeSheet()"); page.wait_for_timeout(300)
    # Undo from Settings
    open_settings(page)
    try:
        page.wait_for_selector("#setImports .impundo", timeout=5000)
        page.locator("#setImports .impundo").first.scroll_into_view_if_needed(); page.click("#setImports .impundo")
        page.wait_for_timeout(800)
    except Exception:
        problems.append("Settings should offer to undo the import")
    left = page.evaluate("Store.sessions().then(function (l) { return l.filter(function (s) { return s.import_id; }).length; })")
    if left != 0:
        problems.append(f"undo should remove the imported workouts, {left} left")
    browser.close()
    print(f"  {engine}: import ok" if not problems else f"  {engine}: import problems {len(problems)}")
    return problems


def run_i18n(pw, engine: str, device: str, url: str) -> list[str]:
    """Languages: an Italian phone opens in Italian; Settings → Language switches to English and back to
    Automatic (each a reload); no missing-key warnings; tab labels fit at 360 px. Screenshots for the review."""
    problems: list[str] = []
    browser = getattr(pw, engine).launch()
    dev = dict(pw.devices[device])
    dev["viewport"] = {"width": 360, "height": 780}
    ctx = browser.new_context(**dev, service_workers="allow", locale="it-IT")
    page = ctx.new_page()
    page.on("pageerror", lambda e: problems.append(f"i18n pageerror: {e}"))
    page.on("console", lambda m: problems.append(f"i18n console: {m.text}") if m.text.startswith("i18n ") else None)
    page.goto(url)
    page.wait_for_selector("#onSave", state="visible", timeout=15000)

    def expect(sel: str, want: str, what: str) -> None:
        got = page.inner_text(sel).strip()
        if got != want:
            problems.append(f"{what}: {sel} reads {got!r}, want {want!r}")

    if page.evaluate("document.documentElement.lang") != "it":
        problems.append("an it-IT phone should set <html lang=it>")
    expect("#tabProgress .tl", "Progressi", "Italian tab bar")
    if "Imposta il tuo livello di partenza" not in page.inner_text("#sheet") or "Panca piana" not in page.inner_text("#sheet"):
        problems.append("the first-run sheet should be in Italian, with Italian exercise names")
    page.screenshot(path=SHOTS / f"i18n_{engine}_onboard_it.png", full_page=True)
    tap(page, "#onSkip")
    page.wait_for_timeout(600)
    for sel in ("#tabbar .tl",):
        over = page.evaluate("""s => Array.from(document.querySelectorAll(s)).filter(e => e.offsetParent && e.scrollWidth > e.clientWidth + 1).map(e => e.textContent)""", sel)
        if over:
            problems.append(f"Italian labels cut off at 360 px: {over}")
    page.screenshot(path=SHOTS / f"i18n_{engine}_home_it.png", full_page=True)
    open_settings(page)
    expect("#sheetBody h2", "Impostazioni e backup", "Italian settings")
    if not page.locator('#langRow [data-lang="auto"].on').count():
        problems.append("Language should start on Automatica")
    page.screenshot(path=SHOTS / f"i18n_{engine}_settings_it.png", full_page=True)
    with page.expect_navigation():
        page.click('#langRow [data-lang="en"]')
    page.wait_for_selector("#tabbar", state="visible", timeout=10000)
    expect("#tabProgress .tl", "Progress", "English after choosing English")
    if page.evaluate("localStorage.getItem('sollevoLang')") != "en":
        problems.append("the language choice should be saved")
    if page.evaluate("Store.get('lang')") != "en":
        problems.append("the language choice should be in the Store (backups)")
    open_settings(page)
    with page.expect_navigation():
        page.click('#langRow [data-lang="auto"]')
    page.wait_for_selector("#tabbar", state="visible", timeout=10000)
    expect("#tabProgress .tl", "Progressi", "back to the phone's language on Automatica")
    ctx.close()

    # the live workout in Italian: labels, the coach line, rating a set, the rest screen; decimal commas
    ctx = browser.new_context(**dev, service_workers="allow", locale="it-IT")
    page = ctx.new_page()
    page.on("pageerror", lambda e: problems.append(f"i18n workout pageerror: {e}"))
    page.on("console", lambda m: problems.append(f"i18n workout console: {m.text}") if m.text.startswith("i18n ") else None)
    page.goto(url)
    page.wait_for_selector("#onSave", state="visible", timeout=15000)
    page.fill('.cxw[data-ex="Bench Press (Barbell)"]', "62.5")
    tap(page, "#onSave")
    page.wait_for_function("document.getElementById('lvNum').textContent.trim() !== '–'", timeout=10000)
    page.wait_for_timeout(1500); tap(page, "#lvup")
    tap(page, "#goSug"); page.wait_for_selector("#work.on", timeout=10000); page.wait_for_timeout(400)
    expect("#logBtn", "Registra serie", "Italian log button")
    w0 = page.inner_text("#wVal").strip()
    page.evaluate("draft.w += 0.5; showDraft()"); page.wait_for_timeout(200)   # +0.5 kg: the shown number gets a decimal comma
    if "," not in page.inner_text("#wVal") or "." in page.inner_text("#wVal"):
        problems.append(f"Italian weights should use a decimal comma: {w0!r} -> {page.inner_text('#wVal')!r}")
    if "obiettivo" not in page.inner_text("#exSets"):
        problems.append("the current set should read 'obiettivo'")
    if page.evaluate("howToUrlFor('Bench Press (Barbell)')").split("search_query=")[1] != "Panca%20piana%20tecnica":
        problems.append("the Italian how-to search should be the Italian name + tecnica: " + page.evaluate("howToUrlFor('Bench Press (Barbell)')"))
    page.screenshot(path=SHOTS / f"i18n_{engine}_work_it.png", full_page=True)
    page.click("#logBtn"); page.wait_for_selector("#rest.on", timeout=5000); page.wait_for_timeout(300)
    if not page.inner_text("#restRate").strip().startswith("Quanto è stata dura"):
        problems.append(f"the rate question should be Italian: {page.inner_text('#restRate')[:60]!r}")
    page.click('#restRate [data-v="5"]'); page.wait_for_timeout(400)
    page.screenshot(path=SHOTS / f"i18n_{engine}_rest_it.png")
    missed = page.evaluate("I18n.missed()")
    if missed:
        problems.append(f"coach text with no Italian template: {missed}")
    # Progress in Italian: the cards and one exercise sheet
    tap(page, "#restSkip"); page.wait_for_timeout(300)
    page.evaluate("Progress.open()"); page.wait_for_selector("#prog.on .pgcard", timeout=10000); page.wait_for_timeout(800)
    body = page.inner_text("#prog")
    for want in ("Allenamento per settimana", "Muscoli allenati", "Record personali", "Esercizi"):
        if want not in body:
            problems.append(f"Progress should read {want!r} in Italian")
    page.screenshot(path=SHOTS / f"i18n_{engine}_progress_it.png", full_page=True)
    page.evaluate("Progress.exercise('Bench Press (Barbell)')"); page.wait_for_selector("#exChart", timeout=8000); page.wait_for_timeout(600)
    if "Panca piana (bilanciere)" not in page.inner_text("#sheet"):
        problems.append("the exercise sheet should show the Italian exercise name")
    page.screenshot(path=SHOTS / f"i18n_{engine}_exercise_it.png", full_page=True)
    page.evaluate("closeSheet(); Wrap.open()"); page.wait_for_selector("#wrap.on", timeout=8000); page.wait_for_timeout(1200)
    lab, en_lab = page.evaluate("[document.getElementById('wrLabel').textContent, GymCore.wrap({kind: 'week', offset: 0, sessions: []}).label]")
    if not lab or lab == en_lab:
        problems.append(f"the wrap-up period should be formatted in Italian: {lab!r} (engine: {en_lab!r})")
    page.screenshot(path=SHOTS / f"i18n_{engine}_wrap_it.png", full_page=True)
    page.evaluate("helpSheet()"); page.wait_for_selector("#sheet.on .helpTopic", timeout=5000); page.wait_for_timeout(400)
    if "Come si usa l’app" not in page.inner_text("#sheet") or "Per iniziare" not in page.inner_text("#sheet"):
        problems.append("the Help sheet should be in Italian")
    page.screenshot(path=SHOTS / f"i18n_{engine}_help_it.png", full_page=True)
    browser.close()
    print(f"  {engine}: i18n ok" if not problems else f"  {engine}: i18n problems {len(problems)}")
    return problems


def run_routine_share(pw, engine: str, device: str, url: str) -> list[str]:
    """Routine sharing (phase 2): a routine from the Home preview gives #r=<compressed routine>; a second phone
    opens the link, sees the routine, adds it to its own routines; importing again makes "Name (2)"."""
    problems: list[str] = []
    browser = getattr(pw, engine).launch()
    init = "Object.defineProperty(navigator, 'share', {value: undefined, configurable: true});" \
           "Object.defineProperty(navigator, 'clipboard', {value: {writeText: function (t) { window.__copied = t; return Promise.resolve(); }}, configurable: true});"
    ctx = browser.new_context(**pw.devices[device], service_workers="allow", locale="en-GB")
    ctx.add_init_script(init)
    page = ctx.new_page()
    page.on("pageerror", lambda e: problems.append(f"share pageerror: {e}"))
    page.goto(url)
    page.wait_for_selector("#onSave", state="visible", timeout=15000)
    page.fill('.cxw[data-ex="Bench Press (Barbell)"]', "60")
    tap(page, "#onSave")
    page.wait_for_function("document.getElementById('lvNum').textContent.trim() !== '–'", timeout=10000)
    page.wait_for_timeout(1500); tap(page, "#lvup")
    page.wait_for_timeout(300)
    # make a routine to share, with a superset pair and two exercises
    page.wait_for_timeout(300)
    if page.get_attribute("#fRoutines", "aria-expanded") != "true":
        page.locator("#fRoutines").scroll_into_view_if_needed(); page.click("#fRoutines"); page.wait_for_timeout(450)
    tap(page, "#newRoutine"); page.wait_for_selector("#eName", state="visible", timeout=5000)
    page.fill("#eName", "Share Me")
    for q in ("Lateral Raise", "Triceps"):
        page.fill("#eSearch", q); page.wait_for_selector("#ePick .it", timeout=5000); page.locator("#ePick .it").first.click(); page.wait_for_timeout(200)
    page.locator("#eList .sslink").first.click(); page.wait_for_timeout(150)   # pair them as Superset A
    page.click("#eSave"); page.wait_for_function("!document.getElementById('sheet').classList.contains('on')", timeout=8000)
    page.wait_for_function("Array.from(document.querySelectorAll('#routines .rcard')).some(function (b) { return b.textContent.indexOf('Share Me') >= 0; })", timeout=8000)
    page.locator("#routines .rcard", has_text="Share Me").first.click()
    page.wait_for_selector("#pShare", state="visible", timeout=5000)
    page.click("#pShare")
    page.wait_for_function("typeof window.__copied === 'string' && window.__copied.indexOf('#r=') > 0", timeout=8000)
    link = page.evaluate("window.__copied")
    if not link.startswith("https://teo2301.github.io/gym-companion/#r="):
        problems.append(f"share link should be the public app with #r=: {link[:80]!r}")
    tok = link.split("#r=", 1)[1] if "#r=" in link else ""
    dec = page.evaluate("RoutineShare.decode(%r).then(function (r) { return r.ok ? {name: r.routine.name, ex: r.routine.exercises.length, ss: r.routine.exercises[1].ss} : null; })" % tok)
    if dec != {"name": "Share Me", "ex": 2, "ss": "A"}:
        problems.append(f"the link should carry the routine name, its 2 exercises and the superset letter: {dec!r}")
    page.screenshot(path=SHOTS / f"{engine}-routine-share.png")
    ctx.close()

    # the receiver: an onboarded phone opens the link
    ctx = browser.new_context(**pw.devices[device], service_workers="allow", locale="en-GB")
    page = ctx.new_page()
    page.on("pageerror", lambda e: problems.append(f"share recv pageerror: {e}"))
    page.goto(url)
    page.wait_for_selector("#onSave", state="visible", timeout=15000)
    page.fill('.cxw[data-ex="Bench Press (Barbell)"]', "50")
    tap(page, "#onSave")
    page.wait_for_function("document.getElementById('lvNum').textContent.trim() !== '–'", timeout=10000)
    page.wait_for_timeout(1500); tap(page, "#lvup"); page.wait_for_timeout(500)
    page.goto(url + "#r=" + tok)
    page.wait_for_selector("#riAdd", state="visible", timeout=10000)
    sheet = page.inner_text("#sheet")
    if "Routine received" not in sheet or "Share Me" not in sheet or "Lateral Raise (Cable)" not in sheet:
        problems.append(f"the received-routine sheet should show the routine and exercise names: {sheet[:160]!r}")
    if "#r=" in page.url:
        problems.append("the routine token should be taken out of the address once shown")
    page.screenshot(path=SHOTS / f"{engine}-routine-received.png")
    page.click("#riAdd")
    page.wait_for_function("!document.getElementById('sheet').classList.contains('on')", timeout=8000)
    got = page.evaluate("Store.get('routines').then(function (c) { return {n: Object.keys((c && c.templates) || {}), ex: ((c && c.templates) || {})['Share Me']}; })")
    if "Share Me" not in got["n"] or not got["ex"] or len(got["ex"]) != 2:
        problems.append(f"the routine should be added to my routines: {got!r}")
    # a second time: the name is taken, so it becomes "Share Me (2)"
    page.goto(url + "#r=" + tok)
    page.wait_for_selector("#riAdd", state="visible", timeout=10000)
    page.click("#riAdd")
    page.wait_for_function("!document.getElementById('sheet').classList.contains('on')", timeout=8000)
    names = page.evaluate("Store.get('routines').then(function (c) { return Object.keys((c && c.templates) || {}); })")
    if "Share Me (2)" not in names:
        problems.append(f"a name already in use should become 'Share Me (2)': {names!r}")
    browser.close()
    print(f"  {engine}: routine share ok" if not problems else f"  {engine}: routine share problems {len(problems)}")
    return problems


def run_howto(pw, engine: str, device: str, url: str) -> list[str]:
    """Exercise how-to links: the live exercise card has a How to button (▶ How to) that opens a YouTube search
    with the exercise's curated phrase, and the exercise's History sheet offers the same link."""
    problems: list[str] = []
    browser = getattr(pw, engine).launch()
    ctx = browser.new_context(**pw.devices[device], service_workers="allow", locale="en-GB")
    page = ctx.new_page()
    page.on("pageerror", lambda e: problems.append(f"howto pageerror: {e}"))
    page.goto(url)
    page.wait_for_selector("#onSave", state="visible", timeout=15000)
    page.fill('.cxw[data-ex="Bench Press (Barbell)"]', "60")
    tap(page, "#onSave")
    page.wait_for_function("document.getElementById('lvNum').textContent.trim() !== '–'", timeout=10000)
    page.wait_for_timeout(1500); tap(page, "#lvup")
    tap(page, "#goSug"); page.wait_for_selector("#work.on", timeout=10000); page.wait_for_timeout(400)
    if not page.locator("#tHow").is_visible() or "How to" not in page.inner_text("#tHow"):
        problems.append("the live exercise card should offer a ▶ How to button")
    with ctx.expect_page(timeout=6000) as pop:
        page.click("#tHow")
    pp = pop.value
    pp.wait_for_load_state("domcontentloaded", timeout=8000)
    if "youtube.com/results" not in pp.url or "search_query=barbell%20bench%20press%20technique" not in pp.url and "search_query=barbell+bench+press+technique" not in pp.url:
        problems.append(f"the how-to link should open a YouTube search for the curated phrase: {pp.url!r}")
    pp.close()
    tap(page, "#tHist"); page.wait_for_selector("#sheetBody .hhow", timeout=8000)
    href = page.evaluate("document.querySelector('#sheetBody .hhow').getAttribute('data-how')")
    if "youtube.com/results?search_query=barbell%20bench%20press%20technique" not in href:
        problems.append(f"the history sheet should carry the same how-to link: {href!r}")
    page.evaluate("closeSheet()")
    browser.close()
    print(f"  {engine}: howto ok" if not problems else f"  {engine}: howto problems {len(problems)}")
    return problems


def run_programs(pw, engine: str, device: str, url: str) -> list[str]:
    """Multi-week programs: Programs button in the Home routines row -> built-in detail -> start week 1 day 1 ->
    the live workout's first exercise target matches GymCore.programTarget and programRun advances ->
    copy the built-in to the editor, rename, change weeks/sets, save and verify the stored user program."""
    problems: list[str] = []
    browser = getattr(pw, engine).launch()
    ctx = browser.new_context(**pw.devices[device], service_workers="allow", locale="en-GB")
    page = ctx.new_page()
    page.on("pageerror", lambda e: problems.append(f"programs pageerror: {e}"))
    page.goto(url)
    page.wait_for_selector("#onSave", state="visible", timeout=15000)
    page.fill('.cxw[data-ex="Bench Press (Barbell)"]', "80")
    page.fill('.cxw[data-ex="Squat (Barbell)"]', "100")
    page.fill('.cxw[data-ex="Deadlift (Barbell)"]', "120")
    tap(page, "#onSave")
    page.wait_for_function("document.getElementById('lvNum').textContent.trim() !== '–'", timeout=10000)
    page.wait_for_timeout(1500); tap(page, "#lvup")
    page.wait_for_timeout(400)

    if not page.locator("#programsBtn").is_visible() or "Programs" not in page.inner_text("#programsBtn"):
        problems.append("the Home routines row should show a Programs button")
        browser.close()
        return problems
    tap(page, "#programsBtn")
    page.wait_for_selector("#sheet.on", timeout=5000)
    page.wait_for_selector('#sheetBody [data-open="b_strength"]', state="visible", timeout=5000)
    if "Built-in programs" not in page.inner_text("#sheetBody"):
        problems.append("Programs sheet should list Built-in programs")
    page.click('#sheetBody [data-open="b_strength"]')
    page.wait_for_selector("#prgStart0", state="visible", timeout=5000)
    expected = page.evaluate("""() => {
      var p = Programs.library().filter(function (x) { return x.id === 'b_strength'; })[0];
      var ex = p.days[0].exercises[0];
      var e = (plan.exercises || []).filter(function (x) { return x.name === ex.name; })[0];
      var e1 = e && e.best ? Number(e.best.e1rm) || 0 : 0;
      var t = GymCore.programTarget(ex, 1, p, {e1rm: e1});
      return {name: ex.name, w: t[0].w, r: t[0].r, n: t.length};
    }""")
    tap(page, "#prgStart0")
    page.wait_for_selector("#work.on", timeout=10000)
    page.wait_for_timeout(500)
    live_first = page.evaluate("""() => {
      var e = live && live.exercises && live.exercises[0];
      if (!e || !e.target || !e.target[0]) return null;
      return {name: e.name, w: e.target[0].w, r: e.target[0].r, n: e.target.length};
    }""")
    if live_first != expected:
        problems.append(f"started program workout target {live_first!r} != GymCore.programTarget {expected!r}")
    run = page.evaluate("Store.get('programRun')")
    if run != {"pid": "b_strength", "week": 1, "day": 1}:
        problems.append(f"programRun should advance to week 1 day 2: {run!r}")

    # copy a built-in to the editor, rename + change weeks/sets, save, verify stored
    page.evaluate("Programs.open()")
    page.wait_for_selector('#sheetBody [data-open="b_strength"]', state="visible", timeout=5000)
    page.click('#sheetBody [data-open="b_strength"]')
    page.wait_for_selector("#prgCopy", state="visible", timeout=5000)
    page.click("#prgCopy")
    page.wait_for_selector("#prgName", state="visible", timeout=5000)
    page.fill("#prgName", "My Test Program")
    page.fill("#prgWeeks", "6")
    first_sets = page.locator('#prgDays [data-f="sets"]').first
    first_sets.fill("4")
    tap(page, "#prgSave")
    page.wait_for_selector("#prgEdit", state="visible", timeout=5000)
    saved = page.evaluate("""() => Store.get('programs').then(function (list) {
      var p = (list || []).filter(function (x) { return x.name === 'My Test Program'; })[0];
      return p ? {id: p.id, name: p.name, weeks: p.weeks, sets: p.days[0].exercises[0].sets} : null;
    })""")
    if not saved or not str(saved.get("id", "")).startswith("u_") or saved["name"] != "My Test Program" \
            or saved["weeks"] != 6 or saved["sets"] != 4:
        problems.append(f"the copied program should be stored renamed with weeks 6 and 4 sets: {saved!r}")
    browser.close()
    print(f"  {engine}: programs ok" if not problems else f"  {engine}: programs problems {len(problems)}")
    return problems


def main() -> int:
    SHOTS.mkdir(exist_ok=True)
    body_photo()
    srv, url = serve()
    failed = []
    with sync_playwright() as pw:
        only = os.environ.get("E2E_ENGINES")   # e.g. E2E_ENGINES=chromium when WebKit's system libs are missing
        for engine, device in (("webkit", "iPhone 15"), ("chromium", "Pixel 7")):
            if only and engine not in only.split(","):
                print(f"  {engine}: SKIPPED (E2E_ENGINES={only})"); continue
            try:
                problems = run(pw, engine, device, url)
                problems += run_units(pw, engine, device, url)
                problems += run_autosave(pw, engine, device, url)
                problems += run_addset(pw, engine, device, url)
                problems += run_notes(pw, engine, device, url)
                problems += run_swap(pw, engine, device, url)
                problems += run_import(pw, engine, device, url)
                problems += run_i18n(pw, engine, device, url)
                problems += run_routine_share(pw, engine, device, url)
                problems += run_howto(pw, engine, device, url)
                problems += run_programs(pw, engine, device, url)
            except Exception as e:  # a timeout means a step never happened
                where = next((f"line {fr.lineno}: " for fr in reversed(traceback.extract_tb(e.__traceback__)) if fr.filename == __file__), "")
                problems = [where + f"{type(e).__name__}: " + " | ".join(l.strip() for l in str(e).splitlines()[:12])]
            for p in problems:
                print(f"  {engine}: {p}")
            failed += problems
    srv.shutdown()
    print("E2E OK" if not failed else f"E2E FAILED ({len(failed)})")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
