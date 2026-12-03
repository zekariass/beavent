// The QR code as data: the module matrix of the `qrcode` package (pure JavaScript, no canvas) turned into rows of
// horizontal runs, which the screen draws as one View per run. Kept free of React so it is tested against the package's
// own output.
import { create } from "qrcode/lib/core/qrcode.js";

/** Error correction level M, as the web wallet draws it: the text is 47 characters, a small and easily read code. */
const LEVEL = "M";

/** Quiet zone around the code, in modules (the specification asks for 4). */
export const QUIET_ZONE = 4;

export interface QrMatrix {
  /** Modules on a side, without the quiet zone. */
  size: number;
  /** Row-major, 1 = dark. */
  cells: Uint8Array;
}

export function qrMatrix(text: string): QrMatrix {
  const { modules } = create(text, { errorCorrectionLevel: LEVEL });
  return { size: modules.size, cells: Uint8Array.from(modules.data) };
}

/** A horizontal run of dark modules: where it starts and how many. */
export type Run = readonly [start: number, length: number];

/** Each row as its runs of dark modules (consecutive dark modules become one View). */
export function qrRuns(matrix: QrMatrix): Run[][] {
  const rows: Run[][] = [];
  for (let y = 0; y < matrix.size; y += 1) {
    const runs: Run[] = [];
    let x = 0;
    while (x < matrix.size) {
      if (matrix.cells[y * matrix.size + x]) {
        const start = x;
        while (x < matrix.size && matrix.cells[y * matrix.size + x]) x += 1;
        runs.push([start, x - start]);
      } else x += 1;
    }
    rows.push(runs);
  }
  return rows;
}

/** The runs back into cells (the test draws them again and compares with the matrix). */
export function cellsFromRuns(rows: Run[][], size: number): Uint8Array {
  const cells = new Uint8Array(size * size);
  rows.forEach((runs, y) => {
    for (const [start, length] of runs)
      for (let i = 0; i < length; i += 1) cells[y * size + start + i] = 1;
  });
  return cells;
}

/**
 * The largest whole number of dp for one module such that the code and its quiet zone fit in `available` dp. Whole
 * numbers keep module edges on pixel boundaries, so there are no hairline seams between neighbouring runs.
 */
export const moduleSize = (available: number, size: number): number =>
  Math.max(1, Math.floor(available / (size + 2 * QUIET_ZONE)));
