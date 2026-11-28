#!/usr/bin/env python3
"""hzqr — encode and decode hzQR payloads from Python.

A third implementation of the format alongside the Node server and the C++
CLI. Same payload grammar, same schema engine, same Base45:

    HZ1:P<K>:<Base45>            packed, self-contained (K: B=brotli, Z=zstd)
    HZ1:R<K><ID>[.<V>]:<Base45>  profile payload; <V> is the dictionary version
    HZ1:E<KEYID>:<Base45>        encrypted; the key id replaces the codec and
                                 the profile id, which move into the key record
    <bare Base45>                legacy: packed zstd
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
    hzqr.py encode --packed [--codec B|Z] < data.json

Install the catalogue once with `bundle` (2.8 MB, 1000 profiles — the
published bundle is still the older synthetic library, not the 81 measured
profiles in the hzqr repository) and every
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
    """Download and unpack the catalogue bundle (2.8 MB)."""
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


def compress(data: bytes, codec: str = "B", dictionary: bytes | None = None) -> bytes:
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
class Profile:
    """A profile configuration plus its dictionaries, loaded from disk."""

    def __init__(self, config_path: str | Path, offline: bool = False):
        self.path = Path(config_path)
        self.config = json.loads(self.path.read_text(encoding="utf8"))
        if self.config.get("format") != "hzqr-profile-1":
            raise ValueError('not an hzQR profile config (expected "hzqr-profile-1")')
        if self.config.get("hasJsCodec"):
            raise ValueError(f'profile {self.config["id"]} uses a custom JS codec — '
                             "web only, not supported here")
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
# Two disjoint fetch-free forms: with a profile there is always a dot before
# the salt, without one there is none, so neither can match the other.
_HZ1_F_PROF = re.compile(
    r"^HZ1:F([BZ])([A-Z2-9]{6})\.(?:([0-9]+)\.)?([A-Z2-9]{6}):(.+)$", re.S)
_HZ1_F = re.compile(r"^HZ1:F([BZ])([A-Z2-9]{6}):(.+)$", re.S)
_HZ1_P = re.compile(r"^HZ1:P([BZ]):(.+)$", re.S)
_HZ1_R = re.compile(r"^HZ1:R([BZ])([A-Z2-9]{6})(?:\.(\d+))?:(.+)$", re.S)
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
            return _content(decompress(plain, codec))
        if profile is None:
            local = local_profile(profile_id)
            if not local:
                raise ValueError(
                    f"profile {profile_id} is not installed — run "
                    f"`hzqr.py bundle` or `hzqr.py fetch --id {profile_id}`")
            profile = Profile(local)
        raw = decompress(plain, codec, profile.dictionary(version or 1))
        packed = json.loads(raw)
        return schema_decode(packed, profile.schema) if profile.schema else packed
    except ValueError as e:
        if "is not installed" in str(e):
            raise
        raise ValueError(
            "wrong password, or the code was damaged. These are "
            "indistinguishable: an authentication tag would have told them "
            "apart, and a tag would have made the code longer.") from None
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
    key = enc.derive_key(bytes.fromhex(record["material"]), key_id, code or None)
    pad = bytes.fromhex(record["pad"]) if record.get("pad") else None
    plain = enc.open_(key, tweak, base45_decode(body), pad)

    # From here it is an ordinary packed or profile payload. A wrong password
    # fails HERE, in decompression, because there is no tag to fail on -- that
    # is what zero growth costs, and the plaintext's own redundancy is what
    # does the rejecting (measured at >=16.9 bits).
    pid = env.get("profile")
    try:
        if not pid:
            return _content(decompress(plain, env["codec"]))
        if profile is None:
            local = local_profile(pid)
            if not local:
                raise ValueError(
                    f"profile {pid} is not installed — run `hzqr.py bundle` "
                    f"or `hzqr.py fetch --id {pid}`")
            profile = Profile(local)
        raw = decompress(plain, env["codec"], profile.dictionary(version or 1))
        packed = json.loads(raw)
        return schema_decode(packed, profile.schema) if profile.schema else packed
    except ValueError:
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
            # No --config: look in the local catalogue before giving up. That
            # is the normal case once the bundle is installed.
            local = local_profile(m[2])
            if local:
                profile = Profile(local)
            else:
                raise ValueError(
                    f"profile {m[2]} is not installed — run `hzqr.py bundle` "
                    f"for the catalogue, or `hzqr.py fetch --id {m[2]}`")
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
        if frag[:1] in ("B", "Z"):
            return _content(decompress(_b64url(frag[1:]), frag[0]))
        raise ValueError("could not decode the fragment")

    # Bare Base45 has no header naming the codec, so a wrong guess can still
    # "decompress" into noise. Only JSON is accepted here — parsing is what
    # confirms the guess. Non-JSON content always carries an HZ1: header.
    if all(c in _B45REV for c in s):
        raw = base45_decode(s)
        for k in ("Z", "B"):
            try:
                v = json.loads(decompress(raw, k))
                if isinstance(v, (dict, list)):
                    return v
            except Exception:
                continue
    raise ValueError("unrecognized payload format")


def _b64url(s: str) -> bytes:
    import base64
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def encode(doc, profile: Profile | None = None, codec: str = "B") -> str:
    """
    Encode a document to a payload string.

    `doc` may be a parsed JSON document or a plain string. Only a profile
    needs JSON — it has a schema to satisfy. Packing takes either: JSON is
    minified first, which is free and usually saves a fifth, and a string is
    packed exactly as it was given, because for plain content every byte is
    content.
    """
    if profile is None:
        body = doc if isinstance(doc, str) else json.dumps(doc, ensure_ascii=False)
        return f"HZ1:P{codec}:{base45_encode(compress(body.encode(), codec))}"
    if isinstance(doc, str):
        raise ValueError("a profile encodes a JSON document against its schema — "
                         "this input is not JSON; use --packed instead")
    tup = schema_encode(doc, profile.schema) if profile.schema else doc
    version = profile.config.get("dictVersion", 1)
    packed = compress(json.dumps(tup, ensure_ascii=False).encode(),
                      profile.codec, profile.dictionary(version))
    suffix = f".{version}" if version > 1 else ""
    return f"HZ1:R{profile.codec}{profile.id}{suffix}:{base45_encode(packed)}"


# ------------------------------------------------------------------- CLI
def main(argv=None):
    ap = argparse.ArgumentParser(prog="hzqr.py", description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)

    b = sub.add_parser("bundle", help="install the whole catalogue locally (2.8 MB)")
    b.add_argument("--dir", help="where to unpack (default: XDG data dir)")

    f = sub.add_parser("fetch", help="download a profile and its dictionaries")
    f.add_argument("--id", required=True)
    f.add_argument("--base", default=DEFAULT_BASE)
    f.add_argument("--dir", default=".")

    d = sub.add_parser("decode", help="decode a payload to JSON")
    d.add_argument("--config")
    d.add_argument("--payload")
    d.add_argument("--offline", action="store_true")
    d.add_argument("--code", help="the scramble password, for an HZ1:E payload")
    d.add_argument("--base", default=KEY_BASE,
                   help="where to fetch an encrypted code's key record "
                        "(the hzqr server, not the catalogue)")

    e = sub.add_parser("encode", help="encode JSON from stdin to a payload")
    e.add_argument("--config")
    e.add_argument("--id", help="lock to this profile id from the local catalogue")
    e.add_argument("--packed", action="store_true")
    e.add_argument("--codec", default="B", choices=["B", "Z"])
    e.add_argument("--offline", action="store_true")

    a = ap.parse_args(argv)
    try:
        if a.cmd == "bundle":
            print(install_bundle(a.dir))
            return 0
        if a.cmd == "fetch":
            print(fetch(a.id, a.base, a.dir))
            return 0
        # --id locks to a profile from the local catalogue; --config points at
        # a file. The id is the convenient one once the bundle is installed.
        config = a.config
        if not config and getattr(a, "id", None):
            config = local_profile(a.id)
            if not config:
                raise ValueError(f"profile {a.id} is not installed — run `hzqr.py bundle`")
        prof = Profile(config, getattr(a, "offline", False)) if config else None
        if a.cmd == "decode":
            payload = a.payload if a.payload else sys.stdin.read()
            out = decode(payload, prof, code=getattr(a, "code", None),
                         base=getattr(a, "base", KEY_BASE),
                         offline=a.offline)
            # A text payload is printed as the text it is, not as a quoted
            # JSON string — the point is to get back what was packed.
            print(out if isinstance(out, str)
                  else json.dumps(out, indent=2, ensure_ascii=False))
        else:
            if not prof and not a.packed:
                raise ValueError("encode needs --config, --id or --packed")
            raw = sys.stdin.read()
            try:
                doc = json.loads(raw)
                if not isinstance(doc, (dict, list)):
                    doc = raw
            except ValueError:
                doc = raw
            print(encode(doc, None if a.packed else prof, a.codec))
        return 0
    except Exception as exc:
        print(f"hzqr: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
