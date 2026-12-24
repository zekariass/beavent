import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { PUSH_CHANNELS, registrationBody, safeRoute } from "../src/push-core.ts";

describe("what a phone registers", () => {
  test("names the app, so a business's notices reach the business app only", () => {
    const body = registrationBody({
      app: "BUSINESS",
      token: "ExponentPushToken[abc]",
      os: "android",
      appVersion: "1.2.3",
      language: "am",
    });
    assert.deepEqual(body, {
      installationId: "ExponentPushToken[abc]",
      platform: "ANDROID",
      pushToken: "ExponentPushToken[abc]",
      appVersion: "1.2.3",
      locale: "am",
      app: "BUSINESS",
    });
    assert.equal(
      registrationBody({ app: "CONSUMER", token: "t", os: "ios", language: "en" }).platform,
      "IOS",
    );
  });
});

describe("channels", () => {
  test("each app has a default channel and the ones the API names", () => {
    const ids = (app: "CONSUMER" | "BUSINESS") => PUSH_CHANNELS[app].map((c) => c.id);
    assert.deepEqual(ids("CONSUMER"), ["default", "bookings", "tickets", "account", "marketing"]);
    assert.deepEqual(ids("BUSINESS"), ["default", "bookings", "door", "payouts", "account"]);
  });

  test("campaigns are quiet by default and bookings are not", () => {
    const importance = (id: string) => PUSH_CHANNELS.CONSUMER.find((c) => c.id === id)?.importance;
    assert.equal(importance("marketing"), "low");
    assert.equal(importance("bookings"), "high");
  });
});

describe("a tapped notification's route", () => {
  test("only paths inside the app are followed", () => {
    assert.equal(safeRoute("/appointment/abc"), "/appointment/abc");
    assert.equal(safeRoute("/bookings"), "/bookings");
    assert.equal(safeRoute("https://evil.example/x"), null);
    assert.equal(safeRoute("//evil.example/x"), null);
    assert.equal(safeRoute("/redirect?to=https://evil.example"), null);
    assert.equal(safeRoute("beavent://x"), null);
    assert.equal(safeRoute("appointment/abc"), null);
    assert.equal(safeRoute(undefined), null);
    assert.equal(safeRoute(42), null);
  });
});
