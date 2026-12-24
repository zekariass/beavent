# SMS provider failure (and email or push)

**Alerts:** `SmsDeliveriesFailing` (Sev-2), `DeliveryQueueLate` (Sev-2), `EmailOrPushDeliveriesFailing` (Sev-3)
**Dashboard:** Messages (`beavent-messaging`)

**Note.** Until a real SMS provider is chosen (plan D4) the API only writes messages to its log (`beavent.sms.provider=log`). This runbook is for the day the provider is live.

## Symptoms

- Panel "SMS failed (last hour)" is above 30 percent, or "Oldest SMS due" is above 10 minutes.
- Customers say they got no reminder or confirmation. Businesses say customers do not get codes.

## Impact

- Reminders and confirmations are late or missing. No-shows may rise.
- **Sign-in codes** by SMS, Telegram, WhatsApp or voice are sent straight to the provider, not through the delivery queue. A provider failure shows as people unable to sign in and is **not** in these panels (no metric yet). Customers can still sign in with Google or Apple, or with a code sent to their email.
- Customers with the phone app set up get reminders by push instead of text, so they are not affected.

## First checks

1. Dashboard Messages: is it SMS only, or email and push too? All three failing points at us ([api-down](api-down.md), [background-jobs-stuck](background-jobs-stuck.md)); SMS only points at the provider.
2. What error do the deliveries carry? SQL (read-only):
   `SELECT error, count(*) FROM comms.deliveries WHERE channel = 'SMS' AND status IN ('QUEUED','FAILED') AND created_at > now() - interval '2 hours' GROUP BY error ORDER BY 2 DESC;`
   "401" or "unauthorized" is a key; "insufficient balance" is a prepaid account that ran out; a timeout is the provider.
3. The provider's status page, and the balance of the account.
4. Is the dispatcher running? Panel "Runs per minute" on the Jobs dashboard shows the `Dispatcher` line; it runs every 5 seconds.

## How the queue behaves

The dispatcher sends due deliveries in batches of 50, five attempts in all, waiting 1, 4, 9 and 16 minutes between them. After the fifth failure the delivery is `FAILED` and is **not** tried again. So a short outage heals itself; a long one leaves failed messages.

## Mitigation

