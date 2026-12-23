#!/usr/bin/env node
// npm audit gate (docs/security/asvs-l2-review.md SEC-08, SEC-15). Fails on any high or critical finding in what ships
// (no development dependencies), except advisories listed in audit-exceptions.json that have not expired. A vulnerable
// package is excused only when every advisory it reaches is excused. Also fails when code imports a module an exception
// relies on not being used.
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const root = new URL("../..", import.meta.url).pathname;
const config = JSON.parse(
  readFileSync(new URL("./audit-exceptions.json", import.meta.url), "utf8"),
);
const today = new Date().toISOString().slice(0, 10);
const problems = [];

const accepted = new Set();
for (const e of config.exceptions) {
  if (e.expires < today)
    problems.push(
      `Exception for ${e.packages.join(", ")} expired on ${e.expires}: fix or renew it.`,
    );
  else e.ids.forEach((id) => accepted.add(id));
}

let raw;
try {
  raw = execFileSync("npm", ["audit", "--omit=dev", "--json"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
} catch (err) {
  raw = err.stdout; // npm audit exits 1 when it finds anything
}
const report = JSON.parse(raw);
const vulns = report.vulnerabilities ?? {};

const advisoriesOf = (name, seen = new Set()) => {
  if (seen.has(name) || !vulns[name]) return [];
  seen.add(name);
  return vulns[name].via.flatMap((v) => (typeof v === "string" ? advisoriesOf(v, seen) : [v]));
};

for (const [name, v] of Object.entries(vulns)) {
  if (v.severity !== "high" && v.severity !== "critical") continue;
  const open = advisoriesOf(name).filter((a) => !accepted.has(a.url.split("/").pop()));
  for (const a of open) problems.push(`${v.severity}: ${name} — ${a.title} (${a.url})`);
}

const sourceDirs = ["apps", "packages"].map((d) => join(root, d));
const walk = (dir, out = []) => {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry.startsWith(".") || entry === "dist" || entry === "build")
      continue;
    const p = join(dir, entry);
    const s = statSync(p);
    if (s.isDirectory()) walk(p, out);
    else if (/\.(m?[jt]sx?)$/.test(entry)) out.push(p);
  }
  return out;
};
for (const file of sourceDirs.flatMap((d) => walk(d))) {
  const text = readFileSync(file, "utf8");
  for (const mod of config.forbiddenImports) {
    if (text.includes(`"${mod}"`) || text.includes(`'${mod}'`))
      problems.push(
        `${file.slice(root.length)} imports ${mod}, which an audit exception relies on not being used.`,
      );
  }
}

const counts = report.metadata?.vulnerabilities ?? {};
console.log(
  `npm audit (shipped): ${JSON.stringify(counts)}; accepted advisories: ${accepted.size}`,
);
if (problems.length) {
  console.error(problems.map((p) => `✖ ${p}`).join("\n"));
  process.exit(1);
}
console.log("✔ No open high or critical findings.");
