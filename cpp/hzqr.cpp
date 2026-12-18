// hzqr-cli — standalone encoder/decoder for hzQR payloads.
//
// hzQR packs JSON into a single QR code: minify -> schema-encode (optional,
// profile-driven) -> brotli/zstd/DaVinci with a shared dictionary (optional),
// or Aurgus with its built-in prior -> Base45 (RFC 9285). This tool mirrors the server implementation at
// https://github.com/hugowikstrom/hzqr (server/*.mjs) and works offline from
// a downloaded profile configuration.
//
// Payload grammar:
//   HZ1:P<K>:<Base45>            packed, self-contained (K: B=brotli, Z=zstd,
//                                D=DaVinci, A=Aurgus; A is packed-only)
//   HZ1:R<K><ID>[.<V>]:<Base45>  profile payload; <ID> is a 6-char profile id,
//                                <V> is the dictionary version (absent = 1)
//   HZ1:F<K><SALT>:<Base45>      encrypted, fetch-free: the password is the
//   HZ1:F<K><ID>[.<V>].<SALT>:…  only secret and nothing is stored anywhere
//   HZ1:E<KEYID>:<Base45>        encrypted under a key record on the server
//   <KEYID><Base45>              the same, label dropped to save a QR version
//   <bare Base45>                legacy format: packed zstd
//   ...#<base64url>              legacy fragment: zstd (or <K><base64url>)
//   <0xA1|B1|C1|D2|FA..FD>...    binary frame of HZ1:P<K>: or HZ1:F<K><SALT>:,
//                                for a QR code in byte mode (codecs/FORMAT.md)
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
//   hzqr-cli decode --payload-file <file>
//       The same, from a file: text or a binary frame. Stdin takes both too.
//   hzqr-cli encode -c <profile.json> [< data.json]
//       Encode JSON from stdin to an HZ1 profile payload on stdout.
//   hzqr-cli encode --packed [-k B|Z|D|A] [--binary] [< data.json]
//       Encode without a profile (self-contained packed payload). --binary
//       writes the binary frame, raw bytes, instead of the text payload.
//   ... encode ... --suite F --code <password>
//       Encrypt with hZqr-E1, fetch-free. Decoding takes the same --code.
//   hzqr-cli to-binary | from-binary
//       Convert a text payload on stdin to its binary frame and back.
//
// The password comes from --code (`-` reads a line from stdin), else from
// $HZQR_CODE, else from the store the Python tool keeps per profile in
// $XDG_CONFIG_HOME/hzqr/codes.json. A command line is visible to `ps` and to
// the shell history, which is why the other two exist.
//
// Build: make   (needs libbrotli-dev, libzstd-dev, libssl-dev, libicu-dev;
//                curl at runtime for fetch and for HZ1:E key records)

#include <brotli/decode.h>
#include <brotli/encode.h>
#include <brotli/shared_dictionary.h>
#include <zstd.h>

#include <sys/stat.h>
#include <sys/types.h>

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

#include "hzqr_core.h"
#include "hzqr_crypt.h"

// The format itself lives in hzqr_core, shared verbatim with the Android app.
// What follows is the command line around it: files, network, arguments.
using json = hzqr::json;
using bytes = hzqr::bytes;
using hzqr::base45_encode;
using hzqr::base45_decode;
using hzqr::looks_like_base45;
using hzqr::base64url_decode;
using hzqr::compress_with;
using hzqr::zstd_decompress;
using hzqr::decompress_with;
using hzqr::encode_object;
using hzqr::plausible;
using hzqr::build_tweak;
using hzqr::derive_key;
using hzqr::derive_profile_key;
using hzqr::derive_code_key;
using hzqr::assist_input;
using hzqr::assist_answer;
using hzqr::assist_key;
using hzqr::assist_verifier;
using hzqr::seal;
using hzqr::new_salt;
using hzqr::from_hex;
using hzqr::to_hex;
using hzqr::CRYPT_MIN_BYTES;
using hzqr::CRYPT_MAX_BYTES;
using hzqr::decode_object;
using hzqr::payload_to_binary;
using hzqr::payload_from_binary;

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

// The server that mints a deployment's own profiles. Not the catalogue:
// `auto` on a server considers that server's profiles as well as the
// published ones and picks whichever compresses best, so a printed code can
// name a profile that exists nowhere else. Measured over the 81 example
// documents: 2 of 154 payloads did exactly that, and this tool reported
// "not installed" for a code the site had just produced.
static const char* SERVER_BASE = "https://hzqr.nattviken.com";

static std::string cache_dir() {
  const char* xdg = std::getenv("XDG_CACHE_HOME");
  const char* home = std::getenv("HOME");
  std::string base = xdg && *xdg ? std::string(xdg)
                   : (home ? std::string(home) + "/.cache" : std::string("."));
  return base + "/hzqr/profiles";
}

