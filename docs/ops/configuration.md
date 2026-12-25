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
| `beavent.events.waitlist-sweep-interval-ms` | 15000 | relaxed binding | Event waitlist: offers that ran out, new offers, "remind me" messages |
| `beavent.comms.dispatch-interval-ms` | 5000 | relaxed binding | Delivery of due notifications |
| `beavent.outbox.relay.enabled`, `interval-ms` | true, 500 | `OUTBOX_RELAY_ENABLED`, relaxed binding | Outbox relay |

## Booking times (`platform/Timings.java`)

| Property | Default | Variable | Meaning |
|---|---|---|---|
| `beavent.scheduling.hold-time` | 10m | relaxed binding | How long a chosen time is held while the customer books it |
| `beavent.scheduling.waitlist-offer-time` | 15m | relaxed binding | How long a time offered from the waitlist is held for the person |
| `beavent.scheduling.event-waitlist-offer-time` | 30m | relaxed binding | How long tickets offered from an event's waitlist are held for the person |
| `beavent.scheduling.gift-card-payment-window` | 30m | relaxed binding | How long an unpaid gift card order waits for its payment |
| `beavent.scheduling.review-request-delay` | 2h | relaxed binding | How long after a completed visit the customer is asked for a review |
| `beavent.scheduling.first-reminder`, `second-reminder` | 24h, 2h | relaxed binding | When the two visit reminders go, before the visit (the notifications keep the names `APPOINTMENT_REMINDER_24H` and `_2H`) |

## Rate limits (`platform/Limits.java`)

Each limit counts in a fixed window, which is part of its name; over the limit the API answers 429 with `Retry-After`. Only the counts are settings, not the windows. Keys are per person (`user`), per client address (`ip`), per business (`org`) or per platform staff member (`staff`).

