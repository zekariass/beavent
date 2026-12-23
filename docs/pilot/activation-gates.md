# Activation gates for Ethiopia (`PILOT` to `LIVE`)

Source: plan 9.5, doc 06 §4. Owners use doc 06's names. Status is what the repo shows on 8 Dec 2026.

**How to check:** since 8 Dec 2026 the backend computes most gates: `GET /v1/admin/markets/{marketId}/readiness` (permission `admin.markets.manage` in the market; market ids from `GET /v1/admin/markets`). There is no console screen for it yet, so staff call the API until one is built. The section "What the software checks now" below says what each gate reads. The "How to check" column of the tables is still the manual way and the source of what the checks read. "Seed" means a migration inserts rows; a seed row is not proof that the gate is met.

Status words: **done**, **waiting on D-number**, **not started**, **not verified**.

## What the software checks now

`GET /v1/admin/markets/{marketId}/readiness` answers, for one market, 13 gates. Each has a `status`: `MET`, `NOT_MET`, `MANUAL` (a person has to confirm it; not yet) or `UNKNOWN` (the check could not run), a plain `detail` (what was found), `evidence` (the table or property read), the owner and the reference. `overall` is `READY` only when every gate is `MET`. Gate codes are stable.

| Code | Checked by the software | `MET` when |
| --- | --- | --- |
| `LEGAL_DOCUMENTS` | `ref.legal_documents` and `ref.legal_document_versions`, the market's own rows or the global ones (`market_id` null) | Consumer terms, partner terms, privacy notice, refund policy and merchant agreement each have a version with `published_at` and `effective_at` in the past, in the market's default language and in English |
| `TAX_RATES_VERIFIED` | `ref.tax_rates` for the market's country | At least one rate is in force today, none of the rates in force or still to come has `is_verified = false`, none has an empty `source_reference` |
| `PAYMENT_CAPABILITIES_LIVE` | `payments.provider_capabilities` for the provider the deployment is set to (`beavent.payments.provider`, ArifPay by default, not always Chapa), the market's country and currency | At least one way to collect is `LIVE` with `verified_at`, and none is left `SANDBOX` or `SUSPENDED` (`PLANNED` ones are ignored). The detail says how many ways can refund through the provider's API and pay out. Proof of a real payment, refund and payout is what the finance **Provider** page demands before it flips a provider to `LIVE` |
| `SMS_SENDER` | `beavent.sms.provider`, `comms.provider_accounts` (SMS), `comms.templates` (SMS) | The provider is not `log`, an `ACTIVE` SMS sender account exists for the market (or global), and active platform SMS templates exist in the default language and in English. `UNKNOWN` if the property is empty. A real code reaching a real phone is still yours to try |
| `SUPPORT_CONTACTS` | `ref.markets.support_contacts` and `iam.user_staff_roles` | `phone`, `email`, `hours` and `escalation` are set (see the assumption below) and at least one staff member holds an active role scoped to the market |
| `HOLIDAYS_SEEDED` | `ref.public_holidays` for the country | At least one holiday in the current year and one in the next (market time zone) |
| `FEE_RULES_AND_PLAN_PRICES` | `billing.fee_rules`, `billing.plan_prices` | Active platform-wide rules in force now in the market currency for `MARKETPLACE_NEW_CLIENT`, `TICKET_SERVICE_FEE`, `PAYMENT_PROCESSING` and `PAYOUT_FEE`, and a price in force for every active public paid plan |
| `RECONCILIATION_DRY_RUN` | `payments.provider_accounts` (platform, `LIVE`, `ACTIVE`), `payments.provider_statements`, `payments.statement_lines` | There is at least one such account, each has a `RECONCILED` statement, and none has an unmatched, mismatched or missing line left. No live account is `NOT_MET` |

