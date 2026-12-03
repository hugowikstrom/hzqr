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

#include "hzqr_core.h"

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
using hzqr::decode_object;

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
    // An encrypted code is not an unknown format -- it is a known one this
    // build cannot read. Saying so saves whoever holds the paper from
    // concluding their code is corrupt.
    if (s.rfind("HZ1:E", 0) == 0 || s.rfind("HZ1:F", 0) == 0)
      die("this is an encrypted payload (hZqr-E1) and this build cannot "
          "decrypt it: the C++ core has no scrypt yet. Use the Python "
          "decoder (`hzqr.py decode --code <password>`) or the web decoder.");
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
    if (frag[0] == 'B' || frag[0] == 'Z') {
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
  const std::string input = read_stdin();
  // Only a profile needs JSON — it has a schema to satisfy. Packing takes
  // whatever it is given: JSON gets minified first, which is free and usually
  // saves a fifth, and anything else is packed exactly as it was written,
  // because for plain content every byte is content.
  const json data = json::parse(input, nullptr, false);   // no-throw overload
  const bool is_json = !data.is_discarded() && (data.is_object() || data.is_array());

  if (!profile) {
    const std::string body = is_json ? data.dump() : input;
    bytes packed = compress_with(packed_codec, bytes(body.begin(), body.end()), nullptr);
    std::cout << "HZ1:P" << packed_codec << ":" << base45_encode(packed) << "\n";
    return 0;
  }
  if (!is_json)
    die("a profile encodes a JSON document against its schema — this input is "
        "not JSON; use --packed instead");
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
      "  hzqr-cli bundle [-d <dir>]                           install the whole catalogue\n"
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
