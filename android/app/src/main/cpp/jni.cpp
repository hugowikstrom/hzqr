// JNI bridge to hzqr_core.
//
// Deliberately narrow: a few calls, each taking everything it needs as
// arguments and returning a string. Kotlin owns the files, the network and
// the catalogue; C++ owns the format and nothing else. Nothing is cached
// across calls, so there is no state to get wrong — with one exception: the
// directory where Aurgus (codec A) keeps its primed model, set once at
// start-up, because priming is tens of seconds on a phone and must happen
// once, not per code.
//
// Errors arrive as C++ exceptions and leave as Java exceptions — a malformed
// payload must surface as a message on screen, never as a dead process.

#include <jni.h>

#include <stdexcept>
#include <string>
#include <vector>

#include "hzqr_core.h"

using hzqr::bytes;
using hzqr::json;

namespace {

bytes toBytes(JNIEnv* env, jbyteArray arr) {
  if (!arr) return {};
  const jsize n = env->GetArrayLength(arr);
  bytes out(static_cast<size_t>(n));
  if (n) env->GetByteArrayRegion(arr, 0, n, reinterpret_cast<jbyte*>(out.data()));
  return out;
}

std::string toString(JNIEnv* env, jstring s) {
  if (!s) return {};
  const char* p = env->GetStringUTFChars(s, nullptr);
  std::string out(p ? p : "");
  if (p) env->ReleaseStringUTFChars(s, p);
  return out;
}

void throwJava(JNIEnv* env, const std::string& msg) {
  jclass c = env->FindClass("java/lang/RuntimeException");
  if (c) env->ThrowNew(c, msg.c_str());
}

// The payload grammar, mirroring server/index.mjs and the CLI.
// Only the self-contained forms are handled here; a link payload is an
// address, which is Kotlin's business, not the format's.
struct Parsed {
  char kind;        // 'P' packed, 'R' profile, 'B' bare Base45
  char codec;
  std::string id;   // profile payloads only
  int version;      // profile payloads only
  std::string body;
};

bool parsePayload(const std::string& s, Parsed& out) {
  // Codec letters per codecs/FORMAT.md: B brotli, Z zstd, D DaVinci, and A
  // Aurgus — which is packed-only, so HZ1:RA is not a payload at all.
  if (s.rfind("HZ1:P", 0) == 0 && s.size() > 7 && s[6] == ':') {
    out = {'P', s[5], "", 1, s.substr(7)};
    return out.codec == 'B' || out.codec == 'Z' || out.codec == 'D' || out.codec == 'A';
  }
  if (s.rfind("HZ1:R", 0) == 0 && s.size() > 12) {
    const char codec = s[5];
    if (codec != 'B' && codec != 'Z' && codec != 'D') return false;
    const std::string id = s.substr(6, 6);
    size_t i = 12;
    int version = 1;
    if (i < s.size() && s[i] == '.') {
      size_t j = ++i;
      while (j < s.size() && isdigit(static_cast<unsigned char>(s[j]))) j++;
      if (j == i) return false;
      version = std::stoi(s.substr(i, j - i));
      i = j;
    }
    if (i >= s.size() || s[i] != ':') return false;
    out = {'R', codec, id, version, s.substr(i + 1)};
    return true;
  }
  if (hzqr::looks_like_base45(s)) {   // the pre-type-system format: zstd
    out = {'B', 'Z', "", 1, s};
    return true;
  }
  return false;
}

}  // namespace