Gates only a person can judge. They show their facts and are `MANUAL` until staff confirm them (`PUT /v1/admin/markets/{marketId}/readiness/{gateCode}/confirmation` with a note; fresh code; audited; `DELETE` with a reason withdraws it). A confirmation is refused, and does not count, while the automatic part fails.

| Code | Owner | What the software shows | What the person confirms |
| --- | --- | --- | --- |
| `RISK_DEFAULTS` | Finance, product, risk | The platform defaults in force (payout delay, approval threshold, refund exposure cap, pre-event sales cap; `NOT_MET` if one is zero or negative) | The figures are the ones agreed, and reserves in each business's profile. There is no per-market risk table; `trust.risk_profiles` is per business |
| `TRANSLATIONS_REVIEWED` | Product | `ref.market_languages.status` (the default language and English must be `ENABLED`, else `NOT_MET`) | A native speaker reviewed every Amharic string and signed the list |
| `BACKUP_RESTORE_DRILL` | Engineering | Instructions only | A drill on a production backup was done ([runbook](../ops/runbooks/backup-restore.md)) |
| `EDGE_CLIENT_ADDRESS` | Engineering with hosting | Instructions only | SEC-07 done and tried (see "Manual launch checks")  |
| `STORE_ACCOUNTS` | Ops | Instructions only | D11 items are in hand ([release.md](../release.md)) |

**The guard.** `PUT /v1/admin/markets/{marketId}/status` moves a market to `PILOT`, `LIVE` or `PAUSED` (permission `admin.markets.manage` in the market, fresh code, reason, audited). Going `LIVE` is refused (422, listing the gates not met) unless `overall` is `READY`, while `beavent.markets.require-readiness-for-live` is `true` (default; environment variable `MARKETS_REQUIRE_READINESS_FOR_LIVE`). Setting it to `false` lets a market go live without the gates; the audit entry records which way the guard was set. `PILOT` stays as seeded: `ET` is already `PILOT`, and sign-up opens for `PILOT` and `LIVE`. A planned market opens as `PILOT` first; a retired market stays retired. The first move to `LIVE` sets `launched_at`.

