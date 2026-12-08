# Pilot pack

For the people who run the pilot (plan Stage 10) and the Ethiopia activation (plan 9.5, doc 06 §4). Every claim was checked against the repo on 8 Dec 2026. Where it could not be checked, the text says "not verified". Numbers marked "proposal, owner to confirm" are not decisions.

| File | Use it to |
| --- | --- |
| [activation-gates.md](activation-gates.md) | See every gate, who owns it, how to check it, and the go/no-go list |
| [partner-onboarding.md](partner-onboarding.md) | Onboard one business or organizer by hand |
| [support-playbook.md](support-playbook.md) | Run daily support and the weekly rhythm |
| [pilot-exit.md](pilot-exit.md) | Measure the exit criteria and log feedback |

Related: [on-call](../ops/on-call.md), [runbooks](../ops/runbooks/), [release](../release.md), [security review](../security/asvs-l2-review.md), [plan Stage 9 and 10](../07-implementation-plan.md).

## Read this first: the market-readiness view does not exist

Plan 9.5 says "done when every activation gate is green in the admin console's market-readiness view". The repo has no such view. The admin console page **Markets** (`/markets`) is read-only and shows status, currency, languages, calendar and feature switches. Nothing computes the gates. In the seed data Ethiopia (`ET`) is already `PILOT` (`V1_21__seed_reference_data.sql`), and the API opens organization sign-up for markets in `PILOT` or `LIVE` (`Markets.OPEN`). So every gate below is checked by hand until someone builds that view.