// Where the primed Aurgus model is kept: the same rule, and so the same file,
// as the reference program (codecs/aurgus/aurgus_cli.c, default_cache()).
// $AURGUS_CACHE, else $XDG_CACHE_HOME/aurgus, else ~/.cache/aurgus, made 0700.
// With none of the three there is no cache and every run primes from scratch.
static std::string aurgus_cache_dir() {
  const char* e = std::getenv("AURGUS_CACHE");
  const char* x = std::getenv("XDG_CACHE_HOME");
  const char* h = std::getenv("HOME");
  std::string d;
  if (e && *e) d = e;
  else if (x && *x) d = std::string(x) + "/aurgus";
  else if (h && *h) d = std::string(h) + "/.cache/aurgus";
  else return "";
  for (size_t i = 1; i < d.size(); i++)
    if (d[i] == '/') mkdir(d.substr(0, i).c_str(), 0700);
  mkdir(d.c_str(), 0700);
  return d;
}

// Called only on a path that is about to use the codec, so that a tool which
// never sees an A payload never creates the directory.
static void prepare_codec(char codec) {
  static bool done = false;
  if (codec != 'A' || done) return;
  done = true;
  const std::string dir = aurgus_cache_dir();
  hzqr::set_aurgus_cache(dir);
  if (!hzqr::aurgus_cache_ready())
    std::cerr << "hzqr-cli: preparing the Aurgus model, about 12 s"
              << (dir.empty() ? " (no cache directory: set $AURGUS_CACHE to keep it)"
                              : " (once; kept in " + dir + ")") << "...\n";
}

static const char* const A_NO_PROFILE =
    "codec A (Aurgus) cannot be used with a profile: its prior is built in, "
    "and that prior is what replaces a profile's schema and dictionary. Use "
    "--packed -k A, or another codec with the profile";

static void fetch_url(const std::string& url, const std::string& dest) {
  std::string cmd = "curl -fsSL -o " + shell_quote(dest) + " " + shell_quote(url);
  if (std::system(cmd.c_str()) != 0) die("download failed: " + url);
}

// Load dictionary version V, fetching it on demand if the profile has a base
// URL and we are online. Version files sit next to the config as
// dict-v<V>.bin (the server names them the same way in its export).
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

// The whole catalogue in one request: 81 profiles, about 0.6 MB. tar and curl do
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

/** Find a profile, fetching it from the server when it is not installed.
 *
 * Local catalogue first, then a cache, then the server's export endpoint —
 * the same order and the same contract the Python tool uses. With --offline
 * an unknown profile stays an error, because that is what --offline asks
 * for. A fetched profile is cached so the download happens once.
 */
static std::optional<Profile> resolve_profile(const std::string& id, bool offline) {
  std::string p = local_profile(id);
  if (!p.empty()) return load_profile(p, offline);

  const std::string dir = cache_dir() + "/" + id;
  const std::string cfg = dir + "/profile.json";
  { std::ifstream f(cfg); if (f.good()) return load_profile(cfg, offline); }
  if (offline) return std::nullopt;

  std::cerr << "hzqr-cli: fetching profile " << id << " from "
            << SERVER_BASE << "...\n";
  if (std::system(("mkdir -p " + shell_quote(dir)).c_str()) != 0)
    die("could not create " + dir);
  fetch_url(config_url(SERVER_BASE, id), cfg);
  auto raw = read_file(cfg);
  if (!raw) die("profile " + id + " could not be fetched");
  json config = json::parse(raw->begin(), raw->end());
  // Record where it actually came from, so the dictionary is fetched from
  // the same place rather than from whatever the export happened to name.
  config["base"] = SERVER_BASE;
  write_file(cfg, config.dump(2));
  return load_profile(cfg, offline);
}

// A packed payload carries bytes, and those bytes need not be a JSON
// document — plain content is packed just as happily. Pretty-print it when it
// is JSON, because that is what makes a document readable, and otherwise
// write back exactly what was packed.
static void print_content(const bytes& out) {
  const std::string text(out.begin(), out.end());
  const json v = json::parse(text, nullptr, false);   // no-throw overload
  if (!v.is_discarded() && (v.is_object() || v.is_array())) std::cout << v.dump(2) << "\n";
  else std::cout << text << "\n";
}

// ------------------------------------------------------------- encryption
struct CryptOptions {
  std::string code;          // as given; "-" means a line from stdin
  bool code_given = false;
  std::string server = SERVER_BASE;   // where HZ1:E key records live
  std::string key_record;    // a key record on disk, instead of fetching it
  bool offline = false;
};

// A password belongs to a PROFILE, not to a code: one opens every code packed
// against that profile. So the store is keyed by profile id, with "-" for
// codes that name none -- the same file and the same keys the Python tool
// writes. This tool only reads it.
static std::string stored_code(const std::string& profile_id) {
  const char* xdg = std::getenv("XDG_CONFIG_HOME");
  const char* home = std::getenv("HOME");
  std::string dir = (xdg && *xdg) ? xdg : std::string(home ? home : ".") + "/.config";
  auto raw = read_file(dir + "/hzqr/codes.json");
  if (!raw) return "";
  const json j = json::parse(raw->begin(), raw->end(), nullptr, false);
  if (!j.is_object()) return "";
  const std::string key = profile_id.empty() ? "-" : profile_id;
  return j.contains(key) && j[key].is_string() ? j[key].get<std::string>() : "";
}

