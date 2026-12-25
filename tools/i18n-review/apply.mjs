#!/usr/bin/env node
// Write corrected Amharic values from a reviewed CSV back into am.ts and the part files (*.am.ts) the keys live in.
// Usage: node tools/i18n-review/apply.mjs <csv> [--dry-run] [--en <en.ts>] [--am <am.ts>]
// With --am (and --en) only that one pair is read and written, as before.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { catalogueFiles, csvLine, parseCatalogue, parseCsv, placeholders, toMap } from "./lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..");
const msgDir = join(repo, "packages/i18n/src/messages");

/** Returns {source, changed:[keys]}; throws Error listing every problem (nothing is written on error). */
export function applyCorrections(csvText, amSource, enSource) {
  const rows = parseCsv(csvText);
  const header = rows[0] ?? [];
  const col = (n) => header.indexOf(n);
  const [ik, ie, ia] = [col("key"), col("english"), col("amharic")];
  if (ik < 0 || ie < 0 || ia < 0) throw new Error("CSV header must contain key, english, amharic");
  const en = toMap(parseCatalogue(enSource));
  const amEntries = parseCatalogue(amSource);
  const am = new Map(amEntries.map((e) => [e.key, e]));
  const problems = [];
  const edits = [];
  for (const row of rows.slice(1)) {
    const [key, english, amharic] = [row[ik], row[ie], row[ia]];
    if (!en.has(key)) {
      problems.push(`${key}: unknown key`);
      continue;
    }
    if (en.get(key) !== english) {
      problems.push(
        `${key}: english column changed (the English source moved on or was edited; re-export)`,
      );
      continue;
    }
    const entry = am.get(key);
    if (!entry) {
      problems.push(`${key}: not in am.ts (adding keys is not supported here)`);
      continue;
    }
    if (amharic === entry.value) continue;
    if (amharic.trim() === "") {
      problems.push(`${key}: empty amharic value`);
      continue;
    }
    if (placeholders(amharic) !== placeholders(english)) {
      problems.push(
        `${key}: placeholders differ from English ({${placeholders(english)}} expected)`,
      );
      continue;
    }
    edits.push({ key, entry, amharic });
  }
  if (problems.length) throw new Error(problems.join("\n"));
  let source = amSource;
  for (const { entry, amharic } of edits.sort((a, b) => b.entry.start - a.entry.start)) {
    source = source.slice(0, entry.start) + JSON.stringify(amharic) + source.slice(entry.end);
  }
  return { source, changed: edits.map((e) => e.key) };
}

/**
 * The same over the whole catalogue: every row goes to the Amharic file its key lives in. `amFiles` is
 * [{file, source}]; `enSource` may be several English files joined. Returns {files: [{file, source}], changed};
 * throws listing every problem across all files, and nothing is written then.
 */
export function applyAcross(csvText, amFiles, enSource) {
  const rows = parseCsv(csvText);
  const header = rows[0] ?? [];
  const ik = header.indexOf("key");
  const home = new Map();
  for (const { file, source } of amFiles) {
    for (const e of parseCatalogue(source)) if (!home.has(e.key)) home.set(e.key, file);
  }
  const byFile = new Map(amFiles.map(({ file }) => [file, []]));
  const problems = [];
  for (const row of rows.slice(1)) {
    const file = ik < 0 ? undefined : home.get(row[ik]);
    if (file) byFile.get(file).push(row);
    else if (ik >= 0)
      problems.push(`${row[ik]}: not in any Amharic file (adding keys is not supported here)`);
  }
  const files = [];
  const changed = [];
  for (const { file, source } of amFiles) {
    const mine = byFile.get(file);
    if (!mine.length) continue;
    try {
      const r = applyCorrections([header, ...mine].map(csvLine).join("\n"), source, enSource);
      if (r.changed.length) files.push({ file, source: r.source });
      changed.push(...r.changed);
    } catch (e) {
      problems.push(e.message);
    }
  }
  if (problems.length) throw new Error(problems.join("\n"));
  return { files, changed };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (name, d) => (args.includes(name) ? args[args.indexOf(name) + 1] : d);
  const csvPath = args.find((a) => !a.startsWith("--") && ![opt("--en"), opt("--am")].includes(a));
  if (!csvPath) {
    console.error("usage: apply.mjs <csv> [--dry-run]");
    process.exit(2);
  }
  try {
    let files;
    let changed;
    if (opt("--am")) {
      const amPath = opt("--am");
      const r = applyCorrections(
        readFileSync(csvPath, "utf8"),
        readFileSync(amPath, "utf8"),
        readFileSync(opt("--en", join(msgDir, "en.ts")), "utf8"),
      );
      files = r.changed.length ? [{ file: amPath, source: r.source }] : [];
      changed = r.changed;
    } else {
      const read = (lang) =>
        catalogueFiles(repo, lang).map((file) => ({
          file: join(repo, file),
          source: readFileSync(join(repo, file), "utf8"),
        }));
      const enSource = read("en")
        .map((f) => f.source)
        .join("\n");
      ({ files, changed } = applyAcross(readFileSync(csvPath, "utf8"), read("am"), enSource));
    }
    if (!args.includes("--dry-run")) for (const f of files) writeFileSync(f.file, f.source);
    console.error(
      `${changed.length} value(s) ${args.includes("--dry-run") ? "would change" : "updated"}`,
    );
    for (const k of changed) console.error(`  ${k}`);
  } catch (e) {
    console.error(`refused, nothing written:\n${e.message}`);
    process.exit(1);
  }
}
