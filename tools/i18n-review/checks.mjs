// Automatic checks for one message pair (English source, Amharic translation). Pure functions, no I/O.
// Each finding is {level: "error" | "warn", code, detail}. Errors are likely defects; warnings are for the reviewer's eye.

/** Latin words that may stay in Amharic text: brand names, units, acronyms and the owner's "Bookings" decision. */
export const ALLOWED_LATIN = new Set(
  [
    "Beavent",
    "Bookings",
    "Telebirr",
    "Chapa",
    "ArifPay",
    "CBE",
    "TIN",
    "VIP",
    "QR",
    "CSV",
    "PDF",
    "JPEG",
    "PNG",
    "SMS",
    "OTP",
    "PIN",
    "ID",
    "URL",
    "WhatsApp",
    "Telegram",
    "Google",
    "Apple",
    "Wi-Fi",
    "iOS",
    "Android",
    "ETB",
    "USD",
    "EUR",
    "VAT",
    "USSD",
    "NFC",
    "GPS",
    "GC",
    "EC",
    "km",
    "m",
    "h",
    "min",
    "kg",
    "ml",
    "cm",
    "https",
    "http",
    "www",
  ].map((w) => w.toLowerCase()),
);

/** Words the design docs rule out (doc 06 §2.2: "father's name", never "surname"), English and Amharic. */
const FORBIDDEN = [
  {
    re: /\b(surname|last name|family name|second name)\b/i,
    side: "en",
    why: 'use "father\'s name", never "surname"',
  },
  {
    re: /(የአያት ስም|የቤተሰብ ስም|የመጨረሻ ስም|ሱርኔም)/,
    side: "am",
    why: 'use "የአባት ስም" (father\'s name), not a surname word',
  },
  { re: /\b(sign up|log in)\b/i, side: "en", why: 'product wording is "sign in"' },
];

const GEEZ = "[ሀ-፿ᎀ-᎟ⶀ-⷟]";
const EMOJI = /\p{Extended_Pictographic}/u;
const CURRENCY = /(\$|€|£|\bETB\b|\bBirr\b|\bBr\b)/;

