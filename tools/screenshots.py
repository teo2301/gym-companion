"""README screenshots of the web app with made-up demo data (no real workouts).

Usage: python3 tools/screenshots.py          (needs Playwright + Chromium)
       Headless Chromium draws emoji icons as boxes without an emoji font: install Noto Color Emoji, or
       point FONTCONFIG_FILE at a fonts.conf that adds a folder holding it.
Writes branding/screenshots/*.png. Serves docs/ on localhost, onboards a demo lifter "Sam", adds twelve
weeks of synthetic push/pull/legs workouts through the app's own Store.addWorkout, then captures the
home screen, a live set, the progress charts and the calendar on a Pixel 7-sized screen.
"""
import datetime as dt
import functools
import http.server
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "branding" / "screenshots"

# name -> (start kg, kg added per week, reps); every lift gets three working sets
PLAN = {
    "Push": {"Bench Press (Barbell)": (60, 1.25, 8), "Overhead Press (Barbell)": (35, 0.5, 8),
             "Incline Bench Press (Dumbbell)": (20, 0.5, 10)},
    "Pull": {"Deadlift (Barbell)": (100, 2.5, 5), "Bent Over Row (Barbell)": (50, 1, 8),
             "Lat Pulldown (Cable)": (45, 1, 10), "Bicep Curl (Dumbbell)": (10, 0.25, 12)},
    "Legs": {"Squat (Barbell)": (80, 2, 6), "Romanian Deadlift (Barbell)": (70, 1.5, 8),
             "Leg Press (Machine)": (120, 3, 10)},
}
DAYS = {0: "Push", 2: "Pull", 4: "Legs"}   # Mon / Wed / Fri


def demo_workouts(weeks=12):
    today = dt.date.today()
    monday = today - dt.timedelta(days=today.weekday()) - dt.timedelta(weeks=weeks - 1)   # up to this week
    out = []
    for w in range(weeks):
        for off, title in DAYS.items():
            day = monday + dt.timedelta(weeks=w, days=off)
            if day >= today or (w % 5 == 3 and off == 4):     # one missed Friday every few weeks looks real
                continue
            exercises = []
            for name, (kg, step, reps) in PLAN[title].items():
                load = round((kg + step * w) * 2) / 2
                exercises.append({"name": name, "sets": [{"w": load, "r": reps}, {"w": load, "r": reps},
                                                         {"w": load, "r": max(1, reps - (w % 3 == 2))}]})
            out.append({"date": day.isoformat(), "time": "18:30", "minutes": 55 + (w % 3) * 5,
                        "title": title, "exercises": exercises})
    return out


def serve():
    handler = functools.partial(type("Quiet", (http.server.SimpleHTTPRequestHandler,),
                                     {"log_message": lambda *a: None}), directory=str(ROOT / "docs"))
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, "http://127.0.0.1:%d/" % srv.server_address[1]


def scroll_to(page, sel, gap=75):
    """Put [sel] just under the sticky Charts/Goals/Body bar."""
    page.evaluate("""([sel, gap]) => {
      const el = document.querySelector(sel);
      el.scrollIntoView({block: 'start'});
      let sc = el.parentElement;   // the tab views scroll inside their own container, not the window
      while (sc && !(sc.scrollHeight > sc.clientHeight && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
      (sc || document.scrollingElement).scrollTop -= gap; }""", [sel, gap])
    page.wait_for_timeout(500)


def quiet(page):
    """Wait out the toast (e.g. "9 new achievements") so it doesn't cover the header."""
    page.wait_for_function("!(document.getElementById('toast') || {}).textContent || "
                           "!document.getElementById('toast').classList.contains('on')", timeout=15000)
    page.wait_for_timeout(600)


def dismiss(page):
    for sel in ("#lvup.on", "#rest.on"):
        if page.locator(sel).count():
            page.click("#restSkip" if sel == "#rest.on" else "#lvup"); page.wait_for_timeout(400)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    srv, url = serve()
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        ctx = browser.new_context(**pw.devices["Pixel 7"], service_workers="block", locale="en-GB")
        page = ctx.new_page()
        page.goto(url)
        page.wait_for_selector("#onSave", state="visible", timeout=15000)
        page.click('#toneRow [data-tone="brown"]')
        page.fill("#onBw", "78")
        page.fill('.cxw[data-ex="Bench Press (Barbell)"]', "70")
        page.fill('.cxw[data-ex="Squat (Barbell)"]', "95")
        page.fill('.cxw[data-ex="Deadlift (Barbell)"]', "125")
        page.click("#onSave")
        page.wait_for_function("document.getElementById('lvNum').textContent.trim() !== '–'", timeout=10000)
        page.wait_for_timeout(800); dismiss(page)
        if page.locator("#npIn").count():
            page.fill("#npIn", "Sam"); page.click("#npOk")

        for w in demo_workouts():
            res = page.evaluate("o => Store.addWorkout(o)", w)
            if not res or not res.get("ok"):
                raise SystemExit("addWorkout failed for %s: %r" % (w["date"], res))
        page.reload()
        page.wait_for_function("document.getElementById('lvNum').textContent.trim() !== '–'", timeout=10000)
        page.wait_for_timeout(1200); dismiss(page); quiet(page)
        page.evaluate("window.scrollTo(0, 0)"); page.wait_for_timeout(300)
        page.screenshot(path=OUT / "home.png")

        page.click("#tabProgress"); page.wait_for_timeout(1200)
        quiet(page); page.evaluate("window.scrollTo(0, 0)"); page.wait_for_timeout(400)   # the overview
        page.screenshot(path=OUT / "progress.png")
        page.wait_for_selector("#meCal .gcd[data-d]", timeout=10000)   # the training calendar (Progress -> Charts)
        scroll_to(page, "#meCal", gap=-45)
        page.screenshot(path=OUT / "calendar.png")

        page.click("#tabHome"); page.wait_for_timeout(600)
        page.locator("#goSug").scroll_into_view_if_needed(); page.click("#goSug")
        page.wait_for_selector("#work.on", timeout=10000); page.wait_for_timeout(800)
        page.screenshot(path=OUT / "workout.png")
        browser.close()
    srv.shutdown()
    print("wrote", ", ".join(sorted(p.name for p in OUT.glob("*.png"))))


if __name__ == "__main__":
    main()
