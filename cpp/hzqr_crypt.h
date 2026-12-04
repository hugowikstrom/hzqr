// hzqr_crypt — hZqr-E1, the length-preserving cipher, and its key derivation.
//
// A line-for-line port of server/encrypt.mjs; python/encrypt.py is the
// conformance oracle and testdata/encrypt-vectors.json is what all three
// must reproduce. Pure computation: no files, no network.
//
// This lives OUTSIDE hzqr_core on purpose. The core has no dependencies
// beyond the two codecs; this module needs libcrypto (HMAC-SHA256, scrypt)
// and ICU (NFKC), and a build that only wants to read unencrypted codes
// should not have to carry either.

#pragma once

#include <cstdint>
#include <string>
#include <vector>

namespace hzqr {

using bytes = std::vector<uint8_t>;

// Below this the Luby-Rackoff bound degrades: at 16 bytes the half-width is
// 64 bits. Padding up to a floor would need a length field, which is growth.
constexpr size_t CRYPT_MIN_BYTES = 16;
// And the ceiling the round function sets: its block counter is one byte, so
// a half-block is at most 255 * 32 = 8160 bytes. Past that the counter wraps
// and the keystream repeats inside one message. No QR code comes near it.
constexpr size_t CRYPT_MAX_BYTES = 2 * 255 * 32;

bytes hmac_sha256(const bytes& key, const bytes& data);

// NFKC, then strip exactly " \t\n\r\v\f" from both ends. Both halves are part
// of the derivation: a password that normalises differently here derives a
// different key, and that failure throws nothing -- it reads as a typo.
std::string normalise_code(const std::string& utf8);

// The envelope, bound into the cipher at zero cost. Each part is prefixed
// with its length as u16be. dict_hash_hex is empty in generation 1.
bytes build_tweak(const std::string& suite, const std::string& key_id,
                  const std::string& codec, const std::string& profile_id,
                  const std::string& transform, const std::string& dict_hash_hex);

// Key-record suites (L, K, P): the salt is derived from the key material.
// An empty code means "no code", which still keys the permutation.
bytes derive_key(const bytes& key_material, const std::string& key_id,
                 const std::string& code);

// Fetch-free suite: scrypt once per PROFILE, one HMAC per code.
bytes derive_profile_key(const std::string& code, const std::string& profile_id,
                         unsigned dict_version);
bytes derive_code_key(const bytes& profile_key, const std::string& salt);

// Suite S: the server holds the lock. A reader computes x from the password
// and the record's public salt, asks the server to turn x into y (the server
// counts wrong ones), and derives the key from y. assist_answer and
// assist_verifier are the server's half; they are here so the vectors can be
// checked, not because a reader ever holds the secret.
bytes assist_input(const std::string& code, const bytes& salt);
bytes assist_answer(const bytes& secret, const std::string& key_id, const bytes& x);
bytes assist_key(const bytes& y);
bytes assist_verifier(const bytes& y);

// The permutation first, then the pad; open() is the exact inverse. `pad`
// may be null. Throws on a payload under CRYPT_MIN_BYTES or a short pad.
bytes seal(const bytes& key, const bytes& tweak, const bytes& plaintext,
           const bytes* pad);
bytes open(const bytes& key, const bytes& tweak, const bytes& ciphertext,
           const bytes* pad);

// What the server's requirePlausible() checks: brotli will decode garbage
// into a valid zero-length stream now and then, and a document is never
// empty and never invalid UTF-8.
bool plausible(const bytes& document);

// Six characters from the key-id alphabet, unbiased.
std::string new_salt();

bytes from_hex(const std::string& hex);
std::string to_hex(const bytes& b);

}  // namespace hzqr
