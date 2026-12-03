#!/usr/bin/env python3
"""Render the manual pages for the site: public/man-<name>.html.

`man` itself does the formatting, so the page on the site is the page a
terminal shows, character for character. Bold and underline are recovered
from the overstrike sequences man emits, which is all the markup a manual
page has.

    python3 scripts/man-to-html.py
"""
import html
import os
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PAGES = ["hzqr", "hzqr-cli", "hzqr-keys", "hzqr-invite"]

HEAD = """<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{name}(1) — hZqr manual</title>
<style>
:root {{ color-scheme: light dark }}
body {{ margin: 0 auto; max-width: 84ch; padding: 20px; font: 15px/1.45 ui-monospace, Menlo, Consolas, monospace }}
nav {{ font-family: system-ui, sans-serif; margin-bottom: 1em }}
nav a {{ margin-right: 1em }}
pre {{ white-space: pre-wrap; word-break: break-word; margin: 0 }}
u {{ text-decoration: none; font-style: italic }}
</style></head><body>
<nav><a href="/about">hZqr</a>{links}</nav>
<pre>"""


def overstrike(text: str) -> str:
    """man's X\\bX is bold and _\\bX is underline; everything else is text."""
    out, i, mode = [], 0, None
    def switch(new):
        nonlocal mode
        if new == mode:
            return
        if mode: out.append(f"</{mode}>")
        if new: out.append(f"<{new}>")
        mode = new
    while i < len(text):
        if i + 2 < len(text) and text[i + 1] == "\b":
            new = "u" if text[i] == "_" and text[i + 2] != "_" else "b"
            switch(new); out.append(html.escape(text[i + 2])); i += 3
        else:
            switch(None); out.append(html.escape(text[i])); i += 1
    switch(None)
    return "".join(out)


for name in PAGES:
    raw = subprocess.run(
        ["man", "-l", str(ROOT / "man" / f"{name}.1")], capture_output=True, text=True,
        check=True, env={**os.environ, "MANWIDTH": "80", "MAN_KEEP_FORMATTING": "1",
                         "LC_ALL": "C.UTF-8", "GROFF_NO_SGR": "1"}).stdout
    body = overstrike(raw)
    # Cross-references to the other pages become links.
    for other in PAGES:
        body = re.sub(rf"<b>{re.escape(other)}</b>\(1\)",
                      f'<a href="/man-{other}.html"><b>{other}</b>(1)</a>', body)
    links = "".join(f'<a href="/man-{p}.html">{p}(1)</a>' for p in PAGES)
    (ROOT / "public" / f"man-{name}.html").write_text(
        HEAD.format(name=name, links=links) + body + "</pre></body></html>\n")
    print(f"  public/man-{name}.html")
