#!/usr/bin/env python3
"""Render the paper to a print-oriented HTML page, for PDF via headless Chrome.

Deliberately small: the paper uses headings, paragraphs, lists, tables, rules,
fenced code and inline code/bold/links, and nothing else. Anything further
should be added here on purpose rather than discovered in the output.

    python3 scripts/paper-to-html.py paper/hzqr-paper.md paper/hzqr-paper.html
"""
import html, re, sys

src, dst = sys.argv[1], sys.argv[2]
lines = open(src, encoding="utf-8").read().split("\n")

def inline(s):
    s = html.escape(s)
    holes = []
    s = re.sub(r"`([^`]+)`", lambda m: f"\x00{len(holes)-0}\x00" if holes.append(f"<code>{m.group(1)}</code>") else f"\x00{len(holes)-1}\x00", s)
    s = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", s)
    s = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", r'<a href="\2">\1</a>', s)
    s = re.sub(r"(^|[\s(])\*([^*]+)\*(?=[^\w]|$)", r"\1<em>\2</em>", s)
    s = re.sub(r"&lt;sup&gt;(.*?)&lt;/sup&gt;", r"<sup>\1</sup>", s)
    return re.sub(r"\x00(\d+)\x00", lambda m: holes[int(m.group(1))], s)

out, i, in_code = [], 0, False
while i < len(lines):
    ln = lines[i]
    if ln.startswith("```"):
        in_code = not in_code
        out.append("<pre><code>" if in_code else "</code></pre>"); i += 1; continue
    if in_code:
        out.append(html.escape(ln)); i += 1; continue
    if re.match(r"^---+\s*$", ln):
        out.append("<hr>"); i += 1; continue
    m = re.match(r"^(#{1,6})\s+(.*)$", ln)
    if m:
        h = len(m.group(1)); out.append(f"<h{h}>{inline(m.group(2))}</h{h}>"); i += 1; continue
    if ln.lstrip().startswith("|") and i + 1 < len(lines) and re.match(r"^\s*\|[\s:|-]+\|\s*$", lines[i+1]):
        def cells(r): return [c.strip() for c in r.strip().strip("|").split("|")]
        align = ["right" if a.strip().endswith(":") and not a.strip().startswith(":") else
                 "center" if a.strip().startswith(":") and a.strip().endswith(":") else "left"
                 for a in cells(lines[i+1])]
        out.append('<div class="scroll"><table><thead><tr>' +
                   "".join(f'<th style="text-align:{align[j] if j < len(align) else "left"}">{inline(c)}</th>'
                           for j, c in enumerate(cells(ln))) + "</tr></thead><tbody>")
        i += 2
        while i < len(lines) and lines[i].lstrip().startswith("|"):
            out.append("<tr>" + "".join(
                f'<td style="text-align:{align[j] if j < len(align) else "left"}">{inline(c)}</td>'
                for j, c in enumerate(cells(lines[i]))) + "</tr>")
            i += 1
        out.append("</tbody></table></div>"); continue
    m = re.match(r"^(\s*)([-*]|\d+\.)\s+(.*)$", ln)
    if m:
        tag = "ol" if m.group(2)[0].isdigit() else "ul"
        out.append(f"<{tag}>")
        while i < len(lines):
            mm = re.match(r"^(\s*)([-*]|\d+\.)\s+(.*)$", lines[i])
            if not mm: break
            body = [mm.group(3)]; i += 1
            while i < len(lines) and lines[i].startswith("   ") and lines[i].strip() and not re.match(r"^\s*([-*]|\d+\.)\s", lines[i]):
                body.append(lines[i].strip()); i += 1
            out.append(f"<li>{inline(' '.join(body))}</li>")
        out.append(f"</{tag}>"); continue
    if not ln.strip(): i += 1; continue
    para = [ln]; i += 1
    while i < len(lines) and lines[i].strip() and not re.match(r"^(#{1,6}\s|```|---+\s*$|\s*([-*]|\d+\.)\s|\s*\|)", lines[i]):
        para.append(lines[i]); i += 1
    out.append(f"<p>{inline(' '.join(para))}</p>")

CSS = """
@page { size: A4; margin: 20mm 18mm 18mm; }
:root{ --blue:#1557d0; --ink:#111318; --body:#23262d; --muted:#5d6472; --line:#d8dce3; --panel:#f6f7f9; }
*{box-sizing:border-box}
body{ background:#fff; color:var(--body); margin:0 auto; max-width:17cm;
  font:10.5pt/1.55 "Charter","Georgia","Times New Roman",serif; }
h1{ font-size:19pt; line-height:1.2; color:var(--ink); margin:0 0 .3em; letter-spacing:-.01em;
  font-family:ui-sans-serif,system-ui,"Segoe UI",Helvetica,sans-serif; font-weight:700 }
h2{ font-size:13pt; color:var(--ink); margin:1.9em 0 .5em; padding-bottom:.25em;
  border-bottom:1px solid var(--line); font-family:ui-sans-serif,system-ui,sans-serif;
  break-after:avoid }
h3{ font-size:11pt; color:var(--ink); margin:1.4em 0 .35em;
  font-family:ui-sans-serif,system-ui,sans-serif; break-after:avoid }
p{ margin:.55em 0; text-align:justify; hyphens:auto }
strong{ color:var(--ink) }
a{ color:var(--blue); text-decoration:none }
hr{ border:0; border-top:1px solid var(--line); margin:1.6em 0 }
ul,ol{ padding-left:1.3em; margin:.5em 0 }
li{ margin:.22em 0 }
code{ font:9pt ui-monospace,SFMono-Regular,Menlo,monospace; background:var(--panel);
  border:1px solid var(--line); border-radius:3px; padding:.04em .3em }
pre{ background:var(--panel); border:1px solid var(--line); border-radius:5px;
  padding:.7em .9em; overflow-x:auto; break-inside:avoid }
pre code{ background:none; border:0; padding:0; font-size:8.6pt }
.scroll{ overflow-x:auto; break-inside:avoid; margin:1em 0 }
table{ border-collapse:collapse; width:100%; font-size:9.3pt;
  font-family:ui-sans-serif,system-ui,sans-serif }
th,td{ padding:.33em .55em; border-bottom:1px solid var(--line) }
thead th{ color:var(--muted); font-size:8.2pt; font-weight:600; text-transform:uppercase;
  letter-spacing:.04em; border-bottom:1.3px solid #a9b0bd }
sup{ font-size:.75em }
"""
open(dst, "w", encoding="utf-8").write(
    "<!doctype html><html lang=en><head><meta charset=utf-8>"
    "<title>hZqr — dictionary-selected compression for single-symbol QR codes</title>"
    f"<style>{CSS}</style></head><body>\n" + "\n".join(out) + "\n</body></html>")
print(f"wrote {dst}")
