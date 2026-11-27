// Declarative schema encoding: sender and receiver share the schema (it lives
// in the profile on the server), so keys are never transmitted. Every object
// becomes a positional tuple, enumerable values become table indices, dates
// become epoch minutes and two-decimal numbers become integers. This is the
// step that took the reference data from 3.1 kB to 2.7 kB compressed, and it
// pays more the chattier the JSON format is.
//
// Field types:
//   const        fixed value; never transmitted, restored on decode
//   int, number  the number as-is (int exists for readability in the schema)
//   string       the string as-is
//   bool         1/0
//   enum         index into `table`; a value outside the table is sent as a
//                string instead (JSON distinguishes number from string, so
//                the decoder knows which it got)
//   datetimeMin  ISO timestamp -> minutes since the epoch (seconds assumed :00)
//   decimal2     number with at most 2 decimals -> integer x 100
//   pattern      "PREFIX{n}SUFFIX" -> only the number is sent; a value that
//                does not match is sent whole, like enum
//   object       nested object with its own `fields`
//   array        array of objects, each encoded with `fields`
//
// A missing field encodes as null and decodes to null. Creating a profile
// requires an identical round-trip on every sample, so a schema that loses
// information on real data is rejected before it is ever stored.

// ----------------------------------------------------------------- encoding
function encodeValue(v, f) {
  if (v === undefined || v === null) return null;
  switch (f.type) {
    case "const": return undefined;            // omitted entirely
    case "int": case "number": case "string": return v;
    case "bool": return v ? 1 : 0;
    case "enum": {
      const i = f.table.indexOf(v);
      return i === -1 ? String(v) : i;
    }
    case "datetimeMin": {
      const t = Date.parse(v);
      if (Number.isNaN(t)) throw new Error(`${f.name}: cannot parse "${v}" as a date`);
      return Math.round(t / 60000);
    }
    case "decimal2": return Math.round(v * 100);
    case "pattern": {
      // Matches the pattern? Send just the number. Otherwise send the whole
      // string. Same escape hatch as enum, for the same reason: a pattern
      // inferred from a handful of samples must NEVER make the profile
      // unusable for real data that looks slightly different. The decoder
      // tells number from string and knows which case it is.
      const m = String(v).match(patternRegex(f.pattern));
      return m ? Number(m[1]) : String(v);
    }
    case "object": return encodeObject(v, f.fields);
    case "array": return v.map((p) => encodeObject(p, f.fields));
    default: throw new Error(`Unknown field type: ${f.type}`);
  }
}

function encodeObject(obj, fields) {
  if (typeof obj !== "object" || obj === null) throw new Error("Expected an object");
  // The schema is a contract, not a filter. Encoding reads the SCHEMA's fields
  // out of the object, so a key the schema does not know about would be
  // silently dropped and a key it expects but the object lacks would come back
  // as an explicit null. Either way the document that comes out is not the one
  // that went in. Refuse instead: a document that does not match this schema
  // belongs to a different profile.
  //
  // Found 2026-11-27 by a 41 kB ticket list "compressing" to 16 bytes — the
  // profile had thrown away everything it did not recognise, and automatic
  // selection then preferred it precisely because the result was so small.
  const known = new Set(fields.map((f) => f.name));
  for (const k of Object.keys(obj))
    if (!known.has(k))
      throw new Error(`${k}: not described by this schema`);
  for (const f of fields)
    if (!(f.name in obj))
      throw new Error(`${f.name}: missing, but the schema requires it`);
  for (const f of fields)
    if (f.type === "const" && JSON.stringify(obj[f.name]) !== JSON.stringify(f.value))
      throw new Error(`${f.name}: value ${JSON.stringify(obj[f.name])} differs from ` +
        `the schema constant ${JSON.stringify(f.value)}`);
  return fields.filter((f) => f.type !== "const").map((f) => encodeValue(obj[f.name], f));
}

// ----------------------------------------------------------------- decoding
function decodeValue(v, f) {
  if (v === null) return null;
  switch (f.type) {
    case "int": case "number": case "string": return v;
    case "bool": return v === 1;
    case "enum": return typeof v === "number" ? f.table[v] : v;
    case "datetimeMin": {
      const d = new Date(v * 60000);
      return d.toISOString().replace(/\.\d{3}Z$/, "Z");
    }
    case "decimal2": return v / 100;
    case "pattern":
      return typeof v === "number" ? f.pattern.replace("{n}", String(v)) : v;
    case "object": return decodeObject(v, f.fields);
    case "array": return v.map((p) => decodeObject(p, f.fields));
    default: throw new Error(`Unknown field type: ${f.type}`);
  }
}

function decodeObject(tuple, fields) {
  const out = {};
  let i = 0;
  for (const f of fields) {
    if (f.type === "const") { out[f.name] = f.value; continue; }
    out[f.name] = decodeValue(tuple[i++], f);
  }
  return out;
}

