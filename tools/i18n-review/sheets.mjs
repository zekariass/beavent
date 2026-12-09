#!/usr/bin/env node
// Write the Amharic review handout: one CSV and one Markdown table per batch, plus SUMMARY.md, into docs/i18n-review/.
// Usage: node tools/i18n-review/sheets.mjs [--out docs/i18n-review] [--days 14] [--today YYYY-MM-DD]
import { readdirSync, readFileSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { formatFlags, placeholderNames, pluralForms, runChecks } from "./checks.mjs";
import { addedIn, csvLine, parseCatalogue, toMap } from "./lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..");
const msgDir = "packages/i18n/src/messages";

export const BATCHES = [
  ["1-consumer-app", "Consumer app (tickets, booking, account, explore)"],
  ["2-business-app", "Business app (door, box office, counter, calendar)"],
  ["3-console-web", "Web console (business and organizer, marketing)"],
  ["4-admin-verification", "Admin and verification console"],
  ["5-backend-texts", "Backend-originated texts (SMS, email, codes, calendar words)"],
];

// First match wins. [prefix regex, batch id, area]. "usage" = decide from where the key is used.
const RULES = [
  [
    /^(events\.(checkout|claim|order|ticket|tickets|transfer|open)|wallet|tickets|event|results\.event|brand\.events)\./,
    1,
    "tickets",
  ],
  [
    /^(booking|appointment|bookings|pay|payment|waitlist|bookAgain|refundRequest|giftcards\.(buy|use)|venue|save|saved|follow|following)\b/,
    1,
    "booking",
  ],
  [/^(account|signIn|auth|notifications|stop|inbox|reviews)\b/, 1, "account"],
  [/^(search|filter|results|map|home|explore|landing|distance|brand)\b/, 1, "explore"],
  [/^(door|events\.app)\b/, 2, "door and box office"],
  [
    /^(counter|cash|sell|receipt|refund|mobile\.(refund|stepUp|walkIn|sales|more))\b/,
    2,
    "counter and cash",
  ],
  [/^mobile\.(today|calendar|client|schedule|business|signOut)\b/, 2, "calendar and clients"],
  [/^(admin)\b/, 4, "admin"],
  [/^(verification)\b/, 4, "verification"],
  [/^portal\.marketing\b/, 3, "marketing"],
  [/^(portal\.events|events\.)/, 3, "organizer"],
  [
    /^(portal|getPaid|earnings|finance|products|giftcards|refunds|appointment\.forms|form)\b/,
    3,
    "business console",
  ],
  [
    /^(nav|app|language|calendar|time|error|greeting|status|duration|action|mobile\.signIn|account)\b/,
    0,
    "shared",
  ],
];

/** Batch number (1-4) and area for a key; 0 rules and unknown prefixes fall back to where the key is used. */
export function classify(key, usedIn = []) {
  for (const [re, batch, area] of RULES) {
    if (re.test(key)) {
      if (batch) return { batch, area };
      break;
    }
  }
  const only = (app) => usedIn.length > 0 && usedIn.every((u) => u === app);
  if (only("business-mobile")) return { batch: 2, area: "shared (business app)" };
  return { batch: 1, area: "shared" };
}

const SKIP_DIRS = new Set([
  "node_modules",
  ".next",
  ".turbo",
  "dist",
  "build",
  "ios",
  "android",
  ".expo",
  "coverage",
  "messages",
]);
function* walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) yield* walk(p);
    else if (/\.(tsx?|mjs|js)$/.test(name) && !name.endsWith(".d.ts")) yield p;
  }
}

