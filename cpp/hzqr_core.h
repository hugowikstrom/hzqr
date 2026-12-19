// hzqr_core — the format itself: Base45, the four codecs, the binary frame
// and the schema engine.
//
// Split out of the CLI so the Android app can link exactly the same code
// through JNI. Everything here is pure computation: no files, no network, no
// process spawning. Whoever calls it owns the bytes. The one exception is the
// Aurgus model cache, and only when set_aurgus_cache() names a directory.

#pragma once

#include <cstdint>
#include <string>
#include <vector>

#include "vendor/json.hpp"

namespace hzqr {

using json = nlohmann::ordered_json;
using bytes = std::vector<uint8_t>;

// Base45, RFC 9285.
std::string base45_encode(const bytes& in);
bytes base45_decode(const std::string& s);
bool looks_like_base45(const std::string& s);
bytes base64url_decode(const std::string& s);

// Codecs. `dict` may be null; when given it is a raw shared dictionary.
//   B  brotli -q 11        Z  zstd -19
//   D  DaVinci, model set 2, raw mode, level 1; the dictionary primes the
//      model. Decoding is limited to DAVINCI_MAX_OUTPUT bytes.
//   A  Aurgus, model set 1. Its prior is built in, so a dictionary is an
//      error, and a document is 1..AURGUS_MAX_INPUT bytes: anything else is
//      refused, never packed with another codec.
// See codecs/FORMAT.md. A letter pins a model set; a new set is a new letter.
constexpr size_t AURGUS_MAX_INPUT = 8192;
constexpr size_t DAVINCI_MAX_OUTPUT = 1u << 20;
bytes compress_with(char codec, const bytes& in, const bytes* dict);
bytes zstd_decompress(const bytes& in, const bytes* dict);
bytes decompress_with(char codec, const bytes& in, const bytes* dict);

// Aurgus has to run its prior through the whole model before it can code
// anything: about 12 s on a desktop, more on a phone. With a cache directory
// the primed model is written there once (about 52 MB) and later opens take
// some 50 ms. Empty = no cache, prime every time. The directory must exist.
void set_aurgus_cache(const std::string& dir);
// True when the next codec A call will find its primed model in the cache.
bool aurgus_cache_ready();

// The binary frame, for a QR code in byte mode: one marker byte, then the
// Base45-decoded body (after six salt characters for the encrypted form). An
// exact re-packaging of `HZ1:P<K>:` and `HZ1:F<K><SALT>:`; the two functions
// are inverses, and both throw on anything else — profile and key-record
// forms have no binary frame. No text payload starts with a byte >= 0x80,
// which is how a reader tells the two apart.
bytes payload_to_binary(const std::string& text);
std::string payload_from_binary(const bytes& frame);
inline bool is_binary_frame(const bytes& b) { return !b.empty() && b[0] >= 0x80; }

// Declarative schema encoding. The schema is a contract: a document whose
// key set does not match is refused rather than silently reshaped.
json encode_object(const json& obj, const json& fields);
json decode_object(const json& tuple, const json& fields);

}  // namespace hzqr
