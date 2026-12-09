import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { applyCorrections } from "../apply.mjs";
import { csvLine, parseCatalogue, parseCsv, placeholders } from "../lib.mjs";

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
