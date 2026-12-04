// /admin: the requests for repository access, and what to do with each.
// The server answers 404 to anyone whose browser is not an admin's.
"use strict";

const lista = document.getElementById("admin-lista");
const lage = document.getElementById("admin-lage");
const fel = document.getElementById("admin-fel");
let data = null;

function el(tag, attrs = {}, ...barn) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") n.className = v; else n.setAttribute(k, v);
  }
  for (const b of barn) n.append(b);
  return n;
}

async function gor(id, action, want) {
  fel.hidden = true;
  const svar = await fetch(`/api/admin/access-requests/${id}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, want }),
  });
  if (!svar.ok) {
    let why = "";
    try { why = (await svar.json()).error ?? ""; } catch { /* no body */ }
    fel.textContent = `${t("adm.failed")} ${why}`;
    fel.hidden = false;
  }
  await hamta();
}

function knapp(text, fn, klass = "knappa liten") {
  const b = el("button", { type: "button", class: klass }, text);
  b.addEventListener("click", async () => { b.disabled = true; await fn(); });
  return b;
}

function rita() {
  if (!data) return;
  lage.textContent = (data.canAdd ? t("adm.canAdd", data.repo) : t("adm.noToken", data.repo))
    + " " + t("adm.personal");
  lista.replaceChildren();
  if (!data.requests.length) {
    lista.append(el("p", { class: "not" }, t("adm.none")));
    return;
  }
  for (const r of data.requests) {
    const rad = el("div", { class: "admin-rad" });
    const namn = el("a", { href: `https://github.com/${r.github}`, rel: "noopener" }, r.github);
    rad.append(el("p", {}, el("strong", {}, namn), " — ",
      t(r.want === "write" ? "adm.wantsWrite" : "adm.wantsRead"), " · ",
      new Date(r.created).toLocaleDateString(locale()), " · ",
      el("span", { class: r.status === "added" ? "ok" : "not" }, t(`adm.status.${r.status}`))));
    if (r.note) rad.append(el("p", { class: "admin-not" }, r.note));
    const knappar = el("div", { class: "rad" });
    if (r.status === "pending") {
      if (data.canAdd) {
        knappar.append(
          knapp(t("adm.addRead"), () => gor(r.id, "add", "read")),
          knapp(t("adm.addWrite"), () => gor(r.id, "add", "write")));
      } else {
        knappar.append(el("code", {},
          `hzqr-access add ${r.id}${r.want === "write" ? " --write" : ""}`));
      }
      knappar.append(knapp(t("adm.decline"), () => gor(r.id, "decline")));
    }
    knappar.append(knapp(t("adm.delete"), () => gor(r.id, "delete")));
    rad.append(knappar);
    lista.append(rad);
  }
}

async function hamta() {
  const svar = await fetch("/api/admin/access-requests");
  if (!svar.ok) { fel.textContent = t("adm.failed"); fel.hidden = false; return; }
  data = await svar.json();
  rita();
}

document.addEventListener("i18n", rita);
hamta();