| Property | Default | Meaning |
|---|---|---|
| `beavent.limits.accounts.organizations-per-user-per-day` | 5 | Businesses one person may open per day |
| `beavent.limits.accounts.claim-codes-per-user-per-hour` | 10 | Codes asked to take guest ticket orders into an account, per person |
| `beavent.limits.accounts.oauth-nonces-per-ip-per-hour` | 60 | Sign in with Google or Apple: nonces per address |
| `beavent.limits.admin.user-lookups-per-staff-per-10-minutes` | 60 | Admin console: looking people up |
| `beavent.limits.admin.account-actions-per-staff-per-hour` | 20 | Admin console: sign out, suspend, restore an account |
| `beavent.limits.admin.staff-changes-per-staff-per-hour` | 30 | Admin console: changes to platform staff |
| `beavent.limits.pages.event-per-ip-per-minute` | 240 | Public event pages |
| `beavent.limits.pages.venue-per-ip-per-minute` | 240 | Public venue pages |
| `beavent.limits.pages.brand-per-ip-per-minute` | 240 | Public brand pages |
| `beavent.limits.pages.embed-per-ip-per-minute` | 600 | The booking widget on a business's own site |
| `beavent.limits.pages.availability-per-ip-per-minute` | 120 | Free times of a location |
| `beavent.limits.pages.searches-per-ip-per-minute`, `suggestions-per-ip-per-minute` | 120, 300 | Search and the map; suggestions while typing |
| `beavent.limits.pages.calendar-per-ip-per-minute` | 60 | "Add to calendar" files |
| `beavent.limits.reviews.reads-per-ip-per-minute` | 240 | Reading reviews of businesses and events |
| `beavent.limits.reviews.reports-per-user-per-hour` | 30 | Reporting a review |
| `beavent.limits.events.access-codes-per-ip-per-10-minutes` | 30 | Trying access codes of hidden tickets, per address |
| `beavent.limits.events.access-codes-per-event-per-hour` | 600 | Trying access codes, per event |
| `beavent.limits.events.quotes-per-ip-per-minute` | 120 | Ticket price quotes |
| `beavent.limits.events.orders-per-user-per-hour` | 30 | Ticket orders per person |
| `beavent.limits.events.waitlist-joins-per-user-per-hour` | 30 | Joining event waitlists, per person |
| `beavent.limits.events.sale-reminders-per-user-per-hour` | 30 | "Remind me when sales open", per person |
| `beavent.limits.events.guest-orders-per-phone-per-hour` | 10 | Guest ticket orders per phone number (per address: `beavent.events.guest-orders-per-ip-per-hour`, default 20) |
| `beavent.limits.events.guest-order-keys-per-ip-per-minute` | 120 | Opening a guest order with its key |
| `beavent.limits.events.claims-per-user-per-hour` | 10 | Moving a guest order into an account |
| `beavent.limits.events.tickets-online-per-user-per-minute` | 30 | Fetching a ticket's live code |
| `beavent.limits.events.serial-lookups-per-ip-per-minute` | 30 | Looking a ticket up by its printed code |
| `beavent.limits.events.postponement-refunds-per-user-per-hour` | 20 | Asking for a refund of a postponed event |
| `beavent.limits.events.door-searches-per-user-per-minute` | 60 | Door staff searching the guest list |
| `beavent.limits.transfers.offers-per-sender-per-hour` | 10 | Sending tickets to someone |
| `beavent.limits.transfers.offers-to-one-address-per-day` | 5 | Tickets sent to one phone number or email per day |
| `beavent.limits.transfers.cancels-per-sender-per-hour` | 30 | Taking a sent ticket back |
| `beavent.limits.transfers.views-per-user-per-10-minutes` | 120 | Opening a ticket offer |
| `beavent.limits.transfers.answers-per-user-per-10-minutes` | 30 | Accepting or declining a ticket offer |
| `beavent.limits.marketing.segment-previews-per-user-per-minute` | 60 | Counting who a campaign would reach |
| `beavent.limits.marketing.test-sends-per-user-per-day` | 10 | Test messages of a campaign |
| `beavent.limits.marketing.link-opens-per-ip-per-minute` | 120 | Links in marketing messages |
| `beavent.limits.marketing.stops-per-ip-per-minute` | 60 | "Stop these messages" links |
| `beavent.limits.uploads.per-org-per-hour`, `per-user-per-hour` | 300, 30 | File uploads by a business; by a person (their picture) |

Other limits stay with their module: sign-in codes, phone and email changes (`beavent.auth.*`, above), slot holds (`beavent.booking.holds-per-ip-per-hour`), guest orders per address (`beavent.events.guest-orders-per-ip-per-hour`), door pairing (below) and team invitations (below).

## Calendar links (`platform/CalendarLinks.java`)

| Property | Default | Variable | Meaning |
|---|---|---|---|
| `beavent.calendar.link-life` | 7d | relaxed binding | How long an "add to calendar" link of an appointment or a ticket works. The link is signed with a key derived from `beavent.secrets.key`; the apps get a fresh one with every appointment or ticket answer |

## Team and organizer pages

| Property | Default | Variable | Meaning |
|---|---|---|---|
| `beavent.tenancy.invitation-ttl` | 7d | relaxed binding | How long a team invitation stays open |
| `beavent.tenancy.invitations-per-org-per-day` | 50 | relaxed binding | Invitations one business may send per day |
| `beavent.tenancy.invitation-lookups-per-ip-per-hour` | 60 | relaxed binding | Opening invitation links from one address |
| `beavent.tenancy.invitation-answers-per-user-per-hour` | 30 | relaxed binding | Accepting or declining invitations, per person |
| `beavent.events.organizer-rating-min-reviews` | 3 | relaxed binding | Published event reviews an organizer needs before the public event page shows their average rating |

## Email and push (`platform/messaging`, `comms/internal`)

Provider credentials are secrets and belong to the deployment; they are listed here so nothing is missed. Email goes through ZeptoMail (transactional only), push through the Expo push service.

