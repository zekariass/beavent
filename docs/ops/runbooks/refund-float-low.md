# Refund float low or empty, and pre-funding

**Alerts:** `RefundFloatLow` (Sev-2), `RefundFloatExhausted` (Sev-1), `RefundFloatNotChecked` (Sev-3), `CancellationAwaitingPrefund` (Sev-3), `CancellationAwaitingPrefundTooLong` (Sev-2), `ReceivablesNotMoving` (Sev-3)
**Dashboard:** Money (`beavent-money`)

The **refund float** is the money Beavent can still pay out in refunds from its own balance at the provider: what the ledger says is held there, less the refunds already promised. It exists only in **Chapa mode** (`PROVIDER_SPLIT`), where Chapa has already paid the seller and refunds come out of Beavent's balance. In ArifPay mode refunds are paid by hand from Beavent's collected money and the float panels are empty.

## Symptoms

- `RefundFloatLow`: the float is below its minimum (`RECOVERY_FLOAT_MINIMUM_MINOR`).
- `RefundFloatExhausted`: the float is zero or below. Refunds that need it cannot be paid.
- The admin console, page **Money owed to Beavent**, section "Refund float", shows the provider with the red line "The float is below its minimum".

## Impact

Refunds through the provider fail or wait. Customers of cancelled events and customers who cancel inside the free window wait for money.

## First checks

1. Admin console, **Money owed to Beavent**, "Refund float": what the books say is held, what is promised, what is available, the minimum.
2. Is it real? Compare "held" with the real balance in the provider's merchant dashboard. If the provider shows more than the ledger, a settlement or a top-up has not been recorded; tell finance.
3. Panel "Refunds not yet paid": how much is waiting in refunds. That is what the float must cover.
4. Panel "Last worked out": the float is recomputed every 5 minutes by the payout worker. If it is old, see [background-jobs-stuck](background-jobs-stuck.md).

## Mitigation

- **Put money into the provider's balance** (finance does this, outside the system): top up the Chapa balance by bank transfer or the provider's own top-up. The float recovers on the next 5-minute check, once the ledger shows the money (statement import and reconciliation, [reconciliation-exceptions](reconciliation-exceptions.md)).
- **Do not edit the ledger or the `refund_float` table by hand.**
- If the float is exhausted and a large refund batch is coming (an event was cancelled), warn the finance lead before the sweep starts the refunds.

## Exhausted

Sev-1 when it is zero: finance lead is called at once, because customers are waiting. The refunds that cannot start stay `APPROVED` and start by themselves after the top-up. Nobody needs to re-run anything.

## Pre-funding

When an organizer cancels an event or a date, every ticket holder is refunded. In Chapa mode the seller has been paid already, so Beavent would be fronting the organizer's money. The system works out what the organizer owes (`shortfall`). If Beavent would have to front more than the rules allow, the cancellation waits in the state **`AWAITING_PREFUND`**: the organizer must pay the shortfall in advance, and the refunds start once that is recorded.

1. Panel "Cancellations with refunds not finished", state `AWAITING_PREFUND`: how many and how much is missing ("Shortfall the organizer still has to pay").
2. The organizer sees the same amount on their event page ("pay in advance").
3. Contact the organizer (the owner's name and phone are on the **Organizations** page, under the organization). Agree how they pay (bank transfer to Beavent's account).
4. When the money has arrived, finance records it on the admin page **Record a pre-funding** (find the organization, confirm with a fresh code, enter the amount and the reference of the transfer, "Record the pre-funding"). It needs the permission to approve refunds, and repeating the same reference records nothing more. The same call is `POST /v1/admin/orgs/{orgId}/prefunds` (amount, currency, bank reference) for an engineer. What the organizer already owes Beavent is paid back first, then fees, and the rest pays the refunds.
5. Within 30 seconds the sweep starts the refunds (state moves to `REFUNDING`, then done). Check the panel again.

If the organizer cannot or will not pay: finance lead and product owner decide whether Beavent fronts the money (it becomes a seller receivable, [below](#what-sellers-owe)) or the customers wait. Do not decide alone.

## What sellers owe

Panel "Owed, by time since the balance last moved" and the console page **Money owed to Beavent** list sellers that owe Beavent for refunds it paid (`SELLER_RECEIVABLE`) and for platform fees on sales paid at the venue. Payments carry part of the debt back automatically (the recovery cap). A debt that has not moved for 90 days (`ReceivablesNotMoving`) needs a decision by finance: invoice the seller, record a transfer on that page ("record a transfer", fresh code), or change their terms.

## Escalate

- Float exhausted: finance lead immediately.
- Pre-funding over two days: finance lead and the product owner.

## Afterwards

Record the float before and after, the amount topped up, who did it, the bank reference. If it fell because of one big cancellation, add the event and the number of ticket holders to the notes for the exposure rules review.
