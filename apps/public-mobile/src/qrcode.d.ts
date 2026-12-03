// `qrcode` ships no types for its core module; `@types/qrcode` types only the package root (which pulls in the canvas and
// file renderers the app does not need). Only the part used by src/wallet/qr.ts is declared.
declare module "qrcode/lib/core/qrcode.js" {
  export function create(
    text: string,
    options?: { errorCorrectionLevel?: "L" | "M" | "Q" | "H" },
  ): { modules: { size: number; data: Uint8Array } };
}
