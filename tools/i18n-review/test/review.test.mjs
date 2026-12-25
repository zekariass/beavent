import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { applyAcross, applyCorrections } from "../apply.mjs";
import {
  catalogueFiles,
  csvLine,
  loadCatalogue,
  parseCatalogue,
  parseCsv,
  placeholders,
} from "../lib.mjs";

const en = `export const en = {
  "nav.explore": "Explore",
  // comment
  "quote.test":
    "Say \\"hi\\", {name}",
  "single": 'It\\'s "ok"',
  "plural": "{count, plural, one {# item} other {# items}}",
};`;
const am = `export const am: Catalogue = {
  "nav.explore": "ያስሱ",
  "quote.test":
    "ሰላም {name}",
  "single": "እሺ",
  "plural": "{count, plural, one {# ነገር} other {# ነገሮች}}",
};`;

test("parses entries, multi-line values, escapes and single quotes", () => {
  const e = parseCatalogue(en);
  assert.deepEqual(
    e.map((x) => x.key),
    ["nav.explore", "quote.test", "single", "plural"],
  );
  assert.equal(e[1].value, 'Say "hi", {name}');
  assert.equal(e[2].value, `It's "ok"`);
});

test("csv round trip with quotes, commas and Ge'ez", () => {
  const rows = [["a", 'x "y", z', "ሰላም\nዓለም"]];
  assert.deepEqual(parseCsv(rows.map(csvLine).join("\n") + "\n"), rows);
  assert.equal(parseCsv("﻿k,v\r\n1,2\r\n").length, 2);
});

test("placeholders ignore plural bodies", () => {
  assert.equal(placeholders("{count, plural, one {# a} other {# b}} {name}"), "count,name");
});

test("apply writes only changed keys, escaped, keeping layout", () => {
  const csv = readFileSync(new URL("./fixtures/sample.csv", import.meta.url), "utf8").replace(
    "ያስሱ",
    "ያስሱ።",
  );
  const { source, changed } = applyCorrections(
    csv,
    am,
    en.replace('Say \\"hi\\", {name}', 'Say \\"hi\\", {name}'),
  );
  assert.deepEqual([...changed].sort(), ["nav.explore", "quote.test"]);
  const out = parseCatalogue(source);
  assert.equal(out[0].value, "ያስሱ።");
  assert.equal(out[1].value, "ሰላም {name}፣ እንኳን ደህና መጡ");
  assert.equal(out[2].value, "እሺ");
  assert.match(source, /"quote\.test":\n    "ሰላም/);
});

test("apply refuses a changed english column, a placeholder change and unknown keys", () => {
  const head = "key,english,amharic\n";
  assert.throws(
    () => applyCorrections(`${head}nav.explore,Browse,x\n`, am, en),
    /english column changed/,
  );
  assert.throws(() => applyCorrections(`${head}nav.explore,Explore,\n`, am, en), /empty/);
  assert.throws(
    () => applyCorrections(`${head}"quote.test","Say ""hi"", {name}",ሰላም\n`, am, en),
    /placeholders/,
  );
  assert.throws(() => applyCorrections(`${head}nope,x,y\n`, am, en), /unknown key/);
});

test("the catalogue includes the part files (*.am.ts, *.en.ts), not only am.ts and en.ts", () => {
  const root = new URL("../../..", import.meta.url).pathname;
  const files = catalogueFiles(root, "am");
  assert.equal(files[0], "packages/i18n/src/messages/am.ts");
  assert.ok(files.includes("packages/i18n/src/messages/event-waitlist.am.ts"));
  assert.ok(!files.some((f) => f.endsWith("/om.ts")));
  const keys = new Set(loadCatalogue(root, "en").map((e) => e.key));
  assert.ok(keys.has("event-waitlist.join"));
  assert.ok(keys.size > 5000, `only ${keys.size} English keys read`);
});

test("apply across files writes each key into the Amharic file it lives in", () => {
  const part = `export const partAm = {\n  "part.title": "ርዕስ",\n};`;
  const enAll = `${en}\nexport const partEn = {\n  "part.title": "Title",\n};`;
  const head = "key,english,amharic\n";
  const { files, changed } = applyAcross(
    `${head}part.title,Title,አዲስ ርዕስ\nnav.explore,Explore,ያስሱ\n`,
    [
      { file: "am.ts", source: am },
      { file: "part.am.ts", source: part },
    ],
    enAll,
  );
  assert.deepEqual(changed, ["part.title"]);
  assert.deepEqual(
    files.map((f) => f.file),
    ["part.am.ts"],
  );
  assert.equal(parseCatalogue(files[0].source)[0].value, "አዲስ ርዕስ");
  assert.throws(
    () => applyAcross(`${head}gone,x,y\n`, [{ file: "am.ts", source: am }], enAll),
    /not in any Amharic file/,
  );
});