/** Placeholder names in order of first appearance, de-duplicated: {name}, {count, plural, ...}. */
export function placeholderNames(value) {
  const isPlural = /\{\s*\w+\s*,\s*plural\s*,/.test(value);
  const body = !isPlural ? value : value.replace(/(=\d+|zero|one|two|few|many|other)\s*\{/g, " (");
  return [...new Set([...body.matchAll(/\{([A-Za-z_][A-Za-z0-9_]*)\s*[,}]/g)].map((m) => m[1]))];
}

/** Plural categories used in an ICU plural, e.g. ["=0", "one", "other"]; [] when the message has no plural. */
export function pluralForms(value) {
  if (!/\{\s*\w+\s*,\s*plural\s*,/.test(value)) return [];
  return [...value.matchAll(/(?:^|[\s,])(=\d+|zero|one|two|few|many|other)\s*\{/g)].map(
    (m) => m[1],
  );
}

/** Text with ICU syntax (placeholders, plural headers and category keywords) removed, for script checks. */
export function plainText(value) {
  return value
    .replace(/\{\s*\w+\s*,\s*plural\s*,/g, " ")
    .replace(/(=\d+|zero|one|two|few|many|other)\s*\{/g, " ")
    .replace(/\{\s*\w+\s*\}/g, " ")
    .replace(/[{}#]/g, " ");
}

/** Latin words left in an Amharic message after removing allowed brands, units, URLs, codes with digits. */
export function strayLatin(value) {
  const text = plainText(value)
    .replace(/https?:\/\/\S+|[\w.+-]+@[\w.-]+\.\w+|\b[\w-]+\.(com|et|org)\b/gi, " ")
    .replace(/E\.C\.|G\.C\./g, " ");
  const words = text.match(/[A-Za-z][A-Za-z'-]*/g) ?? [];
  return [...new Set(words.filter((w) => !ALLOWED_LATIN.has(w.toLowerCase()) && !(w.length <= 1)))];
}

/** Ge'ez punctuation oddities: ASCII marks right after Ge'ez text where ፧ ። ፣ ፤ ፦ are conventional. */
export function punctuationOddities(value) {
  const text = plainText(value).replace(/ዓ\.ም\.?/g, "ዓም");
  const out = [];
  if (new RegExp(`${GEEZ}\\s*\\?`).test(text)) out.push("ASCII ? (conventional ፧)");
  if (new RegExp(`${GEEZ}\\s*,`).test(text)) out.push("ASCII , (conventional ፣)");
  if (new RegExp(`${GEEZ}\\.(\\s|$)`).test(text)) out.push("ASCII . (conventional ።)");
  if (new RegExp(`${GEEZ}\\s*;`).test(text)) out.push("ASCII ; (conventional ፤)");
  if (new RegExp(`${GEEZ}:(\\s|$)`).test(text)) out.push("ASCII : (conventional ፦ or ፡)");
  return out;
}

const SHORT_LABEL =
  /\.(title|label|button|cta|tab|placeholder|action|heading|name|short)$|\.(title|label|button|cta)[A-Z]?\w*$/;

export function runChecks(key, english, amharic, { lineLimit = 140, labelLimit = 48 } = {}) {
  const f = [];
  const add = (level, code, detail = "") => f.push({ level, code, detail });
  if (amharic === undefined || amharic.trim() === "") {
    add("error", "missing-am");
    return f;
  }
  const pe = placeholderNames(english);
  const pa = placeholderNames(amharic);
  const lost = pe.filter((p) => !pa.includes(p));
  const extra = pa.filter((p) => !pe.includes(p));
  if (lost.length || extra.length) {
    add(
      "error",
      "placeholders",
      [
        lost.length && `missing ${lost.map((p) => `{${p}}`).join(" ")}`,
        extra.length && `unexpected ${extra.map((p) => `{${p}}`).join(" ")}`,
      ]
        .filter(Boolean)
        .join("; "),
    );
  }
  const fe = pluralForms(english);
  const fa = pluralForms(amharic);
  if (fa.length || fe.length) {
    if (fe.length && !fa.length)
      add("warn", "plural-flattened", "English has a plural, Amharic has one form (check count 1)");
    else if (fa.length && !fa.includes("other"))
      add("error", "plural-no-other", 'plural needs an "other" form');
  }
  if (amharic === english && /[A-Za-z]/.test(plainText(english)) && strayLatin(english).length) {
    add("error", "same-as-en", "Amharic text equals the English text");
  }
  const latin = strayLatin(amharic);
  if (latin.length && amharic !== english) add("warn", "latin", latin.join(" "));
  const length = [...amharic].length;
  if (length > lineLimit) add("warn", "long", `${length} characters`);
  else if (SHORT_LABEL.test(key) && length > labelLimit)
    add("warn", "long-label", `${length} characters for a label`);
  for (const { re, side, why } of FORBIDDEN) {
    const text = side === "en" ? english : amharic;
    const m = re.exec(text);
    if (m) add("error", "forbidden-word", `"${m[0]}" in ${side}: ${why}`);
  }
  if (
    /[A-Z]{4,}/.test(
      plainText(amharic).replace(/\b(QR|CSV|PDF|JPEG|PNG|VIP|TIN|SMS|OTP|CBE|ETB|USSD)\b/g, ""),
    )
  )
    add("warn", "uppercase", "all-caps word (DD8: no uppercase)");
  if (EMOJI.test(amharic) || EMOJI.test(english)) add("error", "emoji", "emoji in UI copy");
  if (CURRENCY.test(amharic) && !/\{/.test(amharic))
    add("warn", "hard-coded-currency", "use @beavent/money");
  for (const p of punctuationOddities(amharic)) add("warn", "punctuation", p);
  return f;
}

/** "E:placeholders(...);W:latin(...)" for one CSV cell. */
export function formatFlags(findings) {
  return findings
    .map((x) => `${x.level === "error" ? "E" : "W"}:${x.code}${x.detail ? `(${x.detail})` : ""}`)
    .join("; ");
}
