# Refund failed or reversed by the provider

**Alerts:** `RefundFailed` (Sev-2), `RefundWaitingOverADay` (Sev-3), `RefundWaitingOverThreeDays` (Sev-2), `CancellationRefundsSlow` (Sev-2)
**Dashboard:** Money (`beavent-money`)

## Symptoms

- Panel "Refunds not yet paid" shows a refund with status `FAILED`, or a refund that has waited more than a day.
- In the admin console, page **Refunds**, queue **To pay** holds a refund that the provider could not make.
- After a reconciliation, a statement line of type `REVERSAL` or `CHARGEBACK` sits among the exceptions (see [reconciliation-exceptions](reconciliation-exceptions.md)).

## Impact

A customer was promised money and has not got it. In Chapa mode a failed refund also leaves the seller's receivable and the float untouched until it is settled, so the numbers on **Money owed to Beavent** do not move yet.

## First checks

1. Admin console, **Refunds**, queue **To pay**. Each row shows who to pay, how they paid, the amount and the reason. A `FAILED` refund shows the provider's message ("The provider could not refund it" or the error).
2. If many refunds failed at once, it is the provider (see [payment-provider-outage](payment-provider-outage.md)) or the float is empty ([refund-float-low](refund-float-low.md)).
3. If one refund failed, read the message. Typical causes: the customer's account is closed, the payment is too old to refund through the API, the amount is above what the provider holds.

## Mitigation

A refund that failed is **paid by hand by finance**, the same way ArifPay refunds always are.

1. Send the money to the customer's phone number (mobile money) or account, outside the system.
2. In the admin console, **Refunds**, open the refund and record the payment reference ("Mark as paid"; needs a fresh code). The system posts the ledger entry that closes the refund.
3. Never mark a refund paid before the money has left. A refund that is `PROCESSING` through the provider's API cannot be paid by hand (the console refuses it), so it cannot be paid twice.
4. If a refund looks wrong (a customer who should not get it), do not pay it and do not leave it: ask the finance lead. Refunds follow from the terms the customer saw, so they are not turned down on the console's say-so alone.

### Waiting refunds

A refund waits when: finance has not approved it (queue **To approve**), has not paid it (**To pay**), or the provider has not answered (**Being paid by the provider**). Work the oldest first. For the refunds of a cancelled event see also [refund-float-low](refund-float-low.md#pre-funding): they may be waiting for the organizer's advance.

## Escalate

- Over three days old (Sev-2): finance lead.
- A customer who has written to support or posted publicly: product owner.

## Afterwards

- Record the refund id, the reason it failed, who paid it and the reference.
- If it failed because of the provider, add the cause to the incident log of the outage.
- At the next reconciliation the provider's statement should show the refund (or our manual payment shows as paid outside the provider: say so in the resolution note).
