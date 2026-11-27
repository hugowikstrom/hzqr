// Sandlådekörare för uppladdade JS-kodekar. Startas ALLTID som eget barn:
//
//   node --permission --allow-fs-read=<denna fil> --max-old-space-size=128 \
//        kodek-runner.mjs
//
// Två lager håller främmande kod i schack:
//   1. vm-kontext med handplockade globaler — inget require, ingen import
//      (dynamisk import saknar importModuleDynamically och kastar), ingen
//      process. vm är inte en äkta säkerhetsgräns, därför:
//   2. Nodes --permission, som nekar filsystem, barnprocesser och workers
//      även för kod som lyckats klättra ur vm-kontexten. Plus minnestak och
//      SIGKILL-timeout från föräldern.
//
// Protokoll: hela stdin är en JSON {kod, riktning: "koda"|"avkoda", dataB64}.
// koda:   dataB64 är UTF-8-JSON → objektet ges till kodekens koda(obj), som
//         returnerar Uint8Array/Buffer eller sträng.
// avkoda: dataB64 är rådata → kodekens avkoda(buf) returnerar objektet.
// Svar på stdout: {okB64} eller {fel}.

import vm from "node:vm";

const bitar = [];
process.stdin.on("data", (d) => bitar.push(d));
process.stdin.on("end", () => {
  let svar;
  try {
    const { kod, riktning, dataB64 } = JSON.parse(Buffer.concat(bitar).toString("utf8"));
    const kontext = vm.createContext({
      JSON, Math, Uint8Array, TextEncoder, TextDecoder, Array, Object,
      String, Number, Boolean, Map, Set, RegExp, Date, Error,
    });
    vm.runInContext(kod, kontext, { timeout: 1500 });
    const fn = kontext[riktning];
    if (typeof fn !== "function")
      throw new Error(`The codec does not define a function ${riktning}(...)`);

    const indata = Buffer.from(dataB64, "base64");
    let ut;
    if (riktning === "koda") {
      const obj = JSON.parse(indata.toString("utf8"));
      ut = vm.runInContext("__fn(__arg)", Object.assign(kontext, { __fn: fn, __arg: obj }), { timeout: 1500 });
      if (typeof ut === "string") ut = Buffer.from(ut, "utf8");
      else if (ut instanceof Uint8Array) ut = Buffer.from(ut);
      else throw new Error("koda() must return a Uint8Array or a string");
    } else {
      ut = vm.runInContext("__fn(__arg)", Object.assign(kontext, { __fn: fn, __arg: new Uint8Array(indata) }), { timeout: 1500 });
      ut = Buffer.from(JSON.stringify(ut), "utf8");
    }
    svar = { okB64: ut.toString("base64") };
  } catch (e) {
    svar = { fel: String(e && e.message || e).slice(0, 500) };
  }
  process.stdout.write(JSON.stringify(svar));
});
