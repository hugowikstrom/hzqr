// hzqr-cli — standalone encoder/decoder for hzQR payloads.
//
// hzQR packs JSON into a single QR code: minify -> schema-encode (optional,
// profile-driven) -> brotli/zstd with a shared dictionary (optional) ->
// Base45 (RFC 9285). This tool mirrors the server implementation at
// https://github.com/hugowikstrom/hzqr (server/*.mjs) and works offline from
// a downloaded profile configuration.
//
// Payload grammar:
//   HZ1:P<K>:<Base45>            packed, self-contained (K: B=brotli, Z=zstd)
//   HZ1:R<K><ID>[.<V>]:<Base45>  profile payload; <ID> is a 6-char profile id,
//                                <V> is the dictionary version (absent = 1)
//   <bare Base45>                legacy format: packed zstd
//   ...#<base64url>              legacy fragment: zstd (or <K><base64url>)
//
// Dictionaries are versioned and IMMUTABLE. A brotli raw dictionary is an LZ
// prefix: back-reference distances are measured from the start of the data,
// so growing an existing dictionary would shift every distance and break all
// previously printed codes. Hence: extending a profile creates a NEW version,
// payloads carry the version they were packed with, and old versions are
// kept forever. An internet-connected reader upgrades itself: when a payload
// names a dictionary version that is missing locally, it is fetched on the
// fly from the profile's base URL (disable with --offline).
//
// Commands:
//   hzqr-cli fetch  -i <ID> [-b <base-url>] [-d <dir>]
//       Download profile-<ID>.json plus every dictionary version (uses curl).
//   hzqr-cli decode -c <profile.json> [-p <payload>] [--offline]
//       Decode a payload (argument or stdin) to JSON on stdout.
//   hzqr-cli encode -c <profile.json> [< data.json]
//       Encode JSON from stdin to an HZ1 profile payload on stdout.
//   hzqr-cli encode --packed [-k B|Z] [< data.json]
//       Encode without a profile (self-contained packed payload).
//
// Build: make   (needs libbrotli-dev, libzstd-dev; curl at runtime for fetch)

#include <brotli/decode.h>
#include <brotli/encode.h>
#include <brotli/shared_dictionary.h>
#include <zstd.h>

#include <cctype>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <ctime>
#include <fstream>
#include <iostream>
#include <optional>
#include <regex>
#include <set>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

#include "vendor/json.hpp"
using json = nlohmann::ordered_json;
using bytes = std::vector<uint8_t>;

// ----------------------------------------------------------------- utilities
[[noreturn]] static void die(const std::string& msg) {
  std::cerr << "hzqr-cli: " << msg << "\n";
  std::exit(1);
}

static std::string read_stdin() {
  std::ostringstream ss;
  ss << std::cin.rdbuf();
  return ss.str();
}

static std::optional<bytes> read_file(const std::string& path) {
  std::ifstream f(path, std::ios::binary);
  if (!f) return std::nullopt;
  return bytes(std::istreambuf_iterator<char>(f), std::istreambuf_iterator<char>());
}

static void write_file(const std::string& path, const std::string& data) {
  std::ofstream f(path, std::ios::binary);
  if (!f) die("cannot write " + path);
  f.write(data.data(), (std::streamsize)data.size());
}

static std::string dir_of(const std::string& path) {
  auto p = path.find_last_of('/');
  return p == std::string::npos ? std::string(".") : path.substr(0, p);
}

// --------------------------------------------------------------- Base45
static const std::string B45 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";

static std::string base45_encode(const bytes& in) {
  std::string out;
  out.reserve(in.size() * 3 / 2 + 2);
  size_t i = 0;
  for (; i + 1 < in.size(); i += 2) {
    unsigned v = in[i] * 256u + in[i + 1];
    out += B45[v % 45]; out += B45[(v / 45) % 45]; out += B45[v / 2025];
  }
  if (i < in.size()) {
    unsigned v = in[i];
    out += B45[v % 45]; out += B45[v / 45];
  }
  return out;
}