static std::string resolve_code(const CryptOptions& o, const std::string& profile_id) {
  if (o.code_given) {
    if (o.code != "-") return o.code;
    std::string line;
    std::getline(std::cin, line);
    return line;
  }
  if (const char* env = std::getenv("HZQR_CODE"); env && *env) return env;
  return stored_code(profile_id);
}

// Run curl and return what it printed. HZ1:E needs one GET for the record and,
// for a one-time pad, one POST: fetching a URL is something crawlers and
// retries do by themselves, so the pad is only ever handed over to a POST.
//
// Deliberately NOT curl -f: the server explains a refusal in the body --
// revoked, already delivered, unknown -- and those are three different things
// to tell whoever is holding the paper. -f would throw the explanation away.
struct HttpReply { int status = 0; std::string body; };

static HttpReply http_text(const std::string& url, bool post,
                           const std::string& json_body = "") {
  const std::string cmd = std::string("curl -sSL --max-time 30 -w '\\n%{http_code}' ") +
                          (post ? "-X POST " : "") +
                          (json_body.empty() ? "" :
                             "-H 'Content-Type: application/json' --data-binary " +
                             shell_quote(json_body) + " ") +
                          shell_quote(url) + " 2>/dev/null";
  HttpReply r;
  FILE* f = popen(cmd.c_str(), "r");
  if (!f) return r;
  char buf[4096];
  size_t n;
  while ((n = fread(buf, 1, sizeof buf, f)) > 0) r.body.append(buf, n);
  if (pclose(f) != 0) return HttpReply{};
  const auto nl = r.body.find_last_of('\n');
  if (nl == std::string::npos) return HttpReply{};
  r.status = std::atoi(r.body.c_str() + nl + 1);
  r.body.resize(nl);
  return r;
}

// The server's own words for a refusal, when it gave any.
static std::string refusal(const HttpReply& r, const std::string& fallback) {
  const json j = json::parse(r.body, nullptr, false);
  if (j.is_object() && j.contains("error") && j["error"].is_string())
    return j["error"].get<std::string>();
  return fallback;
}

static const char* const WRONG_CODE =
    "wrong password, or the code was damaged. These are indistinguishable: "
    "an authentication tag would have told them apart, and a tag would have "
    "made the code longer.";

// From here a decrypted payload is an ordinary packed or profile payload. A
// wrong password fails HERE, in decompression, because there is no tag to
// fail on -- the plaintext's own redundancy does the rejecting. A missing
// profile or dictionary is a different failure and keeps its own message:
// reporting it as a mistyped password sends people to the wrong fix.
// hZqr-E1 has no tag, and a context mixer turns any bits into likely text, so
// with A or D a wrong password is not rejected by decompression. Under
// encryption, and only there, such a stream is followed by two bytes:
// CRC-16/CCITT-FALSE of the bytes the codec was given, high byte first.
// codecs/FORMAT.md is the contract.
static bool cm_codec(char k) { return k == 'A' || k == 'D'; }
static unsigned crc16(const bytes& d) {
  unsigned c = 0xFFFF;
  for (uint8_t b : d) {
    c ^= (unsigned)b << 8;
    for (int i = 0; i < 8; i++) c = (c & 0x8000) ? ((c << 1) ^ 0x1021) & 0xFFFF : (c << 1) & 0xFFFF;
  }
  return c;
}
static bytes sealed_stream(bytes stream, const bytes& raw, char codec) {
  if (!cm_codec(codec)) return stream;
  const unsigned c = crc16(raw);
  stream.push_back((uint8_t)(c >> 8));
  stream.push_back((uint8_t)(c & 255));
  return stream;
}
static bytes open_stream(char codec, const bytes& plain, const bytes* dict) {
  if (!cm_codec(codec)) return decompress_with(codec, plain, dict);
  if (plain.size() < 3) throw std::runtime_error("too short");
  bytes out = decompress_with(codec, bytes(plain.begin(), plain.end() - 2), dict);
  if (crc16(out) != (((unsigned)plain[plain.size() - 2] << 8) | plain[plain.size() - 1]))
    throw std::runtime_error("check failed");
  return out;
}

static int finish_decrypted(const bytes& plain, char codec, const std::string& pid,
                            int version, Profile* profile, bool offline) {
  std::optional<Profile> lokal;
  bytes dict;
  // Only a key record can get here with A and a profile: the F grammar has
  // no such form. It is not a payload this format defines.
  if (codec == 'A' && !pid.empty())
    die("unknown payload: codec A (Aurgus) is never used with a profile");
  prepare_codec(codec);
  if (!pid.empty()) {
    if (profile && profile->id != pid)
      die("payload is for profile " + pid + " but the config is for " + profile->id);
    if (!profile) {
      lokal = resolve_profile(pid, offline);
      if (!lokal) die("profile " + pid + " is not installed — run `hzqr-cli bundle` "
                      "for the catalogue, or `hzqr-cli fetch -i " + pid + "`");
      profile = &*lokal;
    }
    dict = load_dictionary(*profile, version);
  }
  std::string text;
  try {
    bytes out = open_stream(codec, plain, pid.empty() ? nullptr : &dict);
    // Brotli now and then reads garbage as a valid zero-length stream, which
    // is how a wrong password once came back as an empty document.
    if (!plausible(out)) throw std::runtime_error("implausible");
    if (pid.empty()) {
      const std::string raw(out.begin(), out.end());
      const json v = json::parse(raw, nullptr, false);
      text = (!v.is_discarded() && (v.is_object() || v.is_array())) ? v.dump(2) : raw;
    } else {
      json packed = json::parse(out.begin(), out.end());
      const json& schema = profile->config.at("schema");
      text = (schema.is_null() ? packed : decode_object(packed, schema.at("fields"))).dump(2);
    }
  } catch (const std::exception&) {
    die(WRONG_CODE);
  }
  std::cout << text << "\n";
  return 0;
}

