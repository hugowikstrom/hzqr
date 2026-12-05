// /admin/log: one day of the site's log, filtered in the browser.
// The server answers 404 to anyone whose browser is not an admin's.
"use strict";

const $ = (id) => document.getElementById(id);
const VISA_MAX = 500;            // rows drawn; the counts cover everything
let data = null, visade = [];

function el(tag, attrs = {}, ...barn) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") n.className = v; else n.setAttribute(k, v);
  }
  for (const b of barn) n.append(b);
  return n;
}

// What kind of line it is, in the filter's words.
function sort(r) {
  if (r.kind === "client") return r.event === "js-error" ? "jserror" : "scan";
  if (r.op === "decode" || /^\/api\/keys\/[^/]+\/unlock$/.test(r.path)) return "decode";
  if (r.op === "encode") return "encode";
  if (r.path.startsWith("/api/") || r.path.startsWith("/i/")) return "api";
  return "pages";
}
// A scan that found nothing answered 204 like any other report, so the
// event decides, not the status.
// Nor is "this code needs its password" a failure: it is the question the
// reader is supposed to be asked.
const misslyckad = (r) => r.kind === "client"
  ? r.event !== "scan-hit"
  : r.status >= 400 && !(r.status === 401 && r.flags?.includes("needsCode"));

function vad(r) {
  if (r.kind === "client") return `${r.event}${r.source ? " · " + r.source : ""}`;
  if (r.op) return r.op;
  return `${r.method} ${r.path}`;
}

function detaljer(r) {
  const d = [];
  const med = (k, etikett = k, enhet = "") => { if (r[k] != null && r[k] !== "") d.push(`${etikett} ${r[k]}${enhet}`); };
  if (r.kind === "client") {
    if (r.width) d.push(`${r.width}×${r.height}`);
    med("fileBytes", "file", " B"); med("fileType", "type"); med("variant"); med("attempts");
    med("chars"); med("prefix", "header"); med("where");
    if (r.detector != null) d.push(r.detector ? "native detector" : "jsQR");
    med("page");
  } else {
    med("format"); med("type"); med("codec"); med("profile"); med("suite"); med("mode");
    med("ecc"); med("originalBytes", "in", " B"); med("compressedBytes", "packed", " B");
    med("chars"); med("qrVersion", "QR v"); med("contentBytes", "out", " B");
    if (r.withPassword) d.push("with password");
    if (r.flags) d.push(r.flags.join(", "));
  }
  if (r.error) d.push("⚠ " + r.error);
  if (r.message) d.push("⚠ " + r.message);
  return d.join(" · ");
}

const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[s.length >> 1]; };

