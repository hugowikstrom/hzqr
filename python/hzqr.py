#!/usr/bin/env python3
"""hzqr — encode and decode hzQR payloads from Python.

A third implementation of the format alongside the Node server and the C++
CLI. Same payload grammar, same schema engine, same Base45:

    HZ1:P<K>:<Base45>            packed, self-contained (K: B=brotli, Z=zstd,
                                 D=DaVinci, A=Aurgus)
    HZ1:R<K><ID>[.<V>]:<Base45>  profile payload; <V> is the dictionary version
    HZ1:E<KEYID>:<Base45>        encrypted; the key id replaces the codec and
                                 the profile id, which move into the key record
    <bare Base45>                legacy: packed zstd
    <byte >= 0x80>...            the binary frame of a packed form, for a QR
                                 code in byte mode (codecs/FORMAT.md)
    ...#<base64url>              legacy fragment

Dependencies, in order of preference:
  * zstd  — Python 3.14's `compression.zstd`, standard library, nothing to install
  * brotli — the `brotli` PyPI package if present, otherwise the `brotli`
    command-line tool, which ships with most Linux distributions

So a zstd payload decodes on a bare Python 3.14, and a brotli payload decodes
anywhere `brotli` is on PATH. The catalogue uses brotli.

    hzqr.py bundle [--dir DIR]
    hzqr.py fetch  --id <ID> [--base URL] [--dir DIR]
    hzqr.py decode --config profile-<ID>.json [--payload STR] [--offline]
    hzqr.py decode --payload "HZ1:E…" --code <PASSWORD> [--base URL]
    hzqr.py encode --id <ID> < data.json          (from the local catalogue)
    hzqr.py encode --config profile-<ID>.json < data.json
    hzqr.py encode --packed [--codec B|Z|D|A] [--binary] < data.json

Install the catalogue once with `bundle` (the 81 measured profiles, about
0.6 MB in one request) and every
catalogue payload decodes offline from then on, with no --config needed.
Anything the bundle does not hold — someone's own profile, or one added after
the bundle was built — is fetched on demand with `fetch`, or automatically
when a payload names a dictionary version that is missing locally. Searched in
order: $HZQR_CATALOG, ./catalog/profiles next to this file, ../catalog/profiles,
then $XDG_DATA_HOME/hzqr/catalog/profiles.
"""

from __future__ import annotations

import argparse
import json
import re
import os
import shutil
import subprocess
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

# The catalogue is published on its own, publicly: a printed code must stay
# decodable without an account and without this particular server. The code
# repository is private, the artifacts are not.
CATALOGUE_BASE = ("https://raw.githubusercontent.com/hugowikstrom/"
                  "hzqr-catalog/main/profiles")
BUNDLE_URL = ("https://raw.githubusercontent.com/hugowikstrom/"
              "hzqr-catalog/main/catalog.tar.gz")
SERVER_BASE = "https://hzqr.nattviken.com"
DEFAULT_BASE = CATALOGUE_BASE
# Where an encrypted code's key record lives. NOT the catalogue: `--base`
# means two different things in `fetch` and `decode`, and defaulting the key
# fetch to the catalogue built ".../profiles/api/keys/<ID>" and 404ed. The
# e2e script always passed --base explicitly, so nothing caught it.
KEY_BASE = SERVER_BASE


def catalogue_dirs() -> list[Path]:
    """Where a locally installed catalogue may live, in search order.

    A decoder should normally carry the whole catalogue: unpacked once it
    decodes any catalogue payload with no network at all. Only profiles the
    bundle does not hold — someone's own, or one newer than the bundle — are
    fetched, and then only if we are online.
    """
    out = []
    env = os.environ.get("HZQR_CATALOG")
    if env:
        out.append(Path(env))
    out.append(Path(__file__).resolve().parent / "catalog" / "profiles")
    out.append(Path(__file__).resolve().parent.parent / "catalog" / "profiles")
    xdg = os.environ.get("XDG_DATA_HOME") or (Path.home() / ".local" / "share")
    out.append(Path(xdg) / "hzqr" / "catalog" / "profiles")
    return out


def local_profile(profile_id: str) -> Path | None:
    """Path to a locally installed profile config, or None."""
    for d in catalogue_dirs():
        p = d / profile_id / "profile.json"
        if p.exists():
            return p
    return None


def install_bundle(dest: str | Path | None = None) -> Path:
    """Download and unpack the catalogue bundle (81 profiles, about 0.6 MB)."""
    import io
    import tarfile
    xdg = os.environ.get("XDG_DATA_HOME") or (Path.home() / ".local" / "share")
    target = Path(dest) if dest else Path(xdg) / "hzqr" / "catalog"
    target.mkdir(parents=True, exist_ok=True)
    print(f"hzqr: downloading {BUNDLE_URL}", file=sys.stderr)
    data = _get(BUNDLE_URL)
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tf:
        # Never trust archive paths: refuse anything escaping the target.
        for m in tf.getmembers():
            if m.name.startswith("/") or ".." in Path(m.name).parts:
                raise ValueError(f"unsafe path in archive: {m.name}")
        tf.extractall(target)
    n = len(list((target / "profiles").glob("*/profile.json")))
    print(f"hzqr: {n} profiles installed in {target}", file=sys.stderr)
    return target

# ------------------------------------------------------------------ Base45
B45 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:"
_B45REV = {c: i for i, c in enumerate(B45)}