| Property | Default | Variable | Meaning |
|---|---|---|---|
| `beavent.email.provider` | `log` | `EMAIL_PROVIDER` | `log` (local; writes to the log) or `zeptomail`. The API refuses to start with `zeptomail` and no token or sender |
| `beavent.email.marketing-provider` | `disabled` (`log` in the `local` profile) | `EMAIL_MARKETING_PROVIDER` | Campaign email. `zeptomail` is refused on purpose: ZeptoMail is for transactional mail, and marketing mail on it risks the account. Use a separate marketing service when one is chosen |
| `beavent.email.from-address` | empty | `EMAIL_FROM_ADDRESS` | Sender; its domain must be verified in ZeptoMail |
| `beavent.email.from-name` | Beavent | `EMAIL_FROM_NAME` | Sender name |
| `beavent.email.reply-to` | empty | `EMAIL_REPLY_TO` | Optional reply address |
| `beavent.email.zeptomail.api-url` | `https://api.zeptomail.com/v1.1/email` | `ZEPTOMAIL_API_URL` | Region host of the ZeptoMail account (must be https) |
| `beavent.email.zeptomail.token` | empty | `ZEPTOMAIL_TOKEN` | Send Mail token of the ZeptoMail agent (secret; sent as `Zoho-enczapikey <token>`) |
| `beavent.email.zeptomail.webhook-secret` | empty (the hook answers 404) | `ZEPTOMAIL_WEBHOOK_SECRET` | "Authentication Key" of the ZeptoMail webhook; verifies the `producer-signature` header of bounce and complaint notices |
| `beavent.email.zeptomail.timeout` | 15s | relaxed binding | Per request |
| `beavent.email.zeptomail.webhook-tolerance` | 24h | relaxed binding | How old a webhook timestamp may be |
| `beavent.push.provider` | `expo` | `PUSH_PROVIDER` | `expo` or `log` |
| `beavent.push.expo-access-token` | empty | `EXPO_PUSH_ACCESS_TOKEN` | Only when "enhanced push security" is on in the Expo project (secret) |
| `beavent.push.expo-url`, `expo-receipts-url` | Expo's `send` and `getReceipts` URLs | relaxed binding | For tests and proxies |
| `beavent.push.max-attempts` | 4 | relaxed binding | Tries per request on 429 or 5xx, with growing waits and jitter (`Retry-After` is honoured up to 30 s) |
| `beavent.push.retry-base-delay` | 500ms | relaxed binding | First wait |
| `beavent.push.receipt-delay` | 15m | relaxed binding | When the receipt of a sent push is first asked for (Expo has them about 15 minutes later, and keeps them 24 hours) |
| `beavent.push.receipts-interval-ms` | 60000 | relaxed binding | How often due receipts are collected |

Apps, at build time: `EAS_PROJECT_ID` (one Expo project per app; read by `app.config.js` into `extra.eas.projectId`, or set by `eas init` in `app.json`). Without it the app says push is not available.

What a failure looks like: an address ZeptoMail refuses is recorded as `BOUNCED` and is not tried again; hard bounces and complaints reported by the webhook go to `comms.suppressions`; a push the phone no longer accepts clears its token; the metric `beavent.push.receipt.errors{error}` counts receipt errors. Runbook: [sms-provider-failure](runbooks/sms-provider-failure.md#email-and-push).

## Door

| Property | Default | Variable | Meaning |
|---|---|---|---|
| `beavent.events.device-pair-attempts-per-ip-per-10-minutes` | 20 | relaxed binding | Pairing attempts from one address |
| `beavent.events.device-pairing-retry-window` | 10m | relaxed binding | How long a phone whose pairing answer was lost may pair again with the same code (same installation only) |

The door alerts use fixed thresholds in `ops/prometheus/rules/door.yml`, which are rules, not application settings. The manifest signing seed is a secret (`beavent.events.manifest-signing-seed`).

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
