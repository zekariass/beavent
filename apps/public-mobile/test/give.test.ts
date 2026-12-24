import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { toE164 } from "@beavent/i18n";
import { refusalOf } from "../src/wallet/give.ts";

const problem = (code: string, detail?: string) => ({
  type: "about:blank",
  title: "x",
  status: 422,
  code,
  ...(detail ? { detail } : {}),
});

describe("giving a ticket", () => {
  test("phone numbers as people type them become international numbers", () => {
    assert.equal(toE164("0911 234 567"), "+251911234567");
    assert.equal(toE164("0711-234-567"), "+251711234567");
    assert.equal(toE164("911234567"), "+251911234567");
    assert.equal(toE164("+251 911 234 567"), "+251911234567");
    assert.equal(toE164("251911234567"), "+251911234567");
    assert.equal(toE164("=251911234567"), undefined);
  });

  test("each refusal is called what the web wallet calls it", () => {
    assert.deepEqual(refusalOf(problem("RATE_LIMITED"), "phone"), {
      key: "events.transfer.error.rate",
    });
    assert.deepEqual(refusalOf(problem("CONFLICT"), "phone"), {
      key: "events.transfer.error.pending",
    });
    assert.deepEqual(refusalOf(problem("VALIDATION_FAILED"), "phone"), {
      key: "events.transfer.error.phone",
    });
    assert.deepEqual(refusalOf(problem("VALIDATION_FAILED"), "email"), {
      key: "events.transfer.error.email",
    });
    assert.deepEqual(
      refusalOf(problem("CONSTRAINT_VIOLATION", "You can't give a ticket to yourself"), "phone"),
      {
        key: "events.transfer.error.self",
      },
    );
    assert.deepEqual(refusalOf(problem("CONSTRAINT_VIOLATION", "The event has started"), "phone"), {
      text: "The event has started",
    });
    assert.deepEqual(refusalOf(undefined, "phone"), { key: "events.transfer.error.generic" });
    assert.deepEqual(refusalOf(problem("SOMETHING_ELSE"), "phone"), {
      key: "events.transfer.error.generic",
    });
  });
});
