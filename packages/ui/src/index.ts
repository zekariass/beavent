// Beavent design tokens — the single source of truth for every app (docs/design/beavent/DESIGN_TOKENS.md).
// Identity "Jacaranda" (Figma file ttcEyPmF5esNsfsCeNl0s0, owner-approved 23 Dec 2026; docs/design/figma-v2/SPEC.md).
// Web consumes the tokens through the generated `tokens.css` (CSS variables + Tailwind theme + type-role classes);
// React Native consumes the values below directly. Token names are stable; change values here, then run
// `npm run generate -w @beavent/ui` (a test fails if tokens.css is stale).

// --- Colour -------------------------------------------------------------------------------------------------------

const lightBase = {
  // Ivory canvas and its steps (Figma bg/canvas, surface, raised, pressed).
  background: "#fbf8f4",
  surface: "#f3ede6",
  surfaceRaised: "#ffffff",
  surfacePressed: "#e6ded5",
  /** Inverse surface (toasts, tooltips); text on it is `textInverse`. */
  inverse: "#1e1714",
  /** Supporting dark: the admin sidebar and dark bands; text on it is `onMidnight`. */
  midnight: "#1a1b2e",
  text: "#1e1714",
  textMuted: "#6b5f58",
  textSubtle: "#968a82",
  textInverse: "#ffffff",
  onMidnight: "#ffffff",
  /** White text and icons on the brand gradient, in both schemes. */
  onGradient: "#ffffff",
  border: "#e6ded5",
  borderStrong: "#8f847c",
  /** Solid brand violet: links, selection, focus, toggles. Never a fill behind long text. */
  primary: "#6e2fb3",
  primaryPressed: "#58238f",
  primarySubtle: "#f1eafb",
  onPrimary: "#ffffff",
  /** Brand gradient stops (left to right). Brand moments only; see `gradient`. */
  gradientStart: "#4b2aad",
  gradientMid: "#8a36b8",
  gradientEnd: "#c2367f",
  /** Champagne: at most once per screen. */
  accent: "#c9a15a",
  accentSubtle: "#f4ead7",
  onAccent: "#1e1714",
  success: "#1c7650",
  successSubtle: "#e3f2ea",
  warning: "#9a5800",
  warningSubtle: "#fbefdc",
  danger: "#c2321c",
  dangerSubtle: "#fce8e4",
  onDanger: "#ffffff",
  info: "#2456b8",
  infoSubtle: "#e6eefb",
  scrim: "#14100e7a",
  imageScrim: "#00000066",
  focus: "#6e2fb3",
} as const;

const darkBase = {
  background: "#14100e",
  surface: "#1f1916",
  surfaceRaised: "#2a221e",
  surfacePressed: "#3a302b",
  inverse: "#f6efe9",
  midnight: "#232540",
  text: "#f6efe9",
  textMuted: "#b6aaa2",
  textSubtle: "#857a73",
  textInverse: "#14100e",
  onMidnight: "#f6efe9",
  onGradient: "#ffffff",
  border: "#3a302b",
  borderStrong: "#7d726b",
  primary: "#c3a6ff",
  primaryPressed: "#d9c8fb",
  primarySubtle: "#2e2342",
  onPrimary: "#1e0f33",
  gradientStart: "#4b2aad",
  gradientMid: "#8a36b8",
  gradientEnd: "#c2367f",
  accent: "#d9b46e",
  accentSubtle: "#3a2f1c",
  onAccent: "#1e1714",
  success: "#62c99a",
  successSubtle: "#12301f",
  warning: "#efa54e",
  warningSubtle: "#33240f",
  danger: "#ff7a63",
  dangerSubtle: "#3a1712",
  onDanger: "#1e1714",
  info: "#86abf5",
  infoSubtle: "#172440",
  scrim: "#00000099",
  imageScrim: "#00000066",
  focus: "#c3a6ff",
} as const;

/**
 * Semantic colours. Screens use these names, never hex values. Figma names map as: bg/canvas = `background`,
 * bg/raised = `surfaceRaised` (= `raised`), bg/pressed = `surfacePressed` (= `pressed`), text/primary = `text`,
 * text/subtle = `textSubtle` (= `fgSubtle`), overlay/image = `imageScrim` (= `imageOverlay`). The short aliases carry the
 * identical value; both spellings stay valid.
 */
