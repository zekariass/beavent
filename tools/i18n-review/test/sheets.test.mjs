import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { applyCorrections } from "../apply.mjs";
import {
  formatFlags,
  pluralForms,
  punctuationOddities,
  runChecks,
  strayLatin,
} from "../checks.mjs";
import { csvLine } from "../lib.mjs";
import { backendTexts, classify, scanUsage, toMarkdown } from "../sheets.mjs";

const codes = (key, en, am) => runChecks(key, en, am).map((f) => f.code);

test("clean translation has no findings", () => {
  assert.deepEqual(codes("greeting.named", "Hello {name}!", "ሰላም {name}!"), []);
});

test("missing am, placeholder mismatch, identical to English", () => {
  assert.deepEqual(codes("a.b", "Hi", ""), ["missing-am"]);
  assert.ok(codes("a.b", "Hi {name}", "ሰላም").includes("placeholders"));
  assert.ok(codes("a.b", "Hi", "ሰላም {name}").includes("placeholders"));
  assert.ok(codes("a.b", "Save changes", "Save changes").includes("same-as-en"));
  assert.deepEqual(codes("app.name", "Beavent", "Beavent"), []);
});

test("plural forms are read and checked", () => {
  const en = "{count, plural, =0 {None} one {# item} other {# items}}";
  assert.deepEqual(pluralForms(en), ["=0", "one", "other"]);
  assert.ok(codes("a.b", en, "{count} ነገር").includes("plural-flattened"));
  assert.ok(codes("a.b", en, "{count, plural, one {# ነገር}}").includes("plural-no-other"));
  assert.deepEqual(codes("a.b", en, "{count, plural, =0 {ምንም} other {# ነገሮች}}"), []);
});

test("Latin letters: brands and units allowed, other words reported", () => {
  assert.deepEqual(strayLatin("የBeavent ኮድ 5 km https://beavent.et/x QR"), []);
  assert.deepEqual(strayLatin("ክፈል Pay now {name}"), ["Pay", "now"]);
  assert.ok(codes("a.b", "Pay", "ክፈል Pay").includes("latin"));
});

test("forbidden words, uppercase, emoji, long lines", () => {
  assert.ok(codes("a.b", "Surname", "የአያት ስም").filter((c) => c === "forbidden-word").length === 2);
  assert.ok(codes("a.b", "Hello", "ሰላም ATTENTION").includes("uppercase"));
  assert.ok(codes("a.b", "Hi \u{1F600}", "ሰላም").includes("emoji"));
  assert.ok(codes("a.b", "x", "ሰላም".repeat(60)).includes("long"));
  assert.ok(codes("x.title", "x", "ሰላም ".repeat(14)).includes("long-label"));
});

test("Ge'ez punctuation oddities are warnings only", () => {
  assert.deepEqual(punctuationOddities("ይሰርዛሉ?"), ["ASCII ? (conventional ፧)"]);
  assert.deepEqual(punctuationOddities("ሰላም። እሺ፣ ጥሩ፦ ዓ.ም."), []);
  assert.equal(punctuationOddities("ሰላም, እሺ.").length, 2);
  const f = runChecks("a.b", "Ok?", "እሺ?");
  assert.ok(f.every((x) => x.level === "warn"));
  assert.match(formatFlags(f), /^W:punctuation/);
});

test("usage finds keys with hyphens, written out or built from a prefix", () => {
  const root = mkdtempSync(join(tmpdir(), "i18n-usage-"));
  mkdirSync(join(root, "apps/web"), { recursive: true });
  mkdirSync(join(root, "packages"), { recursive: true });
  writeFileSync(
    join(root, "apps/web/page.tsx"),
    't("event-waitlist.join"); t(`event-waitlist.status.${status}`);',
  );
  const usage = scanUsage(
    ["event-waitlist.join", "event-waitlist.status.WAITING", "event-waitlist.leave"],
    root,
  );
  assert.deepEqual(usage.get("event-waitlist.join"), ["apps/web"]);
  assert.deepEqual(usage.get("event-waitlist.status.WAITING"), ["apps/web"]);
  assert.deepEqual(usage.get("event-waitlist.leave"), []);
  rmSync(root, { recursive: true });
});

test("classification by prefix, shared keys by usage", () => {
  assert.equal(classify("events.checkout.title").batch, 1);
  assert.equal(classify("door.scan.title").batch, 2);
  assert.equal(classify("portal.marketing.reach").area, "marketing");
  assert.equal(classify("admin.title").batch, 4);
  assert.equal(classify("verification.docs.x").batch, 4);
  assert.equal(classify("error.generic", ["business-mobile"]).batch, 2);
  assert.equal(classify("error.generic", ["web"]).batch, 1);
});

test("backend texts are found in this repository", () => {
  const rows = backendTexts();
  assert.ok(rows.some((r) => r.key.includes("Texts.java:")));
  assert.ok(rows.every((r) => /[ሀ-፿]/.test(r.text)));
});

test("markdown cells escape pipes and highlight placeholders", () => {
  const md = toMarkdown("T", [
    { cells: ["k", "a", "", "A | {name}", "ሰላም", "", "", "", "", ""], findings: [] },
  ]);
  assert.match(md, /A \\\| `\{name\}`/);
});

test("a reviewed sheet row round-trips through apply (dry data, nothing on disk)", () => {
  const en = `export const en = {\n  "a.b": "Hi {name}",\n  "c.d": "Ok",\n};\n`;
  const am = `export const am = {\n  "a.b": "ሰላም {name}",\n  "c.d": "እሺ",\n};\n`;
  const header = [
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
  const row = (k, e, a) => [k, "x", "", e, a, "", "", "", "", "note, with comma"];
  const csv = [header, row("a.b", "Hi {name}", "ሰላም ለእርስዎ {name}"), row("c.d", "Ok", "እሺ")]
    .map(csvLine)
    .join("\n");
  const { source, changed } = applyCorrections("﻿" + csv, am, en);
  assert.deepEqual(changed, ["a.b"]);
  assert.match(source, /"a\.b": "ሰላም ለእርስዎ \{name\}"/);
  assert.match(source, /"c\.d": "እሺ"/);
  assert.throws(
    () => applyCorrections(csv.replace("ሰላም ለእርስዎ {name}", "ሰላም"), am, en),
    /placeholders differ/,
  );
});

test('"one {name}" outside a plural is a placeholder, not a plural category', () => {
  assert.deepEqual(codes("sell.add", "Add one {name}", "አንድ {name} ጨምር"), []);
});
