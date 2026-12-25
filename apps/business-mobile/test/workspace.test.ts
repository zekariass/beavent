import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { hasChoice, pickPlace } from "../src/logic/workspace.ts";

const places = [{ id: "bole" }, { id: "piassa" }, { id: "kazanchis" }];

describe("the place the app works in", () => {
  test("the chosen place counts while it is still active", () => {
    assert.equal(pickPlace(places, "piassa")?.id, "piassa");
  });
  test("without a choice, or when the chosen place is gone, the first active place", () => {
    assert.equal(pickPlace(places, null)?.id, "bole");
    assert.equal(pickPlace(places, "closed-down")?.id, "bole");
  });
  test("a business with no active place has none", () => {
    assert.equal(pickPlace([], "bole"), undefined);
  });
  test("only a business with more than one place has a choice to make", () => {
    assert.equal(hasChoice(places), true);
    assert.equal(hasChoice([places[0]!]), false);
    assert.equal(hasChoice([]), false);
  });
});