// HZ1:F -- nothing but the password. No network call on this path at all,
// which is the form's whole reason to exist.
static int decode_free(char codec, const std::string& pid, int version,
                       const std::string& salt, const std::string& body,
                       Profile* profile, const CryptOptions& o) {
  const std::string code = resolve_code(o, pid);
  if (code.empty())
    die("payload is encrypted and needs its password (--code). There is no "
        "key record and no server to ask -- the password is the only secret.");
  const std::string k(1, codec);
  const bytes tweak = build_tweak("F", salt, k, pid,
      pid.empty() ? "" : "dict-v" + std::to_string(version), "");
  const bytes key = derive_code_key(
      derive_profile_key(code, pid, pid.empty() ? 0 : (unsigned)version), salt);
  bytes plain;
  try { plain = hzqr::open(key, tweak, base45_decode(body), nullptr); }
  catch (const std::exception&) { die(WRONG_CODE); }
  return finish_decrypted(plain, codec, pid, version, profile, o.offline);
}

// HZ1:E -- the envelope and the key material live in a record on the server.
//
// `bare` is the same code with its "HZ1:E" label dropped, which the server
// does only when the label would cost a QR version. Then nothing in the
// string says it is encrypted, and the failures have to be worded as a
// possibility instead of a fact.
static int decode_keyed(const std::string& key_id, const std::string& body,
                        Profile* profile, const CryptOptions& o,
                        bool bare = false) {
  std::string raw;
  if (!o.key_record.empty()) {
    auto f = read_file(o.key_record);
    if (!f) die("cannot read key record: " + o.key_record);
    raw.assign(f->begin(), f->end());
  } else {
    if (o.offline && bare)
      die("unrecognized payload format. It has the shape of an encrypted code "
          "without its HZ1:E label (key " + key_id + "), and only the key "
          "server can confirm that -- which --offline rules out. Pass "
          "--key-record <file> if you hold the record.");
    if (o.offline)
      die("payload is encrypted under key " + key_id + " and --offline was "
          "given. The key record lives on the server; pass --key-record "
          "<file> to use a copy on disk.");
    const std::string url = o.server + "/api/keys/" + key_id;
    HttpReply got = http_text(url, false);
    if (got.status == 0)
      die("the key server at " + o.server + " could not be reached, and key " +
          key_id + " lives there");
    // The server cannot tell these two apart either: revoking deletes the
    // record, so a revoked key and one that never existed are both a 404.
    if (got.status == 404 && bare)
      die("unrecognized payload format. If this is an encrypted hZqr code, "
          "its key " + key_id + " is not at " + o.server + ": it was never "
          "there, or it has been revoked");
    if (got.status == 404)
      die("key " + key_id + " is not at " + o.server + ": it was never there, "
          "or it has been revoked — and a revoked key ends the paper");
    if (got.status != 200)
      die(refusal(got, "the key server answered " + std::to_string(got.status) +
                       " for key " + key_id));
    raw = got.body;
    const json peek = json::parse(raw, nullptr, false);
    if (peek.is_object() && peek.value("padWithheld", false)) {
      // This POST IS the delivery: afterwards the pad is destroyed.
      got = http_text(url, true);
      if (got.status != 200)
        die(refusal(got, "the one-time pad for key " + key_id + " could not "
                         "be collected"));
      raw = got.body;
    }
  }
  const json rec = json::parse(raw, nullptr, false);
  if (!rec.is_object() || !rec.contains("envelope") || !rec.contains("material"))
    die("the key record for " + key_id + " is not a key record");

  const std::string suite = rec.value("suite", "");
  const json& env = rec.at("envelope");
  const std::string pid = env.contains("profile") && env["profile"].is_string()
      ? env["profile"].get<std::string>() : "";
  const std::string codec = env.at("codec").get<std::string>();
  const int version = env.contains("dictVersion") && env["dictVersion"].is_number()
      ? env["dictVersion"].get<int>() : 0;

  const std::string code = resolve_code(o, pid);
  if (rec.value("codeRequired", false) && code.empty())
    die("payload is encrypted under key " + key_id + " and needs its password "
        "(--code). The server cannot supply one.");
  const bool has_pad = rec.contains("pad") && rec["pad"].is_string() &&
                       !rec["pad"].get<std::string>().empty();
  if (suite == "P" && !has_pad)
    die("key " + key_id + " was a one-time pad and has already been delivered. "
        "The pad is destroyed, so this code cannot be decoded again by anyone, "
        "including the server.");

  // Must match the server's tweakFor() exactly. The dictionary VERSION sits
  // in the transform slot because generation 1 dictionaries are versioned
  // rather than content-addressed.
  const bytes tweak = build_tweak(suite, key_id, codec, pid,
      version ? "dict-v" + std::to_string(version) : "", "");
  bytes plain;
  bytes assisted;
  if (suite == "S") {
    // The server holds the lock: the key cannot be derived from the record,
    // only asked for, one password at a time. So this form is never offline,
    // whatever copy of the record is on disk.
    if (o.offline)
      die("key " + key_id + " is a suite S key: the server tests the password, "
          "so this code cannot be read with --offline");
    if (code.empty())
      die("payload is encrypted under key " + key_id + " and needs its password "
          "(--code). The server cannot supply one.");
    if (!rec.contains("salt") || !rec["salt"].is_string())
      die("the key record for " + key_id + " has no salt");
    const bytes x = assist_input(code, from_hex(rec["salt"].get<std::string>()));
    const HttpReply un = http_text(o.server + "/api/keys/" + key_id + "/unlock",
                                   true, "{\"x\":\"" + to_hex(x) + "\"}");
    if (un.status == 0)
      die("the key server at " + o.server + " could not be reached, and only it "
          "can test the password for key " + key_id);
    // 403 is a wrong password and 429 a locked key; both say so themselves,
    // and say how many tries are left.
    if (un.status != 200)
      die(refusal(un, "the key server answered " + std::to_string(un.status) +
                      " when asked to unlock key " + key_id));
    const json ans = json::parse(un.body, nullptr, false);
    if (!ans.is_object() || !ans.contains("y") || !ans["y"].is_string())
      die("the key server's answer for key " + key_id + " is not an unlock");
    assisted = assist_key(from_hex(ans["y"].get<std::string>()));
  }
  try {
    const bytes key = suite == "S" ? assisted
        : derive_key(from_hex(rec.at("material").get<std::string>()), key_id, code);
    const bytes pad = has_pad ? from_hex(rec["pad"].get<std::string>()) : bytes();
    plain = hzqr::open(key, tweak, base45_decode(body), has_pad ? &pad : nullptr);
  } catch (const std::exception&) { die(WRONG_CODE); }
  return finish_decrypted(plain, codec[0], pid, version ? version : 1, profile, o.offline);
}

