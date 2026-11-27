// hzqr_core — see hzqr_core.h. Extracted verbatim from the CLI so both the
// command line tool and the Android app run the same format code.

#include "hzqr_core.h"

#include <brotli/decode.h>
#include <brotli/encode.h>
#include <brotli/shared_dictionary.h>
#include <zstd.h>

#include <cmath>
#include <cstdio>
#include <cstring>
#include <ctime>
#include <set>
#include <stdexcept>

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

bytes compress_with(char codec, const bytes& in, const bytes* dict) {
  if (codec == 'B') return brotli_compress(in, dict);
  if (codec == 'Z') return zstd_compress(in, dict);
  throw std::runtime_error(std::string("unknown codec: ") + codec);
}
bytes decompress_with(char codec, const bytes& in, const bytes* dict) {
  if (codec == 'B') return brotli_decompress(in, dict);
  if (codec == 'Z') return zstd_decompress(in, dict);
  throw std::runtime_error(std::string("unknown codec: ") + codec);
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