static bytes base45_decode(const std::string& s) {
  static int rev[256];
  static bool init = false;
  if (!init) { memset(rev, -1, sizeof rev); for (size_t k = 0; k < B45.size(); k++) rev[(unsigned char)B45[k]] = (int)k; init = true; }
  if (s.size() % 3 == 1) throw std::runtime_error("Base45: invalid length");
  bytes out;
  out.reserve(s.size() * 2 / 3 + 1);
  size_t i = 0;
  for (; i + 3 <= s.size(); i += 3) {
    int a = rev[(unsigned char)s[i]], b = rev[(unsigned char)s[i + 1]], c = rev[(unsigned char)s[i + 2]];
    if (a < 0 || b < 0 || c < 0) throw std::runtime_error("Base45: illegal character");
    unsigned v = (unsigned)a + 45u * b + 2025u * c;
    if (v > 0xffff) throw std::runtime_error("Base45: invalid triplet");
    out.push_back((uint8_t)(v >> 8)); out.push_back((uint8_t)(v & 255));
  }
  if (i < s.size()) {
    int a = rev[(unsigned char)s[i]], b = rev[(unsigned char)s[i + 1]];
    if (a < 0 || b < 0) throw std::runtime_error("Base45: illegal tail character");
    unsigned v = (unsigned)a + 45u * b;
    if (v > 0xff) throw std::runtime_error("Base45: invalid tail");
    out.push_back((uint8_t)v);
  }
  return out;
}

static bool looks_like_base45(const std::string& s) {
  for (char c : s) if (B45.find(c) == std::string::npos) return false;
  return !s.empty();
}

// --------------------------------------------------------------- base64url
static bytes base64url_decode(const std::string& s) {
  static const std::string tbl = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  bytes out;
  int acc = 0, nbits = 0;
  for (char c : s) {
    auto p = tbl.find(c);
    if (p == std::string::npos) {
      if (c == '=') continue;
      throw std::runtime_error("base64url: illegal character");
    }
    acc = (acc << 6) | (int)p; nbits += 6;
    if (nbits >= 8) { nbits -= 8; out.push_back((uint8_t)((acc >> nbits) & 0xff)); }
  }
  return out;
}

// ----------------------------------------------------------------- brotli
static bytes brotli_compress(const bytes& in, const bytes* dict) {
  BrotliEncoderState* st = BrotliEncoderCreateInstance(nullptr, nullptr, nullptr);
  if (!st) die("brotli: cannot create encoder");
  BrotliEncoderSetParameter(st, BROTLI_PARAM_QUALITY, 11);
  BrotliEncoderSetParameter(st, BROTLI_PARAM_LGWIN, 24);
  BrotliEncoderPreparedDictionary* pd = nullptr;
  if (dict && !dict->empty()) {
    pd = BrotliEncoderPrepareDictionary(BROTLI_SHARED_DICTIONARY_RAW, dict->size(),
                                        dict->data(), 11, nullptr, nullptr, nullptr);
    if (!pd || !BrotliEncoderAttachPreparedDictionary(st, pd))
      die("brotli: cannot attach dictionary");
  }
  bytes out;
  uint8_t buf[65536];
  const uint8_t* next_in = in.data();
  size_t avail_in = in.size();
  for (;;) {
    uint8_t* next_out = buf;
    size_t avail_out = sizeof buf;
    if (!BrotliEncoderCompressStream(st, BROTLI_OPERATION_FINISH,
                                     &avail_in, &next_in, &avail_out, &next_out, nullptr))
      die("brotli: compression failed");
    out.insert(out.end(), buf, next_out);
    if (BrotliEncoderIsFinished(st)) break;
  }
  if (pd) BrotliEncoderDestroyPreparedDictionary(pd);
  BrotliEncoderDestroyInstance(st);
  return out;
}

