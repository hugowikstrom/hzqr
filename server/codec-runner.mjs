// Sandbox runner for uploaded JS codecs. Always started as its own child:
//
//   node --permission --allow-fs-read=<this file> --max-old-space-size=128 \
//        kodek-runner.mjs
//
// Two layers keep foreign code in check:
//   1. A vm context with hand-picked globals — no require, no import (dynamic
//      import lacks importModuleDynamically and throws), no process. vm is not
//      a true security boundary, hence:
//   2. Node's --permission, which denies the filesystem, child processes and
//      workers even to code that escaped the vm context. Plus the memory cap
//      and the SIGKILL timeout the parent applies.
//
// Protocol: all of stdin is one JSON {code, direction: "koda"|"avkoda", dataB64}.
// koda:   dataB64 is UTF-8 JSON -> the object is handed to the codec's
//         koda(obj), which returns a Uint8Array/Buffer or a string.
// avkoda: dataB64 is raw bytes -> the codec's avkoda(buf) returns the object.
// Reply on stdout: {okB64} or {error}.
//
// The function names koda/avkoda are part of the codec contract and are
// therefore frozen — renaming them would break every codec already written.

import vm from "node:vm";

const chunks = [];
process.stdin.on("data", (d) => chunks.push(d));
process.stdin.on("end", () => {
  let reply;
  try {
    const { code, direction, dataB64 } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const context = vm.createContext({
      JSON, Math, Uint8Array, TextEncoder, TextDecoder, Array, Object,
      String, Number, Boolean, Map, Set, RegExp, Date, Error,
    });
    vm.runInContext(code, context, { timeout: 1500 });
    const fn = context[direction];
    if (typeof fn !== "function")
      throw new Error(`The codec does not define a function ${direction}(...)`);

    const input = Buffer.from(dataB64, "base64");
    let out;
    if (direction === "koda") {
      const obj = JSON.parse(input.toString("utf8"));
      out = vm.runInContext("__fn(__arg)", Object.assign(context, { __fn: fn, __arg: obj }), { timeout: 1500 });
      if (typeof out === "string") out = Buffer.from(out, "utf8");
      else if (out instanceof Uint8Array) out = Buffer.from(out);
      else throw new Error("koda() must return a Uint8Array or a string");
    } else {
      out = vm.runInContext("__fn(__arg)", Object.assign(context, { __fn: fn, __arg: new Uint8Array(input) }), { timeout: 1500 });
      out = Buffer.from(JSON.stringify(out), "utf8");
    }
    reply = { okB64: out.toString("base64") };
  } catch (e) {
    reply = { error: String(e && e.message || e).slice(0, 500) };
  }
  process.stdout.write(JSON.stringify(reply));
});
