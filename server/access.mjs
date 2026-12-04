// Requests for access to the source repository.
//
// The repository is private, so the link to it on the site leads nowhere for a
// visitor. This module is the other half of that link: a visitor leaves a
// GitHub user name and says whether they want to fetch the code or contribute
// to it, and the owner later adds them as a collaborator -- from the admin
// page, or from a terminal with bin/hzqr-access.
//
// WHAT IS KEPT. The user name, the choice, an optional note of at most 500
// characters and the time. No address of the sender, no cookie id. One small
// JSON file per request under data/repo-access/, which git ignores.
//
// ADDING SOMEONE NEEDS A GITHUB TOKEN, and the server has none unless the
// owner puts one in data/github-token (0600). It should be a fine-grained
// token limited to this one repository with "Administration: write" -- the
// server faces the internet, so it must not hold a token that can touch
// anything else. Without the file the admin page still lists, declines and
// deletes; adding is then done with bin/hzqr-access, which uses the owner's
// own `gh` login.
//
// READ VERSUS WRITE. The request records which one was asked for, and the
// API call sends it. GitHub honours the difference only for repositories owned
// by an organisation: on a repository owned by a personal account every
// collaborator can push. The admin page says so next to the button.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DATA = path.join(ROOT, "data");
// Both overridable, so the test suite can run beside a live instance without
// touching its requests, and can never reach GitHub with its token.
const DIR = process.env.HZQR_ACCESS_DIR || path.join(DATA, "repo-access");
const TOKEN_FILE = process.env.HZQR_GITHUB_TOKEN_FILE || path.join(DATA, "github-token");

export const REPO = process.env.HZQR_REPO || "hugowikstrom/hzqr";
export const MAX_PENDING = 500;

// GitHub's own rule: 1-39 characters, letters, digits and single hyphens, not
// at either end. Checked here because the name goes into a URL path.
const GITHUB_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
const ID = /^[A-Za-z0-9_-]{16}$/;

fs.mkdirSync(DIR, { recursive: true });

export class AccessError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// Never starting with a hyphen: the id is typed as a command-line argument.
function newId() {
  for (;;) {
    const id = crypto.randomBytes(12).toString("base64url");
    if (id[0] !== "-") return id;
  }
}

const file = (id) => path.join(DIR, `${id}.json`);
const write = (r) => fs.writeFileSync(file(r.id), JSON.stringify(r, null, 2) + "\n");

export function readRequest(id) {
  if (!ID.test(String(id))) return null;
  try { return JSON.parse(fs.readFileSync(file(id), "utf8")); }
  catch { return null; }
}

/** Every request, newest first. */
export function listRequests() {
  return fs.readdirSync(DIR).filter((f) => f.endsWith(".json"))
    .map((f) => readRequest(f.slice(0, -5))).filter(Boolean)
    .sort((a, b) => a.created < b.created ? 1 : -1);
}

/** Record a request. Throws AccessError on bad input. */
export function createRequest({ github, want, note } = {}) {
  const name = String(github ?? "").trim().replace(/^@/, "");
  if (!GITHUB_NAME.test(name))
    throw new AccessError(400, "That is not a valid GitHub user name");
  if (want !== "read" && want !== "write")
    throw new AccessError(400, "want must be \"read\" or \"write\"");
  const all = listRequests();
  // Asking twice is not an error and must not make two rows: the second
  // request updates the first, as long as it has not been handled.
  const earlier = all.find((r) => r.status === "pending" &&
    r.github.toLowerCase() === name.toLowerCase());
  if (!earlier && all.filter((r) => r.status === "pending").length >= MAX_PENDING)
    throw new AccessError(429, "The list of requests is full; try again later");
  const r = earlier ?? {
    id: newId(),
    created: new Date().toISOString(),
    status: "pending",
  };
  r.github = name;
  r.want = want;
  r.note = String(note ?? "").replace(/[\u0000-\u0008\u000b-\u001f]/g, "").trim().slice(0, 500);
  if (earlier) r.updated = new Date().toISOString();
  write(r);
  return r;
}

export function setStatus(id, status, extra = {}) {
  const r = readRequest(id);
  if (!r) return null;
  Object.assign(r, extra, { status, handled: new Date().toISOString() });
  write(r);
  return r;
}

export function deleteRequest(id) {
  if (!ID.test(String(id))) return false;
  try { fs.unlinkSync(file(id)); return true; } catch { return false; }
}

function token() {
  try { return fs.readFileSync(TOKEN_FILE, "utf8").trim() || null; }
  catch { return null; }
}
export const canAdd = () => !!token();

/** The GitHub permission name for what was asked for. */
export const permissionFor = (want) => (want === "write" ? "push" : "pull");

/** Add the requester as a collaborator. GitHub sends them an invitation to
 *  accept. Returns the updated request; throws AccessError on failure. */
export async function addCollaborator(id, want) {
  const r = readRequest(id);
  if (!r) throw new AccessError(404, "No such request");
  const tok = token();
  if (!tok) throw new AccessError(409, "The server has no GitHub token");
  const permission = permissionFor(want ?? r.want);
  const svar = await fetch(
    `https://api.github.com/repos/${REPO}/collaborators/${encodeURIComponent(r.github)}`, {
      method: "PUT",
      headers: {
        "Authorization": `Bearer ${tok}`,
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "hzqr",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ permission }),
    });
  // 201: invitation created. 204: already a collaborator.
  if (svar.status !== 201 && svar.status !== 204) {
    let why = "";
    try { why = (await svar.json()).message ?? ""; } catch { /* no body */ }
    // GitHub's own words, never the token: 404 here usually means the user
    // name does not exist or the token cannot see the repository.
    throw new AccessError(502, `GitHub answered ${svar.status}${why ? `: ${why}` : ""}`);
  }
  return setStatus(id, "added", { permission });
}