static bytes brotli_decompress(const bytes& in, const bytes* dict) {
  BrotliDecoderState* st = BrotliDecoderCreateInstance(nullptr, nullptr, nullptr);
  if (!st) die("brotli: cannot create decoder");
  if (dict && !dict->empty())
    if (!BrotliDecoderAttachDictionary(st, BROTLI_SHARED_DICTIONARY_RAW, dict->size(), dict->data()))
      die("brotli: cannot attach dictionary");
  bytes out;
  uint8_t buf[65536];
  const uint8_t* next_in = in.data();
  size_t avail_in = in.size();
  for (;;) {
    uint8_t* next_out = buf;
    size_t avail_out = sizeof buf;
    BrotliDecoderResult r = BrotliDecoderDecompressStream(st, &avail_in, &next_in,
                                                          &avail_out, &next_out, nullptr);
    out.insert(out.end(), buf, next_out);
    if (r == BROTLI_DECODER_RESULT_SUCCESS) break;
    if (r == BROTLI_DECODER_RESULT_ERROR || r == BROTLI_DECODER_RESULT_NEEDS_MORE_INPUT)
      throw std::runtime_error(std::string("brotli: ") +
        BrotliDecoderErrorString(BrotliDecoderGetErrorCode(st)));
  }
  BrotliDecoderDestroyInstance(st);
  return out;
}

// ------------------------------------------------------------------- zstd
// ZSTD_*_loadDictionary auto-detects: a trained dictionary (magic header)
// is used structurally, anything else as raw content — matching how the
// server builds dictionaries (zstd --train with a raw-prefix fallback).
static bytes zstd_compress(const bytes& in, const bytes* dict) {
  ZSTD_CCtx* c = ZSTD_createCCtx();
  ZSTD_CCtx_setParameter(c, ZSTD_c_compressionLevel, 19);
  if (dict && !dict->empty()) ZSTD_CCtx_loadDictionary(c, dict->data(), dict->size());
  bytes out(ZSTD_compressBound(in.size()));
  size_t n = ZSTD_compress2(c, out.data(), out.size(), in.data(), in.size());
  ZSTD_freeCCtx(c);
  if (ZSTD_isError(n)) throw std::runtime_error(std::string("zstd: ") + ZSTD_getErrorName(n));
  out.resize(n);
  return out;
}

static bytes zstd_decompress(const bytes& in, const bytes* dict) {
  ZSTD_DCtx* d = ZSTD_createDCtx();
  if (dict && !dict->empty()) ZSTD_DCtx_loadDictionary(d, dict->data(), dict->size());
  bytes out;
  bytes buf(1 << 17);
  ZSTD_inBuffer ib{in.data(), in.size(), 0};
  while (ib.pos < ib.size) {
    ZSTD_outBuffer ob{buf.data(), buf.size(), 0};
    size_t r = ZSTD_decompressStream(d, &ob, &ib);
    if (ZSTD_isError(r)) { ZSTD_freeDCtx(d); throw std::runtime_error(std::string("zstd: ") + ZSTD_getErrorName(r)); }
    out.insert(out.end(), buf.data(), buf.data() + ob.pos);
    if (r == 0 && ib.pos >= ib.size) break;
    if (out.size() > (64u << 20)) { ZSTD_freeDCtx(d); throw std::runtime_error("zstd: output too large"); }
  }
  ZSTD_freeDCtx(d);
  return out;
}

static bytes compress_with(char codec, const bytes& in, const bytes* dict) {
  if (codec == 'B') return brotli_compress(in, dict);
  if (codec == 'Z') return zstd_compress(in, dict);
  throw std::runtime_error(std::string("unknown codec: ") + codec);
}
static bytes decompress_with(char codec, const bytes& in, const bytes* dict) {
  if (codec == 'B') return brotli_decompress(in, dict);
  if (codec == 'Z') return zstd_decompress(in, dict);
  throw std::runtime_error(std::string("unknown codec: ") + codec);
}

// ----------------------------------------------------------- schema engine
// Mirrors server/schema.mjs exactly. Field types: const, int, number, string,
// bool, enum, datetimeMin, decimal2, pattern, object, array. A missing field encodes
// as null and decodes to null. Constants are verified on encode: a mismatch
// is an error, never a silent rewrite.

static json encode_object(const json& obj, const json& fields);
static json decode_object(const json& tuple, const json& fields);