// The conformance check: every vector Python emitted and Node asserts, run
// through this implementation. A cipher that agrees on these agrees on the
// format.
static int cmd_crypt_vectors(const std::string& path) {
  auto raw = read_file(path);
  if (!raw) die("cannot read " + path);
  const json v = json::parse(raw->begin(), raw->end());
  const bytes key = from_hex(v.at("key")), tweak = from_hex(v.at("tweak")),
              pad = from_hex(v.at("pad"));
  int checked = 0, bad = 0;
  auto check = [&](const json& list, const bytes* p, const char* what) {
    for (const auto& e : list) {
      const bytes plain = from_hex(e.at("plaintext"));
      const bytes got = seal(key, tweak, plain, p);
      checked++;
      if (to_hex(got) != e.at("ciphertext").get<std::string>() ||
          hzqr::open(key, tweak, got, p) != plain) {
        bad++;
        std::cerr << "  MISMATCH " << what << " n=" << plain.size() << "\n";
      }
    }
  };
  check(v.at("vectors"), nullptr, "cipher");
  check(v.at("withPad"), &pad, "cipher+pad");
  const std::string material = "fetched-key-material-32-bytes!!!";
  for (const auto& d : v.at("derivations")) {
    const std::string code = d.at("code").is_null() ? "" : d.at("code").get<std::string>();
    checked++;
    if (to_hex(derive_key(bytes(material.begin(), material.end()), "ABCDE", code)) !=
        d.at("key").get<std::string>()) {
      bad++;
      std::cerr << "  MISMATCH derivation code=" << code << "\n";
    }
  }
  if (v.contains("assist")) for (const auto& a : v.at("assist")) {
    const bytes x = assist_input(a.at("code").get<std::string>(), from_hex(a.at("salt")));
    const bytes y = assist_answer(from_hex(a.at("secret")), a.at("keyId").get<std::string>(), x);
    checked++;
    if (to_hex(x) != a.at("x").get<std::string>() ||
        to_hex(y) != a.at("y").get<std::string>() ||
        to_hex(assist_key(y)) != a.at("key").get<std::string>() ||
        to_hex(assist_verifier(y)) != a.at("verifier").get<std::string>()) {
      bad++;
      std::cerr << "  MISMATCH assist code=" << a.at("code").get<std::string>() << "\n";
    }
  }
  // Both ends of the range, which no vector file can carry: the floor, and
  // the ceiling the one-byte block counter sets.
  auto refused = [&](size_t n) {
    try { seal(key, tweak, bytes(n, 0x5a), nullptr); return false; }
    catch (const std::exception&) { return true; }
  };
  const bytes edge(CRYPT_MAX_BYTES, 0x5a);
  checked += 3;
  if (!refused(CRYPT_MIN_BYTES - 1)) { bad++; std::cerr << "  the floor is not enforced\n"; }
  if (!refused(CRYPT_MAX_BYTES + 1)) { bad++; std::cerr << "  the ceiling is not enforced\n"; }
  if (hzqr::open(key, tweak, seal(key, tweak, edge, nullptr), nullptr) != edge) {
    bad++; std::cerr << "  the largest allowed payload does not round-trip\n";
  }
  std::cout << "crypt-vectors: " << checked << " checked, " << bad << " mismatched\n";
  return bad ? 1 : 0;
}

