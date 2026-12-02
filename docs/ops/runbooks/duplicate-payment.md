# Duplicate payment, or a payment that did not match

**Alerts:** `DuplicatePaymentReceived` (Sev-3), `PaymentNeedsReview` (Sev-2)
**Dashboard:** Payments (`beavent-payments`)

## Symptoms

- `DuplicatePaymentReceived`: a customer approved a second payment prompt for something they had already paid. Panel "Duplicate payments (last hour)".
- `PaymentNeedsReview`: panel "Payments needing a person" is above zero.

## Impact

- Duplicate: the customer has paid twice. The second payment is recorded as a duplicate (`SUCCEEDED_DUPLICATE`) and a refund for the full amount is queued as **requested**, not paid. The customer is out of pocket until finance pays it.
- Did not match: the provider said "paid", but the amount, currency or our reference differed from what we asked for. The system never acts on such an answer. The customer may have paid and not been confirmed.

## First checks (duplicate)

1. Admin console, **Refunds**, queue **To approve**. The duplicate shows with the reason "Duplicate payment".
2. Check that it really is a duplicate: same customer, same order, two payments on the provider's side. The provider's merchant dashboard lists both.

## Mitigation (duplicate)

1. Open the refund and press "Approve the refund" (needs a fresh code). It moves to **To pay**.
2. Pay the customer back by hand (their phone number or account is on the row) and record the reference with "Mark as paid". See [refund-reversed](refund-reversed.md#mitigation).
3. Tell the customer by phone or SMS that the second payment is on its way back.

## A payment that did not match

1. Find the attempt. SQL (read-only, by an engineer with database access):
   `SELECT id, status, amount_minor, currency_code, failure_code, failure_message, provider_reference, initiated_at FROM payments.payment_attempts WHERE status = 'UNKNOWN' ORDER BY initiated_at;`
   The `failure_message` says `AMOUNT_MISMATCH:...` or `REFERENCE_MISMATCH:...`.
2. Look at the payment in the provider's merchant dashboard by `provider_reference`.
3. If the provider took a different amount than we asked: the customer paid the wrong amount. Finance decides whether to refund it or ask the customer for the difference. The system will not confirm the order by itself.
4. If the reference is wrong: this may be a mix-up at the provider or a forged answer. Treat it as a security matter: tell the engineering lead before doing anything else.
5. After the decision, record it: at the next reconciliation the statement line for this payment is an exception (`AMOUNT_MISMATCH`); close it with a note ([reconciliation-exceptions](reconciliation-exceptions.md)).

## Escalate

- Reference mismatch, or more than one mismatch in a day: engineering lead (possible fraud or a provider fault).
- A refund of more than the usual approval limit: finance lead.

## Afterwards

Record the attempt id, the order, the amounts on both sides, who decided and what was paid back. If duplicates repeat, look at the checkout screen: the customer may be given a second prompt while the first is still open.