static int64_t parse_iso_minutes(const std::string& s) {
  // Accepts YYYY-MM-DDTHH:MM[:SS][.fff](Z|±HH[:]MM)
  std::tm tm{};
  int y, mo, d, h, mi, se = 0;
  if (std::sscanf(s.c_str(), "%d-%d-%dT%d:%d:%d", &y, &mo, &d, &h, &mi, &se) < 5)
    throw std::runtime_error("cannot parse date: " + s);
  tm.tm_year = y - 1900; tm.tm_mon = mo - 1; tm.tm_mday = d;
  tm.tm_hour = h; tm.tm_min = mi; tm.tm_sec = se;
  int64_t t = (int64_t)timegm(&tm);
  // Apply a trailing offset if present (anything that is not 'Z').
  auto zpos = s.find_last_of("Z+-");
  if (zpos != std::string::npos && (s[zpos] == '+' || (s[zpos] == '-' && zpos > 10))) {
    int oh = 0, om = 0;
    std::sscanf(s.c_str() + zpos + 1, "%2d:%2d", &oh, &om);
    if (om == 0) std::sscanf(s.c_str() + zpos + 1, "%2d%2d", &oh, &om);
    int64_t off = (int64_t)oh * 3600 + (int64_t)om * 60;
    t += (s[zpos] == '+') ? -off : off;
  }
  return (int64_t)llround((double)t * 1000.0 / 60000.0);
}

static std::string minutes_to_iso(int64_t minutes) {
  time_t t = (time_t)(minutes * 60);
  std::tm tm{};
  gmtime_r(&t, &tm);
  char buf[64];
  std::snprintf(buf, sizeof buf, "%04d-%02d-%02dT%02d:%02d:00Z",
                tm.tm_year + 1900, tm.tm_mon + 1, tm.tm_mday, tm.tm_hour, tm.tm_min);
  return buf;
}

static json encode_value(const json& v, const json& f) {
  if (v.is_null()) return nullptr;
  const std::string typ = f.at("type");
  if (typ == "int" || typ == "number" || typ == "string") return v;
  if (typ == "bool") return v.get<bool>() ? 1 : 0;
  if (typ == "enum") {
    const auto& tab = f.at("table");
    for (size_t i = 0; i < tab.size(); i++) if (tab[i] == v) return (int64_t)i;
    return v; // unseen value: transmitted as a string, decoder passes it through
  }
  if (typ == "datetimeMin") return parse_iso_minutes(v.get<std::string>());
  if (typ == "decimal2") return (int64_t)llround(v.get<double>() * 100.0);
  if (typ == "pattern") {
    const std::string pat = f.at("pattern");
    auto brace = pat.find("{n}");
    std::string pre = pat.substr(0, brace), suf = pat.substr(brace + 3);
    const std::string s = v.get<std::string>();
    // No match: transmit the whole string. A pattern inferred from a few
    // samples must never make a profile unusable for real data.
    if (s.size() < pre.size() + suf.size() ||
        s.compare(0, pre.size(), pre) != 0 ||
        (suf.size() && s.compare(s.size() - suf.size(), suf.size(), suf) != 0))
      return s;
    const std::string mid = s.substr(pre.size(), s.size() - pre.size() - suf.size());
    if (mid.empty() || mid.find_first_not_of("0123456789") != std::string::npos) return s;
    return (int64_t)std::stoll(mid);
  }
  if (typ == "object") return encode_object(v, f.at("fields"));
  if (typ == "array") {
    json out = json::array();
    for (const auto& p : v) out.push_back(encode_object(p, f.at("fields")));
    return out;
  }
  throw std::runtime_error("unknown field type: " + typ);
}