function rita() {
  if (!data) return;
  $("logg-fel").hidden = data.enabled;
  if (!data.enabled) { $("logg-fel").textContent = t("log.off"); return; }

  const vill = $("logg-sort").value, utfall = $("logg-utfall").value;
  const ord = $("logg-sok").value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  visade = data.lines.filter((r) => {
    const s = sort(r);
    if (vill === "work" ? !["decode", "encode", "scan", "jserror"].includes(s)
        : vill !== "all" && s !== vill) return false;
    if (utfall !== "all" && misslyckad(r) !== (utfall === "fail")) return false;
    if (ord.length) {
      const text = JSON.stringify(r).toLowerCase();
      if (!ord.every((o) => text.includes(o))) return false;
    }
    return true;
  });

  // The figures describe what the filter left, so narrowing the filter is
  // how one asks a question of them.
  const antal = (f) => visade.filter(f).length;
  const dec = visade.filter((r) => sort(r) === "decode"), enc = visade.filter((r) => sort(r) === "encode");
  const skan = visade.filter((r) => sort(r) === "scan");
  const ruta = (tal, text, under = "") => el("div", { class: "logg-tal" },
    el("strong", {}, String(tal)), el("span", {}, text), under ? el("small", {}, under) : "");
  const fel = (xs) => { const n = xs.filter(misslyckad).length; return n ? `${n} ${t("log.stat.failed")}` : ""; };
  const med = median(visade.filter((r) => r.kind !== "client").map((r) => r.ms));
  $("logg-stat").replaceChildren(
    ruta(visade.length, t("log.stat.requests"), fel(visade)),
    ruta(new Set(visade.map((r) => r.who)).size, t("log.stat.visitors")),
    ruta(dec.length, t("log.stat.decodes"), fel(dec)),
    ruta(enc.length, t("log.stat.encodes"), fel(enc)),
    ruta(skan.length, t("log.stat.scans"), fel(skan)),
    ruta(med == null ? "–" : med + " ms", t("log.stat.median")));

  const felrader = new Map();
  for (const r of visade) {
    const f = r.error || r.message || (r.event === "scan-miss" ? "scan-miss" : null);
    if (f) felrader.set(f, (felrader.get(f) ?? 0) + 1);
  }
  const vanliga = [...felrader].sort((a, b) => b[1] - a[1]).slice(0, 8);
  $("logg-vanliga").replaceChildren();
  if (vanliga.length) {
    const lista = el("ul", { class: "logg-fellista" });
    for (const [text, n] of vanliga) lista.append(el("li", {}, el("strong", {}, `${n} × `), text));
    $("logg-vanliga").append(el("h2", {}, t("log.stat.errors")), lista);
  }

  $("logg-antal").textContent = t("log.showing", Math.min(visade.length, VISA_MAX), visade.length)
    + (data.truncated ? " " + t("log.truncated") : "");
  const rader = $("logg-rader");
  rader.replaceChildren();
  if (!visade.length) {
    rader.append(el("tr", {}, el("td", { colspan: "6", class: "not" }, t("log.none"))));
    return;
  }
  for (const r of visade.slice(-VISA_MAX).reverse()) {
    const illa = misslyckad(r);
    const who = el("a", { href: "#", title: r.agent ?? "" }, r.who ?? "");
    who.addEventListener("click", (e) => { e.preventDefault(); $("logg-sok").value = r.who; rita(); });
    rader.append(el("tr", { class: illa ? "logg-illa" : "" },
      el("td", {}, new Date(r.ts).toLocaleTimeString(locale())),
      el("td", {}, vad(r)),
      el("td", { class: illa ? "nej" : "ok" }, r.kind === "client" ? (illa ? "✗" : "✓") : String(r.status)),
      el("td", { class: "logg-detalj" }, detaljer(r)),
      el("td", {}, String(r.ms ?? "")),
      el("td", {}, who, r.agent ? el("small", {}, " " + r.agent) : "")));
  }
}

async function hamta(dag = $("logg-dag").value) {
  const svar = await fetch("/api/admin/log" + (dag ? `?day=${encodeURIComponent(dag)}` : ""));
  if (!svar.ok) { $("logg-fel").textContent = t("adm.failed"); $("logg-fel").hidden = false; return; }
  data = await svar.json();
  const val = $("logg-dag");
  val.replaceChildren(...[...data.days].reverse().map((d) => el("option", { value: d }, d)));
  if (data.day) val.value = data.day;
  rita();
}

for (const id of ["logg-sort", "logg-utfall"]) $(id).addEventListener("change", rita);
$("logg-sok").addEventListener("input", rita);
$("logg-dag").addEventListener("change", () => hamta());
$("logg-uppdatera").addEventListener("click", () => hamta());
let klocka = null;
$("logg-auto").addEventListener("change", () => {
  clearInterval(klocka);
  if ($("logg-auto").checked) klocka = setInterval(() => { if (!document.hidden) hamta(); }, 5000);
});
$("logg-export").addEventListener("click", () => {
  const a = el("a", { download: `hzqr-log-${data?.day ?? "empty"}.jsonl`,
    href: URL.createObjectURL(new Blob([visade.map((r) => JSON.stringify(r)).join("\n") + "\n"],
                                       { type: "application/x-ndjson" })) });
  a.click();
  URL.revokeObjectURL(a.href);
});

document.addEventListener("i18n", rita);
hamta("");
