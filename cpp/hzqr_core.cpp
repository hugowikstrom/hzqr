// hzqr_core — see hzqr_core.h. Extracted verbatim from the CLI so both the
// command line tool and the Android app run the same format code.

#include "hzqr_core.h"

#include <brotli/decode.h>
#include <brotli/encode.h>
#include <brotli/shared_dictionary.h>
#include <zstd.h>

#include "../codecs/aurgus/aurgus.h"
#include "../codecs/davinci/hzqr_dv.h"

#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <ctime>
#include <mutex>
#include <set>
#include <stdexcept>

#if AURGUS_MODELSET != 1
#error "codec letter A means Aurgus model set 1; this source is another one"
#endif
#if HZQR_DV_MODELSET != 2
#error "codec letter D means DaVinci model set 2; this source is another one"
#endif

namespace hzqr {

// A format error must never take the process down — the CLI catches this and
// prints it, the Android app turns it into a message on screen.
[[noreturn]] static void die(const std::string& msg) {
  throw std::runtime_error(msg);
}

// --------------------------------------------------------------- Base45
const std::string B45 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";

std::string base45_encode(const bytes& in) {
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

bytes base45_decode(const std::string& s) {
  int rev[256];
  bool init = false;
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

bool looks_like_base45(const std::string& s) {
  for (char c : s) if (B45.find(c) == std::string::npos) return false;
  return !s.empty();
}

// --------------------------------------------------------------- base64url
bytes base64url_decode(const std::string& s) {
  const std::string tbl = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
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
bytes brotli_compress(const bytes& in, const bytes* dict) {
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

bytes brotli_decompress(const bytes& in, const bytes* dict) {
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
bytes zstd_compress(const bytes& in, const bytes* dict) {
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

bytes zstd_decompress(const bytes& in, const bytes* dict) {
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

// ---------------------------------------------------------------- DaVinci
// Both context-mixing libraries build their lookup tables on first use and
// keep them in statics, so their calls are serialised. A phone decodes one
// code at a time anyway.
static std::mutex cm_lock;

static bytes take(uint8_t* p, size_t n) {
  bytes out(p, p + n);
  free(p);
  return out;
}

static bytes davinci_compress(const bytes& in, const bytes* dict) {
  std::lock_guard<std::mutex> hold(cm_lock);
  uint8_t* out = nullptr;
  size_t on = 0;
  const bool d = dict && !dict->empty();
  if (hzqr_dv_pack(in.data(), in.size(), d ? dict->data() : nullptr,
                   d ? dict->size() : 0, &out, &on))
    die("davinci: out of memory");
  return take(out, on);
}

// A raw stream is a length and the coded bytes: no magic, no checksum. The
// length is whatever was scanned, so the caller's limit is what bounds it.
static bytes davinci_decompress(const bytes& in, const bytes* dict) {
  std::lock_guard<std::mutex> hold(cm_lock);
  uint8_t* out = nullptr;
  size_t on = 0;
  const char* err = nullptr;
  const bool d = dict && !dict->empty();
  if (hzqr_dv_unpack(in.data(), in.size(), d ? dict->data() : nullptr,
                     d ? dict->size() : 0, DAVINCI_MAX_OUTPUT, &out, &on, &err))
    die(std::string("davinci: ") + (err ? err : "cannot decode the stream"));
  return take(out, on);
}

// ----------------------------------------------------------------- Aurgus
static std::string aurgus_cache;

void set_aurgus_cache(const std::string& dir) {
  std::lock_guard<std::mutex> hold(cm_lock);
  aurgus_cache = dir;
}

// The name au_open() gives its state file; aurgus.c is where it is decided.
bool aurgus_cache_ready() {
  std::lock_guard<std::mutex> hold(cm_lock);
  if (aurgus_cache.empty()) return false;
  size_t n = 0;
  const uint8_t* prior = au_builtin_prior(&n);
  if (!prior) return false;
  char name[64];
  snprintf(name, sizeof name, "/aurgus-%d-%016llx.state", AURGUS_MODELSET,
           (unsigned long long)au_prior_id(prior, n));
  FILE* f = fopen((aurgus_cache + name).c_str(), "rb");
  if (!f) return false;
  fclose(f);
  return true;
}

// A model is consumed by one document: open, code once, free.
static AuModel* aurgus_open() {
  AuModel* m = au_open(nullptr, 0, aurgus_cache.empty() ? nullptr : aurgus_cache.c_str());
  if (!m) die("aurgus: cannot prepare the model (out of memory?)");
  return m;
}

static bytes aurgus_compress(const bytes& in) {
  if (in.empty() || in.size() > AURGUS_MAX_INPUT)
    die("codec A (Aurgus) packs a document of 1 to " + std::to_string(AURGUS_MAX_INPUT) +
        " bytes, and this one is " + std::to_string(in.size()) +
        " bytes; it is refused rather than packed with another codec");
  std::lock_guard<std::mutex> hold(cm_lock);
  AuModel* m = aurgus_open();
  uint8_t* out = nullptr;
  size_t on = 0;
  const int rc = au_encode(m, AU_AUTO, in.data(), in.size(), &out, &on);
  au_free(m);
  if (rc) die("aurgus: encoding failed (code " + std::to_string(rc) + ")");
  return take(out, on);
}

static bytes aurgus_decompress(const bytes& in) {
  // Two header bytes carry the format and the length; less is not a stream.
  if (in.size() < 2 || (in[0] & 0x80))
    die("aurgus: not an Aurgus stream");
  std::lock_guard<std::mutex> hold(cm_lock);
  AuModel* m = aurgus_open();
  uint8_t* out = nullptr;
  size_t on = 0;
  const int rc = au_decode(m, in.data(), in.size(), &out, &on);
  au_free(m);
  if (rc) die(rc == 3 ? "aurgus: out of memory" : "aurgus: truncated or damaged stream");
  return take(out, on);
}

static const char* const A_WITH_DICT =
    "codec A (Aurgus) takes no dictionary: its prior is built in, and that "
    "prior is what replaces a profile's schema and dictionary";

bytes compress_with(char codec, const bytes& in, const bytes* dict) {
  if (codec == 'B') return brotli_compress(in, dict);
  if (codec == 'Z') return zstd_compress(in, dict);
  if (codec == 'D') return davinci_compress(in, dict);
  if (codec == 'A') {
    if (dict) die(A_WITH_DICT);
    return aurgus_compress(in);
  }
  throw std::runtime_error(std::string("unknown codec: ") + codec);
}
bytes decompress_with(char codec, const bytes& in, const bytes* dict) {
  if (codec == 'B') return brotli_decompress(in, dict);
  if (codec == 'Z') return zstd_decompress(in, dict);
  if (codec == 'D') return davinci_decompress(in, dict);
  if (codec == 'A') {
    if (dict) die(A_WITH_DICT);
    return aurgus_decompress(in);
  }
  throw std::runtime_error(std::string("unknown codec: ") + codec);
}

// ----------------------------------------------------------- binary frame
// codecs/FORMAT.md. The low digit of a packed marker is the model set, where
// the codec has one.
namespace {
struct Marker { uint8_t packed, sealed; char codec; };
const Marker MARKERS[] = {
  {0xA1, 0xFA, 'A'}, {0xB1, 0xFB, 'B'}, {0xC1, 0xFC, 'Z'}, {0xD2, 0xFD, 'D'},
};
const size_t SALT_LEN = 6;
bool salt_char(char c) { return (c >= 'A' && c <= 'Z') || (c >= '2' && c <= '9'); }
}  // namespace

bytes payload_to_binary(const std::string& given) {
  // Line breaks are not payload, here as in decode; a space is.
  std::string text;
  for (char c : given) if (c != '\n' && c != '\r' && c != '\t') text += c;
  if (text.rfind("HZ1:", 0) != 0 || text.size() < 6)
    die("only HZ1:P and fetch-free HZ1:F payloads have a binary frame");
  const char type = text[4], codec = text[5];
  const Marker* mk = nullptr;
  for (const Marker& m : MARKERS) if (m.codec == codec) mk = &m;
  if (type == 'P') {
    if (!mk || text.size() < 8 || text[6] != ':')
      die("not a packed payload: no binary frame");
    bytes out{mk->packed};
    const bytes body = base45_decode(text.substr(7));
    out.insert(out.end(), body.begin(), body.end());
    return out;
  }
  if (type == 'F') {
    // HZ1:F<K><SALT>:  and nothing else. The profile form has a dot where
    // this one has its colon, and has no binary frame.
    const size_t colon = 6 + SALT_LEN;
    if (!mk || text.size() < colon + 2 || text[colon] != ':')
      die("only the fetch-free form without a profile, HZ1:F<K><SALT>:, has a "
          "binary frame");
    for (size_t i = 6; i < colon; i++)
      if (!salt_char(text[i])) die("not a fetch-free payload: bad salt");
    bytes out{mk->sealed};
    out.insert(out.end(), text.begin() + 6, text.begin() + colon);
    const bytes body = base45_decode(text.substr(colon + 1));
    out.insert(out.end(), body.begin(), body.end());
    return out;
  }
  die("profile and key-record payloads have no binary frame");
}

std::string payload_from_binary(const bytes& frame) {
  if (frame.empty()) die("binary frame: empty");
  for (const Marker& m : MARKERS) {
    if (frame[0] == m.packed) {
      if (frame.size() < 2) die("binary frame: no body after the marker");
      return std::string("HZ1:P") + m.codec + ":" +
             base45_encode(bytes(frame.begin() + 1, frame.end()));
    }
    if (frame[0] == m.sealed) {
      if (frame.size() < 1 + SALT_LEN) die("binary frame: truncated salt");
      const std::string salt(frame.begin() + 1, frame.begin() + 1 + SALT_LEN);
      for (char c : salt) if (!salt_char(c)) die("binary frame: bad salt");
      if (frame.size() < 2 + SALT_LEN) die("binary frame: no body after the salt");
      return std::string("HZ1:F") + m.codec + salt + ":" +
             base45_encode(bytes(frame.begin() + 1 + SALT_LEN, frame.end()));
    }
  }
  char hex[8];
  snprintf(hex, sizeof hex, "0x%02X", frame[0]);
  die(std::string("binary frame: unknown marker ") + hex);
}

// ----------------------------------------------------------- schema engine
// Mirrors server/schema.mjs exactly. Field types: const, int, number, string,
// bool, enum, datetimeMin, decimal2, pattern, object, array. A missing field encodes
// as null and decodes to null. Constants are verified on encode: a mismatch
// is an error, never a silent rewrite.

json encode_object(const json& obj, const json& fields);
json decode_object(const json& tuple, const json& fields);

int64_t parse_iso_minutes(const std::string& s) {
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

std::string minutes_to_iso(int64_t minutes) {
  time_t t = (time_t)(minutes * 60);
  std::tm tm{};
  gmtime_r(&t, &tm);
  char buf[64];
  std::snprintf(buf, sizeof buf, "%04d-%02d-%02dT%02d:%02d:00Z",
                tm.tm_year + 1900, tm.tm_mon + 1, tm.tm_mday, tm.tm_hour, tm.tm_min);
  return buf;
}

json encode_value(const json& v, const json& f) {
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

json encode_object(const json& obj, const json& fields) {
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

json decode_value(const json& v, const json& f) {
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

json decode_object(const json& tuple, const json& fields) {
  json out = json::object();
  size_t i = 0;
  for (const auto& f : fields) {
    const std::string name = f.at("name");
    if (f.at("type") == "const") { out[name] = f.at("value"); continue; }
    out[name] = decode_value(tuple.at(i++), f);
  }
  return out;
}

}  // namespace hzqr