static json encode_object(const json& obj, const json& fields) {
  if (!obj.is_object()) throw std::runtime_error("expected an object");
  // The schema is a contract, not a filter: an unknown key would be dropped
  // silently and a missing one would decode back as an explicit null. Refuse.
  std::set<std::string> known;
  for (const auto& f : fields) known.insert(f.at("name").get<std::string>());
  for (auto it = obj.begin(); it != obj.end(); ++it)
    if (!known.count(it.key()))
      throw std::runtime_error(it.key() + ": not described by this schema");
  for (const auto& f : fields) {
    const std::string n = f.at("name").get<std::string>();
    if (!obj.contains(n))
      throw std::runtime_error(n + ": missing, but the schema requires it");
  }
  for (const auto& f : fields)
    if (f.at("type") == "const") {
      const std::string name = f.at("name");
      json have = obj.contains(name) ? obj.at(name) : json(nullptr);
      if (have != f.at("value"))
        throw std::runtime_error(name + ": value " + have.dump() +
          " differs from the schema constant " + f.at("value").dump());
    }
  json out = json::array();
  for (const auto& f : fields) {
    if (f.at("type") == "const") continue;
    const std::string name = f.at("name");
    out.push_back(encode_value(obj.contains(name) ? obj.at(name) : json(nullptr), f));
  }
  return out;
}

static json decode_value(const json& v, const json& f) {
  if (v.is_null()) return nullptr;
  const std::string typ = f.at("type");
  if (typ == "int" || typ == "number" || typ == "string") return v;
  if (typ == "bool") return v.get<int64_t>() == 1;
  if (typ == "enum") return v.is_number() ? f.at("table").at(v.get<size_t>()) : v;
  if (typ == "datetimeMin") return minutes_to_iso(v.get<int64_t>());
  if (typ == "decimal2") {
    int64_t n = v.get<int64_t>();
    if (n % 100 == 0) return n / 100;        // keep integers integral in output
    return (double)n / 100.0;
  }
  if (typ == "pattern") {
    if (!v.is_number()) return v;
    const std::string pat = f.at("pattern");
    auto brace = pat.find("{n}");
    return pat.substr(0, brace) + std::to_string(v.get<int64_t>()) + pat.substr(brace + 3);
  }
  if (typ == "object") return decode_object(v, f.at("fields"));
  if (typ == "array") {
    json out = json::array();
    for (const auto& p : v) out.push_back(decode_object(p, f.at("fields")));
    return out;
  }
  throw std::runtime_error("unknown field type: " + typ);
}

static json decode_object(const json& tuple, const json& fields) {
  json out = json::object();
  size_t i = 0;
  for (const auto& f : fields) {
    const std::string name = f.at("name");
    if (f.at("type") == "const") { out[name] = f.at("value"); continue; }
    out[name] = decode_value(tuple.at(i++), f);
  }
  return out;
}

// ------------------------------------------------------------- profile I/O
struct Profile {
  json config;
  std::string config_dir;
  std::string id;
  char codec = 'B';
  bool offline = false;
};

static Profile load_profile(const std::string& path, bool offline) {
  auto raw = read_file(path);
  if (!raw) die("cannot read profile config: " + path + " (run: hzqr-cli fetch -i <ID>)");
  Profile p;
  p.config = json::parse(raw->begin(), raw->end());
  if (p.config.value("format", "") != "hzqr-profile-1")
    die("not an hzqr profile config (expected format \"hzqr-profile-1\")");
  p.config_dir = dir_of(path);
  p.id = p.config.at("id");
  p.codec = p.config.at("codec").get<std::string>()[0];
  p.offline = offline;
  if (p.config.value("hasJsCodec", false))
    die("profile " + p.id + " uses a custom JS codec — not supported by the C++ CLI");
  return p;
}

static std::string shell_quote(const std::string& s) {
  std::string out = "'";
  for (char c : s) out += (c == '\'') ? std::string("'\\''") : std::string(1, c);
  return out + "'";
}

// Where a locally installed catalogue may live, in search order. A decoder
// should normally carry the whole catalogue — unpacked once it decodes any
// catalogue payload with no network at all. Only what the bundle lacks
// (someone's own profile, or one newer than the bundle) is downloaded.
static std::vector<std::string> catalogue_dirs() {
  std::vector<std::string> out;
  if (const char* e = std::getenv("HZQR_CATALOG")) out.push_back(e);
  out.push_back("catalog/profiles");
  out.push_back("../catalog/profiles");
  const char* xdg = std::getenv("XDG_DATA_HOME");
  const char* home = std::getenv("HOME");
  if (xdg) out.push_back(std::string(xdg) + "/hzqr/catalog/profiles");
  else if (home) out.push_back(std::string(home) + "/.local/share/hzqr/catalog/profiles");
  return out;
}

