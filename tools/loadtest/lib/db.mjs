// A thin psql wrapper (psql 17 is already a prerequisite of the repository): no JavaScript database driver is added.
import { execFileSync } from "node:child_process";
import { config } from "./env.mjs";

function run(args, input) {
  return execFileSync("psql", ["-X", "-v", "ON_ERROR_STOP=1", "-q", ...args], {
    encoding: "utf8",
    input,
    env: {
      ...process.env,
      PGHOST: config.pg.host,
      PGPORT: String(config.pg.port),
      PGUSER: config.pg.user,
      PGPASSWORD: config.pg.password,
      PGDATABASE: config.pg.database,
    },
    maxBuffer: 256 * 1024 * 1024,
  });
}

/** Runs statements that change data. */
export function exec(sql) {
  run(["-c", sql]);
}

/** Rows as arrays of strings (psql unaligned, tab separated). */
export function rows(sql) {
  return run(["-t", "-A", "-F", "\t", "-c", sql])
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => line.split("\t"));
}

/** One value (first column of the first row), or `undefined`. */
export function value(sql) {
  return rows(sql)[0]?.[0];
}

export const count = (sql) => Number(value(sql) ?? 0);