**Not in the view** (not in the plan's list; still tracked below): doc 06 gates 1, 4, 6, 13 and 15, the metrics endpoint, the paging path, sign-in providers (D12), sign-in code limits, script policy, the pen test and real-device checks.

**Assumptions the owner should confirm:** terms may be global (`market_id` null) or per market; "each of the market's languages" is read as the market's default language plus English (Ethiopia: Amharic and English), not every language row; the keys in `support_contacts` are `phone`, `email`, `hours` and `escalation` (plus the optional `days` and `outOfHoursMessage`; staff set them on the Support settings page, `PUT /v1/admin/markets/{marketId}/support-contacts`, and the Help screens read them from `GET /v1/public/support`); the four fee codes are the minimum for the pilot; plan prices are needed for every public paid plan.

## The nine plan gates

| Gate | In plain words | Owner | How to check | Status | What blocks it |
| --- | --- | --- | --- | --- | --- |
| Terms published | Consumer terms, partner terms, privacy notice, refund policy, merchant agreement, in Amharic and English, each with a publish date | Counsel | Table `ref.legal_documents` and `ref.legal_document_versions` has a row per document and language with `published_at` set. No admin page lists them | Not started. No migration inserts legal documents | D3 (counsel). Wording of the store privacy policy also needs counsel (docs/release.md) |
| Tax rates verified | VAT and turnover tax rates checked against the law, with the source written down | Finance and tax adviser | Table `ref.tax_rates` for `ET`: every row `is_verified = true` | Not started. The seed rows are all `is_verified = false` with the note "confirm" (VAT 15 percent, TOT 2 and 10 percent) | D7 (tax adviser). Also whether pilot sellers need e-invoicing |
| Chapa capabilities `LIVE` | Collect, refund, payout, webhook plus polling and duplicate-payment handling each proven with a real low-value transaction | Payments engineering | Table `payments.provider_capabilities`: `status = 'LIVE'` and `verified_at` set. Admin console **Provider** shows the provider | Not started. Only stubs and fakes exist. Note the default provider is ArifPay, not Chapa (doc 04 §17); read this gate as "the provider chosen for the deployment" | D1 (accounts and keys), D2 (terms in writing), D3 before ArifPay takes real money |
| SMS sender approved | A real SMS gateway with a registered sender ID, and templates in both languages | Ops | Table `comms.provider_accounts` `ACTIVE` for SMS. Send a real code to a real phone | Waiting on D4. Only the `log` provider exists: no SMS is sent | D4 |
| Support contacts set | Hours, phone, email and escalation for the market, and staff with market-scoped roles | Ops | `ref.markets.support_contacts` filled for `ET`; staff in `iam.user_staff_roles` with a `market_id`. Admin console **People** lists staff | Not verified. No migration was found that fills `support_contacts` for `ET` | Ops decision. See [support-playbook.md](support-playbook.md) for what to fill in |
| Holidays seeded | This year's and next year's public holidays | Ops data | `ref.public_holidays` for `ET` | Done for 2026 to 2027 (`V2_05`). Not verified for 2028; add before Jan 2028 | Nothing today |
| Translations reviewed | A native speaker has reviewed every Amharic string: app, web, messages, legal | Product | A named reviewer signs a list. `ref.market_languages.status` stays `BETA` until then | Not started. The plan's risk table says a native-speaking editor review is needed before the pilot | Reviewer not named (not verified) |
| Risk defaults and fee and plan prices | Payout delay, reserves, pre-event payout share, and the fee rules and plan prices in ETB | Finance, product, risk | `trust.risk_profiles`, `billing.fee_rules`, `billing.plan_prices` have rows for `ET`. Admin console **Fees on refunds** shows only refund-fee policy | Not verified. No migration inserts these tables; rows may be created some other way | D8 (fee rates and plan prices) |
| Reconciliation dry run | One full cycle of statement import and matching per live provider account, with zero unexplained lines | Finance | Admin console **Reconciliation**: import a real statement; every line matched or explained. Panels `ReconciliationExceptionsOpen` and `ReconciliationBalanceDifference` quiet. [Runbook](../ops/runbooks/reconciliation-exceptions.md) | Not started. The import and matching are built and tested on fakes only | D1 and D2: a real provider statement |

## Gates in doc 06 §4 that plan 9.5 does not list

Doc 06 has 15 gates. These are not in the plan's list, so nobody is tracking them. Decide whether the pilot needs them.

| Doc 06 gate | Owner | Status |
| --- | --- | --- |
| 1 Legal presence and licences (payments structure confirmed) | Legal | Waiting on D3 |
| 4 Fiscal scheme certified | Finance and engineering | Not started. D7 asks whether pilot sellers need e-invoicing |
| 6 Routes with failover, a second account for the top method | Payments engineering | Not started. The plan accepts a single provider for the pilot (risks table) |
| 13 Data protection: registration, residency decision, request deadlines | Legal and engineering | Waiting on D6 |
| 15 Go-live: `ref.markets.status = 'LIVE'`, `launched_at`, flags flipped | Executive sponsor | At the end of the pilot ([pilot-exit.md](pilot-exit.md)) |

## Manual launch checks that live elsewhere

| Check | Owner | Steps | Status |
| --- | --- | --- | --- |
| Client address at the edge (SEC-07) | Engineering with hosting | 1. The proxy or load balancer must overwrite `X-Forwarded-For`, not append. 2. The API trusts only that proxy (switch `server.forward-headers-strategy` to `native`, with trusted proxy addresses). 3. Send a request with a made-up `X-Forwarded-For`; confirm the rate limit still counts the real address. Details: [asvs-l2-review.md](../security/asvs-l2-review.md) SEC-07, [load-test-report.md](../ops/load-test-report.md) F3 | Open. Needs hosting (D5, D6). Not in any view |
| Metrics endpoint | Engineering | Set `METRICS_TOKEN`; `GET /actuator/prometheus` answers only with the bearer token (404 if unset). The edge must not route `/actuator/*` to the internet. Test both from outside | Not verified on a deployment. Needs D5, D6 |
| Backup and restore drill | Engineering | Run `ops/backup/drill.sh` against a production backup, with WAL archiving and point-in-time recovery. [Runbook](../ops/runbooks/backup-restore.md). Targets in the runbook: RPO at most 5 minutes, RTO at most 1 hour | Script run once locally (PASS). Production drill not done. Needs D6 |
| Paging path | Ops | Send a test Sev-1 page and confirm the contact sheet ([on-call.md](../ops/on-call.md), "Testing it"). Needed before each launch gate | Not done. No paging tool chosen; receivers in `alertmanager.yml` are placeholders |
| Store accounts and identifiers (D11) | Ops | Apple and Google developer accounts, Expo organisation and `EXPO_TOKEN`, bundle identifiers and package names (not set; permanent once uploaded), store names in both languages, privacy policy URL, reviewer sign-in method. Checklist: [release.md](../release.md) | Waiting on D11 |
| Sign-in providers (D12) | Ops | Google client ids and Apple Services ID, only if the first release has those buttons (no client has a provider button yet, SEC-10) | Waiting on D12 |
| Sign-in code limits (SEC-14) | Owner | Confirm the caps (`beavent.auth.otp.*`: 5 per phone per hour, 30 per address per hour, 10 per phone per day, 100 per address per day, 100 per foreign prefix per day, 5,000 in total per day). The plan calls them conservative guesses | Owner to confirm |
| Script policy enforcement (SEC-12) | Engineering | The web app sends the policy as report-only. Review reports, then enforce | Open, follow-up |
| Pen test | Owner | Plan 9.2 asks for one. The ASVS review was a code review only; nothing was run against any environment | Not started |
| Real-device and real-provider checks | Engineering | Door scanning on real phones and real provider behaviour were never verified (ASVS review section 4) | Not verified |

## Go / no-go list (one page)

Go means every line is ticked or has a written, signed exception. Sign: owner, finance, counsel, ops, engineering lead.

**Money and law**
- [ ] D3: counsel confirmed the money model in writing (ArifPay mode holds customer money). Date: ____
- [ ] D1, D2: provider account, keys and written terms in hand
- [ ] Provider capabilities `LIVE` with `verified_at` after a real low-value payment, refund and payout
- [ ] Terms published in Amharic and English
- [ ] D7: tax rates verified, `is_verified = true`
- [ ] D8: fee rules and plan prices entered; risk defaults entered
- [ ] Reconciliation dry run finished with zero unexplained lines

**Contact and language**
- [ ] D4: real SMS sender approved; a real code reached a real phone
- [ ] Support contacts filled for `ET`; support staff have roles
- [ ] Holidays present for the year ahead
- [ ] Native-speaker translation review signed

**Platform**
- [ ] D5, D6: hosting chosen for staging and production
- [ ] SEC-07 edge rule done and tried
- [ ] `METRICS_TOKEN` set; `/actuator/*` not reachable from the internet
- [ ] Backup drill done on a production backup
- [ ] Paging tool chosen; test page received; rota and contact sheet filled
- [ ] `PAYMENT_REQUIRE_SELLER_READINESS` is `true` (the default; only `application-local.properties` turns it off)
- [ ] Step-up codes arrive by real SMS (depends on D4)

**Release**
- [ ] D11: store accounts, identifiers, privacy policy URL
- [ ] Pilot partner list and bank accounts (D10)
- [ ] First-month alert review booked (thresholds are for pilot volumes)

**No-go if any of these is true:** no real SMS; D3 not confirmed; provider capabilities not `LIVE`; tax rates unverified; `X-Forwarded-For` rule not tried; no one on call.