static std::string local_profile(const std::string& id) {
  for (const auto& d : catalogue_dirs()) {
    std::string p = d + "/" + id + "/profile.json";
    std::ifstream f(p);
    if (f.good()) return p;
  }
  return "";
}

// Two shapes of profile source. The published catalogue is plain static
// files under <base>/<ID>/..., while an hzQR server exposes API routes. Tell
// them apart by the base URL rather than by configuration, so a single
// --base flag works for either.
static bool is_catalogue(const std::string& base) {
  const std::string tail = "/profiles";
  return base.find("/catalog/profiles") != std::string::npos ||
         (base.size() >= tail.size() &&
          base.compare(base.size() - tail.size(), tail.size(), tail) == 0);
}

static std::string config_url(const std::string& base, const std::string& id) {
  return is_catalogue(base) ? base + "/" + id + "/profile.json"
                            : base + "/api/profiles/" + id + "/export";
}

static std::string dict_url(const std::string& base, const std::string& id, int v) {
  return is_catalogue(base)
      ? base + "/" + id + "/dict-v" + std::to_string(v) + ".bin"
      : base + "/api/profiles/" + id + "/dict/" + std::to_string(v);
}

static void fetch_url(const std::string& url, const std::string& dest) {
  std::string cmd = "curl -fsSL -o " + shell_quote(dest) + " " + shell_quote(url);
  if (std::system(cmd.c_str()) != 0) die("download failed: " + url);
}

// Load dictionary version V, fetching it on demand if the profile has a base
// URL and we are online. Version files sit next to the config as
// ordbok-v<V>.bin (the server names them the same way in its export).
static bytes load_dictionary(Profile& p, int version) {
  std::string path = p.config_dir + "/dict-v" + std::to_string(version) + ".bin";
  auto d = read_file(path);
  if (!d) {
    const std::string bas = p.config.value("base", "");
    if (p.offline || bas.empty())
      die("dictionary version " + std::to_string(version) + " for profile " + p.id +
          " is missing locally (" + path + ")" +
          (p.offline ? " and --offline is set" : " and the config has no base URL"));
    std::cerr << "hzqr-cli: fetching dictionary v" << version << " for " << p.id << "...\n";
    fetch_url(dict_url(bas, p.id, version), path);
    d = read_file(path);
    if (!d) die("downloaded dictionary could not be read: " + path);
  }
  return *d;
}

// ---------------------------------------------------------------- commands
static const char* BUNDLE_URL =
    "https://raw.githubusercontent.com/hugowikstrom/hzqr-catalog/main/catalog.tar.gz";

// The whole catalogue in one request: 2.8 MB, 1000 profiles. tar and curl do
// the work — linking an archive library for a one-off install would be
// disproportionate.
static int cmd_bundle(const std::string& dir) {
  std::string mal = dir;
  if (mal.empty()) {
    const char* xdg = std::getenv("XDG_DATA_HOME");
    const char* home = std::getenv("HOME");
    if (xdg) mal = std::string(xdg) + "/hzqr/catalog";
    else if (home) mal = std::string(home) + "/.local/share/hzqr/catalog";
    else die("set HOME or pass -d <dir>");
  }
  std::string tmp = mal + "/.catalog.tar.gz";
  if (std::system(("mkdir -p " + shell_quote(mal)).c_str()) != 0) die("cannot create " + mal);
  std::cerr << "hzqr-cli: downloading " << BUNDLE_URL << "\n";
  fetch_url(BUNDLE_URL, tmp);
  // -C into the target, and let tar reject absolute or escaping paths.
  std::string cmd = "tar xzf " + shell_quote(tmp) + " -C " + shell_quote(mal);
  if (std::system(cmd.c_str()) != 0) die("could not unpack the bundle");
  std::system(("rm -f " + shell_quote(tmp)).c_str());
  std::cerr << "hzqr-cli: catalogue installed in " << mal << "\n";
  std::cout << mal << "\n";
  return 0;
}

