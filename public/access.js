// The form on /access: ask for access to the source repository.
"use strict";

const form = document.getElementById("atkomst-form");
const fel = document.getElementById("atkomst-fel");
const klar = document.getElementById("atkomst-klar");
let skickat = null;            // the user name last sent, for the receipt

function ritaKvitto() {
  if (skickat) klar.textContent = t("acc.done", skickat);
}
document.addEventListener("i18n", ritaKvitto);

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  fel.hidden = true;
  const github = document.getElementById("atkomst-github").value.trim().replace(/^@/, "");
  // The same rule the server applies; checked here only to answer at once.
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/.test(github)) {
    fel.textContent = t("acc.badName");
    fel.hidden = false;
    return;
  }
  const knapp = form.querySelector("button");
  knapp.disabled = true;
  try {
    const svar = await fetch("/api/access-requests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        github,
        want: form.elements.want.value,
        note: document.getElementById("atkomst-note").value,
      }),
    });
    if (!svar.ok) {
      fel.textContent = svar.status === 400 ? t("acc.badName")
        : svar.status === 429 ? t("acc.tooMany") : t("acc.failed");
      fel.hidden = false;
      return;
    }
    skickat = github;
    form.hidden = true;
    klar.hidden = false;
    ritaKvitto();
  } catch {
    fel.textContent = t("acc.failed");
    fel.hidden = false;
  } finally {
    knapp.disabled = false;
  }
});
