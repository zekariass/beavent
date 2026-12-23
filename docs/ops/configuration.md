# Tunable settings

Owner decision, 9 Dec 2026: everything tunable is configuration (`services/backend/src/main/resources/application.properties`), never a constant in code, and the recommended value is the default. Change a value in the properties file or by environment variable. Two ways to name the variable:

- Where `application.properties` maps the property to a variable (`${NAME:default}`), use that variable (column "Variable").
- Every other property follows Spring's relaxed binding: upper case, dots and dashes become underscores, so `beavent.auth.otp.total-per-day` is `BEAVENT_AUTH_OTP_TOTAL_PER_DAY`.

Read from the code on 8 Dec 2026 (`application.properties` and the `@ConfigurationProperties` classes). Secrets, provider credentials, hosts and URLs are left out: they belong to the deployment, not to tuning. Durations are ISO-8601 (`PT5M`) or Spring style (`30s`).

## Sign-in codes (SEC-14, `identity/internal/IdentityProperties.java`)

| Property | Default | Variable | Meaning |
|---|---|---|---|
| `beavent.auth.otp.per-phone-per-hour` | 5 | `BEAVENT_AUTH_OTP_PER_PHONE_PER_HOUR` | Codes to one number or address per hour |
| `beavent.auth.otp.per-ip-per-hour` | 30 | `BEAVENT_AUTH_OTP_PER_IP_PER_HOUR` | Codes asked from one client address per hour |
| `beavent.auth.otp.per-phone-per-day` | 10 | `BEAVENT_AUTH_OTP_PER_PHONE_PER_DAY` | Codes to one number or address per day |
| `beavent.auth.otp.per-ip-per-day` | 100 | `BEAVENT_AUTH_OTP_PER_IP_PER_DAY` | Codes asked from one client address per day |
| `beavent.auth.otp.home-prefix` | +251 | `BEAVENT_AUTH_OTP_HOME_PREFIX` | Numbers with this prefix are home numbers; others count per foreign prefix |
| `beavent.auth.otp.per-foreign-prefix-per-day` | 100 | `BEAVENT_AUTH_OTP_PER_FOREIGN_PREFIX_PER_DAY` | Codes per day to one foreign country prefix |
| `beavent.auth.otp.total-per-day` | 5000 | `BEAVENT_AUTH_OTP_TOTAL_PER_DAY` | All codes of every channel per day; also the base of the `SignInCodeVolumeHigh` alert (70% of it) |
| `beavent.auth.revocation.live-for`, `local-for`, `redis-retry-after`, `read-grace` | 15s, 5s, 5s, 60s | relaxed binding | How long a session's "live" answer is trusted (SEC-11) |
| `beavent.auth.phone-change.*` | code 10m, hold 24h, 5 and 10 requests per person per hour and day, 20 per address per hour, 10 and 30 confirms per person and address per hour | relaxed binding | Changing the number that signs a person in |