export const color = {
  light: {
    ...lightBase,
    raised: lightBase.surfaceRaised,
    pressed: lightBase.surfacePressed,
    fgSubtle: lightBase.textSubtle,
    imageOverlay: lightBase.imageScrim,
  },
  dark: {
    ...darkBase,
    raised: darkBase.surfaceRaised,
    pressed: darkBase.surfacePressed,
    fgSubtle: darkBase.textSubtle,
    imageOverlay: darkBase.imageScrim,
  },
} as const;

export type ColorScheme = keyof typeof color;
export type ColorToken = keyof (typeof color)["light"];
export type Palette = { readonly [K in ColorToken]: string };

/**
 * The brand gradient (left to right: gradientStart 0 %, gradientMid 50 %, gradientEnd 100 %; identical in both
 * schemes). Brand moments only: the one main button of a screen, the active tab pill, featured and event bands, the
 * logo and app icon. White (`onGradient`) text and icons on it, never a gradient button on a gradient band. React
 * Native: `<LinearGradient colors={gradient.colors} locations={gradient.locations} start={gradient.horizontal.start}
 * end={gradient.horizontal.end} />`. Web: `bg-brand-gradient`.
 */
export const gradient = {
  colors: [lightBase.gradientStart, lightBase.gradientMid, lightBase.gradientEnd],
  locations: [0, 0.5, 1],
  /** Left to right (buttons, bars, pills). */
  horizontal: { start: { x: 0, y: 0.5 }, end: { x: 1, y: 0.5 } },
  /** Top-left to bottom-right (bands, hero blocks). */
  diagonal: { start: { x: 0, y: 0 }, end: { x: 1, y: 1 } },
} as const;

/**
 * Foreground/background pairs that screens may use, with the minimum WCAG 2.2 contrast each must reach
 * (4.5 text, 3 large text and UI component boundaries). Tested in both schemes.
 */
export const contrastPairs: readonly { fg: ColorToken; bg: ColorToken; min: number }[] = [
  { fg: "text", bg: "background", min: 4.5 },
  { fg: "text", bg: "surface", min: 4.5 },
  { fg: "text", bg: "surfaceRaised", min: 4.5 },
  { fg: "text", bg: "surfacePressed", min: 4.5 },
  { fg: "textMuted", bg: "background", min: 4.5 },
  { fg: "textMuted", bg: "surface", min: 4.5 },
  { fg: "textMuted", bg: "surfaceRaised", min: 4.5 },
  { fg: "primary", bg: "background", min: 4.5 },
  { fg: "primary", bg: "surface", min: 4.5 },
  { fg: "primary", bg: "surfaceRaised", min: 4.5 },
  { fg: "primary", bg: "primarySubtle", min: 4.5 },
  { fg: "onPrimary", bg: "primary", min: 4.5 },
  { fg: "onPrimary", bg: "primaryPressed", min: 4.5 },
  // White text on every stop of the brand gradient (the gradient button, active tab pill and bands).
  { fg: "onGradient", bg: "gradientStart", min: 4.5 },
  { fg: "onGradient", bg: "gradientMid", min: 4.5 },
  { fg: "onGradient", bg: "gradientEnd", min: 4.5 },
  { fg: "onAccent", bg: "accent", min: 4.5 },
  { fg: "text", bg: "accentSubtle", min: 4.5 },
  { fg: "onDanger", bg: "danger", min: 4.5 },
  { fg: "textInverse", bg: "inverse", min: 4.5 },
  { fg: "onMidnight", bg: "midnight", min: 4.5 },
  { fg: "success", bg: "background", min: 4.5 },
  { fg: "warning", bg: "background", min: 4.5 },
  { fg: "danger", bg: "background", min: 4.5 },
  { fg: "info", bg: "background", min: 4.5 },
  // Banners and status labels: body text is `text`; the status colour on its subtle background is for the icon and
  // the dot (graphics, 3:1) — status label text stays `text`.
  { fg: "text", bg: "successSubtle", min: 4.5 },
  { fg: "text", bg: "warningSubtle", min: 4.5 },
  { fg: "text", bg: "dangerSubtle", min: 4.5 },
  { fg: "text", bg: "infoSubtle", min: 4.5 },
  { fg: "success", bg: "successSubtle", min: 3 },
  { fg: "warning", bg: "warningSubtle", min: 3 },
  { fg: "danger", bg: "dangerSubtle", min: 3 },
  { fg: "info", bg: "infoSubtle", min: 3 },
  { fg: "borderStrong", bg: "background", min: 3 },
  { fg: "borderStrong", bg: "surfaceRaised", min: 3 },
  { fg: "focus", bg: "background", min: 3 },
  { fg: "focus", bg: "surfaceRaised", min: 3 },
];