static int cmd_decode(Profile* profile, std::string payload, const CryptOptions& crypt) {
  // Strip line breaks but NEVER spaces — space is a valid Base45 character.
  std::string s;
  for (char c : payload) if (c != '\n' && c != '\r' && c != '\t') s += c;
  if (s.empty()) die("empty payload");

  if (s.rfind("HZ1:", 0) == 0) {
    std::smatch m;
    static const std::regex rx_p("^HZ1:P([BZDA]):(.+)$");
    static const std::regex rx_r("^HZ1:R([BZD])([A-Z2-9]{6})(?:\\.([0-9]+))?:(.+)$");
    if (std::regex_match(s, m, rx_p)) {
      prepare_codec(m[1].str()[0]);
      bytes out = decompress_with(m[1].str()[0], base45_decode(m[2]), nullptr);
      print_content(out);
      return 0;
    }
    if (std::regex_match(s, m, rx_r)) {
      // No -c: look in the local catalogue first. That is the normal case
      // once the bundle is installed.
      std::optional<Profile> lokal;
      if (!profile) {
        lokal = resolve_profile(m[2].str(), false);
        if (lokal) profile = &*lokal;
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
    // The same three patterns, in the same order, as server/index.mjs. The
    // profile form is tried first: its id and salt are both six characters
    // from one alphabet, and only the dot tells them apart.
    static const std::regex rx_e("^HZ1:E([A-Z2-9]{6}):(.+)$");
    static const std::regex rx_fp(
        "^HZ1:F([BZD])([A-Z2-9]{6})\\.(?:([0-9]+)\\.)?([A-Z2-9]{6}):(.+)$");
    static const std::regex rx_f("^HZ1:F([BZDA])([A-Z2-9]{6}):(.+)$");
    if (std::regex_match(s, m, rx_e))
      return decode_keyed(m[1], m[2], profile, crypt);
    if (std::regex_match(s, m, rx_fp))
      return decode_free(m[1].str()[0], m[2], m[3].matched ? std::stoi(m[3]) : 1,
                         m[4], m[5], profile, crypt);
    if (std::regex_match(s, m, rx_f))
      return decode_free(m[1].str()[0], "", 0, m[2], m[3], profile, crypt);
    die("HZ1 payload with unknown type marker");
  }

  // Link payloads need the server; fragments and bare Base45 are legacy zstd.
  auto hash = s.find('#');
  if (hash != std::string::npos) {
    std::string frag = s.substr(hash + 1);
    bytes raw = base64url_decode(frag);
    if (raw.size() >= 4 && raw[0] == 0x28 && raw[1] == 0xb5 && raw[2] == 0x2f && raw[3] == 0xfd) {
      bytes out = zstd_decompress(raw, nullptr);
      print_content(out);
      return 0;
    }
    if (frag[0] == 'B' || frag[0] == 'Z' || frag[0] == 'D') {
      bytes body = base64url_decode(frag.substr(1));
      bytes out = decompress_with(frag[0], body, nullptr);
      print_content(out);
      return 0;
    }
    die("could not decode the fragment");
  }
  // Bare Base45 has no header to say which codec made it, so a wrong guess
  // can still "decompress" into noise. Only JSON is accepted here — it is the
  // one thing that confirms the guess was right. Content that is not JSON has
  // a HZ1: header saying so.
  if (looks_like_base45(s)) {
    // The alphabet is not the encoding: "HELLO WORLD" gets this far and is
    // not Base45, so the decode itself sits inside the try.
    for (char k : {'Z', 'B'}) {
      try {
        bytes out = decompress_with(k, base45_decode(s), nullptr);
        std::cout << json::parse(out.begin(), out.end()).dump(2) << "\n";
        return 0;
      } catch (...) {}
    }
  }
  // Last, because it costs a network call and the string proves nothing by
  // itself: an encrypted code without its label. 24 characters is Base45 for
  // the cipher's 16-byte floor.
  static const std::regex rx_bare("^([A-Z2-9]{6})(.{24,})$");
  std::smatch bm;
  if (std::regex_match(s, bm, rx_bare) && bm[2].length() % 3 != 1 &&
      looks_like_base45(bm[2]))
    return decode_keyed(bm[1], bm[2], profile, crypt, true);
  die("unrecognized payload format");
}

// Seal a compressed payload fetch-free and print it. The header gains the
// salt -- six or seven characters -- and the body does not grow at all.
// A payload goes out as its text, or with --binary as the binary frame: raw
// bytes and no newline, because every byte of a frame is content.
static int emit(const std::string& payload, bool binary) {
  if (!binary) { std::cout << payload << "\n"; return 0; }
  const bytes frame = payload_to_binary(payload);
  std::cout.write((const char*)frame.data(), (std::streamsize)frame.size());
  std::cout.flush();
  return 0;
}

static int emit_free(const bytes& packed, char codec, const std::string& pid,
                     int version, const CryptOptions& o, bool binary) {
  const std::string code = resolve_code(o, pid);
  if (code.empty())
    die("the fetch-free suite has no secret but the password, so it cannot be "
        "used without one (--code)");
  if (packed.size() < CRYPT_MIN_BYTES)
    die("this document compresses to " + std::to_string(packed.size()) +
        " bytes and hZqr-E1 refuses anything under 16 bytes: below that the "
        "cipher's security bound degrades, and padding would need a length "
        "field, which is growth");
  if (packed.size() > CRYPT_MAX_BYTES)
    die("this document compresses to " + std::to_string(packed.size()) +
        " bytes and hZqr-E1 refuses anything over 16320 bytes — several times "
        "what the largest QR code can carry, so there is nothing to print");
  const std::string salt = new_salt(), k(1, codec);
  const bytes tweak = build_tweak("F", salt, k, pid,
      pid.empty() ? "" : "dict-v" + std::to_string(version), "");
  const bytes key = derive_code_key(
      derive_profile_key(code, pid, pid.empty() ? 0 : (unsigned)version), salt);
  std::string out = "HZ1:F" + k;
  if (!pid.empty())
    out += pid + (version > 1 ? "." + std::to_string(version) : "") + ".";
  out += salt + ":" + base45_encode(seal(key, tweak, packed, nullptr));
  return emit(out, binary);
}

// `codec` is the packed codec, or with a profile an override of the codec the
// profile names (0 = none). The header carries the letter actually used, and
// the dictionary is just bytes to B, Z and D alike.
static int cmd_encode(Profile* profile, char codec, const CryptOptions* crypt,
                      bool binary) {
  if (profile && (codec ? codec : profile->codec) == 'A') die(A_NO_PROFILE);
  const std::string input = read_stdin();
  // Only a profile needs JSON — it has a schema to satisfy. Packing takes
  // whatever it is given: JSON gets minified first, which is free and usually
  // saves a fifth, and anything else is packed exactly as it was written,
  // because for plain content every byte is content.
  const json data = json::parse(input, nullptr, false);   // no-throw overload
  const bool is_json = !data.is_discarded() && (data.is_object() || data.is_array());

  if (!profile) {
    const std::string body = is_json ? data.dump() : input;
    prepare_codec(codec);
    const bytes raw(body.begin(), body.end());
    bytes packed = compress_with(codec, raw, nullptr);
    if (crypt) return emit_free(sealed_stream(packed, raw, codec), codec, "", 0, *crypt, binary);
    return emit(std::string("HZ1:P") + codec + ":" + base45_encode(packed), binary);
  }
  if (!is_json)
    die("a profile encodes a JSON document against its schema — this input is "
        "not JSON; use --packed instead");
  const char k = codec ? codec : profile->codec;
  const json& schema = profile->config.at("schema");
  json tuple = schema.is_null() ? data : encode_object(data, schema.at("fields"));
  std::string ser = tuple.dump();
  int version = profile->config.value("dictVersion", 1);
  bytes dict = load_dictionary(*profile, version);
  const bytes raw(ser.begin(), ser.end());
  bytes packed = compress_with(k, raw, &dict);
  if (crypt) return emit_free(sealed_stream(packed, raw, k), k, profile->id, version, *crypt, binary);
  return emit(std::string("HZ1:R") + k + profile->id +
              (version > 1 ? "." + std::to_string(version) : "") +
              ":" + base45_encode(packed), binary);
}

// -------------------------------------------------------------------- main
int main(int argc, char** argv) {
  std::vector<std::string> args(argv + 1, argv + argc);
  if (args.empty()) {
    std::cerr <<
      "usage:\n"
      "  hzqr-cli bundle [-d <dir>]                           install the whole catalogue\n"
      "  hzqr-cli fetch  -i <PROFILE-ID> [-b <base-url>] [-d <dir>]\n"
      "  hzqr-cli decode [-c <profile.json>] [-p <payload> | --payload-file <file>]\n"
      "                  [--offline] [--code <password>] [--server <url>]\n"
      "                  [--key-record <file>]\n"
      "  hzqr-cli encode -i <PROFILE-ID>                      < data.json\n"
      "  hzqr-cli encode -c <profile.json> [--offline]        < data.json\n"
      "  hzqr-cli encode --packed [-k B|Z|D|A] [--binary]     < data.json\n"
      "  ... encode ... --suite F --code <password>           encrypt, fetch-free\n"
      "  hzqr-cli to-binary   < payload.txt > frame.bin       text payload to binary frame\n"
      "  hzqr-cli from-binary < frame.bin                     and back\n"
      "\n"
      "Codecs: B brotli, Z zstd, D DaVinci, A Aurgus. With a profile, -k B|Z|D\n"
      "overrides the codec the profile names. A has its prior built in: --packed\n"
      "only, and documents of 1 to 8192 bytes.\n"
      "--binary writes the binary frame (raw bytes, for a QR code in byte mode)\n"
      "instead of the text payload; only --packed payloads have one. decode\n"
      "reads a binary frame from stdin or --payload-file (first byte >= 0x80).\n"
      "\n"
      "The password is taken from --code (`-` reads a line from stdin), else\n"
      "$HZQR_CODE, else the per-profile store in ~/.config/hzqr/codes.json.\n";
    return 2;
  }
  std::string cmd = args[0];
  if (cmd == "crypt-vectors") {
    if (args.size() != 2) die("crypt-vectors needs the vector file");
    try { return cmd_crypt_vectors(args[1]); }
    catch (const std::exception& e) { die(e.what()); }
  }
  // The binary frame by itself, stdin to stdout: a text payload to the bytes
  // a byte-mode QR code carries, and back. Nothing is decoded or decrypted.
  if (cmd == "to-binary" || cmd == "from-binary") {
    if (args.size() != 1) die(cmd + " takes no arguments: stdin to stdout");
    try {
      const std::string in = read_stdin();
      if (cmd == "to-binary") {
        const bytes frame = payload_to_binary(in);
        std::cout.write((const char*)frame.data(), (std::streamsize)frame.size());
      } else {
        std::cout << payload_from_binary(bytes(in.begin(), in.end())) << "\n";
      }
      std::cout.flush();
      return 0;
    } catch (const std::exception& e) { die(e.what()); }
  }
  std::string config_path, payload, id, dir = ".", suite;
  CryptOptions crypt;
  // The catalogue is published separately and publicly; the server is the
  // fallback for profiles that are not in it (a user's own, for instance).
  std::string bas = "https://raw.githubusercontent.com/hugowikstrom/"
                    "hzqr-catalog/main/profiles";
  std::string payload_file;
  bool offline = false, packed = false, binary = false, codec_given = false;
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
    else if (args[i] == "-k") {
      const std::string k = need("-k");
      if (k.size() != 1 || std::string("BZDA").find(k[0]) == std::string::npos)
        die("-k takes B (brotli), Z (zstd), D (DaVinci) or A (Aurgus), not " + k);
      codec = k[0];
      codec_given = true;
    }
    else if (args[i] == "--payload-file") payload_file = need("--payload-file");
    else if (args[i] == "--binary") binary = true;
    else if (args[i] == "--offline") offline = true;
    else if (args[i] == "--code") { crypt.code = need("--code"); crypt.code_given = true; }
    else if (args[i] == "--server") crypt.server = need("--server");
    else if (args[i] == "--key-record") crypt.key_record = need("--key-record");
    else if (args[i] == "--suite") suite = need("--suite");
    else if (args[i] == "--packed") packed = true;
    else die("unknown argument: " + args[i]);
  }
  crypt.offline = offline;
  while (!crypt.server.empty() && crypt.server.back() == '/') crypt.server.pop_back();
  if (!suite.empty() && suite != "F")
    die("this tool encrypts with --suite F only: the other suites mint a key "
        "record, and that is the server's to create");
  if (!suite.empty() && cmd != "encode") die("--suite belongs to encode");
  if (binary && cmd != "encode") die("--binary belongs to encode");
  if (!payload_file.empty() && cmd != "decode") die("--payload-file belongs to decode");
  if (!payload_file.empty() && !payload.empty())
    die("give the payload with -p or with --payload-file, not both");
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
      if (payload.empty()) {
        if (payload_file.empty() && crypt.code_given && crypt.code == "-")
          die("--code - reads the password from stdin, so the payload has to "
              "come from -p or --payload-file");
        if (!payload_file.empty()) {
          auto f = read_file(payload_file);
          if (!f) die("cannot read payload file: " + payload_file);
          payload.assign(f->begin(), f->end());
        } else {
          payload = read_stdin();
        }
        // A binary frame, as scanned out of a byte-mode QR code. No text
        // payload starts with a byte >= 0x80. It is turned into its text form
        // here, before anything strips a line break out of it: in a frame
        // every byte is content.
        if (!payload.empty() && (unsigned char)payload[0] >= 0x80)
          payload = payload_from_binary(bytes(payload.begin(), payload.end()));
      }
      return cmd_decode(profile ? &*profile : nullptr, payload, crypt);
    }
    if (cmd == "encode") {
      if (crypt.code_given && crypt.code == "-")
        die("--code - reads the password from stdin, which encode needs for "
            "the document; use $HZQR_CODE instead");
      const CryptOptions* seal_with = suite.empty() ? nullptr : &crypt;
      if (binary && !packed)
        die("--binary needs --packed: profile payloads have no binary frame");
      if (packed) return cmd_encode(nullptr, codec, seal_with, binary);
      if (!profile) die("encode needs -c <profile.json>, -i <ID> or --packed");
      return cmd_encode(&*profile, codec_given ? codec : 0, seal_with, false);
    }
    die("unknown command: " + cmd);
  } catch (const std::exception& e) {
    die(e.what());
  }
}
