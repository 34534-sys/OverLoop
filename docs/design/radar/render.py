"""Render the radar design mockups (src/*.html) to PNG at 2x.

    python3 docs/design/radar/render.py            # all screens
    python3 docs/design/radar/render.py 01-home    # one screen
"""

import pathlib
import sys

from playwright.sync_api import sync_playwright

HERE = pathlib.Path(__file__).resolve().parent
SRC = HERE / "src"


def main(names):
    pages = sorted(SRC.glob("*.html"))
    if names:
        pages = [p for p in pages if p.stem in names]
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for p in pages:
            page = browser.new_page(viewport={"width": 1600, "height": 900}, device_scale_factor=2)
            page.goto(p.as_uri())
            page.evaluate("document.fonts.ready")
            page.wait_for_timeout(300)
            box = page.evaluate("() => { const b = document.body.getBoundingClientRect(); return [b.width, document.documentElement.scrollHeight]; }")
            page.set_viewport_size({"width": int(box[0]), "height": int(box[1])})
            out = HERE / f"{p.stem}.png"
            page.screenshot(path=str(out), full_page=True)
            print(out.relative_to(HERE.parents[2]))
            page.close()
        browser.close()


if __name__ == "__main__":
    main(sys.argv[1:])
