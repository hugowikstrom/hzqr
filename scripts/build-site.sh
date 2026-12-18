#!/bin/sh
# Regenerate every published document from its source.
#
# Two documents live twice: REPORT.md and paper/hzqr-paper.md are the sources,
# and public/ holds a copy whose repository-relative links are rewritten to
# site routes and GitHub URLs. That copying used to be done by hand, which is
# how the site came to carry a claim the experiment it cited did not make.
#
#     sh scripts/build-site.sh
set -e
cd "$(dirname "$0")/.."

GH=https://github.com/hugowikstrom/hzqr/blob/master
GHT=https://github.com/hugowikstrom/hzqr/tree/master

echo "== public/report.md from REPORT.md"
sed -e "s|](paper/hzqr-paper.md)|](/paper)|g" \
    -e "s|](research/)|]($GH/research/)|g" \
    -e "s|](catalog/v2/)|]($GH/catalog/v2/)|g" \
    -e "s|](catalog/)|]($GH/catalog/)|g" \
    -e "s|](python/structure.py)|]($GH/python/structure.py)|g" \
    -e "s|](python/encrypt.py)|]($GH/python/encrypt.py)|g" \
    -e "s|](scripts/test.sh)|]($GH/scripts/test.sh)|g" \
    -e "s|](codecs/FORMAT.md)|]($GH/codecs/FORMAT.md)|g" \
    -e "s|](codecs/)|]($GHT/codecs)|g" \
    REPORT.md > public/report.md

echo "== public/paper.md from paper/hzqr-paper.md"
sed -e "s|under \`research/\`|under [\`research/\`]($GHT/research)|g" \
    paper/hzqr-paper.md > public/paper.md

echo "== HTML"
node scripts/render-md.mjs public/report.md  public/report.html  "hZqr — working report"
node scripts/render-md.mjs public/paper.md   public/paper.html   "hZqr — dictionary-selected compression for QR codes"
node scripts/render-md.mjs public/results.md public/results.html "hZqr — what we measured"
node scripts/render-md.mjs public/invitation.md public/invitation.html "hZqr — what it does, and what it cannot do"
# about carries BOTH languages in one page, one hidden, with a swap button.
# Rendering it without the Swedish source silently deletes half the page.
node scripts/render-md.mjs public/about.md   public/about.html   "hZqr — what it is and what it saves" public/about.sv.md

echo "== the manual pages"
python3 scripts/man-to-html.py

echo "== the invitation as a print page, for the PDF"
python3 scripts/paper-to-html.py public/invitation.md public/invitation-print.html

echo "== the paper as a standalone print page"
python3 scripts/paper-to-html.py paper/hzqr-paper.md paper/hzqr-paper.html

echo
echo "built. The films on /demo are a separate step (headless Chrome + ffmpeg):"
echo "  node scripts/make-films.mjs"
echo "The PDF is a separate step too:"
echo "  chromium --headless --print-to-pdf=paper/hzqr-paper.pdf \\"
echo "           --no-pdf-header-footer paper/hzqr-paper.html"
