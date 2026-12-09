# Pilot pack

For the people who run the pilot (plan Stage 10) and the Ethiopia activation (plan 9.5, doc 06 §4). Every claim was checked against the repo on 8 Dec 2026. Where it could not be checked, the text says "not verified". Numbers marked "proposal, owner to confirm" are not decisions. Support hours, first-response targets, the weekly review day and the pilot pace are configuration (`beavent.support.*`, defaults are the recommended values, change in `application.properties` or by environment variable; list in [configuration](../ops/configuration.md); effective values at `GET /v1/admin/support-settings`).

| File | Use it to |
| --- | --- |
| [activation-gates.md](activation-gates.md) | See every gate, who owns it, how to check it, and the go/no-go list |
| [partner-onboarding.md](partner-onboarding.md) | Onboard one business or organizer by hand |
| [support-playbook.md](support-playbook.md) | Run daily support and the weekly rhythm |
| [pilot-exit.md](pilot-exit.md) | Measure the exit criteria and log feedback |
| [dry-run-checklist.md](dry-run-checklist.md) | Test everything on real phones and a real scanner before the pilot (owner) |

Related: [on-call](../ops/on-call.md), [runbooks](../ops/runbooks/), [release](../release.md), [security review](../security/asvs-l2-review.md), [plan Stage 9 and 10](../07-implementation-plan.md).

## Read this first: the market-readiness view has a backend, not yet a screen

Plan 9.5 says "done when every activation gate is green in the admin console's market-readiness view". The backend of that view now exists: `GET /v1/admin/markets/{marketId}/readiness` computes the gates the software can read and lists the ones only a person can confirm (`docs/pilot/activation-gates.md`, section "What the software checks now"). There is **no admin console screen for it yet**: until one is built from the owner's design, staff call the API (market ids come from `GET /v1/admin/markets`). The Markets page (`/markets`) is still read-only. In the seed data Ethiopia (`ET`) is `PILOT` (`V1_21__seed_reference_data.sql`), and the API opens organization sign-up for markets in `PILOT` or `LIVE` (`Markets.OPEN`). Moving a market to `LIVE` (`PUT /v1/admin/markets/{marketId}/status`) is refused unless the view says `READY`.
