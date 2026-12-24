import assert from "node:assert/strict";
import { test } from "node:test";
import { filterQuery } from "../src/lib/vendors/filter-query.ts";

test("no filters give an empty query", () => {
  assert.equal(filterQuery({}), "");
});

test("only the filters that narrow the list appear, in a stable order", () => {
  assert.equal(
    filterQuery({ area: "BOLE", guests: 150, date: "2027-01-16" }),
    "date=2027-01-16&guests=150&area=BOLE",
  );
  assert.equal(filterQuery({ guests: 80 }), "guests=80");
});