static int cmd_fetch(const std::string& id, const std::string& bas, const std::string& dir) {
  if (!std::regex_match(id, std::regex("^[A-Z2-9]{6}$"))) die("invalid profile id: " + id);
  std::string cfg = dir + "/profile-" + id + ".json";
  fetch_url(config_url(bas, id), cfg);
  auto raw = read_file(cfg);
  json config = json::parse(raw->begin(), raw->end());
  // Record the base URL we actually fetched from, so later on-demand
  // dictionary upgrades go to the same server (not the default one baked
  // into the export).
  config["base"] = bas;
  write_file(cfg, config.dump(2));
  int versions = config.value("dictVersion", 1);
  for (int v = 1; v <= versions; v++)
    fetch_url(dict_url(bas, id, v), dir + "/dict-v" + std::to_string(v) + ".bin");
  std::cerr << "hzqr-cli: fetched profile " << id << " (" << config.value("name", "")
            << "), dictionary versions 1-" << versions << " -> " << dir << "\n";
  std::cout << cfg << "\n";
  return 0;
}

static int cmd_decode(Profile* profile, std::string payload) {
  // Strip line breaks but NEVER spaces — space is a valid Base45 character.
  std::string s;
  for (char c : payload) if (c != '\n' && c != '\r' && c != '\t') s += c;
  if (s.empty()) die("empty payload");

  if (s.rfind("HZ1:", 0) == 0) {
    std::smatch m;
    static const std::regex rx_p("^HZ1:P([BZ]):(.+)$");
    static const std::regex rx_r("^HZ1:R([BZ])([A-Z2-9]{6})(?:\\.([0-9]+))?:(.+)$");
    if (std::regex_match(s, m, rx_p)) {
      bytes out = decompress_with(m[1].str()[0], base45_decode(m[2]), nullptr);
      std::cout << json::parse(out.begin(), out.end()).dump(2) << "\n";
      return 0;
    }
    if (std::regex_match(s, m, rx_r)) {
      // No -c: look in the local catalogue first. That is the normal case
      // once the bundle is installed.
      std::optional<Profile> lokal;
      if (!profile) {
        std::string p = local_profile(m[2].str());
        if (!p.empty()) { lokal = load_profile(p, false); profile = &*lokal; }
      }
      if (!profile) die("profile " + m[2].str() + " is not installed — run "
                        "`hzqr-cli bundle` for the catalogue, or `hzqr-cli fetch -i "
                        + m[2].str() + "`");
      if (m[2].str() != profile->id)
        die("payload is for profile " + m[2].str() + " but the config is for " + profile->id);
      int version = m[3].matched ? std::stoi(m[3]) : 1;
      bytes dict = load_dictionary(*profile, version);
      bytes out = decompress_with(m[1].str()[0], base45_decode(m[4]), &dict);
      json packed = json::parse(out.begin(), out.end());
      const json& schema = profile->config.at("schema");
      json result = schema.is_null() ? packed : decode_object(packed, schema.at("fields"));
      std::cout << result.dump(2) << "\n";
      return 0;
    }
    die("HZ1 payload with unknown type marker");
  }

  // Link payloads need the server; fragments and bare Base45 are legacy zstd.
  auto hash = s.find('#');
  if (hash != std::string::npos) {
    std::string frag = s.substr(hash + 1);
    bytes raw = base64url_decode(frag);
    if (raw.size() >= 4 && raw[0] == 0x28 && raw[1] == 0xb5 && raw[2] == 0x2f && raw[3] == 0xfd) {
      bytes out = zstd_decompress(raw, nullptr);
      std::cout << json::parse(out.begin(), out.end()).dump(2) << "\n";
      return 0;
    }
    if (frag[0] == 'B' || frag[0] == 'Z') {
      bytes body = base64url_decode(frag.substr(1));
      bytes out = decompress_with(frag[0], body, nullptr);
      std::cout << json::parse(out.begin(), out.end()).dump(2) << "\n";
      return 0;
    }
    die("could not decode the fragment");
  }
  if (looks_like_base45(s)) {
    bytes raw = base45_decode(s);
    for (char k : {'Z', 'B'}) {
      try {
        bytes out = decompress_with(k, raw, nullptr);
        std::cout << json::parse(out.begin(), out.end()).dump(2) << "\n";
        return 0;
      } catch (...) {}
    }
  }
  die("unrecognized payload format");
}

