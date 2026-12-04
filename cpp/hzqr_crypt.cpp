// hzqr_crypt — see hzqr_crypt.h. Mirrors server/encrypt.mjs exactly; where
// the two could plausibly differ, the comment says which choice is the
// format's and why.

#include "hzqr_crypt.h"

#include <openssl/evp.h>
#include <openssl/hmac.h>
#include <openssl/rand.h>
#include <unicode/unorm2.h>
#include <unicode/ustring.h>

#include <stdexcept>

namespace hzqr {

namespace {

const char* const LABEL = "hZqr/enc/1";
const int ROUNDS = 4;
// Frozen per suite, FOREVER: changing N would silently break every code
// already printed. Never configurable, never on the wire.
const uint64_t SCRYPT_N = 1u << 15;
const uint64_t SCRYPT_R = 8;
const uint64_t SCRYPT_P = 1;
// These parameters need 128 * r * (N + p + 2) bytes = 32 MiB + 3072. OpenSSL's
// default ceiling and the obvious 32 MiB are BOTH refused (measured), and the
// refusal reads like a bug rather than a limit. So it is set well clear.
const uint64_t SCRYPT_MAXMEM = 64ull << 20;

void append(bytes& out, const std::string& s) {
  out.insert(out.end(), s.begin(), s.end());
}
void append(bytes& out, const bytes& b) {
  out.insert(out.end(), b.begin(), b.end());
}
void u16be(bytes& out, size_t v) {
  out.push_back((uint8_t)(v >> 8));
  out.push_back((uint8_t)v);
}
void u32be(bytes& out, size_t v) {
  out.push_back((uint8_t)(v >> 24));
  out.push_back((uint8_t)(v >> 16));
  out.push_back((uint8_t)(v >> 8));
  out.push_back((uint8_t)v);
}

bytes labelled(const char* suffix) {
  bytes b;
  append(b, std::string(LABEL));
  append(b, std::string(suffix));
  return b;
}

bytes scrypt32(const std::string& password, const bytes& salt) {
  bytes out(32);
  if (EVP_PBE_scrypt(password.data(), password.size(), salt.data(), salt.size(),
                     SCRYPT_N, SCRYPT_R, SCRYPT_P, SCRYPT_MAXMEM,
                     out.data(), out.size()) != 1)
    throw std::runtime_error("scrypt failed");
  return out;
}

// Round function. Deliberately UNCHAINED: each block is keyed on [i, j] || X
// rather than on the previous block, so there is nothing to drift between
// implementations. The single-byte counter caps output at 8160 bytes, above
// the largest half-block a QR code can carry (1477).
bytes prf(const bytes& k_msg, int i, const bytes& x, size_t out_len) {
  bytes out;
  for (int j = 1; out.size() < out_len; j++) {
    bytes in{(uint8_t)i, (uint8_t)j};
    append(in, x);
    append(out, hmac_sha256(k_msg, in));
  }
  out.resize(out_len);
  return out;
}

void xor_into(bytes& a, const bytes& b) {
  for (size_t i = 0; i < a.size(); i++) a[i] ^= b[i];
}

bytes feistel(const bytes& key, const bytes& tweak, const bytes& data,
              bool decrypt) {
  const size_t n = data.size();
  if (n < CRYPT_MIN_BYTES)
    throw std::runtime_error("hZqr-E1 refuses payloads under 16 bytes, got " +
                             std::to_string(n));
  if (n > CRYPT_MAX_BYTES)
    throw std::runtime_error("hZqr-E1 refuses payloads over 16320 bytes, got " +
                             std::to_string(n));
  bytes info;
  append(info, std::string(LABEL));
  u16be(info, tweak.size());
  append(info, tweak);
  u32be(info, n);
  const bytes k_msg = hmac_sha256(key, info);

  // L and R keep FIXED widths and the rounds alternate which side is
  // modified. Do NOT swap halves: with a != n - a swapping makes the two
  // directions asymmetric, and that is the classic place implementations
  // silently diverge.
  const size_t a = n >> 1;
  bytes left(data.begin(), data.begin() + a);
  bytes right(data.begin() + a, data.end());
  for (int k = 0; k < ROUNDS; k++) {
    const int i = decrypt ? ROUNDS - 1 - k : k;
    if (i % 2 == 0) xor_into(left, prf(k_msg, i, right, left.size()));
    else xor_into(right, prf(k_msg, i, left, right.size()));
  }
  append(left, right);
  return left;
}

}  // namespace

bytes hmac_sha256(const bytes& key, const bytes& data) {
  bytes out(EVP_MAX_MD_SIZE);
  unsigned int len = 0;
  // A zero-length key must still be a valid pointer for OpenSSL.
  static const uint8_t none = 0;
  if (!HMAC(EVP_sha256(), key.empty() ? &none : key.data(), (int)key.size(),
            data.data(), data.size(), out.data(), &len))
    throw std::runtime_error("HMAC-SHA256 failed");
  out.resize(len);
  return out;
}

std::string normalise_code(const std::string& utf8) {
  UErrorCode e = U_ZERO_ERROR;
  const UNormalizer2* nfkc = unorm2_getNFKCInstance(&e);
  if (U_FAILURE(e)) throw std::runtime_error("ICU has no NFKC data");

  std::vector<UChar> in(utf8.size() + 1);
  int32_t in_len = 0;
  u_strFromUTF8(in.data(), (int32_t)in.size(), &in_len, utf8.data(),
                (int32_t)utf8.size(), &e);
  if (U_FAILURE(e)) throw std::runtime_error("the password is not valid UTF-8");

  // NFKC can expand: U+FDFA becomes 18 code units. 18x plus slack is the
  // documented worst case.
  std::vector<UChar> out(in_len * 18 + 16);
  const int32_t out_len = unorm2_normalize(nfkc, in.data(), in_len, out.data(),
                                           (int32_t)out.size(), &e);
  if (U_FAILURE(e)) throw std::runtime_error("NFKC normalisation failed");

  std::string s(out_len * 3 + 4, '\0');
  int32_t s_len = 0;
  u_strToUTF8(s.data(), (int32_t)s.size(), &s_len, out.data(), out_len, &e);
  if (U_FAILURE(e)) throw std::runtime_error("NFKC normalisation failed");
  s.resize(s_len);

  // An explicit set, the same six characters as the other implementations:
  // JavaScript's trim() and Python's strip() do not agree with each other,
  // let alone with isspace().
  const char* ws = " \t\n\r\v\f";
  const size_t a = s.find_first_not_of(ws);
  if (a == std::string::npos) return "";
  const size_t b = s.find_last_not_of(ws);
  return s.substr(a, b - a + 1);
}

bytes build_tweak(const std::string& suite, const std::string& key_id,
                  const std::string& codec, const std::string& profile_id,
                  const std::string& transform, const std::string& dict_hash_hex) {
  bytes out;
  auto part = [&](const bytes& p) { u16be(out, p.size()); append(out, p); };
  auto text = [&](const std::string& s) { part(bytes(s.begin(), s.end())); };
  part(bytes{1});             // VERSION
  text(suite);
  text(key_id);
  text(codec);
  text(profile_id);
  text(transform);
  part(from_hex(dict_hash_hex));
  return out;
}

bytes derive_key(const bytes& key_material, const std::string& key_id,
                 const std::string& code) {
  bytes k_code;
  if (!code.empty()) {
    bytes info = labelled("/salt");
    append(info, key_id);
    bytes salt = hmac_sha256(key_material, info);
    salt.resize(16);
    k_code = scrypt32(normalise_code(code), salt);
  } else {
    k_code = hmac_sha256(key_material, labelled("/nocode"));
  }
  bytes info = labelled("/key");
  append(info, k_code);
  return hmac_sha256(key_material, info);
}

bytes derive_profile_key(const std::string& code, const std::string& profile_id,
                         unsigned dict_version) {
  if (code.empty())
    throw std::runtime_error("the fetch-free suite has no secret but the password");
  bytes info(profile_id.begin(), profile_id.end());
  u16be(info, dict_version);
  bytes salt = hmac_sha256(labelled("/salt-free"), info);
  salt.resize(16);
  return scrypt32(normalise_code(code), salt);
}

bytes derive_code_key(const bytes& profile_key, const std::string& salt) {
  bytes info = labelled("/key-free");
  append(info, salt);
  return hmac_sha256(profile_key, info);
}

bytes assist_input(const std::string& code, const bytes& salt) {
  if (code.empty())
    throw std::runtime_error("suite S has no meaning without a password");
  return scrypt32(normalise_code(code), salt);
}

bytes assist_answer(const bytes& secret, const std::string& key_id, const bytes& x) {
  bytes info = labelled("/assist");
  append(info, key_id);
  info.insert(info.end(), x.begin(), x.end());
  return hmac_sha256(secret, info);
}

bytes assist_key(const bytes& y) { return hmac_sha256(y, labelled("/key-assist")); }
bytes assist_verifier(const bytes& y) { return hmac_sha256(y, labelled("/verify")); }

bytes seal(const bytes& key, const bytes& tweak, const bytes& plaintext,
           const bytes* pad) {
  bytes out = feistel(key, tweak, plaintext, false);
  if (pad) {
    if (pad->size() < out.size())
      throw std::runtime_error("a pad shorter than the message is not a "
                               "one-time pad but a break");
    for (size_t i = 0; i < out.size(); i++) out[i] ^= (*pad)[i];
  }
  return out;
}

bytes open(const bytes& key, const bytes& tweak, const bytes& ciphertext,
           const bytes* pad) {
  bytes data = ciphertext;
  if (pad) {
    if (pad->size() < data.size())
      throw std::runtime_error("pad shorter than the ciphertext");
    for (size_t i = 0; i < data.size(); i++) data[i] ^= (*pad)[i];
  }
  return feistel(key, tweak, data, true);
}

bool plausible(const bytes& d) {
  if (d.empty()) return false;
  // Strict UTF-8: no overlongs, no surrogates, nothing above U+10FFFF --
  // the same set a decode-and-re-encode round trip accepts.
  size_t i = 0;
  while (i < d.size()) {
    const uint8_t c = d[i];
    size_t need;
    uint32_t cp;
    if (c < 0x80) { i++; continue; }
    else if ((c & 0xE0) == 0xC0) { need = 1; cp = c & 0x1F; }
    else if ((c & 0xF0) == 0xE0) { need = 2; cp = c & 0x0F; }
    else if ((c & 0xF8) == 0xF0) { need = 3; cp = c & 0x07; }
    else return false;
    if (i + need >= d.size()) return false;
    for (size_t k = 1; k <= need; k++) {
      if ((d[i + k] & 0xC0) != 0x80) return false;
      cp = (cp << 6) | (d[i + k] & 0x3F);
    }
    if (need == 1 && cp < 0x80) return false;
    if (need == 2 && (cp < 0x800 || (cp >= 0xD800 && cp <= 0xDFFF))) return false;
    if (need == 3 && (cp < 0x10000 || cp > 0x10FFFF)) return false;
    i += need + 1;
  }
  return true;
}

std::string new_salt() {
  // The key-id alphabet: no I, L, O, 0 or 1. 31 symbols, so a byte is
  // rejected above 247 to keep the draw unbiased.
  static const char alphabet[] = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  std::string out;
  while (out.size() < 6) {
    uint8_t b;
    if (RAND_bytes(&b, 1) != 1) throw std::runtime_error("no randomness");
    if (b < 248) out += alphabet[b % 31];
  }
  return out;
}

bytes from_hex(const std::string& hex) {
  if (hex.size() % 2) throw std::runtime_error("odd-length hex");
  auto nib = [](char c) -> int {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    throw std::runtime_error("not hex");
  };
  bytes out;
  for (size_t i = 0; i < hex.size(); i += 2)
    out.push_back((uint8_t)(nib(hex[i]) << 4 | nib(hex[i + 1])));
  return out;
}

std::string to_hex(const bytes& b) {
  static const char d[] = "0123456789abcdef";
  std::string s;
  for (uint8_t c : b) { s += d[c >> 4]; s += d[c & 15]; }
  return s;
}

}  // namespace hzqr