def base45_encode(data: bytes) -> str:
    out = []
    for i in range(0, len(data) - 1, 2):
        v = data[i] * 256 + data[i + 1]
        out += [B45[v % 45], B45[v // 45 % 45], B45[v // 2025]]
    if len(data) % 2:
        v = data[-1]
        out += [B45[v % 45], B45[v // 45]]
    return "".join(out)


def base45_decode(s: str) -> bytes:
    if len(s) % 3 == 1:
        raise ValueError("Base45: invalid length")
    out = bytearray()
    for i in range(0, len(s) - 2, 3):
        try:
            v = _B45REV[s[i]] + _B45REV[s[i + 1]] * 45 + _B45REV[s[i + 2]] * 2025
        except KeyError:
            raise ValueError(f"Base45: illegal character near position {i}") from None
        if v > 0xFFFF:
            raise ValueError(f"Base45: invalid triplet at position {i}")
        out += bytes((v >> 8, v & 0xFF))
    if len(s) % 3 == 2:
        try:
            v = _B45REV[s[-2]] + _B45REV[s[-1]] * 45
        except KeyError:
            raise ValueError("Base45: illegal character in tail") from None
        if v > 0xFF:
            raise ValueError("Base45: invalid tail")
        out.append(v)
    return bytes(out)


# ------------------------------------------------------------------ codecs
def _brotli_cli(args: list[str], data: bytes) -> bytes:
    exe = shutil.which("brotli")
    if not exe:
        raise RuntimeError(
            "brotli is unavailable: install the `brotli` PyPI package or the "
            "brotli command-line tool"
        )
    p = subprocess.run([exe, *args], input=data, capture_output=True)
    if p.returncode != 0:
        raise RuntimeError(f"brotli failed: {p.stderr.decode()[:200]}")
    return p.stdout


# `D` is DaVinci, and the letter pins the MODEL SET, not just the codec.
#
# A context-mixing stream is decodable only by the exact model stack that
# produced it, and that stack is still being improved.  The dictionaries here
# are already immutable for the same reason - a printed code must decode
# forever - so the discipline exists; it just has to cover the codec too.
# Hence: letter D means model set 2, the build is ASKED which set it has, and
# a mismatch is refused rather than producing a stream nothing can read back.
# A future model set gets its own letter and leaves every printed D alone.
DV_CODEC = {"D": 2}
_DV_EXE = None

# `A` is Aurgus, under the same rule: the letter means model set 1, which is
# the model AND the prior compiled into it.  Aurgus takes no dictionary - the
# prior is its dictionary, and it is the same for every document - so `A` is
# valid in the packed forms only, never with a profile.
AU_CODEC = {"A": 1}
AU_MAX = 8192
_AU_EXE = None


def _built(name: str) -> str | None:
    """codecs/<name>/<name> in this tree, if `make -C codecs` has been run."""
    f = Path(__file__).resolve().parent.parent / "codecs" / name / name
    return str(f) if f.is_file() and os.access(f, os.X_OK) else None


def _aurgus() -> str:
    global _AU_EXE
    if _AU_EXE:
        return _AU_EXE
    exe = (os.environ.get("HZQR_AURGUS") or _built("aurgus")
           or shutil.which("aurgus"))
    if not exe:
        raise RuntimeError(
            "codec A needs the `aurgus` program: run `make -C codecs` in "
            "the hZqr tree, or put it on PATH or in HZQR_AURGUS")
    p = subprocess.run([exe, "modelset"], capture_output=True)
    got = p.stdout.decode().strip()
    if p.returncode != 0 or got != str(AU_CODEC["A"]):
        raise RuntimeError(
            f"this aurgus build is model set {got or '?'}, but codec letter A "
            f"means model set {AU_CODEC['A']}.  A stream it produced could "
            f"not be read back by any other decoder, so it is refused.")
    _AU_EXE = exe
    return exe


def _aurgus_run(verb: str, data: bytes) -> bytes:
    p = subprocess.run([_aurgus(), verb], input=data, capture_output=True)
    if p.returncode != 0:
        raise ValueError(f"aurgus failed: {p.stderr.decode()[:200]}")
    return p.stdout


def _no_dictionary(dictionary):
    if dictionary:
        raise ValueError(
            "codec A (Aurgus) takes no dictionary: its prior is built in, and "
            "a profile's schema and dictionary are what it replaces.  Use it "
            "with --packed, or pick B, Z or D for a profile.")


def _davinci() -> str:
    """The davinci binary, checked against the model set its letter pins."""
    global _DV_EXE
    if _DV_EXE:
        return _DV_EXE
    exe = (os.environ.get("HZQR_DAVINCI") or _built("davinci")
           or shutil.which("davinci"))
    if not exe:
        raise RuntimeError(
            "codec D needs the `davinci` program: run `make -C codecs` in "
            "the hZqr tree, or put it on PATH or in HZQR_DAVINCI")
    p = subprocess.run([exe, "modelset"], capture_output=True)
    if p.returncode != 0:
        raise RuntimeError("this davinci build is too old for codec D: "
                           "it has no `modelset` verb")
    got = p.stdout.decode().strip()
    if got != str(DV_CODEC["D"]):
        raise RuntimeError(
            f"this davinci build is model set {got}, but codec letter D means "
            f"model set {DV_CODEC['D']}.  A stream it produced could not be "
            f"read back by any other decoder, so it is refused.")
    _DV_EXE = exe
    return exe


def _davinci_run(verb: str, data: bytes, dictionary: bytes | None,
                 limit: int | None = None) -> bytes:
    exe = _davinci()
    with _tmpdict(dictionary) as d:
        args = [exe, verb, "-1"] + (["-D", d] if d else [])
        # Raw mode has no header, so a length read out of a scanned symbol is
        # attacker-chosen.  One QR code holds 2 953 bytes of payload, so
        # nothing honest here decodes to a megabyte; say so rather than let a
        # malformed code decide how much memory to ask for.
        if verb == "unraw":
            args += ["-n", str(limit or 1 << 20)]
        p = subprocess.run(args, input=data, capture_output=True)
    if p.returncode != 0:
        raise ValueError(f"davinci failed: {p.stderr.decode()[:200]}")
    return p.stdout


def compress(data: bytes, codec: str = "B", dictionary: bytes | None = None) -> bytes:
    if codec in AU_CODEC:
        _no_dictionary(dictionary)
        if not 1 <= len(data) <= AU_MAX:
            raise ValueError(
                f"codec A (Aurgus) codes 1 to {AU_MAX} bytes and this is "
                f"{len(data)}.  Pick B, Z or D for it.")
        return _aurgus_run("c", data)
    if codec in DV_CODEC:
        return _davinci_run("raw", data, dictionary)
    if codec == "Z":
        from compression import zstd
        opts = {zstd.CompressionParameter.compression_level: 19}
        if dictionary:
            return zstd.compress(data, options=opts,
                                 zstd_dict=zstd.ZstdDict(dictionary, is_raw=True))
        return zstd.compress(data, options=opts)
    if codec != "B":
        raise ValueError(f"unknown codec: {codec}")
    try:
        import brotli  # type: ignore
        if dictionary:
            # The PyPI package exposes dictionaries only on the Compressor
            # object, and not in every build — fall back to the CLI rather
            # than silently produce a payload no one else can read.
            raise ImportError
        return brotli.compress(data, quality=11)
    except ImportError:
        pass
    with _tmpdict(dictionary) as d:
        return _brotli_cli(["-q", "11", "-c", *(["-D", d] if d else [])], data)


def decompress(data: bytes, codec: str = "B", dictionary: bytes | None = None) -> bytes:
    if codec in AU_CODEC:
        _no_dictionary(dictionary)
        return _aurgus_run("d", data)
    if codec in DV_CODEC:
        return _davinci_run("unraw", data, dictionary)
    if codec == "Z":
        from compression import zstd
        if dictionary:
            return zstd.decompress(data, zstd_dict=zstd.ZstdDict(dictionary, is_raw=True))
        return zstd.decompress(data)
    if codec != "B":
        raise ValueError(f"unknown codec: {codec}")
    if not dictionary:
        try:
            import brotli  # type: ignore
            return brotli.decompress(data)
        except ImportError:
            pass
    with _tmpdict(dictionary) as d:
        return _brotli_cli(["-d", "-c", *(["-D", d] if d else [])], data)


class _tmpdict:
    """Write a dictionary to a temp file for the brotli CLI, which wants a path."""

    def __init__(self, data: bytes | None):
        self.data, self.path = data, None

    def __enter__(self):
        if self.data is None:
            return None
        import tempfile
        fd = tempfile.NamedTemporaryFile(delete=False, suffix=".bin")
        fd.write(self.data)
        fd.close()
        self.path = fd.name
        return self.path

    def __exit__(self, *exc):
        if self.path:
            Path(self.path).unlink(missing_ok=True)


# ------------------------------------------------------------ schema engine
# Mirrors server/schema.mjs and cpp/hzqr.cpp exactly. Field types: const, int,
# number, string, bool, enum, datetimeMin, decimal2, pattern, object, array. Missing
# fields encode as null. Constants are verified on encode — a mismatch is an
# error, never a silent rewrite.
_ISO = re.compile(r"^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?")


def _iso_to_minutes(s: str) -> int:
    m = _ISO.match(s)
    if not m:
        raise ValueError(f"cannot parse date: {s}")
    y, mo, d, h, mi = (int(m.group(i)) for i in range(1, 6))
    sec = int(m.group(6) or 0)
    base = datetime(y, mo, d, h, mi, sec, tzinfo=timezone.utc)
    tail = s[m.end():]
    if tail and tail[0] in "+-":
        oh, om = int(tail[1:3]), int(tail[-2:])
        off = (oh * 3600 + om * 60) * (1 if tail[0] == "+" else -1)
        base = base.timestamp() - off
        return round(base / 60)
    return round(base.timestamp() / 60)


def _minutes_to_iso(m: int) -> str:
    return datetime.fromtimestamp(m * 60, timezone.utc).strftime("%Y-%m-%dT%H:%M:00Z")


def _pattern_parts(pat: str) -> tuple[str, str]:
    i = pat.index("{n}")
    return pat[:i], pat[i + 3:]


def _encode_value(v, f):
    if v is None:
        return None
    t = f["type"]
    if t in ("int", "number", "string"):
        return v
    if t == "bool":
        return 1 if v else 0
    if t == "enum":
        tab = f["table"]
        return tab.index(v) if v in tab else v
    if t == "datetimeMin":
        return _iso_to_minutes(v)
    if t == "decimal2":
        return round(v * 100)
    if t == "pattern":
        # No match: send the whole string instead of failing. A pattern
        # inferred from a few samples must never make a profile unusable for
        # real data that looks slightly different.
        pre, suf = _pattern_parts(f["pattern"])
        s = str(v)
        mid = s[len(pre):len(s) - len(suf)] if suf else s[len(pre):]
        if not (s.startswith(pre) and s.endswith(suf) and mid.isdigit()):
            return s
        return int(mid)
    if t == "object":
        return _encode_object(v, f["fields"])
    if t == "array":
        return [_encode_object(x, f["fields"]) for x in v]
    raise ValueError(f"unknown field type: {t}")


def _encode_object(obj, fields):
    if not isinstance(obj, dict):
        raise ValueError("expected an object")
    # The schema is a contract, not a filter: an unknown key would be dropped
    # silently and a missing one would decode back as an explicit null. Either
    # way the document would not survive the round-trip. Refuse instead.
    known = {f["name"] for f in fields}
    for k in obj:
        if k not in known:
            raise ValueError(f"{k}: not described by this schema")
    for f in fields:
        if f["name"] not in obj:
            raise ValueError(f'{f["name"]}: missing, but the schema requires it')
    for f in fields:
        if f["type"] == "const" and obj.get(f["name"]) != f["value"]:
            raise ValueError(
                f'{f["name"]}: value {json.dumps(obj.get(f["name"]))} differs from '
                f'the schema constant {json.dumps(f["value"])}')
    return [_encode_value(obj.get(f["name"]), f) for f in fields if f["type"] != "const"]


def _decode_value(v, f):
    if v is None:
        return None
    t = f["type"]
    if t in ("int", "number", "string"):
        return v
    if t == "bool":
        return v == 1
    if t == "enum":
        return f["table"][v] if isinstance(v, int) else v
    if t == "datetimeMin":
        return _minutes_to_iso(v)
    if t == "decimal2":
        return v // 100 if v % 100 == 0 else v / 100
    if t == "pattern":
        if not isinstance(v, int):
            return v
        pre, suf = _pattern_parts(f["pattern"])
        return f"{pre}{v}{suf}"
    if t == "object":
        return _decode_object(v, f["fields"])
    if t == "array":
        return [_decode_object(x, f["fields"]) for x in v]
    raise ValueError(f"unknown field type: {t}")


def _decode_object(tup, fields):
    out, i = {}, 0
    for f in fields:
        if f["type"] == "const":
            out[f["name"]] = f["value"]
            continue
        out[f["name"]] = _decode_value(tup[i], f)
        i += 1
    return out


def schema_encode(doc, spec):
    return _encode_object(doc, spec["fields"])


def schema_decode(tup, spec):
    return _decode_object(tup, spec["fields"])


# ----------------------------------------------------------------- profiles
class _Nameable(ValueError):
    """A failure with a cause worth printing, as opposed to the ambiguous
    one that zero growth leaves us with. Raised where we know what went
    wrong, so the wrong-password handler can let it through instead of
    reporting a missing profile as a mistyped password."""


class Profile:
    """A profile configuration plus its dictionaries, loaded from disk."""

    def __init__(self, config_path: str | Path, offline: bool = False):
        self.path = Path(config_path)
        self.config = json.loads(self.path.read_text(encoding="utf8"))
        if self.config.get("format") != "hzqr-profile-1":
            raise _Nameable('not an hzQR profile config (expected "hzqr-profile-1")')
        if self.config.get("hasJsCodec"):
            # Nameable, so the wrong-password handler lets it through: a
            # profile this implementation cannot run is not a typo.
            raise _Nameable(f'profile {self.config["id"]} uses a custom JS codec — '
                            "it runs only on the server, so no other decoder "
                            "can read a code packed against it")
        self.dir = self.path.parent
        self.id = self.config["id"]
        self.codec = self.config["codec"]
        self.schema = self.config.get("schema")
        self.offline = offline

    def dictionary(self, version: int) -> bytes:
        """Load dictionary <version>, fetching it on demand when online.

        Versions are immutable, so a payload always decodes against exactly the
        dictionary it was packed with — that is what keeps printed codes alive
        as a profile grows.
        """
        p = self.dir / f"dict-v{version}.bin"
        if not p.exists():
            base = self.config.get("base")
            if self.offline or not base:
                raise FileNotFoundError(
                    f"dictionary v{version} for profile {self.id} is missing ({p})"
                    + (" and --offline is set" if self.offline else
                       " and the config has no base URL"))
            print(f"hzqr: fetching dictionary v{version} for {self.id}...", file=sys.stderr)
            p.write_bytes(_get(f"{self._dict_url(base, version)}"))
        return p.read_bytes()

    def _dict_url(self, base: str, version: int) -> str:
        # The catalogue serves static files per profile id; the server has an
        # API route. Tell them apart by shape rather than by configuration.
        if "/catalog/profiles" in base or base.endswith("/profiles"):
            return f"{base}/{self.id}/dict-v{version}.bin"
        return f"{base}/api/profiles/{self.id}/dict/{version}"


CACHE_DIR = Path(
    os.environ.get("XDG_CACHE_HOME") or (Path.home() / ".cache")) / "hzqr" / "profiles"


def resolve_profile(pid: str, base: str = SERVER_BASE, offline: bool = False):
    """Find profile `pid`, fetching it from the server if it is not local.

    Needed because `profile: "auto"` on a server considers that server's OWN
    profiles as well as the catalogue, and picks whichever compresses best.
    When it picks a local one the resulting code names a profile that exists
    nowhere else -- so a decoder that only looks in the catalogue reports
    "not installed" and the printed code is unreadable away from that server.
    Measured in E18: 3 of 81 example documents chose a server-local profile.

    So an unknown id is fetched from the server's export endpoint and cached,
    which makes such a code readable by anyone who can reach the server --
    the same contract a catalogue profile already has. With --offline it
    stays an error, because that is what --offline asks for.
    """
    local = local_profile(pid)
    if local:
        return Profile(local, offline)

    cached = CACHE_DIR / pid / "profile.json"
    if cached.exists():
        return Profile(cached, offline)

    if offline:
        raise _Nameable(
            f"profile {pid} is not installed and --offline is set — run "
            f"`hzqr bundle` for the catalogue, or `hzqr fetch --id {pid}`")

    print(f"hzqr: fetching profile {pid} from {base}...", file=sys.stderr)
    try:
        cfg = json.loads(_get(f"{base.rstrip('/')}/api/profiles/{pid}/export"))
    except Exception as exc:
        raise _Nameable(
            f"profile {pid} is not installed and could not be fetched from "
            f"{base}: {exc}. Run `hzqr bundle` for the catalogue, or "
            f"`hzqr fetch --id {pid}`.") from None
    cached.parent.mkdir(parents=True, exist_ok=True)
    cached.write_text(json.dumps(cfg, indent=2, ensure_ascii=False), encoding="utf8")
    return Profile(cached, offline)


def _get(url: str) -> bytes:
    with urllib.request.urlopen(url, timeout=30) as r:
        return r.read()


def fetch(profile_id: str, base: str, out_dir: str | Path) -> Path:
    """Download a profile configuration plus every dictionary version."""
    if not re.fullmatch(r"[A-Z2-9]{6}", profile_id):
        raise ValueError(f"invalid profile id: {profile_id}")
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    catalogue = "/catalog/profiles" in base or base.endswith("/profiles")
    cfg_url = (f"{base}/{profile_id}/profile.json" if catalogue
               else f"{base}/api/profiles/{profile_id}/export")
    cfg = json.loads(_get(cfg_url))
    cfg["base"] = base          # remember where it actually came from
    target = out / f"profile-{profile_id}.json"
    target.write_text(json.dumps(cfg, indent=2, ensure_ascii=False), encoding="utf8")
    for v in range(1, cfg.get("dictVersion", 1) + 1):
        url = (f"{base}/{profile_id}/dict-v{v}.bin" if catalogue
               else f"{base}/api/profiles/{profile_id}/dict/{v}")
        (out / f"dict-v{v}.bin").write_bytes(_get(url))
    return target


# ------------------------------------------------------------ payload layer
_HZ1_E = re.compile(r"^HZ1:E([A-Z2-9]{6}):(.+)$", re.S)
# The same code with its label dropped: six characters of key id, then the
# body. The server writes this only when the label would cost a QR version.
# Nothing in the string says what it is, so matching this is a reason to ASK
# the key server, never a conclusion. 24 is Base45 for the cipher's 16-byte
# floor.
_BARE_E = re.compile(r"^([A-Z2-9]{6})(.{24,})$", re.S)


def _bare_candidate(s: str):
    """(key id, body) if `s` has the shape of a bare encrypted code."""
    m = _BARE_E.match(s)
    if not m or len(m[2]) % 3 == 1 or any(c not in _B45REV for c in m[2]):
        return None
    return m[1], m[2]
# Two disjoint fetch-free forms: with a profile there is always a dot before
# the salt, without one there is none, so neither can match the other.
_HZ1_F_PROF = re.compile(
    r"^HZ1:F([BZD])([A-Z2-9]{6})\.(?:([0-9]+)\.)?([A-Z2-9]{6}):(.+)$", re.S)
_HZ1_F = re.compile(r"^HZ1:F([BZDA])([A-Z2-9]{6}):(.+)$", re.S)
_HZ1_P = re.compile(r"^HZ1:P([BZDA]):(.+)$", re.S)
_HZ1_R = re.compile(r"^HZ1:R([BZD])([A-Z2-9]{6})(?:\.(\d+))?:(.+)$", re.S)
_ZSTD_MAGIC = b"\x28\xb5\x2f\xfd"


def _content(raw: bytes):
    """
    A packed payload carries bytes, and those bytes need not be a JSON
    document — plain content is packed just as happily. Return the parsed
    document when it is JSON, and the text itself when it is not.
    """
    text = raw.decode("utf8")
    try:
        v = json.loads(text)
    except ValueError:
        return text
    return v if isinstance(v, (dict, list)) else text


def _enc():
    """encrypt.py sits beside this file. Imported lazily so an unencrypted
    payload never pays for it, and by path so this works when hzqr.py is
    imported as a module rather than run as a script."""
    try:
        import encrypt as _e
    except ImportError:
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        import encrypt as _e
    return _e


# ------------------------------------------------- the check under encryption
# hZqr-E1 has no tag: a wrong password is rejected because garbage fails to
# decompress.  That holds for brotli and zstd (about 15 bits, measured).  It
# does NOT hold for a context mixer: Aurgus and DaVinci turn any bits into
# likely-looking text, and a wrong password came back as a plausible document
# 18 times in 180 with A.  So under encryption - and only there - a stream
# from codec A or D is followed by two bytes: CRC-16/CCITT-FALSE of the bytes
# the codec was given, high byte first.  Two bytes buy back the 16 bits the
# codec does not have.  codecs/FORMAT.md is the contract.
CM_CODECS = "AD"


def _crc16(data: bytes) -> int:
    c = 0xFFFF
    for b in data:
        c ^= b << 8
        for _ in range(8):
            c = ((c << 1) ^ 0x1021) & 0xFFFF if c & 0x8000 else (c << 1) & 0xFFFF
    return c


def _sealed_stream(stream: bytes, raw: bytes, codec: str) -> bytes:
    """what goes into the cipher: the stream, plus the check for A and D"""
    return stream + _crc16(raw).to_bytes(2, "big") if codec in CM_CODECS else stream


def _open_stream(plain: bytes, codec: str, dictionary: bytes | None = None) -> bytes:
    """decompress what came out of the cipher; raises on a failed check"""
    if codec not in CM_CODECS:
        return decompress(plain, codec, dictionary)
    if len(plain) < 3:
        raise ValueError("too short")
    raw = decompress(plain[:-2], codec, dictionary)
    if _crc16(raw) != int.from_bytes(plain[-2:], "big"):
        raise ValueError("check failed")
    return raw


def _decrypt_free(codec, profile_id, version, salt, body, code, profile):
    """HZ1:F -- decrypt with nothing but the password.

    NO NETWORK. No key record, no server, no catalogue request. Everything
    the reader needs is either on the paper or already in its hands: the
    envelope is in the header and the password is the reader's own. This is
    the path that makes the durability promise true -- a printed code decodes
    for as long as the paper lasts, with this server gone.

    The password belongs to the PROFILE, not to the code, so a reader holds
    one password per profile and derive_profile_key's scrypt runs once; every
    later scan is the cheap HMAC in derive_code_key.
    """
    enc = _enc()
    if not code:
        raise ValueError(
            "payload is encrypted and needs its password (--code). There is "
            "no key record and no server to ask -- the password is the only "
            "thing that opens it.")
    version = version if profile_id else 0
    tweak = enc.build_tweak(
        "F", salt, codec, profile_id or "",
        f"dict-v{version}" if profile_id else "", None)
    key = enc.derive_code_key(
        enc.derive_profile_key(code, profile_id or "", version), salt)
    plain = enc.open_(key, tweak, base45_decode(body), None)

    try:
        if not profile_id:
            if not plain:
                raise ValueError("empty")
            return _content(_open_stream(plain, codec))
        if profile is None:
            # A fetch-free code needs no server for its KEY, but it still
            # needs the profile's dictionary. That is not a contradiction:
            # the dictionary is public, cacheable and immutable, exactly like
            # the catalogue, while the key never existed anywhere.
            profile = resolve_profile(profile_id, SERVER_BASE, False)
        raw = _open_stream(plain, codec, profile.dictionary(version or 1))
        packed = json.loads(raw)
        return schema_decode(packed, profile.schema) if profile.schema else packed
    except (_Nameable, FileNotFoundError):
        # A missing profile, a missing dictionary or a failed fetch are
        # nameable failures. Reporting them as "wrong password" sends people
        # hunting for a typo that is not there -- the same defect the server
        # had, fixed there and once left here.
        raise
    except Exception:
        raise ValueError(
            "wrong password, or the code was damaged. These are "
            "indistinguishable: an authentication tag would have told them "
            "apart, and a tag would have made the code longer.") from None


def fetch_key(key_id: str, base: str = KEY_BASE) -> dict:
    """Fetch the key record for an encrypted code.

    The endpoint is public, and it has to be: a decoder that cannot resolve
    the record cannot decode at all. So the key material comes down over the
    wire -- and the PASSWORD does not. It is the one secret the server never
    holds, which is why an encrypted code with no password set is obfuscation
    rather than encryption.

    A one-time pad is NOT in the GET response; it answers `padWithheld` and
    the pad is collected with a POST, because fetching a URL is something
    crawlers and retries do by themselves and that would spend the single
    delivery. The POST below IS the delivery: after it the pad is destroyed,
    so a password mistyped afterwards loses the document. The server's own
    decoder can do better -- it decrypts first and spends the pad only on
    success -- but it knows whether the read worked, and from out here nobody
    does.
    """
    url = f"{base.rstrip('/')}/api/keys/{key_id}"
    record = json.loads(_get(url))
    if record.get("padWithheld"):
        record = json.loads(_post(url))
    return record


def _post(url: str) -> bytes:
    req = urllib.request.Request(url, data=b"", method="POST")
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read()


def _unlock(key_id: str, x: bytes, base: str) -> bytes:
    """Suite S: ask the server to test one password. Returns y.

    This is the only way to turn a password into the key: the secret that
    does it never leaves the server, which is the whole point -- a guess that
    has to be asked for can be counted, and the server allows five wrong ones
    per key in fifteen minutes. A refusal is reported in the server's own
    words, because it says how many tries are left.
    """
    url = f"{base.rstrip('/')}/api/keys/{key_id}/unlock"
    req = urllib.request.Request(
        url, data=json.dumps({"x": x.hex()}).encode(), method="POST",
        headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return bytes.fromhex(json.loads(r.read())["y"])
    except urllib.error.HTTPError as e:
        try:
            said = json.loads(e.read()).get("error")
        except Exception:
            said = None
        if e.code in (403, 429) and said:
            raise _Nameable(said) from None
        raise


def _decrypt(key_id: str, body: str, code: str | None, profile, base, offline):
    enc = _enc()

    if offline:
        raise ValueError(
            f"payload is encrypted under key {key_id} and --offline was given. "
            "The key record has to be fetched at least once; after that a "
            "decoder may cache it, but nothing here does yet.")
    record = fetch_key(key_id, base)
    if record.get("codeRequired") and not code:
        raise ValueError(
            f"payload is encrypted under key {key_id} and needs its password "
            "(--code). The server cannot supply one.")
    if record["suite"] == "P" and not record.get("pad"):
        raise ValueError(
            f"key {key_id} was a one-time pad and has already been delivered. "
            "The pad is destroyed, so this code cannot be decoded again by "
            "anyone, including the server.")

    env = record["envelope"]
    # Must match the server's tweakFor() exactly, or the payload decrypts to
    # garbage and looks like a wrong password. The dictionary VERSION sits in
    # the transform slot because generation 1 dictionaries are versioned
    # rather than content-addressed.
    version = env.get("dictVersion") or 0
    tweak = enc.build_tweak(
        record["suite"], key_id, env["codec"], env.get("profile") or "",
        f"dict-v{version}" if version else "", None)
    if record["suite"] == "S":
        if not code:
            raise ValueError(
                f"payload is encrypted under key {key_id} and needs its "
                "password (--code). The server cannot supply one.")
        y = _unlock(key_id, enc.assist_input(code, bytes.fromhex(record["salt"])), base)
        key = enc.assist_key(y)
    else:
        key = enc.derive_key(bytes.fromhex(record["material"]), key_id, code or None)
    pad = bytes.fromhex(record["pad"]) if record.get("pad") else None
    plain = enc.open_(key, tweak, base45_decode(body), pad)

    # From here it is an ordinary packed or profile payload. A wrong password
    # fails HERE, in decompression, because there is no tag to fail on -- that
    # is what zero growth costs, and the plaintext's own redundancy is what
    # does the rejecting (measured at about 15 bits).
    pid = env.get("profile")
    try:
        if not pid:
            return _content(_open_stream(plain, env["codec"]))
        if profile is None:
            profile = resolve_profile(pid, base, offline)
        raw = _open_stream(plain, env["codec"], profile.dictionary(version or 1))
        packed = json.loads(raw)
        return schema_decode(packed, profile.schema) if profile.schema else packed
    except (_Nameable, FileNotFoundError):
        raise
    except Exception:
        raise ValueError(
            "wrong password, or the code was damaged. These are "
            "indistinguishable: an authentication tag would have told them "
            "apart, and a tag would have made the code longer.") from None


def decode(payload: str, profile: Profile | None = None, code: str | None = None,
           base: str = KEY_BASE, offline: bool = False):
    """Decode any hzQR payload. Returns the parsed document."""
    # Strip line breaks but NEVER spaces — space is a valid Base45 character.
    s = re.sub(r"[\r\n\t]+", "", payload)
    if not s:
        raise ValueError("empty payload")

    m = _HZ1_E.match(s)
    if m:
        return _decrypt(m[1], m[2], code, profile, base, offline)

    # Fetch-free: no network call, so --offline is irrelevant here.
    m = _HZ1_F_PROF.match(s)
    if m:
        return _decrypt_free(m[1], m[2], int(m[3]) if m[3] else 1, m[4], m[5],
                             code, profile)
    m = _HZ1_F.match(s)
    if m:
        return _decrypt_free(m[1], None, 0, m[2], m[3], code, profile)

    m = _HZ1_P.match(s)
    if m:
        return _content(decompress(base45_decode(m[2]), m[1]))

    m = _HZ1_R.match(s)
    if m:
        if profile is None:
            # No --config: the local catalogue first, then the server. That
            # is the normal case once the bundle is installed.
            profile = resolve_profile(m[2], base, offline)
        if m[2] != profile.id:
            raise ValueError(f"payload is for profile {m[2]}, config is {profile.id}")
        version = int(m[3]) if m[3] else 1
        raw = decompress(base45_decode(m[4]), m[1], profile.dictionary(version))
        packed = json.loads(raw)
        return schema_decode(packed, profile.schema) if profile.schema else packed

    if "#" in s:
        frag = s[s.index("#") + 1:]
        raw = _b64url(frag)
        if raw[:4] == _ZSTD_MAGIC:
            return _content(decompress(raw, "Z"))
        if frag[:1] in ("B", "Z", "D"):
            return _content(decompress(_b64url(frag[1:]), frag[0]))
        raise ValueError("could not decode the fragment")

    # Bare Base45 has no header naming the codec, so a wrong guess can still
    # "decompress" into noise. Only JSON is accepted here — parsing is what
    # confirms the guess. Non-JSON content always carries an HZ1: header.
    if all(c in _B45REV for c in s):
        # The alphabet is not the encoding: "HELLO WORLD" passes the test
        # above and is not Base45.
        try:
            raw = base45_decode(s)
        except ValueError:
            raw = None
        # D is deliberately NOT guessed at here.  A raw DaVinci stream has no
        # magic either, so guessing it means guessing one header-less codec
        # from another - and each guess costs ~130 ms of dictionary priming.
        # Every D payload carries an HZ1: header that names it.
        for k in ("Z", "B") if raw is not None else ():
            try:
                v = json.loads(decompress(raw, k))
                if isinstance(v, (dict, list)):
                    return v
            except Exception:
                continue

    # Last, because it costs a network call and proves nothing by itself: a
    # bare encrypted code. Only the key server can say whether it is one.
    bare = _bare_candidate(s)
    if bare:
        key_id, body = bare
        if offline:
            raise ValueError(
                "unrecognized payload format. It has the shape of an encrypted "
                f"code without its HZ1:E label (key {key_id}), and only the "
                "key server can confirm that -- which --offline rules out.")
        try:
            return _decrypt(key_id, body, code, profile, base, offline)
        except urllib.error.HTTPError as e:
            if e.code != 404:
                raise
            raise ValueError(
                "unrecognized payload format. If this is an encrypted hZqr "
                f"code, its key {key_id} is not at {base}: it was never "
                "there, or it has been revoked.") from None
    raise ValueError("unrecognized payload format")


def _b64url(s: str) -> bytes:
    import base64
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def minify(doc) -> str:
    """Serialise exactly as JavaScript's JSON.stringify does.

    Python's json.dumps defaults to ", " and ": " separators where
    JSON.stringify writes neither. That is 22 bytes on a small FHIR bundle,
    and it does not merely make the payload longer: the catalogue's
    dictionaries were trained on COMPACT JSON, so spaced JSON matches them
    worse and the two implementations produce different payloads for the
    same document. Measured before this existed: 273 characters from the
    server against 268 from Python, differing at the first body character.

    Every serialisation on the payload path goes through here.
    """
    return json.dumps(doc, ensure_ascii=False, separators=(",", ":"))


def encode(doc, profile: Profile | None = None, codec: str = "B",
           override: str | None = None) -> str:
    """
    Encode a document to a payload string.

    `doc` may be a parsed JSON document or a plain string. Only a profile
    needs JSON — it has a schema to satisfy. Packing takes either: JSON is
    minified first, which is free and usually saves a fifth, and a string is
    packed exactly as it was given, because for plain content every byte is
    content.
    """
    if profile is None:
        body = doc if isinstance(doc, str) else minify(doc)
        return f"HZ1:P{codec}:{base45_encode(compress(body.encode(), codec))}"
    if isinstance(doc, str):
        raise ValueError("a profile encodes a JSON document against its schema — "
                         "this input is not JSON; use --packed instead")
    tup = schema_encode(doc, profile.schema) if profile.schema else doc
    version = profile.config.get("dictVersion", 1)
    # A profile names a codec, but the PAYLOAD HEADER is what a decoder reads,
    # so the letter can be overridden per code and the dictionary is just
    # bytes to all three codecs.  Until now --codec was accepted and silently
    # ignored whenever a profile was used, which is worse than refusing it.
    k = override or profile.codec
    _no_dictionary(k in AU_CODEC)
    packed = compress(minify(tup).encode(), k, profile.dictionary(version))
    suffix = f".{version}" if version > 1 else ""
    return f"HZ1:R{k}{profile.id}{suffix}:{base45_encode(packed)}"


# --------------------------------------------------------- the binary frame
#
# A QR code in byte mode carries the codec's bytes as they are: no Base45, one
# marker byte.  The frame is an exact re-packaging of a text payload, so every
# rule (decoding, decryption, limits) stays on the text form and this is the
# only code that knows the frame exists.  codecs/FORMAT.md is the contract.
_BIN_P = {"A": 0xA1, "B": 0xB1, "Z": 0xC1, "D": 0xD2}
_BIN_F = {"A": 0xFA, "B": 0xFB, "Z": 0xFC, "D": 0xFD}
_BIN_P_REV = {v: k for k, v in _BIN_P.items()}
_BIN_F_REV = {v: k for k, v in _BIN_F.items()}


def payload_to_binary(payload: str) -> bytes:
    s = re.sub(r"[\r\n\t]+", "", payload)
    m = _HZ1_P.match(s)
    if m:
        return bytes([_BIN_P[m[1]]]) + base45_decode(m[2])
    m = _HZ1_F.match(s)
    if m:
        return bytes([_BIN_F[m[1]]]) + m[2].encode("ascii") + base45_decode(m[3])
    raise ValueError(
        "only the packed forms have a binary frame (HZ1:P<K>: and "
        "HZ1:F<K><SALT>:); a profile or key-record payload stays text")


def payload_from_binary(data: bytes) -> str:
    if not data:
        raise ValueError("empty payload")
    k = _BIN_P_REV.get(data[0])
    if k:
        if len(data) < 2:
            raise ValueError("binary frame with no body")
        return f"HZ1:P{k}:{base45_encode(data[1:])}"
    k = _BIN_F_REV.get(data[0])
    if k:
        salt = data[1:7]
        if len(data) < 8 or any(chr(c) not in _SALT_ALPHABET for c in salt):
            raise ValueError("binary frame with a damaged salt")
        return f"HZ1:F{k}{salt.decode('ascii')}:{base45_encode(data[7:])}"
    raise ValueError(f"unknown binary frame marker 0x{data[0]:02X}")


def is_binary_frame(data: bytes) -> bool:
    return bool(data) and data[0] >= 0x80


# ------------------------------------------------------- the password store
#
# A password belongs to a PROFILE, not to a code: one password opens every
# code packed against that profile, which is why a reader is given it once.
# The site keeps one per profile in the browser; this is the same thing for
# a terminal, so a script can decode without putting a password on the
# command line where `ps` and the shell history can see it.

CODE_STORE = Path(
    os.environ.get("XDG_CONFIG_HOME") or (Path.home() / ".config")) / "hzqr" / "codes.json"


def read_codes() -> dict:
    try:
        return json.loads(CODE_STORE.read_text())
    except Exception:
        return {}


def code_for(profile_id: str | None) -> str | None:
    return read_codes().get(profile_id or "-")


def save_code(profile_id: str | None, code: str) -> Path:
    CODE_STORE.parent.mkdir(parents=True, exist_ok=True)
    codes = read_codes()
    codes[profile_id or "-"] = code
    # 0600 before anything is written: a password file the rest of the
    # machine can read is not a store, it is a disclosure.
    fd = os.open(CODE_STORE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        json.dump(codes, f, indent=1)
    os.chmod(CODE_STORE, 0o600)
    return CODE_STORE


def resolve_code(given: str | None, profile_id: str | None) -> str | None:
    """A password from the command line, else from the store, else none."""
    if given == "-":
        return sys.stdin.readline().strip()
    return given or code_for(profile_id)


# ------------------------------------------------------- fetch-free encoding

_SALT_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"


def new_salt(n: int = 6) -> str:
    """Rejection sampling, not modulo: 256 % 31 != 0, so modulo would make
    the first eight symbols likelier and quietly cost entropy."""
    import secrets
    out = ""
    while len(out) < n:
        b = secrets.randbits(8)
        if b >= 248:
            continue
        out += _SALT_ALPHABET[b % 31]
    return out


def encode_free(doc, code: str, profile: "Profile | None" = None,
                codec: str = "B") -> str:
    """Build an HZ1:F payload. NO SERVER, no key record, nothing stored.

    The envelope travels in the header and the password is the reader's own,
    so a code made here can be read by anyone who has the profile and the
    password -- offline, with every server in the world gone. That is the
    whole point of the form, and it is why this function makes no network
    call of any kind.
    """
    enc = _enc()
    if not code:
        raise ValueError("the fetch-free form has no secret but the password")

    if profile is None:
        body = doc if isinstance(doc, str) else minify(doc)
        plain = _sealed_stream(compress(body.encode(), codec), body.encode(), codec)
        pid, version, head_codec = "", 0, codec
    else:
        if isinstance(doc, str):
            raise ValueError("a profile encodes a JSON document against its "
                             "schema — this input is not JSON; use --packed")
        tup = schema_encode(doc, profile.schema) if profile.schema else doc
        version = profile.config.get("dictVersion", 1)
        raw = minify(tup).encode()
        plain = _sealed_stream(compress(raw, profile.codec, profile.dictionary(version)),
                               raw, profile.codec)
        pid, head_codec = profile.id, profile.codec

    if len(plain) < enc.MIN_BYTES:
        raise ValueError(
            f"hZqr-E1 refuses payloads under {enc.MIN_BYTES} bytes and this "
            f"one is {len(plain)}. Padding up to the floor would need a "
            "length field, and a length field is growth."
            + (f" Profile {pid} compressed this document to almost nothing, "
               "which is the dictionary working as intended — pack it "
               "without the profile to encrypt it." if pid else ""))

    salt = new_salt()
    tweak = enc.build_tweak("F", salt, head_codec, pid,
                            f"dict-v{version}" if pid else "", None)
    key = enc.derive_code_key(
        enc.derive_profile_key(code, pid, version if pid else 0), salt)
    cipher = enc.seal(key, tweak, plain, None)

    if not pid:
        return f"HZ1:F{head_codec}{salt}:{base45_encode(cipher)}"
    suffix = f".{version}" if version > 1 else ""
    return f"HZ1:F{head_codec}{pid}{suffix}.{salt}:{base45_encode(cipher)}"


def encode_via_server(text: str, suite: str, code: str, base: str,
                      profile_id: str | None = None, codec: str = "B",
                      one_time: bool = False) -> dict:
    """Suites K, P and L need a key record, which only the server can mint.

    This is the one place the CLI goes to the web to CREATE something, and
    it is unavoidable: revocation and one-time delivery are properties of a
    record held somewhere, and a record held here would be a record nobody
    else could reach.
    """
    body = {
        "json": text,
        "type": "profile" if profile_id else "packed",
        "codec": codec,
        "encrypt": {"suite": suite, "code": code, "oneTime": one_time},
    }
    if profile_id:
        body["profile"] = profile_id
    req = urllib.request.Request(
        f"{base.rstrip('/')}/api/encode",
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf8", "replace")
        try:
            detail = json.loads(detail).get("error", detail)
        except Exception:
            pass
        raise ValueError(f"the server refused: {detail}") from None


# ----------------------------------------------------------------- QR image

def write_qr(payload: str, out: str, ecc: str = "L", size: int = 4,
             margin: int = 4) -> str:
    """Render the payload with qrencode, which is in Ubuntu's archive.

    Shelling out rather than vendoring a QR encoder: the server does the
    same, and qrencode is the reference for whether a payload actually fits.
    An estimate is not an answer; the encoder saying yes is.

    `size` is pixels per module and `margin` the quiet zone in modules. Both
    matter for print: a version 40 code is 177 modules across, so at the
    default 4 pixels it is 708 px, which is too coarse to scan reliably off
    paper. Raise `size` for print, lower it for a screen.
    """
    if not shutil.which("qrencode"):
        raise ValueError(
            "qrencode is not installed — `sudo apt install qrencode`. It is "
            "what decides whether a payload really fits, so nothing here "
            "guesses in its place.")
    fmt = {"png": "PNG", "svg": "SVG", "eps": "EPS"}.get(
        out.rsplit(".", 1)[-1].lower(), "PNG")
    cmd = ["qrencode", "-t", fmt, "-l", ecc, "-s", str(size), "-m",
           str(margin), "-o", out]
    r = subprocess.run(cmd, input=payload.encode(), capture_output=True)
    if r.returncode != 0:
        raise ValueError(
            f"qrencode refused this payload, which means it does not fit in "
            f"one QR code at error correction {ecc}: "
            + r.stderr.decode("utf8", "replace").strip())
    return out


def read_qr(image: str) -> str:
    """Read a payload back out of a QR image, closing the loop.

    zbarimg rather than a vendored decoder, for the same reason as above,
    and --raw because the payload is the payload: zbar's default prefixes
    the symbology name, which would corrupt it.
    """
    if not shutil.which("zbarimg"):
        raise ValueError(
            "zbarimg is not installed — `sudo apt install zbar-tools`.")
    r = subprocess.run(["zbarimg", "-q", "--raw", image], capture_output=True)
    if r.returncode != 0 or not r.stdout.strip():
        raise ValueError(
            f"no QR code found in {image}: "
            + (r.stderr.decode("utf8", "replace").strip() or "nothing decoded"))
    # A byte-mode symbol is a binary frame, and --raw alone would hand it over
    # re-encoded as text.  Ask again for the symbol's bytes when the text does
    # not look like a text payload; no text payload starts above ASCII.
    try:
        text = r.stdout.decode("utf8").rstrip("\n")
    except UnicodeDecodeError:
        text = ""
    if not text or ord(text[0]) >= 0x80:
        b = subprocess.run(["zbarimg", "-q", "--raw", "--oneshot", "-Sbinary", image],
                           capture_output=True).stdout
        if is_binary_frame(b):
            return payload_from_binary(b)
    # zbarimg appends a newline of its own; a payload never ends in one.
    return text


def describe_payload(payload: str) -> dict:
    """Everything the payload says about itself, without decoding it.

    Deliberately reads only the header: this is what a reader can know
    before it has a password, a profile or a network, which is also exactly
    what an onlooker can know. Seeing that listed is the honest way to show
    what an encrypted code does and does not hide.
    """
    s = re.sub(r"[\r\n\t]+", "", payload)
    out = {"chars": len(s), "payload": s}

    m = _HZ1_F_PROF.match(s)
    if m:
        out.update(kind="encrypted, fetch-free", codec=m[1], profile=m[2],
                   dictVersion=int(m[3]) if m[3] else 1, salt=m[4],
                   body=len(m[5]), needsServer=False, needsPassword=True)
        return out
    m = _HZ1_F.match(s)
    if m:
        out.update(kind="encrypted, fetch-free", codec=m[1], profile=None,
                   dictVersion=None, salt=m[2], body=len(m[3]),
                   needsServer=False, needsPassword=True)
        return out
    m = _HZ1_E.match(s)
    if m:
        out.update(kind="encrypted, key record", codec=None, profile=None,
                   keyId=m[1], body=len(m[2]), needsServer=True,
                   needsPassword=None)
        return out
    m = _HZ1_R.match(s)
    if m:
        out.update(kind="profile", codec=m[1], profile=m[2],
                   dictVersion=int(m[3]) if m[3] else 1, body=len(m[4]),
                   needsServer=False, needsPassword=False)
        return out
    m = _HZ1_P.match(s)
    if m:
        out.update(kind="packed", codec=m[1], profile=None, body=len(m[2]),
                   needsServer=False, needsPassword=False)
        return out
    if re.match(r"^HTTPS?://[^/]+/R/[A-Z2-9]{8}/?$", s, re.I):
        out.update(kind="link", needsServer=True, needsPassword=False)
        return out
    bare = _bare_candidate(s)
    if bare:
        # Said as a possibility, because that is all the string supports.
        out.update(kind="plain text or legacy -- or an encrypted code without "
                        "its HZ1:E label; only the key server can tell",
                   possibleKeyId=bare[0], body=len(bare[1]),
                   needsServer=None, needsPassword=None)
        return out
    out.update(kind="plain text or legacy", needsServer=False,
               needsPassword=False)
    return out


_CODEC_NAMES = {"B": "brotli", "Z": "zstd", "D": "DaVinci (model set 2)",
                "A": "Aurgus (model set 1)"}


def inspect_payload(payload: str) -> list[str]:
    """`describe_payload` as lines a person reads."""
    d = describe_payload(payload)
    rows = [("kind", d["kind"]), ("characters", d["chars"])]
    if d.get("body") is not None:
        rows.append(("header / body", f"{d['chars'] - d['body']} / {d['body']}"))
    if d.get("codec"):
        rows.append(("codec", _CODEC_NAMES.get(d["codec"], d["codec"])))
    if d.get("profile"):
        rows.append(("profile", d["profile"]))
        rows.append(("dictionary", f"v{d.get('dictVersion', 1)}"))
    if d.get("keyId"):
        rows.append(("key record", d["keyId"]))
    if d.get("salt"):
        rows.append(("salt", d["salt"]))
    if d.get("possibleKeyId"):
        rows.append(("key record, if it is one", d["possibleKeyId"]))
    rows.append(("needs the server",
                 "to find out" if d["needsServer"] is None
                 else "yes" if d["needsServer"] else "no"))
    if d["needsPassword"] is not None:
        rows.append(("needs a password", "yes" if d["needsPassword"] else "no"))
    elif d["kind"].startswith("encrypted"):
        rows.append(("needs a password", "the key record says"))

    # What an onlooker learns from the symbol alone, which is the part worth
    # being explicit about.
    if d["kind"].startswith("encrypted"):
        visible = ["the length"]
        if d.get("profile"):
            visible.append(f"the document kind ({d['profile']})")
        if d.get("keyId"):
            visible.append("an opaque key id")
        rows.append(("visible without the password", ", ".join(visible)))

    w = max(len(k) for k, _ in rows)
    return [f"{k.ljust(w)}  {v}" for k, v in rows]


# ------------------------------------------------------------------- CLI
# ------------------------------------------------------------------- CLI
#
# Every stage of the pipeline is its own subcommand as well as being part of
# `encode`/`decode`, because the pipeline is the thing worth seeing:
#
#   hzqr compress --id R5ZTD5 < doc.json \
#     | hzqr encrypt --code HEMLIGT --id R5ZTD5 --salt ABC123 \
#     | hzqr base45
#
# produces exactly the body `hzqr encode` would, and each pipe shows what
# that step cost. The stages read and write RAW BYTES on stdin and stdout so
# they compose with the rest of the shell; only `base45` turns bytes into
# the text a QR code carries.

def _stdin_bytes() -> bytes:
    return sys.stdin.buffer.read()


def _out_bytes(b: bytes) -> None:
    sys.stdout.buffer.write(b)


def _profile_from(a, need_json=False):
    """--id looks in the local catalogue, --config points at a file."""
    config = getattr(a, "config", None)
    if not config and getattr(a, "id", None):
        config = local_profile(a.id)
        if not config:
            raise ValueError(
                f"profile {a.id} is not installed — run `hzqr bundle` for the "
                f"whole catalogue, or `hzqr fetch --id {a.id}`")
    return Profile(config, getattr(a, "offline", False)) if config else None


def _read_document():
    raw = sys.stdin.read()
    try:
        doc = json.loads(raw)
        return raw if not isinstance(doc, (dict, list)) else doc
    except ValueError:
        return raw


def _tweak_for(a, salt, profile):
    """The same tweak the payload layer builds, so the raw stages compose
    into a payload a real decoder accepts rather than into something that
    only round-trips against itself."""
    enc = _enc()
    if profile is None:
        return enc.build_tweak("F", salt, a.codec, "", "", None)
    version = profile.config.get("dictVersion", 1)
    return enc.build_tweak("F", salt, profile.codec, profile.id,
                           f"dict-v{version}", None)


def main(argv=None):
    ap = argparse.ArgumentParser(
        prog="hzqr", description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)

    def profile_flags(x, offline=True):
        x.add_argument("--id", help="profile id from the local catalogue")
        x.add_argument("--config", help="a profile configuration file")
        if offline:
            x.add_argument("--offline", action="store_true",
                           help="never touch the network")

    def crypto_flags(x):
        x.add_argument("--code", help="the password; '-' reads it from stdin. "
                                      "Omitted, the store is consulted.")
        x.add_argument("--base", default=KEY_BASE,
                       help="the hzqr server, for key records and suites K/P/S")

    def qr_flags(x):
        x.add_argument("--qr", metavar="FILE",
                       help="also write the QR code (.png, .svg or .eps)")
        x.add_argument("--ecc", default="L", choices=["L", "M", "Q", "H"],
                       help="error correction: L 7%%, M 15%%, Q 25%%, H 30%%")
        x.add_argument("--size", type=int, default=4,
                       help="pixels per module (default 4)")
        x.add_argument("--margin", type=int, default=4,
                       help="quiet zone in modules (default 4)")

    # ---------------------------------------------------------- catalogue
    b = sub.add_parser("bundle", help="install the whole catalogue locally")
    b.add_argument("--dir", help="where to unpack (default: XDG data dir)")

    f = sub.add_parser("fetch", help="download one profile and its dictionaries")
    f.add_argument("--id", required=True)
    f.add_argument("--base", default=DEFAULT_BASE, help="the catalogue, not the server")
    f.add_argument("--dir", default=".")

    sub.add_parser("profiles", help="list the locally installed profiles")

    # ------------------------------------------------------- the whole way
    class _CodecGiven(argparse.Action):
        """argparse cannot tell its own default from a letter the user typed,
        and here the difference decides a format question: a profile names its
        codec, so --codec means OVERRIDE only when it was actually passed."""

        def __call__(self, parser_, ns, values, option_string=None):
            setattr(ns, self.dest, values)
            setattr(ns, "codec_given", True)

    e = sub.add_parser("encode", help="a document on stdin to a payload")
    profile_flags(e)
    e.add_argument("--packed", action="store_true",
                   help="self-contained: no profile, no dictionary")
    e.add_argument("--codec", default="B", choices=["B", "Z", "D", "A"],
                   action=_CodecGiven,
                   help="B = brotli (default), Z = zstd, D = DaVinci.  With a "
                        "profile this OVERRIDES the letter the profile names; "
                        "D needs the davinci binary at both ends")
    e.add_argument("--binary", action="store_true",
                   help="write the binary frame (for a QR code in byte mode) "
                        "instead of the text payload; packed forms only")
    e.add_argument("--suite", choices=["F", "L", "K", "P", "S"],
                   help="encrypt: F fetch-free (local, no server); "
                        "L/K/P/S need the server to mint a key record. "
                        "S keeps its secret on the server, which then "
                        "allows five wrong passwords per quarter of an hour")
    e.add_argument("--one-time", action="store_true",
                   help="suite P: destroy the matrix on first delivery")
    e.add_argument("--save-code", action="store_true",
                   help="remember the password for this profile")
    crypto_flags(e)
    qr_flags(e)

    d = sub.add_parser("decode", help="a payload to the document it carried")
    d.add_argument("--payload", help="the payload; omitted, read from stdin")
    d.add_argument("--payload-file", metavar="FILE",
                   help="read the payload, text or binary frame, from FILE")
    d.add_argument("--image", metavar="FILE",
                   help="read the payload out of a QR image instead")
    profile_flags(d)
    crypto_flags(d)
    d.add_argument("--save-code", action="store_true",
                   help="remember the password that worked, for this profile")

    i = sub.add_parser("inspect", help="everything a payload says about itself")
    i.add_argument("--payload")
    i.add_argument("--image", metavar="FILE")

    # ------------------------------------------------------- single stages
    c = sub.add_parser("compress", help="stage: document on stdin to compressed bytes")
    profile_flags(c)
    c.add_argument("--codec", default="B", choices=["B", "Z", "D", "A"])

    x = sub.add_parser("decompress", help="stage: compressed bytes to the document")
    profile_flags(x)
    x.add_argument("--codec", default="B", choices=["B", "Z", "D", "A"])

    en = sub.add_parser("encrypt", help="stage: bytes on stdin to ciphertext")
    profile_flags(en, offline=False)
    en.add_argument("--codec", default="B", choices=["B", "Z", "D", "A"])
    en.add_argument("--salt", help="6 characters; generated and reported if omitted")
    en.add_argument("--code", help="the password; '-' reads it from stdin")

    de = sub.add_parser("decrypt", help="stage: ciphertext on stdin to bytes")
    profile_flags(de, offline=False)
    de.add_argument("--codec", default="B", choices=["B", "Z", "D", "A"])
    de.add_argument("--salt", required=True, help="the 6 characters from the header")
    de.add_argument("--code", help="the password; '-' reads it from stdin")

    b45 = sub.add_parser("base45", help="stage: bytes to the QR alphabet")
    b45.add_argument("--decode", action="store_true", help="the other direction")

    q = sub.add_parser("qr", help="a payload to a QR image")
    q.add_argument("--payload", help="omitted, read from stdin")
    q.add_argument("--out", required=True, metavar="FILE")
    qr_flags(q)

    r = sub.add_parser("read", help="a QR image to the payload it carries")
    r.add_argument("--image", required=True, metavar="FILE")

    # ------------------------------------------------------ password store
    k = sub.add_parser("codes", help="the per-profile password store")
    k.add_argument("action", choices=["list", "set", "forget"])
    k.add_argument("--id", help="the profile, or omitted for packed codes")
    k.add_argument("--code", help="the password; '-' reads it from stdin")

    a = ap.parse_args(argv)
    try:
        return _run(a, ap)
    except Exception as exc:
        print(f"hzqr: {exc}", file=sys.stderr)
        return 1


def _run(a, ap):
    if a.cmd == "bundle":
        print(install_bundle(a.dir))
        return 0
    if a.cmd == "fetch":
        print(fetch(a.id, a.base, a.dir))
        return 0

    if a.cmd == "profiles":
        seen = {}
        for d in catalogue_dirs():
            if not d.is_dir():
                continue
            for pdir in sorted(d.iterdir()):
                cfg = pdir / "profile.json"
                if pdir.is_dir() and cfg.is_file() and pdir.name not in seen:
                    seen[pdir.name] = json.loads(cfg.read_text())
        if not seen:
            print("no profiles installed — run `hzqr bundle`", file=sys.stderr)
            return 4
        for pid, m in sorted(seen.items()):
            print(f"{pid}\t{m.get('codec', 'B')}\tv{m.get('dictVersion', 1)}\t"
                  f"{m.get('name', '')}")
        return 0

    if a.cmd == "codes":
        if a.action == "list":
            codes = read_codes()
            if not codes:
                print("no stored passwords", file=sys.stderr)
                return 4
            # The passwords themselves are NOT printed: a store exists so a
            # password stops appearing on screens and in shell history.
            for pid in sorted(codes):
                print(f"{'(packed)' if pid == '-' else pid}\t{len(codes[pid])} chars")
            print(f"\n{CODE_STORE}", file=sys.stderr)
            return 0
        if a.action == "set":
            code = resolve_code(a.code, None)
            if not code:
                raise ValueError("codes set needs --code (or --code - for stdin)")
            path = save_code(a.id, code)
            print(f"stored for {a.id or '(packed)'} in {path}", file=sys.stderr)
            return 0
        codes = read_codes()
        if codes.pop(a.id or "-", None) is None:
            print(f"nothing stored for {a.id or '(packed)'}", file=sys.stderr)
            return 4
        CODE_STORE.parent.mkdir(parents=True, exist_ok=True)
        fd = os.open(CODE_STORE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as fh:
            json.dump(codes, fh, indent=1)
        print(f"forgotten: {a.id or '(packed)'}", file=sys.stderr)
        return 0

    # --------------------------------------------------------- the stages
    if a.cmd == "base45":
        if a.decode:
            _out_bytes(base45_decode(sys.stdin.read().strip()))
        else:
            print(base45_encode(_stdin_bytes()))
        return 0

    if a.cmd == "compress":
        prof = _profile_from(a)
        doc = _read_document()
        if prof is None:
            body = doc if isinstance(doc, str) else minify(doc)
            _out_bytes(compress(body.encode(), a.codec))
            return 0
        if isinstance(doc, str):
            raise ValueError("a profile encodes JSON; this input is not JSON")
        tup = schema_encode(doc, prof.schema) if prof.schema else doc
        version = prof.config.get("dictVersion", 1)
        _out_bytes(compress(minify(tup).encode(),
                            prof.codec, prof.dictionary(version)))
        return 0

    if a.cmd == "decompress":
        prof = _profile_from(a)
        raw = _stdin_bytes()
        if prof is None:
            _out_bytes(decompress(raw, a.codec))
            return 0
        version = prof.config.get("dictVersion", 1)
        out = decompress(raw, prof.codec, prof.dictionary(version))
        packed = json.loads(out)
        doc = schema_decode(packed, prof.schema) if prof.schema else packed
        print(json.dumps(doc, indent=2, ensure_ascii=False))
        return 0

    if a.cmd in ("encrypt", "decrypt"):
        enc = _enc()
        prof = _profile_from(a)
        code = resolve_code(a.code, prof.id if prof else None)
        if not code:
            raise ValueError("no password: pass --code, or store one with "
                             "`hzqr codes set`")
        salt = a.salt or (new_salt() if a.cmd == "encrypt" else None)
        if len(salt) != 6:
            raise ValueError("--salt must be exactly 6 characters")
        key = enc.derive_code_key(
            enc.derive_profile_key(code, prof.id if prof else "",
                                   prof.config.get("dictVersion", 1) if prof else 0),
            salt)
        tweak = _tweak_for(a, salt, prof)
        data = _stdin_bytes()
        if a.cmd == "encrypt":
            _out_bytes(enc.seal(key, tweak, data, None))
            # To stderr, so a pipe carries only the ciphertext: without the
            # salt the bytes just written can never be decrypted.
            print(f"salt: {salt}", file=sys.stderr)
        else:
            _out_bytes(enc.open_(key, tweak, data, None))
        return 0

    # ------------------------------------------------------------- QR
    if a.cmd == "qr":
        payload = a.payload if a.payload else sys.stdin.read().strip()
        print(write_qr(payload, a.out, a.ecc, a.size, a.margin), file=sys.stderr)
        return 0

    if a.cmd == "read":
        print(read_qr(a.image))
        return 0

    if a.cmd == "inspect":
        payload = a.payload or (read_qr(a.image) if a.image else sys.stdin.read().strip())
        for rad in inspect_payload(payload):
            print(rad)
        return 0

    # --------------------------------------------------- encode and decode
    if a.cmd == "decode":
        if a.payload:
            payload = a.payload
        elif a.image:
            payload = read_qr(a.image)
        else:
            # A binary frame is bytes, so stdin is read as bytes and looked at
            # before anything decodes it as text.
            raw = (Path(a.payload_file).read_bytes() if a.payload_file
                   else sys.stdin.buffer.read())
            payload = (payload_from_binary(raw) if is_binary_frame(raw)
                       else raw.decode("utf-8"))
        prof = _profile_from(a)
        hint = describe_payload(payload).get("profile")
        code = resolve_code(a.code, hint or (prof.id if prof else None))
        out = decode(payload, prof, code=code, base=a.base,
                     offline=getattr(a, "offline", False))
        if a.save_code and code:
            save_code(hint or (prof.id if prof else None), code)
        print(out if isinstance(out, str)
              else json.dumps(out, indent=2, ensure_ascii=False))
        return 0

    # encode
    prof = _profile_from(a)
    if not prof and not a.packed:
        raise ValueError("encode needs --id, --config or --packed")
    doc = _read_document()

    # The encrypted suites bind the codec letter into the key-derivation
    # tweak, built in three places that do not see this override.  A mismatch
    # there does not fail as an error - it decrypts to garbage and reads as a
    # mistyped password - so the override is refused rather than risked.
    override = a.codec if getattr(a, "codec_given", False) else None
    if prof and a.codec in AU_CODEC and override:
        _no_dictionary(True)
    if override and a.suite is not None and prof:
        raise ValueError(
            "--codec cannot be overridden for an encrypted code: the codec "
            "letter is part of the key-derivation tweak.  Set the codec in "
            "the profile instead.")
    if a.suite is None:
        payload = encode(doc, prof, a.codec, override)
    elif a.suite == "F":
        code = resolve_code(a.code, prof.id if prof else None)
        if not code:
            raise ValueError(
                "the fetch-free form has no secret but the password: pass "
                "--code, or store one with `hzqr codes set`")
        payload = encode_free(doc, code, prof, a.codec)
        if a.save_code:
            save_code(prof.id if prof else None, code)
    else:
        code = resolve_code(a.code, prof.id if prof else None)
        if not code:
            raise ValueError(f"suite {a.suite} needs a password")
        text = doc if isinstance(doc, str) else minify(doc)
        svar = encode_via_server(text, a.suite, code, a.base,
                                 prof.id if prof else None,
                                 prof.codec if prof else a.codec, a.one_time)
        payload = svar["payload"]
        print(f"key {svar['keyId']} (suite {svar['suite']}) — minted on "
              f"{a.base}; deleting it makes this code unreadable forever",
              file=sys.stderr)
        if a.save_code:
            save_code(prof.id if prof else None, code)

    if getattr(a, "binary", False):
        _out_bytes(payload_to_binary(payload))
    else:
        print(payload)
    if a.qr:
        print(write_qr(payload, a.qr, a.ecc, a.size, a.margin), file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