static int cmd_encode(Profile* profile, char packed_codec) {
  json data = json::parse(read_stdin());
  if (!profile) {
    bytes packed = compress_with(packed_codec, [&] {
      std::string s = data.dump();
      return bytes(s.begin(), s.end());
    }(), nullptr);
    std::cout << "HZ1:P" << packed_codec << ":" << base45_encode(packed) << "\n";
    return 0;
  }
  const json& schema = profile->config.at("schema");
  json tuple = schema.is_null() ? data : encode_object(data, schema.at("fields"));
  std::string ser = tuple.dump();
  int version = profile->config.value("dictVersion", 1);
  bytes dict = load_dictionary(*profile, version);
  bytes packed = compress_with(profile->codec, bytes(ser.begin(), ser.end()), &dict);
  std::cout << "HZ1:R" << profile->codec << profile->id
            << (version > 1 ? "." + std::to_string(version) : "")
            << ":" << base45_encode(packed) << "\n";
  return 0;
}

// -------------------------------------------------------------------- main
int main(int argc, char** argv) {
  std::vector<std::string> args(argv + 1, argv + argc);
  if (args.empty()) {
    std::cerr <<
      "usage:\n"
      "  hzqr-cli bundle [-d <dir>]                           install all 1000 profiles\n"
      "  hzqr-cli fetch  -i <PROFILE-ID> [-b <base-url>] [-d <dir>]\n"
      "  hzqr-cli decode [-c <profile.json>] [-p <payload>] [--offline]\n"
      "  hzqr-cli encode -i <PROFILE-ID>                      < data.json\n"
      "  hzqr-cli encode -c <profile.json> [--offline]        < data.json\n"
      "  hzqr-cli encode --packed [-k B|Z]                    < data.json\n";
    return 2;
  }
  std::string cmd = args[0];
  std::string config_path, payload, id, dir = ".";
  // The catalogue is published separately and publicly; the server is the
  // fallback for profiles that are not in it (a user's own, for instance).
  std::string bas = "https://raw.githubusercontent.com/hugowikstrom/"
                    "hzqr-catalog/main/profiles";
  bool offline = false, packed = false;
  char codec = 'B';
  for (size_t i = 1; i < args.size(); i++) {
    auto need = [&](const char* flag) -> std::string {
      if (i + 1 >= args.size()) die(std::string(flag) + " needs a value");
      return args[++i];
    };
    if (args[i] == "-c") config_path = need("-c");
    else if (args[i] == "-p") payload = need("-p");
    else if (args[i] == "-i") id = need("-i");
    else if (args[i] == "-b") bas = need("-b");
    else if (args[i] == "-d") dir = need("-d");
    else if (args[i] == "-k") codec = need("-k")[0];
    else if (args[i] == "--offline") offline = true;
    else if (args[i] == "--packed") packed = true;
    else die("unknown argument: " + args[i]);
  }
  try {
    if (cmd == "bundle") return cmd_bundle(dir == "." ? "" : dir);
    if (cmd == "fetch") {
      if (id.empty()) die("fetch needs -i <PROFILE-ID>");
      return cmd_fetch(id, bas, dir);
    }
    // -i locks to a profile from the local catalogue, -c points at a file.
    std::optional<Profile> profile;
    if (config_path.empty() && !id.empty() && cmd != "fetch") {
      config_path = local_profile(id);
      if (config_path.empty())
        die("profile " + id + " is not installed — run `hzqr-cli bundle`");
    }
    if (!config_path.empty()) profile = load_profile(config_path, offline);
    if (cmd == "decode") {
      if (payload.empty()) payload = read_stdin();
      return cmd_decode(profile ? &*profile : nullptr, payload);
    }
    if (cmd == "encode") {
      if (packed) return cmd_encode(nullptr, codec);
      if (!profile) die("encode needs -c <profile.json>, -i <ID> or --packed");
      return cmd_encode(&*profile, codec);
    }
    die("unknown command: " + cmd);
  } catch (const std::exception& e) {
    die(e.what());
  }
}
