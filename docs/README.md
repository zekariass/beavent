# Beavent: platform design (v2)

One platform for **booking services** (salons, barbers, spas, clinics, gyms, freelancers and at-home professionals; Fresha-like) and **creating, selling and running events** (concerts, conferences, workshops, classes, timed-entry attractions; Eventbrite-like). It launches in Ethiopia, then East Africa, then the rest of Africa.

| Deliverable | What it is |
|---|---|
| Backend | `beavent-api`: one Java/Spring Boot modular monolith (API + worker processes), PostgreSQL + PostGIS |
| Mobile apps | Two Expo apps sharing `@beavent/native`: `public-mobile` (customers) and `business-mobile` (owners, staff, organizers: calendar, check-in scanner, POS) |
| Web marketplace | Next.js: discovery, booking, ticket checkout, account, embeddable widgets, mini-sites |
| Partner portal | Next.js: one workspace for salons, spas, freelancers **and** event organizers |
| Admin console | Next.js: internal operations, risk, finance, markets, moderation, support |

## Documents

| # | Document | For |
|---|---|---|
| 01 | [Review of v1 and redesign decisions](01-review-and-decisions.md) | Why the design changed: findings, decisions, v1 → v2 mapping, open business decisions |
| 02 | [Product scope and feature parity](02-product-and-feature-parity.md) | Fresha and Eventbrite analysis; unified feature matrix with phases; Africa-first additions; exclusions; monetization |
| 03 | [System architecture](03-system-architecture.md) | The five deliverables, backend modules, API conventions, workflows, infrastructure, security, SLOs, roadmap |
| 04 | [Payments and money](04-payments-and-money.md) | Provider-agnostic payments, collection modes, routing/failover, mobile-money flows, refunds, payouts, ledger postings, fees, reconciliation |
| 05 | [Data model](05-data-model.md) | Conventions, schema map, table dictionary, RLS model, invariants and tests, migration practice |
| 06 | [Markets, localization and compliance](06-markets-and-localization.md) | Ethiopia specifics, expansion playbook, market activation checklist, i18n engineering, data residency |
| 07 | [Implementation plan](07-implementation-plan.md) | Step-by-step plan to the Addis Ababa pilot (Chapa-only, Chapa holds the money, hosting TBD), dependencies, risks |
| 08 | [Availability engine](08-availability-engine.md) | Spec for plan step 2.1: which times can be booked and with whom (inputs, rules, algorithm, edge cases, tests) |
| 09 | [Ticket credential contract](09-ticket-credential-contract.md) | Plan step 6.5: the `tickets` table, QR text and hash, serial, statuses, announcements and endpoints the door (Stage 7) and the wallet build on |
| 10 | [Door manifest and scan sync](10-door-manifest-and-scan-sync.md) | Plan steps 7.2 and 7.3: the signed offline manifest (versions, signature, key management), scan results, idempotent sync, double-admission conflicts and manual lookup |
| 11 | [Event vendors](11-event-vendors.md) | Quote requests to up to N vendors, quotes, the deposit through the existing payment flow and the rest, fees, cancellation, the vendor's inbox and day capacity, staff oversight in the admin console |
| Ops | [Operating Beavent](ops/README.md) | Plan step 9.3: runbooks, on-call and alert routing, the metrics the API publishes (dashboards and alert rules as code are in [`ops/`](../ops/README.md)) |
| Handoff | [Handoff, 9 Dec 2026](HANDOFF.md) | **Start here when continuing the work:** what is built, what is not, the Figma design status, decisions, how to run the stack, how the agents were run ([agent brief](handoff/agent-brief.md)) |
| Pilot | [Pilot pack](pilot/README.md) | Stage 9.5 and 10 for the people who run them: activation gates, partner onboarding, support playbook, pilot exit, real-phone dry-run checklist |

The database baseline is in [`../db/migration`](../db/migration) (Flyway order). Validate it with:

```bash
npm run db:validate        # = db/scripts/validate.sh --docker
```

This starts a throwaway PostGIS container, applies all migrations, runs the invariant, tenant-isolation and schema-lint tests plus a 40-session race test, then removes the container. How to run everything else: the [root README](../README.md).

The superseded v1 documents are kept in [`archive/v1/`](archive/v1/) for reference.