/** Where each key is referenced: Map key -> sorted ["apps/web", "packages/native", ...]; dynamic prefixes counted too. */
export function scanUsage(keys, root = repo) {
  const literal = new Map();
  const prefixes = [];
  for (const top of ["apps", "packages"]) {
    for (const file of walk(join(root, top))) {
      const rel = relative(root, file).split("/");
      const unit = `${rel[0]}/${rel[1]}`;
      const text = readFileSync(file, "utf8");
      for (const m of text.matchAll(/["'`]([A-Za-z][\w]*(?:\.[\w]+)+)["'`]/g)) {
        if (!literal.has(m[1])) literal.set(m[1], new Set());
        literal.get(m[1]).add(unit);
      }
      for (const m of text.matchAll(/`([A-Za-z][\w]*(?:\.[\w]+)*\.)\$\{/g))
        prefixes.push([m[1], unit]);
    }
  }
  const out = new Map();
  for (const key of keys) {
    const units = new Set(literal.get(key) ?? []);
    for (const [prefix, unit] of prefixes) if (key.startsWith(prefix)) units.add(unit);
    out.set(key, [...units].sort());
  }
  return out;
}

/** Amharic string literals in backend Java and the shared venue package: [{key: "path:line", context, text}]. */
export function backendTexts(root = repo) {
  const rows = [];
  const dirs = ["services/backend/src/main", "packages/venue/src"];
  const SKIP_FILES = /(ClientImport|EthiopianCalendar|SearchText)\.java$/;
  for (const d of dirs) {
    let files;
    try {
      files = [...walkAll(join(root, d))];
    } catch {
      continue;
    }
    for (const file of files) {
      if (SKIP_FILES.test(file)) continue;
      readFileSync(file, "utf8")
        .split("\n")
        .forEach((line, i) => {
          const code = line.trim();
          if (/^(\*|\/\/|\/\*)/.test(code)) return;
          const lits = [...code.matchAll(/"((?:[^"\\]|\\.)*)"/g)]
            .map((m) => m[1])
            .filter((s) => /[ሀ-፿]/.test(s));
          if (!lits.length) return;
          rows.push({
            key: `${relative(root, file)}:${i + 1}`,
            context: code,
            text: lits.join(" | "),
          });
        });
    }
  }
  return rows;
}
function* walkAll(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name) && name !== "messages") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walkAll(p);
    else if (/\.(java|ts)$/.test(name)) yield p;
  }
}

const HEADER = [
  "key",
  "area",
  "used_in",
  "english",
  "amharic",
  "placeholders",
  "plural_forms",
  "new",
  "flags",
  "reviewer_comment",
];

export function buildSheets({
  today = new Date().toISOString().slice(0, 10),
  days = 14,
  root = repo,
} = {}) {
  const en = parseCatalogue(readFileSync(join(root, msgDir, "en.ts"), "utf8"));
  const am = toMap(parseCatalogue(readFileSync(join(root, msgDir, "am.ts"), "utf8")));
  const added = addedIn(`${msgDir}/am.ts`, root);
  const usage = scanUsage(
    en.map((e) => e.key),
    root,
  );
  const cutoff = new Date(Date.parse(today) - days * 86400000).toISOString().slice(0, 10);
  const batches = new Map(BATCHES.map(([id]) => [id, []]));
  const stats = { errors: 0, warnings: 0, keys: 0 };
  for (const { key, value: english } of en) {
    const amharic = am.get(key) ?? "";
    const used = usage.get(key);
    const { batch, area } = classify(
      key,
      used.map((u) => u.split("/")[1]),
    );
    const findings = runChecks(key, english, amharic);
    stats.errors += findings.filter((f) => f.level === "error").length;
    stats.warnings += findings.filter((f) => f.level === "warn").length;
    stats.keys++;
    const first = added.get(key);
    const pe = placeholderNames(english).map((p) => `{${p}}`);
    const forms = pluralForms(english);
    batches.get(BATCHES[batch - 1][0]).push({
      cells: [
        key,
        area,
        used.length ? used.join(" ") : "(dynamic or unused)",
        english,
        amharic,
        pe.join(" "),
        forms.length ? `en: ${forms.join(" ")}; am: ${pluralForms(amharic).join(" ")}` : "",
        first && first.date >= cutoff ? `new ${first.date}` : "",
        formatFlags(findings),
        "",
      ],
      findings,
    });
  }
  const backend = backendTexts(root).map(({ key, context, text }) => ({
    cells: [
      key,
      "backend message",
      "services/backend or packages/venue",
      context,
      text,
      "",
      "",
      "",
      "",
      "",
    ],
    findings: [],
  }));
  batches.get(BATCHES[4][0]).push(...backend);
  stats.backend = backend.length;
  return { batches, stats, cutoff };
}

const mdCell = (s) =>
  s
    .replaceAll("|", "\\|")
    .replace(/\n/g, " ")
    .replace(/\{\w+(?:, plural,)?\}?/g, (m) => "`" + m + "`");

export function toMarkdown(title, rows) {
  const cols = [0, 1, 3, 4, 7, 8];
  const head = ["key", "area", "english", "amharic", "new", "flags"];
  const lines = [
    `# ${title}`,
    "",
    `${rows.length} rows. Placeholders appear in \`code\`. Columns used_in, placeholders, plural_forms are in the CSV.`,
    "",
    `| ${head.join(" | ")} |`,
    `|${head.map(() => " --- ").join("|")}|`,
  ];
  for (const r of rows) lines.push(`| ${cols.map((i) => mdCell(r.cells[i])).join(" | ")} |`);
  return lines.join("\n") + "\n";
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
  const out = join(repo, opt("--out", "docs/i18n-review"));
  mkdirSync(out, { recursive: true });
  const { batches, stats, cutoff } = buildSheets({
    today: opt("--today"),
    days: Number(opt("--days", 14)),
  });
  const summary = [
    `# Review batches`,
    "",
    `Generated by \`npm run i18n:review\`. New = key first added on or after ${cutoff}.`,
    "",
    "| batch | rows | new | errors | warnings |",
    "| --- | ---: | ---: | ---: | ---: |",
  ];
  for (const [id, title] of BATCHES) {
    const rows = batches.get(id);
    writeFileSync(
      join(out, `${id}.csv`),
      "﻿" + [HEADER, ...rows.map((r) => r.cells)].map(csvLine).join("\n") + "\n",
    );
    writeFileSync(join(out, `${id}.md`), toMarkdown(title, rows));
    const n = (lvl) =>
      rows.reduce((a, r) => a + r.findings.filter((f) => f.level === lvl).length, 0);
    summary.push(
      `| [${id}](${id}.md) ${title} | ${rows.length} | ${rows.filter((r) => r.cells[7]).length} | ${n("error")} | ${n("warn")} |`,
    );
  }
  summary.push(
    "",
    `Total catalogue keys ${stats.keys}, backend text lines ${stats.backend}, errors ${stats.errors}, warnings ${stats.warnings}.`,
  );
  writeFileSync(join(out, "SUMMARY.md"), summary.join("\n") + "\n");
  console.error(summary.join("\n"));
}
