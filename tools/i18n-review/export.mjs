#!/usr/bin/env node
// Export the message catalogue for a native-speaker review: key,english,amharic,added_in,reviewed
// Usage: node tools/i18n-review/export.mjs [--since <date|rev>] [--missing] [--out file]
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { addedIn, csvLine, parseCatalogue, parseCsv, toMap } from "./lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..");
const msgDir = "packages/i18n/src/messages";

export function buildRows({ since, missingOnly, reviewedCsv } = {}) {
  const en = parseCatalogue(readFileSync(join(repo, msgDir, "en.ts"), "utf8"));
  const am = toMap(parseCatalogue(readFileSync(join(repo, msgDir, "am.ts"), "utf8")));
  const amAdded = addedIn(`${msgDir}/am.ts`, repo);
  const enAdded = addedIn(`${msgDir}/en.ts`, repo);
  const reviewed = new Map();
  if (reviewedCsv && existsSync(reviewedCsv)) {
    for (const [key, reviewer, date] of parseCsv(readFileSync(reviewedCsv, "utf8")).slice(1)) {
      reviewed.set(key, `${reviewer ?? ""} ${date ?? ""}`.trim() || "yes");
    }
  }
  let sinceDate = null;
  if (since) {
    sinceDate = /^\d{4}-\d{2}-\d{2}$/.test(since)
      ? since
      : execFileSync("git", ["log", "-1", "--format=%ad", "--date=short", since], {
          cwd: repo,
          encoding: "utf8",
        }).trim();
  }
  const rows = [];
  for (const { key, value } of en) {
    const amharic = am.get(key);
    if (missingOnly && amharic !== undefined) continue;
    const added = amAdded.get(key) ?? enAdded.get(key);
    if (sinceDate && !(added && added.date >= sinceDate)) continue;
    rows.push([
      key,
      value,
      amharic ?? "",
      added ? `${added.hash} ${added.date}` : "",
      reviewed.get(key) ?? "",
    ]);
  }
  return rows;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const rows = buildRows({
    since: opt("--since"),
    missingOnly: args.includes("--missing"),
    reviewedCsv: join(here, "reviewed.csv"),
  });
  const csv =
    [["key", "english", "amharic", "added_in", "reviewed"], ...rows].map(csvLine).join("\n") + "\n";
  const out = opt("--out");
  if (out)
    writeFileSync(out, "﻿" + csv); // BOM so Excel reads Ge'ez as UTF-8
  else process.stdout.write(csv);
  console.error(`${rows.length} rows${out ? ` written to ${out}` : ""}`);
}
