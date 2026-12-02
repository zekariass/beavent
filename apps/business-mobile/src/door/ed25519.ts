// Ed25519 signature verification (RFC 8032 §5.1.7), verification only. It is used to check the signed door manifest
// (docs/10 §2.1) on a phone where no signature library is an approved dependency (AGENTS.md item 12). It handles
// public data only (a public key, a signature, a message), so timing is not a concern; it is not an audited library.
// Checked against the RFC 8032 test vectors and against signatures made by Node's `crypto` (test/crypto.test.ts), and
// against the real backend's manifests. Replace it with an audited library (for example @noble/curves) once one is
// approved: `verifyEd25519` is the only function the rest of the app calls.
import { concat } from "./bytes.ts";
import { sha512 } from "./sha2.ts";

const P = 2n ** 255n - 19n;
const L = 2n ** 252n + 27742317777372353535851937790883648493n;
const mod = (a: bigint, m: bigint = P) => ((a % m) + m) % m;

function pow(base: bigint, exponent: bigint, m: bigint = P): bigint {
  let result = 1n;
  let b = mod(base, m);
  let e = exponent;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % m;
    b = (b * b) % m;
    e >>= 1n;
  }
  return result;
}

const inv = (a: bigint) => pow(a, P - 2n);
const D = mod(-121665n * inv(121666n));
const SQRT_M1 = pow(2n, (P - 1n) / 4n);

/** A point in extended coordinates (X, Y, Z, T) with x = X/Z, y = Y/Z, xy = T/Z. */
type Point = readonly [bigint, bigint, bigint, bigint];

const IDENTITY: Point = [0n, 1n, 1n, 0n];

function add(p: Point, q: Point): Point {
  const [x1, y1, z1, t1] = p;
  const [x2, y2, z2, t2] = q;
  const a = mod((y1 - x1) * (y2 - x2));
  const b = mod((y1 + x1) * (y2 + x2));
  const c = mod(t1 * 2n * D * t2);
  const d = mod(z1 * 2n * z2);
  const e = b - a;
  const f = d - c;
  const g = d + c;
  const h = b + a;
  return [mod(e * f), mod(g * h), mod(f * g), mod(e * h)];
}

function double(p: Point): Point {
  const [x1, y1, z1] = p;
  const a = mod(x1 * x1);
  const b = mod(y1 * y1);
  const c = mod(2n * z1 * z1);
  const h = a + b;
  const e = h - mod((x1 + y1) * (x1 + y1));
  const g = a - b;
  const f = c + g;
  return [mod(e * f), mod(g * h), mod(f * g), mod(e * h)];
}

function multiply(point: Point, scalar: bigint): Point {
  let result = IDENTITY;
  let addend = point;
  let k = scalar;
  while (k > 0n) {
    if (k & 1n) result = add(result, addend);
    addend = double(addend);
    k >>= 1n;
  }
  return result;
}

/** Recovers x from y and the sign bit; null when no such point exists. */
function recoverX(y: bigint, sign: bigint): bigint | null {
  if (y >= P) return null;
  const y2 = mod(y * y);
  const x2 = mod((y2 - 1n) * inv(D * y2 + 1n));
  if (x2 === 0n) return sign ? null : 0n;
  let x = pow(x2, (P + 3n) / 8n);
  if (mod(x * x - x2) !== 0n) x = mod(x * SQRT_M1);
  if (mod(x * x - x2) !== 0n) return null;
  if ((x & 1n) !== sign) x = P - x;
  return x;
}

const littleEndian = (bytes: Uint8Array): bigint => {
  let value = 0n;
  for (let i = bytes.length - 1; i >= 0; i -= 1) value = (value << 8n) | BigInt(bytes[i]!);
  return value;
};

function decodePoint(bytes: Uint8Array): Point | null {
  if (bytes.length !== 32) return null;
  const raw = littleEndian(bytes);
  const sign = raw >> 255n;
  const y = raw & ((1n << 255n) - 1n);
  const x = recoverX(y, sign);
  if (x === null) return null;
  return [x, y, 1n, mod(x * y)];
}

const BASE: Point = (() => {
  const y = mod(4n * inv(5n));
  const x = recoverX(y, 0n)!;
  return [x, y, 1n, mod(x * y)];
})();

/** True when `signature` (64 bytes) is a valid Ed25519 signature of `message` under `publicKey` (32 bytes). */
export function verifyEd25519(
  publicKey: Uint8Array,
  message: Uint8Array,
  signature: Uint8Array,
): boolean {
  if (publicKey.length !== 32 || signature.length !== 64) return false;
  const a = decodePoint(publicKey);
  const r = decodePoint(signature.subarray(0, 32));
  const s = littleEndian(signature.subarray(32));
  if (!a || !r || s >= L) return false;
  const h = mod(littleEndian(sha512(concat(signature.subarray(0, 32), publicKey, message))), L);
  const left = multiply(BASE, s);
  const right = add(r, multiply(a, h));
  return (
    mod(left[0] * right[2] - right[0] * left[2]) === 0n &&
    mod(left[1] * right[2] - right[1] * left[2]) === 0n
  );
}
