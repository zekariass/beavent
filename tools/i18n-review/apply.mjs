#!/usr/bin/env node
// Write corrected Amharic values from a reviewed CSV back into am.ts.
// Usage: node tools/i18n-review/apply.mjs <csv> [--dry-run] [--en <en.ts>] [--am <am.ts>]
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseCatalogue, parseCsv, placeholders, toMap } from "./lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const msgDir = join(here, "..", "..", "packages/i18n/src/messages");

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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (name, d) => (args.includes(name) ? args[args.indexOf(name) + 1] : d);
  const csvPath = args.find((a) => !a.startsWith("--") && ![opt("--en"), opt("--am")].includes(a));
  if (!csvPath) {
    console.error("usage: apply.mjs <csv> [--dry-run]");
    process.exit(2);
  }
  const amPath = opt("--am", join(msgDir, "am.ts"));
  try {
    const { source, changed } = applyCorrections(
      readFileSync(csvPath, "utf8"),
      readFileSync(amPath, "utf8"),
      readFileSync(opt("--en", join(msgDir, "en.ts")), "utf8"),
    );
    if (!args.includes("--dry-run")) writeFileSync(amPath, source);
    console.error(
      `${changed.length} value(s) ${args.includes("--dry-run") ? "would change" : "updated"}`,
    );
    for (const k of changed) console.error(`  ${k}`);
  } catch (e) {
    console.error(`refused, nothing written:\n${e.message}`);
    process.exit(1);
  }
}