const channel = (value: number) => {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

/** Relative luminance of a `#rrggbb` colour (WCAG 2.2). */
export function luminance(hex: string): number {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!match) throw new RangeError(`not a #rrggbb colour: ${hex}`);
  const [r, g, b] = match.slice(1).map((part) => channel(parseInt(part, 16))) as [
    number,
    number,
    number,
  ];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two `#rrggbb` colours (1–21). */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

// --- Spacing, layout, sizes ---------------------------------------------------------------------------------------

/**
 * Spacing scale (px / density-independent pixels): 0 2 4 6 8 12 16 20 24 32 40 48 64 80. Keys are the value in 4 px
 * units (`space[4]` = 16); `0.5` = 2 and `1.5` = 6 for hairline gaps. The only spacing values screens may use.
 */
export const space = {
  0: 0,
  0.5: 2,
  1: 4,
  1.5: 6,
  2: 8,
  3: 12,
  4: 16,
  5: 20,
  6: 24,
  8: 32,
  10: 40,
  12: 48,
  16: 64,
  20: 80,
} as const;

/** Layout roles built from the spacing scale. */
export const layout = {
  /** Horizontal page padding on phones. */
  gutter: space[4],
  /** Horizontal page padding ≥ 600 dp. */
  gutterWide: space[6],
  /** Between sections of a scrolling screen. */
  sectionGap: space[8],
  /** Section title → its content. */
  titleGap: space[3],
  /** Between lines inside one item, and between inline items. */
  stackGap: space[2],
  inlineGap: space[2],
  /** Between cards in a horizontal rail. */
  railGap: space[3],
  /** Vertical padding of list rows (minimum row height 56). */
  rowPaddingY: space[3],
  rowMinHeight: 56,
  /** Mobile web and tablets. */
  maxContentWidth: 800,
  /** Text-heavy columns on tablets and web. */
  readingWidth: 640,
  /** Web marketplace grids. */
  webContainer: 1200,
} as const;

/** Breakpoints for web and tablets (min widths). */
export const breakpoints = { medium: 600, expanded: 1024 } as const;

/** Component sizes (dp/px). */
export const size = {
  touchTarget: 48,
  button: { lg: 52, md: 44, sm: 36 },
  input: 52,
  chip: 36,
  slot: 48,
  /** Consumer tab bar content height (the active pill sits on the icon). */
  tabBar: 64,
  /** Switch track; the thumb is `height - 8`. */
  switch: { width: 52, height: 32 },
  /** One cell of the code entry (sign-in code, door code). */
  codeCell: { width: 48, height: 56 },
  /** Checkbox and radio. */
  control: 24,
  icon: { sm: 16, md: 20, lg: 24 },
  avatar: { xs: 24, sm: 32, md: 40, lg: 56, xl: 80 },
} as const;

/** Corner radii: xs 4 · sm 6 · md 10 · lg 14 · xl 20 · full 999. */
export const radius = { xs: 4, sm: 6, md: 10, lg: 14, xl: 20, full: 999 } as const;

/** Hairline dividers use the platform hairline; these are the other border widths. */
export const borderWidth = { input: 1, selected: 1.5, focus: 2 } as const;

/** Lucide stroke width for every icon (the mobile `Icon` and the web icons). */
export const iconStroke = 1.75;

// --- Typography ---------------------------------------------------------------------------------------------------

/**
 * Size ladder in px, used by the Tailwind `text-*` utilities and the helpers below. Apps top out at `2xl` (32, display
 * type); `3xl` (44) and `4xl` (64) are for web marketing headings, `4xl` for the landing hero only.
 */
export const fontSize = {
  xs: 12,
  sm: 14,
  md: 16,
  lg: 18,
  xl: 20,
  "2xl": 32,
  "3xl": 44,
  "4xl": 64,
} as const;
export type FontSize = keyof typeof fontSize;

/**
 * Ge'ez (Ethiopic) characters are taller and denser than Latin ones: they need a larger line height (1.7 for body
 * text, 1.5 for headings) and are never set below 14 px. Ge'ez always uses Noto Sans Ethiopic (Fraunces and
 * Instrument Sans have no Ethiopic glyphs).
 */
export const typography = {
  Latn: {
    fontFamily: '"Instrument Sans", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    displayFontFamily: 'Fraunces, "Iowan Old Style", Georgia, serif',
    lineHeight: 1.45,
    minSize: 12,
  },
  Ethi: {
    fontFamily: '"Noto Sans Ethiopic", Kefa, "Abyssinica SIL", "Nyala", system-ui, sans-serif',
    displayFontFamily:
      '"Noto Sans Ethiopic", Kefa, "Abyssinica SIL", "Nyala", system-ui, sans-serif',
    lineHeight: 1.7,
    headingLineHeight: 1.5,
    minSize: 14,
  },
} as const;
export type Script = keyof typeof typography;

/** Brand families: Fraunces for display and headline roles, Instrument Sans for everything else. */
export const fontFamily = { display: "Fraunces", sans: "Instrument Sans" } as const;
export type FontFamilyRole = keyof typeof fontFamily;

/** Weights: 400, 500, 600 only (no thin weights; Ge'ez strokes break up on low-density screens). */
export const fontWeight = { regular: "400", medium: "500", semibold: "600" } as const;

interface RoleSpec {
  font: FontFamilyRole;
  /** Size in px (Latin). */
  size: number;
  weight: keyof typeof fontWeight;
  /** Latin line height in px. Ge'ez is derived: 1.5 × size for headings, 1.7 × size for the rest. */
  lineHeight: number;
  /** Letter-spacing in em (Latin only; Ge'ez is never tracked). */
  tracking: number;
  /** Heading roles get the tighter Ge'ez line height. */
  heading: boolean;
}

const role = (
  font: FontFamilyRole,
  size: number,
  weight: keyof typeof fontWeight,
  lineHeight: number,
  tracking = 0,
  heading = false,
): RoleSpec => ({ font, size, weight, lineHeight, tracking, heading });

/**
 * Type roles (Figma "Foundations"; mobile scale unless marked web). Names carry over from the earlier system:
 * `display` 32/38, `title1` 20/26, `title2` 17/22, `body` 16/24 (Body L), `label` 14/18, `caption` 12/16, `buttonLarge`
 * 16/20 (Label L). Web-only roles (`displayHero` and the `*Web` ones) are for pages at ≥ 600 px; the apps never use them.
 */
export const textRoles = {
  display: role("display", 32, "semibold", 38, -0.015, true),
  headline: role("display", 24, "semibold", 30, -0.01, true),
  title1: role("sans", 20, "semibold", 26, -0.005, true),
  title2: role("sans", 17, "semibold", 22, 0, true),
  titleSmall: role("sans", 15, "semibold", 20, 0, true),
  body: role("sans", 16, "regular", 24),
  bodyStrong: role("sans", 16, "semibold", 24),
  bodyMedium: role("sans", 15, "regular", 22),
  bodySmall: role("sans", 13, "regular", 18),
  label: role("sans", 14, "medium", 18),
  labelStrong: role("sans", 14, "semibold", 18),
  caption: role("sans", 12, "medium", 16, 0.002),
  buttonLarge: role("sans", 16, "semibold", 20),
  /** Web landing hero only. */
  displayHero: role("display", 64, "regular", 68, -0.025, true),
  /** Web Display L. */
  displayWeb: role("display", 44, "semibold", 50, -0.02, true),
  /** Web Title L. */
  titleWeb: role("sans", 24, "semibold", 30, 0, true),
  /** Web Title M. */
  titleMediumWeb: role("sans", 18, "semibold", 24, 0, true),
  /** Web Body L. */
  bodyWeb: role("sans", 18, "regular", 28),
  /** Web label (15/20 semibold). */
  labelWeb: role("sans", 15, "semibold", 20),
} as const satisfies Record<string, RoleSpec>;
export type TextRole = keyof typeof textRoles;

/** Font size in px for a size and script: Ge'ez text is raised to its 14 px minimum. */
export const fontSizePx = (size: FontSize, script: Script): number =>
  Math.max(fontSize[size], typography[script].minSize);

/** Line height in px for a size and script (React Native needs absolute values). */
export const lineHeightPx = (size: FontSize, script: Script): number =>
  Math.round(Math.max(fontSize[size], typography[script].minSize) * typography[script].lineHeight);

/** Metrics of a type role in a script (Ge'ez: 14 px minimum, 1.7 body / 1.5 heading line height, no tracking). */
export function roleMetrics(
  roleName: TextRole,
  script: Script,
): { fontSize: number; lineHeight: number; letterSpacing: number } {
  const spec: RoleSpec = textRoles[roleName];
  if (script === "Latn") {
    return {
      fontSize: spec.size,
      lineHeight: spec.lineHeight,
      letterSpacing: Math.round(spec.tracking * spec.size * 100) / 100,
    };
  }
  const px = Math.max(spec.size, typography.Ethi.minSize);
  const ratio = spec.heading ? typography.Ethi.headingLineHeight : typography.Ethi.lineHeight;
  return { fontSize: px, lineHeight: Math.round(px * ratio), letterSpacing: 0 };
}

/** Size, line height, letter spacing and weight of a type role in a script. */
export function textStyle(
  roleName: TextRole,
  script: Script,
): {
  fontSize: number;
  lineHeight: number;
  letterSpacing: number;
  fontWeight: (typeof fontWeight)[keyof typeof fontWeight];
} {
  return { ...roleMetrics(roleName, script), fontWeight: fontWeight[textRoles[roleName].weight] };
}

/** The brand family of a role in a script (Ge'ez always uses Noto Sans Ethiopic; the caller picks the file). */
export const roleFont = (roleName: TextRole): FontFamilyRole => textRoles[roleName].font;

/** Script of a piece of text: Ge'ez if it contains any Ethiopic character (for names typed in another script). */
export function scriptOfText(text: string): Script {
  return /[ሀ-᎟ⶀ-⷟꬀-꬯]/.test(text) ? "Ethi" : "Latn";
}

// --- Elevation and motion -----------------------------------------------------------------------------------------

interface ShadowLayer {
  offsetX: number;
  offsetY: number;
  blurRadius: number;
  color: string;
}

const layersOf = (...layers: ShadowLayer[]) => layers;

/**
 * Elevation layers (light theme), never together with a border. 1 `raised`: 0 1 2 + 0 4 12; 2 `sticky` (upward, sticky
 * action bars and tab bars): 0 -1 0 + 0 -8 24; 3 `overlay` (sheets, menus): 0 12 32 + 0 2 6. Dark mode lifts
 * surfaces (`surfaceRaised`) instead of casting shadows, except overlays.
 */
export const shadowLayers = {
  raised: layersOf(
    { offsetX: 0, offsetY: 1, blurRadius: 2, color: "#1e17140d" },
    { offsetX: 0, offsetY: 4, blurRadius: 12, color: "#1e17140f" },
  ),
  sticky: layersOf(
    { offsetX: 0, offsetY: -1, blurRadius: 0, color: "#1e17140f" },
    { offsetX: 0, offsetY: -8, blurRadius: 24, color: "#1e171414" },
  ),
  overlay: layersOf(
    { offsetX: 0, offsetY: 12, blurRadius: 32, color: "#1e171424" },
    { offsetX: 0, offsetY: 2, blurRadius: 6, color: "#1e17140f" },
  ),
} as const;

/** React Native style fragments (`boxShadow`, RN 0.76+ new architecture): spread into a `View` style. */
export const elevation = {
  raised: { boxShadow: shadowLayers.raised },
  sticky: { boxShadow: shadowLayers.sticky },
  overlay: { boxShadow: shadowLayers.overlay },
  /** Toasts share the overlay elevation. */
  toast: { boxShadow: shadowLayers.overlay },
} as const;

const cssShadow = (layers: readonly ShadowLayer[]) =>
  layers.map((l) => `${l.offsetX}px ${l.offsetY}px ${l.blurRadius}px ${l.color}`).join(", ");

export const duration = { fast: 120, base: 200, slow: 300 } as const;
/** Cubic-bezier control points. */
export const easing = { standard: [0.2, 0, 0, 1], exit: [0.3, 0, 1, 1] } as const;

// --- Web output ---------------------------------------------------------------------------------------------------

const kebab = (name: string) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const spaceName = (name: string) => name.replace(".", "-");

/** CSS custom properties for a colour scheme, e.g. `--bv-color-primary: #6e2fb3;`. */
export function cssVariables(scheme: ColorScheme): string {
  const colors = Object.entries(color[scheme]).map(
    ([name, value]) => `--bv-color-${kebab(name)}: ${value};`,
  );
  const spaces = Object.entries(space).map(
    ([name, value]) => `--bv-space-${spaceName(name)}: ${value}px;`,
  );
  const radii = Object.entries(radius).map(([name, value]) => `--bv-radius-${name}: ${value}px;`);
  const layouts = Object.entries(layout).map(
    ([name, value]) => `--bv-layout-${kebab(name)}: ${value}px;`,
  );
  return [...colors, ...spaces, ...radii, ...layouts].join("\n");
}

const colorVariables = (scheme: ColorScheme, indent: string) =>
  Object.entries(color[scheme])
    .map(([name, value]) => `${indent}--bv-color-${kebab(name)}: ${value};`)
    .join("\n");

const em = (n: number) => `${Math.round(n * 1000) / 1000}em`;

/**
 * The shared web stylesheet: variables for both schemes (system preference, overridable with
 * `<html data-theme="light|dark">`), the Tailwind theme mapping (`bg-surface`, `text-fg-muted`, `rounded-lg` = 14 px,
 * `shadow-raised`, `bg-brand-gradient`, `text-on-gradient` …) and the type-role classes (`bv-type-title1` …) with Ge'ez
 * metrics under `[data-script="Ethi"]`.
 */
export function tokenStylesheet(): string {
  const gradientCss = (angle: string) =>
    `linear-gradient(${angle}, var(--bv-color-gradient-start) 0%, var(--bv-color-gradient-mid) 50%, var(--bv-color-gradient-end) 100%)`;
  const lines: string[] = [
    "/* GENERATED from packages/ui/src/index.ts by `npm run generate -w @beavent/ui`. Do not edit by hand. */",
    "",
    ":root {",
    "  color-scheme: light;",
    cssVariables("light")
      .split("\n")
      .map((l) => `  ${l}`)
      .join("\n"),
    "  /* Brand gradient: brand moments only, white (text-on-gradient) content, never a gradient button on a gradient band. */",
    `  --bv-gradient-brand: ${gradientCss("90deg")};`,
    `  --bv-gradient-brand-diagonal: ${gradientCss("135deg")};`,
    ...Object.entries(shadowLayers).map(
      ([name, layers]) => `  --bv-shadow-${name}: ${cssShadow(layers)};`,
    ),
    "}",
    "",
    "@media (prefers-color-scheme: dark) {",
    '  :root:not([data-theme="light"]) {',
    "    color-scheme: dark;",
    colorVariables("dark", "    "),
    "    --bv-shadow-raised: none;",
    "  }",
    "}",
    "",
    ':root[data-theme="dark"] {',
    "  color-scheme: dark;",
    colorVariables("dark", "  "),
    "  --bv-shadow-raised: none;",
    "}",
    "",
    "/* Tailwind utilities: bg-background, bg-surface, text-fg, text-fg-muted, border-border, bg-primary, text-on-primary … */",
    "@theme inline {",
  ];
  const twName: Partial<Record<ColorToken, string>> = {
    text: "fg",
    textMuted: "fg-muted",
    textSubtle: "fg-subtle",
    textInverse: "fg-inverse",
  };
  for (const name of Object.keys(color.light) as ColorToken[]) {
    lines.push(`  --color-${twName[name] ?? kebab(name)}: var(--bv-color-${kebab(name)});`);
  }
  for (const [name, value] of Object.entries(radius)) {
    if (name !== "full") lines.push(`  --radius-${name}: ${value}px;`);
  }
  for (const name of Object.keys(shadowLayers)) {
    lines.push(`  --shadow-${name}: var(--bv-shadow-${name});`);
  }
  for (const [name, value] of Object.entries(fontSize)) {
    lines.push(`  --text-${name === "md" ? "base" : name}: ${value}px;`);
  }
  lines.push(
    "}",
    "",
    "/* The brand gradient as utilities: `bg-brand-gradient` (left to right) and `bg-brand-gradient-diagonal`. */",
    "@utility bg-brand-gradient {",
    "  background-image: var(--bv-gradient-brand);",
    "}",
    "@utility bg-brand-gradient-diagonal {",
    "  background-image: var(--bv-gradient-brand-diagonal);",
    "}",
    "",
    "/* Type roles. Use these instead of ad-hoc font sizes. */",
  );
  for (const [roleName, spec] of Object.entries(textRoles) as [TextRole, RoleSpec][]) {
    const cls = `.bv-type-${kebab(roleName)}`;
    const latin = roleMetrics(roleName, "Latn");
    const ethiopic = roleMetrics(roleName, "Ethi");
    const display = spec.font === "display";
    lines.push(
      `${cls} {`,
      // Sans roles inherit the page font stack (Latin first, Ge'ez fallback); display roles use Fraunces.
      ...(display
        ? [
            "  font-family: var(--font-display, Fraunces), var(--font-ethiopic, system-ui), Georgia, serif;",
          ]
        : []),
      `  font-size: ${latin.fontSize}px;`,
      `  line-height: ${latin.lineHeight}px;`,
      `  font-weight: ${fontWeight[spec.weight]};`,
      ...(spec.tracking ? [`  letter-spacing: ${em(spec.tracking)};`] : []),
      "}",
      `[data-script="Ethi"] ${cls},`,
      `${cls}:lang(am),`,
      `${cls}:lang(ti) {`,
      ...(display
        ? ["  font-family: var(--font-ethiopic, system-ui), system-ui, sans-serif;"]
        : []),
      `  font-size: ${ethiopic.fontSize}px;`,
      `  line-height: ${ethiopic.lineHeight}px;`,
      "  letter-spacing: normal;",
      "}",
    );
  }
  lines.push(
    "",
    "/* Tabular figures for prices, times and counts. */",
    ".bv-numeric {",
    "  font-variant-numeric: tabular-nums;",
    "}",
    "",
    "/* Native checkboxes, radios and range inputs in the brand colour. */",
    ":root {",
    "  accent-color: var(--bv-color-primary);",
    "}",
    "",
    "/* Visible keyboard focus everywhere (2 px ring, 2 px offset). */",
    ":focus-visible {",
    "  outline: 2px solid var(--bv-color-focus);",
    "  outline-offset: 2px;",
    "}",
    "",
  );
  return lines.join("\n");
}

// --- Performance --------------------------------------------------------------------------------------------------

/**
 * Performance budget for low-end Android phones (2 GB RAM, Android 9+, slow 3G); checked in CI as features land.
 */
export const performanceBudget = {
  /**
   * Mobile JavaScript bundle: gzip-compressed Hermes bytecode of the Android export, in KiB (what users download).
   * Enforced in CI by `npm run bundle:check -w @beavent/public-mobile`, which also reports the raw size and assets.
   */
  mobileBundleKb: 4_000,
  /** Cold start to first interactive screen on the reference device. */
  mobileColdStartMs: 3_000,
  /** Web: first-load JavaScript per route, compressed. */
  webFirstLoadJsKb: 200,
  /** Web: Largest Contentful Paint on a slow 3G profile. */
  webLcpMs: 4_000,
  /** Images in lists use the 320 px variant; full size only on detail screens. */
  listImageWidth: 320,
  /** Lists longer than this are virtualized. */
  maxUnvirtualizedRows: 50,
} as const;