- **Out of balance:** top up the provider account. Queued deliveries go out at their next attempt.
- **Wrong or expired key:** put the new key in the secret manager and restart the API.
- **Provider down:** if a second SMS provider is configured, switch `SMS_PROVIDER` (deployment change; restart). Otherwise wait. Tell the businesses that reminders are delayed.
- **Reminders for visits that have passed are worth nothing.** Do not resend them.
- **Confirmations that failed** (customers who booked during the outage): list them and have support contact those customers by another way. SQL:
  `SELECT n.template_code, d.created_at, d.destination_masked FROM comms.deliveries d JOIN comms.notifications n ON n.id = d.notification_id WHERE d.channel = 'SMS' AND d.status = 'FAILED' AND d.created_at > now() - interval '1 day' ORDER BY d.created_at;`
  (destinations are masked; support looks the booking up from the business's calendar).

## Queue

`DeliveryQueueLate` for a channel means the oldest due delivery waited over 10 minutes. If the provider is failing, retries are backing off, which is expected. If nothing is failing and the queue still grows, the dispatcher is stuck: [background-jobs-stuck](background-jobs-stuck.md).

## Email and push

**Email (ZeptoMail).** The API refuses to start with `EMAIL_PROVIDER=zeptomail` and no token or sender, so a failure at run time is the account or the provider.
- What the deliveries say: `SELECT error, count(*) FROM comms.deliveries WHERE channel = 'EMAIL' AND status IN ('QUEUED','FAILED','BOUNCED') AND created_at > now() - interval '2 hours' GROUP BY error ORDER BY 2 DESC;`
- 429, 5xx and timeouts are retried like SMS (five attempts). Errors that name the account (invalid or revoked token, unverified sender domain, exhausted credits or daily limit, suspended account) are logged by the API at error level without the token and retried; they do not clear on their own. Fix at ZeptoMail: new Send Mail token into `ZEPTOMAIL_TOKEN` and restart, verify the domain (SPF and DKIM), or buy credits.
- A refused address (`BOUNCED`) is the customer's address, not an outage; it is not retried. Sign-in codes to such an address fail at once with a message to the person. Hard bounces and complaints that ZeptoMail reports through the webhook are in `comms.suppressions` (reason `HARD_BOUNCE` or `COMPLAINT`); further transactional mail to those addresses is blocked. To lift one after the owner of the address fixed it, delete the row (the hash is the sha256 of the lower-cased address).
- The webhook answers 404 when `ZEPTOMAIL_WEBHOOK_SECRET` is empty and 401 for a wrong signature or a timestamp older than 24 hours; check the Authentication Key in the ZeptoMail agent and the clock of the API.
- Email campaigns do not use ZeptoMail (`EMAIL_MARKETING_PROVIDER` is `disabled`), so a ZeptoMail outage never stops them and they never put its reputation at risk.

**Push (Expo).**
- Failures for single phones (token gone) are normal and clear the token. A high share for all of push means the Expo service (their status page) or credentials.
- The API retries 429 and 5xx with growing waits. `MessageRateExceeded` is retried by the dispatcher; other refusals fail the delivery with "push refused: <code>".
- Receipts are collected about 15 minutes after a send. The metric `beavent.push.receipt.errors{error}` counts them: `DeviceNotRegistered` is routine, **`InvalidCredentials` is not** (the APNs key or FCM service-account key of the Expo project is wrong, expired or revoked; upload it again with `eas credentials` for the right app), `MessageTooBig` means a code bug.
- 401 or 403 from Expo: `EXPO_PUSH_ACCESS_TOKEN` is missing or wrong while enhanced security is on.
- Consumer and business apps are separate Expo projects; a mixed send is split by the API by itself, but a token registered from the wrong project is refused by Expo with an error, not delivered.
- Pending receipts: `SELECT status, count(*) FROM comms.push_receipts GROUP BY 1;` many `PENDING` rows older than an hour means the receipts sweep is not running ([background-jobs-stuck](background-jobs-stuck.md)).

## Escalate

Sev-2 for over an hour: engineering lead and product owner (the businesses should be told). The provider's account manager if the failure is on their side.

## Afterwards

Record the start and end time, the error, how many messages were delayed or failed, and what was done for confirmations. If a reminder window was missed, note the businesses that had no-shows that day.

## Sign-in code volume

Alerts `SignInCodeVolumeHigh` and `SignInCodeCeilingReached` (SEC-14). `SignInCodeVolumeHigh` fires when the codes sent in the last 24 hours pass **70% of `beavent.auth.otp.total-per-day`** (default 5,000, so 3,500); it reads the configured ceiling from the gauge `beavent_otp_ceiling{limit="total_day"}` (one series per limit: `destination_hour`, `destination_day`, `ip_hour`, `ip_day`, `foreign_prefix_day`, `total_day`), so it follows a changed ceiling without editing the rule. Every code request counts in `beavent_otp_codes_requested_total` (by channel, and by `origin` home or foreign) and every refusal in `beavent_otp_requests_refused_total` (by `reason`: `destination_hour`, `destination_day`, `ip_hour`, `ip_day`, `foreign_prefix_day`, `total_day`).

1. Look at the refused counter by reason. Many `destination_*` refusals on one number are somebody locking a person out of code sign-in (the person can use email or Google or Apple); many `ip_*` refusals are one address, which behind the edge may be a shared address (SEC-07). `foreign_prefix_day` or `total_day` refusals mean the ceilings stopped a cost run.
2. Check the SMS provider's usage page for the same hours. A spike to numbers outside +251 is the usual SMS-pumping pattern.
3. The ceilings are properties (`beavent.auth.otp.per-phone-per-day`, `per-ip-per-day`, `per-foreign-prefix-per-day`, `total-per-day`, `home-prefix`). Raise one only after the cause is known; never switch the ceilings off to end an alert.
