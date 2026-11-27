"use strict";

// Language switching for the write-up.
//
// Both languages are already in the page; this only decides which one is
// visible. The choice is stored under the same key the rest of the site uses,
// so picking Swedish here means the encoder and the scanner are Swedish too.

const SPRAK = ["en", "sv"];
// The button shows the language you would switch TO, which is the convention
// everyone already reads correctly — a button labelled "English" gives you
// English, it does not tell you that you are in it.
const NAMN = { en: "English", sv: "Svenska" };

const knapp = document.getElementById("sprakknapp");
const delar = [...document.querySelectorAll("[lang]")].filter(
  (el) => SPRAK.includes(el.getAttribute("lang")) && el !== document.documentElement);

function valt() {
  const sparat = localStorage.getItem("hzqr-lang");
  if (SPRAK.includes(sparat)) return sparat;
  return (navigator.language || "en").startsWith("sv") ? "sv" : "en";
}

/**
 * Which heading is at the top of the screen right now, counted among the
 * visible language's headings. Both documents carry the same headings in the
 * same order, so the index is enough to find the counterpart — switching
 * language keeps you at the section you were reading instead of throwing you
 * back to the top of a long page.
 */
function synligRubrik(sprak) {
  const rubriker = [...document.querySelectorAll(`.sprak[lang="${sprak}"] h2, .sprak[lang="${sprak}"] h3`)];
  for (let i = rubriker.length - 1; i >= 0; i--)
    if (rubriker[i].getBoundingClientRect().top <= 80) return i;
  return -1;
}

function visa(sprak, behallPlats) {
  const forra = SPRAK.find((s) => s !== sprak);
  const index = behallPlats ? synligRubrik(forra) : -1;

  for (const el of delar) el.hidden = el.getAttribute("lang") !== sprak;
  document.documentElement.lang = sprak;
  knapp.textContent = NAMN[forra];
  // The button's own label is in the other language, so say what it does in
  // that language too rather than leaving it to guesswork.
  knapp.setAttribute("aria-label",
    forra === "sv" ? "Byt till svenska" : "Switch to English");
  knapp.lang = forra;

  if (index >= 0) {
    const mal = document.querySelectorAll(`.sprak[lang="${sprak}"] h2, .sprak[lang="${sprak}"] h3`)[index];
    if (mal) mal.scrollIntoView({ block: "start" });
  }
}

knapp.addEventListener("click", () => {
  const nytt = document.documentElement.lang === "sv" ? "en" : "sv";
  localStorage.setItem("hzqr-lang", nytt);
  visa(nytt, true);
});

visa(valt(), false);
