# Reconciliation exceptions

**Alerts:** `ReconciliationExceptionsOpen` (Sev-3), `ReconciliationExceptionOld` (Sev-2), `ReconciliationBalanceDifference` (Sev-2), `StatementNotImported` (Sev-3)
**Dashboard:** Money (`beavent-money`)
**Where:** admin console, page **Reconciliation** (needs the finance permission `admin.reconciliation`; explaining an exception is audited)

Finance imports the provider's statement for some days. Each line is matched to our payments, refunds and payouts by the provider's reference, the provider's fees are posted to the ledger, and what does not match waits in "To explain" until a person says why.

## Symptoms

Panel "Exceptions nobody has explained" is above zero, the oldest is more than three days old, or a statement's closing balance differs from the ledger.

## Impact

Money the provider shows and our ledger do not agree on. Unexplained lines are the early warning for lost payments, wrong refunds and fraud. Nothing stops working, but the pilot's reconciliation review (plan 10.2) and the go-live checks need zero open exceptions.

## What each kind means, and what to do

| Kind (as shown) | Meaning | First thing to look at |
|---|---|---|
| The provider has it, we have no such record (`MISSING_INTERNALLY`) | A line for a payment, refund or payout whose reference we do not know. For a payment, the money is posted to the suspense account until explained | Search the reference in the provider's dashboard. Was it a test, a payment from another system on the same merchant account, or one of ours that lost its reference? |
| The amount is not what we asked for (`AMOUNT_MISMATCH`) | The reference matches but the amount differs, or we recorded the payment as failed or expired | Our payment's amount and status (SQL below). If the provider took money for a payment we have as failed, the customer is owed a refund or the order should be confirmed ([duplicate-payment](duplicate-payment.md)) |
| Nothing of ours matches it (`UNMATCHED`) | A line of a kind we cannot place: `REVERSAL`, `CHARGEBACK`, `ADJUSTMENT`, or a payment already on an earlier statement | The line type and the note. A reversal or chargeback is a refund or a dispute at the provider: [refund-reversed](refund-reversed.md) |
| We confirmed this payment; the statement does not show it (`MISSING_ON_STATEMENT`) | A payment we marked paid on the statement's days, with no line | Is the statement complete (all days, right account)? If yes, the provider may not have settled it: ask the provider |
| The closing balance is not what the ledger says (`BALANCE_DIFFERENCE`) | The provider's balance and the ledger's differ after the unexplained lines are counted | Add up the open exceptions. If they explain the difference, fix them first. If not, ask finance lead before accepting |

SQL to look at one payment (read-only):
`SELECT id, status, amount_minor, currency_code, provider_reference, failure_code, completed_at FROM payments.payment_attempts WHERE provider_reference = '<reference>' OR id::text = '<reference>';`

## Triage steps

1. Open **Reconciliation**. Work the list oldest first ("To explain (N)").
2. For each line, decide: **real money problem** (a refund owed, a payment to confirm, a loss) or **harmless** (a known fee, a test).
3. Real money problems are handled where they belong (refund, duplicate, confirm the order), and only then explained here.
4. Press "Explain it", write why it is fine (at least 3 characters; say who decided and what was done) and "Mark as explained". It is kept with your name.
5. Do not explain a line just to clear the list. An unexplained line is better than a wrong explanation.

## Import

`StatementNotImported`: no statement for over 8 days. Finance downloads the provider's statement (CSV with reference, type, amount, date and optionally fee) and imports it under "Upload a statement": choose the provider account, the first and last day, the opening and closing balance if the statement has them, and the file. A period that was already imported for the same account and currency is refused; import the days not yet covered.

## Balance difference

The statement's closing balance, the ledger's balance, and the difference are shown under "Statements". When the open exceptions are explained and a small difference remains that is understood (a rounding or a fee in transit), finance records why with the "explain" form on the balance exception (no line, no payment). Do not accept a difference you cannot explain: ask the finance lead.

## Escalate

- Any exception over three days old (Sev-2): finance lead.
- A `MISSING_INTERNALLY` collection you cannot place, or a pattern (the same amount again and again): engineering lead, possible fraud or a lost reference.
- The provider's balance is lower than the ledger's: finance lead at once.

## Afterwards

Record how many exceptions, how many were real, the money involved and the cause. If the cause is a missing step in our system (for example no way to record a chargeback), write it down for the backlog.
