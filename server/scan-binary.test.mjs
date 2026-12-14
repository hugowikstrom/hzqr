// A byte-mode QR code, through the scanner library the web page ships.
//
// The binary frame only exists if a scanner hands over BYTES. public/scan.js
// takes jsQR's binaryData for that; this renders a real symbol with
// `qrencode -8`, reads it with public/jsqr.js exactly as the page does, runs
// the page's own nyttolast() on the result (lifted from scan.js, not copied),
// and requires the frame back byte for byte - for all four codecs.
//
// What it does not cover is the camera and the DOM: this is the decode path
// from pixels to payload, not a browser.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { compress, haveCodec, payloadToBinary, payloadFromBinary, decompress } from "./codec.mjs";
import { base45Encode, base45Decode } from "./base45.mjs";

const pub = (n) => readFileSync(new URL(`../public/${n}`, import.meta.url), "utf8");
const ready = spawnSync("qrencode", ["-o", "-", "x"]).status === 0 &&
  spawnSync("python3", ["-c", "import PIL"]).status === 0;
const opt = { skip: ready ? false : "needs qrencode and python3 with Pillow" };

// jsQR, as the page loads it: a script that leaves a global.
const sandbox = { self: {}, window: {}, module: { exports: {} } };
sandbox.exports = sandbox.module.exports;
vm.runInNewContext(pub("jsqr.js"), sandbox);
const jsQR = sandbox.module.exports.default ?? sandbox.module.exports ?? sandbox.jsQR ?? sandbox.self.jsQR;

// The page's own conversion, taken from its source.
const src = pub("scan.js");
const from = src.indexOf("const BIN = ");
const to = src.indexOf("// What a string looks like", from);
assert.ok(from > 0 && to > from, "scan.js no longer has the binary-frame block");
const page = {};
vm.runInNewContext(`${src.slice(from, to).replace("let binarSedd = false;", "")}
  out.BIN = BIN; out.nyttolast = nyttolast;`, { out: page, btoa });

/** Render bytes as a byte-mode QR code and return RGBA pixels. */
function render(bytes) {
  const png = spawnSync("qrencode", ["-8", "-l", "L", "-s", "4", "-m", "4", "-o", "-"], { input: bytes });
  assert.equal(png.status, 0, png.stderr.toString());
  const raw = spawnSync("python3", ["-c",
    "import sys,io\nfrom PIL import Image\n" +
    "im=Image.open(io.BytesIO(sys.stdin.buffer.read())).convert('RGBA')\n" +
    "sys.stdout.buffer.write(im.width.to_bytes(4,'big')+im.height.to_bytes(4,'big')+im.tobytes())"],
    { input: png.stdout, maxBuffer: 1 << 26 });
  assert.equal(raw.status, 0, raw.stderr.toString());
  const w = raw.stdout.readUInt32BE(0), h = raw.stdout.readUInt32BE(4);
  return { data: new Uint8ClampedArray(raw.stdout.subarray(8)), w, h };
}

const DOC = Buffer.from(JSON.stringify({
  catalogue: "Ersatzteile Hydraulik 2027", currency: "SEK",
  items: Array.from({ length: 12 }, (_, i) => ({
    sku: `HY-${4100 + i}`, name: `Dichtsatz Zylinder ${50 + i}/${28 + i}`,
    priceSek: 1240 + 35 * i, inStock: i % 3 !== 0 })),
}));

test("jsQR is loaded the way the page loads it", () => {
  assert.equal(typeof jsQR, "function");
  assert.equal(typeof page.nyttolast, "function");
});

for (const k of ["B", "Z", "D", "A"])
  test(`a byte-mode QR code with codec ${k} comes back as the same frame`,
    { skip: opt.skip || (haveCodec(k) ? false : `codec ${k} is not built`) }, async () => {
      const payload = `HZ1:P${k}:${base45Encode(await compress(DOC, k))}`;
      const frame = payloadToBinary(payload);
      const { data, w, h } = render(frame);
      const hit = jsQR(data, w, h, { inversionAttempts: "attemptBoth" });
      assert.ok(hit, "jsQR did not find the symbol");
      const got = page.nyttolast(hit);
      assert.ok(got.startsWith(page.BIN), "the page treated a binary frame as text");
      const bytes = Buffer.from(got.slice(page.BIN.length), "base64");
      assert.deepEqual(bytes, frame);
      // ...and what the server does with what the page then sends it.
      const text = payloadFromBinary(bytes);
      assert.equal(text, payload);
      assert.deepEqual(await decompress(base45Decode(text.slice(7)), k), DOC);
    });

test("a text QR code is still handed on as text", opt, () => {
  const png = spawnSync("qrencode", ["-l", "L", "-s", "4", "-m", "4", "-o", "-", "HZ1:PB:ABC DEF"]);
  const raw = spawnSync("python3", ["-c",
    "import sys,io\nfrom PIL import Image\n" +
    "im=Image.open(io.BytesIO(sys.stdin.buffer.read())).convert('RGBA')\n" +
    "sys.stdout.buffer.write(im.width.to_bytes(4,'big')+im.height.to_bytes(4,'big')+im.tobytes())"],
    { input: png.stdout, maxBuffer: 1 << 26 });
  const w = raw.stdout.readUInt32BE(0), h = raw.stdout.readUInt32BE(4);
  const hit = jsQR(new Uint8ClampedArray(raw.stdout.subarray(8)), w, h);
  assert.equal(page.nyttolast(hit), "HZ1:PB:ABC DEF");
});
