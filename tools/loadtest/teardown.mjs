#!/usr/bin/env node
// Clean-up. The API has no way to delete an organization (ledger and audit rows are immutable on purpose), so what the
// kit created stays in the environment it ran against. This script removes the local files (data, results, the saved
// staff token) and lists what was created, tagged by name (LT-...). Staging is reset by restoring its database snapshot
// (preferred) or left for the next run; local databases are dropped (README, "Clean up").
//
//   node teardown.mjs           remove .data/ and .results/
//   node teardown.mjs --list    also list the load-test organizations in the database
import { rmSync } from "node:fs";
import { parseArgs } from "node:util";
import { config, ROOT } from "./lib/env.mjs";
import * as db from "./lib/db.mjs";

const { values } = parseArgs({ options: { list: { type: "boolean", default: false } } });

if (values.list) {
  const rows = db.rows(
    `select o.slug, o.status, (select count(*) from events.events e where e.org_id = o.id) from tenant.organizations o ` +
      `where o.display_name like '${config.tag}-%' order by o.created_at`,
  );
  console.log(`${rows.length} organizations named ${config.tag}-* in ${config.pg.database}`);
  for (const [slug, status, events] of rows.slice(0, 50))
    console.log(`  ${slug}  ${status}  ${events} events`);
  if (rows.length > 50) console.log(`  ... and ${rows.length - 50} more`);
}
rmSync(`${ROOT}/.data`, { recursive: true, force: true });
rmSync(`${ROOT}/.results`, { recursive: true, force: true });
console.log("removed .data/ and .results/");
