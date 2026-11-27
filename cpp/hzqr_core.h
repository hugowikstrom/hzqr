// hzqr_core — the format itself: Base45, the two codecs and the schema engine.
//
// Split out of the CLI so the Android app can link exactly the same code
// through JNI. Everything here is pure computation: no files, no network, no
// process spawning. Whoever calls it owns the bytes.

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
bytes compress_with(char codec, const bytes& in, const bytes* dict);
bytes zstd_decompress(const bytes& in, const bytes* dict);
bytes decompress_with(char codec, const bytes& in, const bytes* dict);

// Declarative schema encoding. The schema is a contract: a document whose
// key set does not match is refused rather than silently reshaped.
json encode_object(const json& obj, const json& fields);
json decode_object(const json& tuple, const json& fields);

}  // namespace hzqr
