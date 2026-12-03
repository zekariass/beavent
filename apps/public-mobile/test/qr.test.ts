import assert from "node:assert/strict";
import { describe, test } from "node:test";

import QRCode from "qrcode";

import { QUIET_ZONE, cellsFromRuns, moduleSize, qrMatrix, qrRuns } from "../src/wallet/qr.ts";
import { qrText } from "./helpers.ts";

/**
 * The dark modules as `qrcode`'s own SVG renderer reports them: a path of `M x y` (start of a row), `h n` (a dark run)
 * and `m n 0` (skip n light modules). Another run-length encoder of the same code, so the comparison is not circular.
 */
async function svgCells(text: string, size: number): Promise<Uint8Array> {
  const svg = await QRCode.toString(text, { type: "svg", errorCorrectionLevel: "M", margin: 0 });
  const path = /<path stroke="[^"]*" d="([^"]+)"/.exec(svg)![1]!;
  const cells = new Uint8Array(size * size);
  let x = 0;
  let y = 0;
  for (const [, op, a, b] of path.matchAll(/([Mhm])([\d.]+)(?: ([\d.]+))?/g)) {
    if (op === "M") {
      x = Number(a);
      y = Math.floor(Number(b));
    } else if (op === "h") {
      for (let i = 0; i < Number(a); i += 1) cells[y * size + x + i] = 1;
      x += Number(a);
    } else x += Number(a);
  }
  return cells;
}

describe("the QR matrix and the runs the screen draws", () => {
  test("the runs redraw exactly the modules of qrcode's own SVG output, for many texts", async () => {
    for (let i = 0; i < 25; i += 1) {
      const text = qrText();
      const matrix = qrMatrix(text);
      const runs = qrRuns(matrix);
      assert.deepEqual(cellsFromRuns(runs, matrix.size), matrix.cells);
      assert.deepEqual(cellsFromRuns(runs, matrix.size), await svgCells(text, matrix.size));
    }
  });

  test("it is a real QR symbol: a 47-character text at level M is version 4 (33 modules) with finders and timing", () => {
    const m = qrMatrix(qrText());
    assert.equal(m.size, 33);
    const at = (x: number, y: number) => m.cells[y * m.size + x];
    // The three finder patterns: a 7 by 7 dark ring, a light ring, a 3 by 3 dark centre.
    for (const [ox, oy] of [
      [0, 0],
      [m.size - 7, 0],
      [0, m.size - 7],
    ] as const) {
      for (let i = 0; i < 7; i += 1) {
        assert.equal(at(ox + i, oy), 1);
        assert.equal(at(ox + i, oy + 6), 1);
        assert.equal(at(ox, oy + i), 1);
        assert.equal(at(ox + 6, oy + i), 1);
      }
      for (let i = 1; i < 6; i += 1) assert.equal(at(ox + i, oy + 1), 0);
      assert.equal(at(ox + 3, oy + 3), 1);
    }
    // The timing pattern alternates along row 6 and column 6 between the finders.
    for (let i = 8; i < m.size - 8; i += 1) {
      assert.equal(at(i, 6), i % 2 === 0 ? 1 : 0);
      assert.equal(at(6, i), i % 2 === 0 ? 1 : 0);
    }
  });

  test("the same text always gives the same code, different texts give different ones", () => {
    const a = qrText();
    assert.deepEqual(qrMatrix(a).cells, qrMatrix(a).cells);
    assert.notDeepEqual(qrMatrix(a).cells, qrMatrix(qrText()).cells);
  });

  test("runs never overlap or touch, stay inside the row and are far fewer than modules", () => {
    const m = qrMatrix(qrText());
    const runs = qrRuns(m);
    assert.equal(runs.length, m.size);
    let views = 0;
    for (const row of runs) {
      let end = -1;
      for (const [start, length] of row) {
        assert.ok(start > end, "a gap of at least one module between runs");
        assert.ok(length >= 1 && start + length <= m.size);
        end = start + length;
        views += 1;
      }
    }
    assert.ok(views < m.size * m.size * 0.35, `${views} views`);
  });

  test("the module size is a whole number of dp that fits the code and its quiet zone", () => {
    assert.equal(QUIET_ZONE, 4);
    // 390 dp phone: 326 dp available, 33 + 8 = 41 modules: 7 dp each, a 287 dp box.
    assert.equal(moduleSize(326, 33), 7);
    // 320 dp phone.
    assert.equal(moduleSize(256, 33), 6);
    for (const available of [200, 256, 326, 360]) {
      const cell = moduleSize(available, 33);
      assert.ok(Number.isInteger(cell) && cell * 41 <= available);
    }
    assert.equal(moduleSize(10, 33), 1, "never zero");
  });
});
