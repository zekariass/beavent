// Shared helpers for the Amharic review export / apply scripts. Plain Node, no dependencies.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// One catalogue entry: `"key": "value",` with the value possibly on the next line.
const ENTRY = /^([ \t]*)"((?:[^"\\\n]|\\.)*)":\s*("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')\s*,/gm;

/** Value of a double- or single-quoted string literal. */
export function literalValue(lit) {
  if (lit[0] === '"') return JSON.parse(lit);
  const inner = lit
    .slice(1, -1)
    .replace(/\\.|"/g, (t) => (t === "\\'" ? "'" : t === '"' ? '\\"' : t));
  return JSON.parse(`"${inner}"`);
}

/** Parse the entries of a catalogue source file. Returns [{key, value, start, end}] (start/end = literal span). */
export function parseCatalogue(source) {
  const entries = [];
  for (const m of source.matchAll(ENTRY)) {
    const literalStart = m.index + m[0].lastIndexOf(m[3]);
    entries.push({
      key: JSON.parse(`"${m[2]}"`),
      value: literalValue(m[3]),
      start: literalStart,
      end: literalStart + m[3].length,
    });
  }
  return entries;
}

export function toMap(entries) {
  return new Map(entries.map((e) => [e.key, e.value]));
}

/** Minimal RFC 4180 CSV writer / parser. */
export function csvLine(fields) {
  return fields.map((f) => (/[",\r\n]/.test(f) ? `"${f.replaceAll('"', '""')}"` : f)).join(",");
}

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((f) => f !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== "" || row.length) {
    row.push(field);
    if (row.some((f) => f !== "")) rows.push(row);
  }
  return rows;
}

/** Placeholders like {name} (also the variable of a plural) used to sanity-check a corrected translation. */
export function placeholders(value) {
  return [...value.matchAll(/\{([A-Za-z_][A-Za-z0-9_]*)\s*[,}]/g)]
    .map((m) => m[1])
    .sort()
    .join(",");
}

/** First commit that added each key line, from one `git log -p` pass: Map key -> {hash, date}. */
export function addedIn(repoFile, cwd) {
  const out = execFileSync(
    "git",
    [
      "log",
      "--reverse",
      "--no-merges",
      "-p",
      "-U0",
      "--format=@@@ %h %ad",
      "--date=short",
      "--",
      repoFile,
    ],
    { cwd, encoding: "utf8", maxBuffer: 1 << 30 },
  );
  const first = new Map();
  let cur = null;
  for (const line of out.split("\n")) {
    if (line.startsWith("@@@ ")) {
      const [, hash, date] = line.split(" ");
      cur = { hash, date };
    } else if (cur && line.startsWith("+") && !line.startsWith("+++")) {
      const m = /^\+\s*"((?:[^"\\]|\\.)*)":/.exec(line);
      if (m) {
        const key = JSON.parse(`"${m[1]}"`);
        if (!first.has(key)) first.set(key, cur);
      }
    }
  }
  return first;
}

/**
 * The catalogue files of one language: the main `<lang>.ts` and every part file `*.<lang>.ts` that it spreads in
 * (vendors-*, event-waitlist, console-* …). Paths are relative to `root`.
 */
export function catalogueFiles(root, lang, msgDir = "packages/i18n/src/messages") {
  const parts = readdirSync(join(root, msgDir))
    .filter((f) => f.endsWith(`.${lang}.ts`))
    .sort();
  return [`${msgDir}/${lang}.ts`, ...parts.map((f) => `${msgDir}/${f}`)];
}

/** Every entry of one language across its catalogue files, each tagged with the file it lives in. */
export function loadCatalogue(root, lang, msgDir) {
  return catalogueFiles(root, lang, msgDir).flatMap((file) =>
    parseCatalogue(readFileSync(join(root, file), "utf8")).map((e) => ({ ...e, file })),
  );
}

/** `addedIn` over every catalogue file of one language. */
export function addedInAll(root, lang, msgDir) {
  const all = new Map();
  for (const file of catalogueFiles(root, lang, msgDir)) {
    for (const [key, v] of addedIn(file, root)) if (!all.has(key)) all.set(key, v);
  }
  return all;
}
