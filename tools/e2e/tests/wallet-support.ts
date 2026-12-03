// Shared by the consumer app's wallet journey and its visual run: people signed in as the app signs them in, the wallet's
// keys on the phone, and a reader for the QR code on screen.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BrowserContext, Page } from "@playwright/test";
import { api } from "./seed.ts";
import { codeCount, codeFor, newPhone } from "./support.ts";

export interface Person {
  phone: string;
  name: string;
  access: string;
  refresh: string;
}

/** A person signed in on the API as the consumer app does (a code to a new number), with a given name. */
export async function person(name: string): Promise<Person> {
  const phone = newPhone();
  const seen = codeCount(phone);
  const challenge = await api("POST", "/v1/auth/otp/request", {
    phone,
    purpose: "SIGN_IN",
    clientApp: "MOBILE_APP",
    channel: "SMS",
  });
  const session = await api("POST", "/v1/auth/otp/verify", {
    challengeId: challenge.challengeId,
    code: await codeFor(phone, seen),
  });
  await api("PATCH", "/v1/me", { firstName: name }, session.accessToken);
  return { phone, name, access: session.accessToken, refresh: session.refreshToken };
}

/** The app's web build keeps the session in the tab's session storage: put this person's there before the app starts. */
export async function openAs(context: BrowserContext, who: Person): Promise<Page> {
  await context.addInitScript(
    ([access, refresh]) => {
      globalThis.sessionStorage.setItem("beavent.access", access!);
      globalThis.sessionStorage.setItem("beavent.refresh", refresh!);
    },
    [who.access, who.refresh],
  );
  return context.newPage();
}

/** The keys the wallet keeps on the phone (the web build uses localStorage where phones use the keystore). */
export const savedKeys = (page: Page) =>
  page.evaluate(() =>
    Object.keys(globalThis.localStorage).filter((k) => k.startsWith("beavent.wallet.")),
  );
export const savedText = (page: Page) =>
  page.evaluate(() =>
    Object.keys(globalThis.localStorage)
      .filter((k) => k.startsWith("beavent.wallet."))
      .map((k) => globalThis.localStorage.getItem(k))
      .join("\n"),
  );

/**
 * Reads the QR code on screen. With `QR_DECODER` set to a program that prints `path<TAB>text` for the PNG files it is
 * given (tools/e2e/qr-decode.swift on macOS), that decodes the real screenshot; otherwise the browser's own detector is
 * tried (headless Chromium usually has none). `null` when nothing could read it.
 */
export async function readQr(page: Page): Promise<string | null> {
  const png = await page.getByRole("img", { name: /Ticket QR code for/ }).screenshot();
  const decoder = process.env.QR_DECODER;
  if (decoder) {
    const file = join(tmpdir(), `qr-${randomBytes(6).toString("hex")}.png`);
    writeFileSync(file, png);
    try {
      const out = execFileSync(decoder, [file], { encoding: "utf8" }).trim();
      const text = out.slice(out.indexOf("\t") + 1);
      return text === "NONE" || text === "UNREADABLE" ? "" : text;
    } finally {
      rmSync(file, { force: true });
    }
  }
  return page.evaluate(async (base64) => {
    const Detector = (
      globalThis as unknown as {
        BarcodeDetector?: new (o: object) => {
          detect(i: ImageBitmap): Promise<{ rawValue: string }[]>;
        };
      }
    ).BarcodeDetector;
    if (!Detector) return null;
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const found = await new Detector({ formats: ["qr_code"] }).detect(bitmap);
    return found[0]?.rawValue ?? "";
  }, png.toString("base64"));
}