extern "C" {

// Returns the profile id a payload names, or "" when it needs none. Lets
// Kotlin fetch the right dictionary before asking for the decode.
JNIEXPORT jstring JNICALL
Java_com_nattviken_hzqr_Native_profileId(JNIEnv* env, jclass, jstring payload) {
  Parsed p{};
  const std::string s = toString(env, payload);
  if (!parsePayload(s, p) || p.kind != 'R') return env->NewStringUTF("");
  return env->NewStringUTF(p.id.c_str());
}

JNIEXPORT jint JNICALL
Java_com_nattviken_hzqr_Native_dictVersion(JNIEnv* env, jclass, jstring payload) {
  Parsed p{};
  const std::string s = toString(env, payload);
  if (!parsePayload(s, p) || p.kind != 'R') return 0;
  return p.version;
}

// configJson may be empty for packed payloads; dict may be null.
// A packed payload carries bytes, and those bytes need not be a JSON
// document — plain content is packed just as happily. Pretty-print it when it
// is JSON, because that is what makes a document readable, and otherwise hand
// back exactly what was packed.
static std::string prettyOrRaw(const bytes& out) {
  const std::string text(out.begin(), out.end());
  const json v = json::parse(text, nullptr, false);   // no-throw overload
  if (!v.is_discarded() && (v.is_object() || v.is_array())) return v.dump(2);
  return text;
}

JNIEXPORT jstring JNICALL
Java_com_nattviken_hzqr_Native_decode(JNIEnv* env, jclass, jstring payload,
                                      jstring configJson, jbyteArray dict) {
  try {
    Parsed p{};
    const std::string s = toString(env, payload);
    if (!parsePayload(s, p)) throw std::runtime_error("unrecognised payload format");

    const bytes d = toBytes(env, dict);
    const bytes* dp = d.empty() ? nullptr : &d;

    if (p.kind == 'P') {
      // The header names the codec, so there is nothing to guess. For A this
      // is where the model gets primed on first use — see setAurgusCache.
      const bytes out = hzqr::decompress_with(p.codec, hzqr::base45_decode(p.body), nullptr);
      return env->NewStringUTF(prettyOrRaw(out).c_str());
    }
    if (p.kind != 'R') {
      // Bare Base45 predates the type system: try zstd, then brotli. D and A
      // are never guessed at: neither has a magic number to confirm a guess.
      const bytes raw = hzqr::base45_decode(p.body);
      for (char k : {p.codec, static_cast<char>(p.codec == 'Z' ? 'B' : 'Z')}) {
        try {
          const bytes out = hzqr::decompress_with(k, raw, nullptr);
          return env->NewStringUTF(prettyOrRaw(out).c_str());
        } catch (...) {}
      }
      throw std::runtime_error("could not decompress the payload");
    }

    const std::string cfg = toString(env, configJson);
    if (cfg.empty()) throw std::runtime_error("profile " + p.id + " is not installed");
    const json config = json::parse(cfg);
    if (config.value("hasJsCodec", false))
      throw std::runtime_error("profile " + p.id + " uses a custom JS codec — web only");

    const bytes out = hzqr::decompress_with(p.codec, hzqr::base45_decode(p.body), dp);
    const json packed = json::parse(out.begin(), out.end());
    const json& schema = config.at("schema");
    const json result = schema.is_null()
        ? packed
        : hzqr::decode_object(packed, schema.at("fields"));
    return env->NewStringUTF(result.dump(2).c_str());
  } catch (const std::exception& e) {
    throwJava(env, e.what());
    return nullptr;
  }
}

JNIEXPORT jstring JNICALL
Java_com_nattviken_hzqr_Native_encode(JNIEnv* env, jclass, jstring docJson,
                                      jstring configJson, jbyteArray dict) {
  try {
    const json doc = json::parse(toString(env, docJson));
    const std::string cfg = toString(env, configJson);
    const bytes d = toBytes(env, dict);
    const bytes* dp = d.empty() ? nullptr : &d;

    if (cfg.empty()) {   // no profile: a self-contained packed payload
      const std::string ser = doc.dump();
      const bytes packed = hzqr::compress_with(
          'B', bytes(ser.begin(), ser.end()), nullptr);
      return env->NewStringUTF(("HZ1:PB:" + hzqr::base45_encode(packed)).c_str());
    }

    const json config = json::parse(cfg);
    const json& schema = config.at("schema");
    const json tuple = schema.is_null()
        ? doc
        : hzqr::encode_object(doc, schema.at("fields"));
    const std::string ser = tuple.dump();
    const char codec = config.at("codec").get<std::string>()[0];
    if (codec == 'A')
      throw std::runtime_error("codec A (Aurgus) cannot be used with a profile: "
                               "its built-in prior replaces the schema and dictionary");
    const int version = config.value("dictVersion", 1);
    const bytes packed = hzqr::compress_with(codec, bytes(ser.begin(), ser.end()), dp);
    const std::string suffix = version > 1 ? "." + std::to_string(version) : "";
    return env->NewStringUTF(
        ("HZ1:R" + std::string(1, codec) + config.at("id").get<std::string>() +
         suffix + ":" + hzqr::base45_encode(packed)).c_str());
  } catch (const std::exception& e) {
    throwJava(env, e.what());
    return nullptr;
  }
}

// A QR code in byte mode carries a binary frame: one marker byte, then the
// codec's bytes with no Base45. This turns one into the text payload it
// stands for, and everything else — profileId, decode — works on the text.
// Throws on anything that is not a frame.
JNIEXPORT jstring JNICALL
Java_com_nattviken_hzqr_Native_fromBinary(JNIEnv* env, jclass, jbyteArray frame) {
  try {
    return env->NewStringUTF(hzqr::payload_from_binary(toBytes(env, frame)).c_str());
  } catch (const std::exception& e) {
    throwJava(env, e.what());
    return nullptr;
  }
}

// Where the primed Aurgus model is kept (about 52 MB, written on the first A
// payload). The app's cacheDir: the system may clear it, and then the model
// is simply primed again. Empty = no cache, prime on every decode.
JNIEXPORT void JNICALL
Java_com_nattviken_hzqr_Native_setAurgusCache(JNIEnv* env, jclass, jstring dir) {
  hzqr::set_aurgus_cache(toString(env, dir));
}

// True when the next codec A payload will open at once instead of priming.
JNIEXPORT jboolean JNICALL
Java_com_nattviken_hzqr_Native_aurgusReady(JNIEnv*, jclass) {
  return hzqr::aurgus_cache_ready() ? JNI_TRUE : JNI_FALSE;
}

}  // extern "C"