The effective ceilings are published as the gauge `beavent_otp_ceiling{limit}` so alerts follow them (runbook: [sms-provider-failure](runbooks/sms-provider-failure.md#sign-in-code-volume)).

## Refunds, recovery and the events cap

| Property | Default | Variable | Meaning |
|---|---|---|---|
| `beavent.refunds.step-up-threshold-minor` | 500000 (Br 5,000) | `REFUND_STEP_UP_THRESHOLD_MINOR` | A refund above this needs a fresh code; other currencies always do |
| `beavent.recovery.default-exposure-cap-minor` | 5000000 | `RECOVERY_DEFAULT_EXPOSURE_CAP_MINOR` | Most a seller may owe for refunds the platform funds |
| `beavent.recovery.float-minimum-minor` | 0 | `RECOVERY_FLOAT_MINIMUM_MINOR` | Minimum of the refund float |
| `beavent.events.pre-event-sales-cap-minor` | the exposure cap above | `EVENTS_PRE_EVENT_SALES_CAP_MINOR` | Most ticket sales an organizer may have before the first event took place |
| `beavent.payouts.*` | delay 3 days, approval above 5000000, recent account 7 days, weekday 1, zone Africa/Addis_Ababa, batch 50 | relaxed binding | When a seller's money is released and paid out |
| `beavent.markets.require-readiness-for-live` | true | `MARKETS_REQUIRE_READINESS_FOR_LIVE` | A market goes LIVE only when every activation gate is met |

## Event vendors (docs/11, `vendors/internal/VendorProperties.java`)

| Property | Default | Variable | Meaning |
|---|---|---|---|
| `beavent.vendors.max-vendors-per-request` | 5 | relaxed binding | How many vendors one quote request may go to |
| `beavent.vendors.payment-window` | 30m | relaxed binding | How long an accepted quote holds the vendor's day while the deposit is paid |
| `beavent.vendors.min-deposit-percent` | 10 | relaxed binding | The smallest deposit a quote may ask for (it always covers Beavent's fee) |
| `beavent.vendors.reply-within` | 24h | relaxed binding | When a vendor is expected to answer a new request ("reply by" in the inbox) |
| `beavent.vendors.quote-validity` | 7d | relaxed binding | How long a quote can be accepted when the vendor does not say (never past the event day) |
| `beavent.vendors.worker-interval-ms` | 60000 | relaxed binding | How often unpaid holds are released, ended bookings completed and stale quotes closed |

The vendor fee itself is a fee rule (`billing.fee_rules`, code `VENDOR_COMMISSION`; Ethiopia 5 % + VAT, seller-paid).

## Payments and webhooks (`PaymentsProperties.java`)

| Property | Default | Variable | Meaning |
|---|---|---|---|
| `beavent.payments.provider` | ARIFPAY | `PAYMENT_PROVIDER` | Active provider |
| `beavent.payments.environment` | SANDBOX | `PAYMENT_ENVIRONMENT` | SANDBOX or LIVE |
| `beavent.payments.require-seller-readiness` | true | `PAYMENT_REQUIRE_SELLER_READINESS` | Online payments only for verified sellers |
| `beavent.payments.worker.batch-size`, `parallelism`, `lease` | 50, 4, 2m | `PAYMENT_WORKER_BATCH_SIZE`, `PAYMENT_WORKER_PARALLELISM`, `PAYMENT_WORKER_LEASE` | Notification worker |
| `beavent.payments.worker-interval-ms` | 1000 | `PAYMENT_WORKER_INTERVAL_MS` | Idle heartbeat |
| `beavent.payments.hooks.per-address-per-minute`, `global-per-minute`, `max-waiting` | 12000, 30000, 10000 | `HOOKS_PER_ADDRESS_PER_MINUTE`, `HOOKS_GLOBAL_PER_MINUTE`, `HOOKS_MAX_WAITING` | Provider notification limits and backlog cap |
| `beavent.payments.balance-link-ttl`, `connect-timeout`, `read-timeout` | 7d, 5s, 20s | relaxed binding | Balance link life and provider call timeouts |

## Marketing limits

| Property | Default | Variable | Meaning |
|---|---|---|---|
| `beavent.marketing.max-messages-per-campaign` | 1000 | `MARKETING_MAX_PER_CAMPAIGN` | Most messages in one campaign |
| `beavent.marketing.max-messages-per-day` | 2000 | `MARKETING_MAX_PER_DAY` | Most marketing messages per business per day |
| `beavent.marketing.cost.currency`, `sms-minor`, `email-minor`, `push-minor` | ETB, 50, 5, 0 | `MARKETING_COST_CURRENCY`, `MARKETING_COST_SMS_MINOR`, `MARKETING_COST_EMAIL_MINOR`, `MARKETING_COST_PUSH_MINOR` | Cost estimate per message |
| `beavent.marketing.automation-interval-ms` | 900000 | `MARKETING_AUTOMATION_INTERVAL_MS` | How often automations run |

## Booking, scheduling and messaging loops

| Property | Default | Variable | Meaning |
|---|---|---|---|
| `beavent.booking.holds-per-ip-per-hour` | 30 | relaxed binding | Slot holds per address and hour |
| `beavent.scheduling.sweep-interval-ms` | 30000 | relaxed binding | Expired holds and unanswered requests |
| `beavent.comms.dispatch-interval-ms` | 5000 | relaxed binding | Delivery of due notifications |
| `beavent.outbox.relay.enabled`, `interval-ms` | true, 500 | `OUTBOX_RELAY_ENABLED`, relaxed binding | Outbox relay |

## Door

There are no door-specific properties today (the door alerts use fixed thresholds in `ops/prometheus/rules/door.yml`, which are rules, not application settings). The manifest signing seed is a secret (`beavent.events.manifest-signing-seed`).

## Metrics and observability

| Property | Default | Variable | Meaning |
|---|---|---|---|
| `beavent.ops.metrics-token` | empty (endpoint answers 404) | `METRICS_TOKEN` | Scrape token for `/actuator/prometheus` |
| `management.tracing.sampling.probability` | 0.1 | `TRACING_SAMPLING` | Share of requests traced |
| `management.otlp.metrics.export.enabled`, `management.tracing.export.otlp.enabled` | false | `OTLP_METRICS_ENABLED`, `OTLP_TRACING_ENABLED` | OTLP export |

## Support (`admin/internal/SupportProperties.java`)

Defaults are the recommended values of [the support playbook](../pilot/support-playbook.md). The effective values are readable by staff at `GET /v1/admin/support-settings`. Hours are `HH:mm-HH:mm` local times in `beavent.support.timezone`.

| Property | Default | Variable (relaxed binding) | Meaning |
|---|---|---|---|
| `beavent.support.contact` | empty | `BEAVENT_SUPPORT_CONTACT` | Contact named in security notices to people |
| `beavent.support.hours.event-day` | 08:00-20:00 | `BEAVENT_SUPPORT_HOURS_EVENT_DAY` | Hours while an event is on sale or running |
| `beavent.support.hours.normal` | 08:00-18:00 | `BEAVENT_SUPPORT_HOURS_NORMAL` | Other days; also the readiness gate's fallback when a market has no `hours` of its own |
| `beavent.support.days.normal` | MON-SAT | `BEAVENT_SUPPORT_DAYS_NORMAL` | Days of normal hours |
| `beavent.support.timezone` | Africa/Addis_Ababa | `BEAVENT_SUPPORT_TIMEZONE` | Zone of the hours |
| `beavent.support.first-response.sev1` | PT5M | `BEAVENT_SUPPORT_FIRST_RESPONSE_SEV1` | First response to a Sev-1 |
| `beavent.support.first-response.sev2` | PT30M | `BEAVENT_SUPPORT_FIRST_RESPONSE_SEV2` | Sev-2 |
| `beavent.support.first-response.sev2-event-day` | PT15M | `BEAVENT_SUPPORT_FIRST_RESPONSE_SEV2_EVENT_DAY` | Sev-2 on an event day |
| `beavent.support.first-response.sev3` | PT18H | `BEAVENT_SUPPORT_FIRST_RESPONSE_SEV3` | Sev-3: "by 12:00 the next working day", modelled as 18 hours after the 18:00 close |
| `beavent.support.weekly-review-day` | MONDAY | `BEAVENT_SUPPORT_WEEKLY_REVIEW_DAY` | Weekly review |
| `beavent.support.pilot-pace.businesses-per-week` | 2 | `BEAVENT_SUPPORT_PILOT_PACE_BUSINESSES_PER_WEEK` | Pilot onboarding pace |
| `beavent.support.pilot-pace.organizers-per-week` | 1 | `BEAVENT_SUPPORT_PILOT_PACE_ORGANIZERS_PER_WEEK` | Pilot onboarding pace |
| `beavent.support.pilot-pace.pilot-min-weeks` | 4 | `BEAVENT_SUPPORT_PILOT_PACE_PILOT_MIN_WEEKS` | Least pilot length after the last partner joins |
