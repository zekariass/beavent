import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  color,
  contrastPairs,
  fontWeight,
  gradient,
  radius,
  textRoles,
  contrastRatio,
  cssVariables,
  fontSizePx,
  lineHeightPx,
  scriptOfText,
  textStyle,
  tokenStylesheet,
} from "../src/index.ts";

test("both schemes define the same tokens", () => {
  assert.deepEqual(Object.keys(color.light).sort(), Object.keys(color.dark).sort());
});

for (const scheme of ["light", "dark"] as const) {
  test(`allowed colour pairs meet WCAG contrast (${scheme})`, () => {
    for (const { fg, bg, min } of contrastPairs) {
      const ratio = contrastRatio(color[scheme][fg], color[scheme][bg]);
      assert.ok(
        ratio >= min,
        `${fg} on ${bg} is ${ratio.toFixed(2)}:1, needs ${min}:1 (${scheme})`,
      );
    }
  });
}

test("contrast ratio matches WCAG reference values", () => {
  assert.equal(contrastRatio("#000000", "#ffffff").toFixed(1), "21.0");
  assert.equal(contrastRatio("#ffffff", "#ffffff").toFixed(1), "1.0");
});

test("Ethiopic text gets more line height and a minimum size", () => {
  assert.equal(lineHeightPx("md", "Latn"), 23);
  assert.equal(lineHeightPx("md", "Ethi"), 27);
  assert.equal(lineHeightPx("xs", "Ethi"), 24); // 12 px is raised to the 14 px minimum
  assert.equal(fontSizePx("xs", "Latn"), 12);
  assert.equal(fontSizePx("xs", "Ethi"), 14);
  // Roles: body 1.7, headings 1.5, never below 14 px, no tracking on Ge'ez.
  assert.deepEqual(textStyle("caption", "Ethi"), {
    fontSize: 14,
    lineHeight: 24,
    letterSpacing: 0,
    fontWeight: "500",
  });
  assert.deepEqual(textStyle("body", "Ethi"), {
    fontSize: 16,
    lineHeight: 27,
    letterSpacing: 0,
    fontWeight: "400",
  });
  assert.deepEqual(textStyle("title1", "Ethi"), {
    fontSize: 20,
    lineHeight: 30,
    letterSpacing: 0,
    fontWeight: "600",
  });
  assert.deepEqual(textStyle("display", "Latn"), {
    fontSize: 32,
    lineHeight: 38,
    letterSpacing: -0.48,
    fontWeight: "600",
  });
});

test("every role stays within the type rules", () => {
  for (const name of Object.keys(textRoles) as (keyof typeof textRoles)[]) {
    const spec = textRoles[name];
    assert.ok(["400", "500", "600"].includes(fontWeight[spec.weight]), `${name} weight`);
    const ethi = textStyle(name, "Ethi");
    assert.ok(ethi.fontSize >= 14, `${name} Ge'ez size`);
    assert.ok(
      ethi.lineHeight >= Math.round(ethi.fontSize * 1.5),
      `${name} Ge'ez line height ${ethi.lineHeight}`,
    );
    assert.ok(textStyle(name, "Latn").lineHeight >= spec.size, `${name} Latin line height`);
  }
  // App roles top out at 32 px; 44 and 64 are web-only roles.
  const appRoles = Object.entries(textRoles).filter(
    ([name]) => name !== "displayHero" && !name.endsWith("Web"),
  );
  for (const [name, spec] of appRoles) assert.ok(spec.size <= 32, `${name} is ${spec.size}px`);
  assert.equal(textRoles.displayHero.size, 64);
});

test("Jacaranda tokens", () => {
  assert.equal(color.light.primary, "#6e2fb3");
  assert.equal(color.dark.primary, "#c3a6ff");
  assert.equal(color.light.background, "#fbf8f4");
  assert.deepEqual(gradient.colors, ["#4b2aad", "#8a36b8", "#c2367f"]);
  assert.deepEqual(radius, { xs: 4, sm: 6, md: 10, lg: 14, xl: 20, full: 999 });
  // Aliases carry the identical value.
  for (const scheme of ["light", "dark"] as const) {
    assert.equal(color[scheme].raised, color[scheme].surfaceRaised);
    assert.equal(color[scheme].pressed, color[scheme].surfacePressed);
    assert.equal(color[scheme].fgSubtle, color[scheme].textSubtle);
    assert.equal(color[scheme].imageOverlay, color[scheme].imageScrim);
  }
});

test("white text on every gradient stop, in both schemes", () => {
  for (const scheme of ["light", "dark"] as const) {
    for (const stop of ["gradientStart", "gradientMid", "gradientEnd"] as const) {
      assert.ok(contrastRatio(color[scheme].onGradient, color[scheme][stop]) >= 4.5, stop);
    }
  }
});

test("script detection for mixed content", () => {
  assert.equal(scriptOfText("Abeba Beauty"), "Latn");
  assert.equal(scriptOfText("አበባ ውበት"), "Ethi");
  assert.equal(scriptOfText("Salon ቦሌ"), "Ethi");
});

test("CSS variables", () => {
  const css = cssVariables("dark");
  assert.match(css, /--bv-color-on-primary: #1e0f33;/);
  assert.match(css, /--bv-color-primary: #c3a6ff;/);
  assert.match(css, /--bv-space-4: 16px;/);
});

test("tokens.css is generated from the current tokens", () => {
  const committed = readFileSync(new URL("../tokens.css", import.meta.url), "utf8");
  assert.equal(committed, tokenStylesheet(), "run `npm run generate -w @beavent/ui`");
});

test("web stylesheet carries the gradient, shadows and brand utilities", () => {
  const css = tokenStylesheet();
  assert.match(css, /--bv-gradient-brand: linear-gradient\(90deg/);
  assert.match(css, /@utility bg-brand-gradient \{/);
  assert.match(css, /--color-on-gradient: var\(--bv-color-on-gradient\);/);
  assert.match(css, /--shadow-raised: var\(--bv-shadow-raised\);/);
  assert.match(css, /\.bv-type-display \{\n  font-family: var\(--font-display/);
  assert.doesNotMatch(css, /text-transform|font-style: italic/);
});