const patternRegex = (m) =>
  new RegExp("^" + m.split("{n}").map((d) => d.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("(\\d+)") + "$");

export function schemaEncode(doc, spec) { return encodeObject(doc, spec.fields); }
export function schemaDecode(tuple, spec) { return decodeObject(tuple, spec.fields); }

// Validate a schema against samples: the round-trip must be identical.
export function validate(spec, samples) {
  for (let i = 0; i < samples.length; i++) {
    let back;
    try { back = schemaDecode(JSON.parse(JSON.stringify(schemaEncode(samples[i], spec))), spec); }
    catch (e) { return `Sample ${i + 1}: ${e.message}`; }
    const diff = firstDifference(samples[i], back, "");
    if (diff) return `Sample ${i + 1} does not survive the round-trip: ${diff}`;
  }
  return null;
}

function firstDifference(a, b, path) {
  if (a === b) return null;
  if (typeof a !== typeof b || a === null || b === null)
    return `${path || "root"}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return `${path}: different array length`;
    for (let i = 0; i < a.length; i++) {
      const d = firstDifference(a[i], b[i], `${path}[${i}]`);
      if (d) return d;
    }
    return null;
  }
  if (typeof a === "object") {
    const ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length || ka.some((k) => !kb.includes(k)))
      return `${path || "root"}: different key sets (${ka.join(",")}) ≠ (${kb.join(",")})`;
    for (const k of ka) {
      const d = firstDifference(a[k], b[k], path ? `${path}.${k}` : k);
      if (d) return d;
    }
    return null;
  }
  return `${path}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`;
}

// -------------------------------------------------------- automatic proposal
// Guess a schema from samples: the same value everywhere -> const; few unique
// string values with many occurrences -> enum; ISO dates -> datetimeMin; at
// most 2 decimals -> decimal2; "PREFIX123SUFFIX" with a stable frame ->
// pattern. The proposal is always round-trip validated before it is used.

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/;

function guessField(name, values, allowConst = true) {
  const set = values.filter((v) => v !== null && v !== undefined);
  if (!set.length) return { name, type: "string" };

  const unique = [...new Set(set.map((v) => JSON.stringify(v)))];
  // const saves space but LOCKS the value: data that differs is refused at
  // encode time. The bar is therefore high, and booleans are excluded
  // entirely — five samples happening to be true means nothing (it occurs
  // once in sixteen, and across a thousand catalogue types it occurs
  // constantly).
  if (allowConst && unique.length === 1 && values.length >= 8 &&
      set.length === values.length && typeof set[0] !== "boolean")
    return { name, type: "const", value: set[0] };

  if (set.every((v) => typeof v === "boolean")) return { name, type: "bool" };

  if (set.every((v) => typeof v === "number")) {
    if (set.every(Number.isInteger)) return { name, type: "int" };
    if (set.every((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6))
      return { name, type: "decimal2" };
    return { name, type: "number" };
  }

  if (set.every((v) => typeof v === "string")) {
    if (set.every((v) => ISO.test(v) && Date.parse(v) % 60000 === 0))
      return { name, type: "datetimeMin" };
    if (unique.length <= 24 && set.length >= unique.length * 3)
      return { name, type: "enum", table: [...new Set(set)].sort() };
    // Pattern: the same non-digit frame around exactly one group of digits?
    const parts = set.map((v) => v.match(/^(\D*)(\d+)(\D*)$/));
    if (parts.every(Boolean)) {
      const [pre, suf] = [parts[0][1], parts[0][3]];
      if ((pre || suf) && parts.every((d) => d[1] === pre && d[3] === suf) &&
          parts.every((d) => String(Number(d[2])) === d[2]))
        return { name, type: "pattern", pattern: `${pre}{n}${suf}` };
    }
    return { name, type: "string" };
  }

  const one = set[0];
  if (Array.isArray(one) && set.every(Array.isArray) &&
      set.flat().every((p) => typeof p === "object" && p !== null && !Array.isArray(p)))
    return { name, type: "array", fields: guessFields(set.flat(), allowConst) };

  if (typeof one === "object" && !Array.isArray(one) &&
      set.every((v) => typeof v === "object" && !Array.isArray(v)))
    return { name, type: "object", fields: guessFields(set, allowConst) };

  return null; // mixed types — no declarative route
}

function guessFields(objects, allowConst = true) {
  const keys = [...new Set(objects.flatMap(Object.keys))];
  const fields = [];
  for (const k of keys) {
    const f = guessField(k, objects.map((o) => o[k]), allowConst);
    if (!f) throw new Error(`Field "${k}" has mixed types — cannot suggest a schema`);
    fields.push(f);
  }
  return fields;
}

export function suggestSchema(samples, { allowConst = true } = {}) {
  const spec = { fields: guessFields(samples, allowConst) };
  // const on the top level needs more than one sample to be credible
  if (samples.length < 2)
    for (const f of spec.fields)
      if (f.type === "const") {
        f.type = typeof f.value === "number" ? "number" : "string";
        delete f.value;
      }
  const err = validate(spec, samples);
  if (err) throw new Error(`Suggested schema failed validation: ${err}`);
  return spec;
}
