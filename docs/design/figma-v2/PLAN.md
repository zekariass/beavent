# Redesign v2 implementation plan (23 Dec 2026)

Source: SPEC.md + FRAMES.md (Figma ttcEyPmF5esNsfsCeNl0s0). Owner asked to implement in parallel, at most 3 jobs.
Each lane runs in its own git worktree and branch, commits locally; the orchestrator merges main into each branch,
re-runs uncached checks, pushes and opens the PR.

## Wave 1 (now, in parallel)
| Lane | Branch | Scope | Owns | Model / effort |
|---|---|---|---|---|
| A · Design system | feat/redesign-v2-foundation | Jacaranda tokens in packages/ui (+tokens.css, contrastPairs tests), fonts (Fraunces, Instrument Sans) and Lucide icons, restyle and extend @beavent/native components to match Figma Components page, rewrite AGENTS.md + docs/design/beavent/ to the new identity, add docs/design/figma-v2/ (SPEC, FRAMES, PLAN) | packages/ui, packages/native, AGENTS.md, docs/design/**, apps/*/ font loading + root layout only | Sonnet / high |
| B · Web public + account | feat/redesign-v2-web-public | W-PU-01..10 (+ phone/tablet widths), W-AC-01..05, site header + new footer, UI states for these routes | apps/web/src/app/(site) except business/**, apps/web/src/components/{SiteHeader,discovery,venue,booking,events,customer,receipt,reviews} | Sonnet / high |
| C · Web console + admin | feat/redesign-v2-web-console | W-BC-01..24 (capability-grouped sidebar), A-00..21 (midnight admin shell), states | apps/web/src/app/(site)/[lang]/business/**, apps/web/src/app/(ops)/**, apps/web/src/components/{business,ops} | Sonnet / high |

B and C use the Tailwind token utilities (bg-primary, text-fg …), so they pick up lane A's colours on merge; they add
a `bg-brand-gradient` style only through the token names lane A defines (agree name: `--bv-gradient-brand`,
utility `bg-brand-gradient`, text `text-on-gradient`). Until A merges, B/C may add these to their own branch's
tokens.css only if missing, and the orchestrator resolves the conflict in favour of A.

## Wave 2 (after A merges)
- D · Consumer app (apps/public-mobile): M-SI, M-EX/SR/BK/WL, M-EV/TK, M-BO/AP/AC, states, dark, Amharic. Sonnet / high.
- E · Business app (apps/business-mobile): B-* screens, business tab bar with door-only set. Sonnet / high.
- F · QA sweep: visual QA (npm run visual -w @beavent/e2e) light/dark, am/en, phone/desktop; bundle budget. Sonnet / medium.

## Not in scope yet
Frames marked "proposed" (M-AC-12 Help, W-BC-25/26, A-22/23) and the event-vendor proposal (V-01..10) needed a backend
when this plan was written; all of them are built since (December 2026).
