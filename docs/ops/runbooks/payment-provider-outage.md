# Payment provider outage (ArifPay or Chapa)

**Alerts:** `PaymentProviderCallsFailing` (Sev-1), `PaymentSuccessRateLow` (Sev-2), `PaymentProviderSlow` (Sev-3)
**Dashboard:** Payments (`beavent-payments`)

## Symptoms

- Customers see "online payment is not available" at checkout.
- More than half of the calls to the provider fail (panel "Failed calls").
- Payments end as `FAILED_PLATFORM` (panel "Attempts that ended in the last hour").
- Open payments pile up (panel "Open payments"): we cannot look them up.

## Impact

- No new online payments. Bookings that need a deposit and ticket orders cannot be paid.
- Bookings without a deposit and pay-at-venue still work.
- Customers who already paid may not be confirmed yet. Nothing is lost: when the provider is back, the payment worker finds each payment by our own reference and confirms it. A payment the provider took that we never confirmed is refunded if the time or the tickets are gone.

## First checks (5 minutes)

1. Is it us or them? On the Payments dashboard, "Call time" and "Failed calls" for the provider. If only one provider fails, it is probably them. If every call in the platform fails, see [api-down](api-down.md).
2. The provider's own status page or support channel (Chapa and ArifPay merchant contacts are in the on-call contact sheet).
3. Our logs for the provider call, searched by the word `Creating the collection` and `Looking up attempt`. The message says connection refused, timeout or an error code.
4. Are the keys still valid? A wrong or expired key fails every call at once, immediately. Check that `ARIFPAY_API_KEY` or `CHAPA_SECRET_KEY` was not rotated by the provider.
5. Admin console, page **Provider**: shows the provider and whether it is `LIVE` or suspended.

## Mitigation

- **Wait, if it is the provider.** Do nothing risky. The payment worker keeps looking up open payments every 5 to 60 seconds and confirms them when the provider answers.
- **Stop customers from starting payments that will fail:** admin console, page **Provider**, "Suspend" (needs a fresh code and a reason). New online payments are refused with "not available" instead of a long wait. Payments already started carry on. **Go live** again from the same page when the provider is back (it needs every check on that page to be done).
- **Tell the businesses and customers:** the apps show the same "not available" message. The product owner sends the support note (the support contacts per market are stored in `ref.markets.support_contacts`).
- **Switching provider** (`PAYMENT_PROVIDER` = `ARIFPAY` or `CHAPA`) is a deployment change, not a quick switch. ArifPay mode means Beavent holds the customers' money and pays refunds by hand. Chapa mode splits at source. The two differ legally (plan §1, L2). Only the finance lead and the engineering lead together decide it, and both providers must already have keys configured.
- If the keys were rotated: put the new key in the secret manager and restart the API.

## Escalate

- Sev-1 not mitigated in 30 minutes: engineering lead. In 60 minutes: finance lead and the product owner (customers and businesses must be told).
- Provider unreachable and no word from their support within 30 minutes: engineering lead calls the provider's account manager.

## Afterwards

- Record in the incident log: start and end time, which provider, which calls failed, how many payments ended `FAILED_PLATFORM`, whether anyone was suspended or told.
- Check there are no stuck payments: panel "Payments needing a person" is zero, and the Refunds page, queue **To approve**, has no new "late payment" or "duplicate" items you did not expect.
- Next reconciliation: look at the provider's statement for the outage hours ([reconciliation-exceptions](reconciliation-exceptions.md)).
