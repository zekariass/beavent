# On-call and alert routing

Vendor-neutral. The paging tool, the chat tool and the ticket tracker are not chosen yet (hosting D5/D6, paging provider external). Everything below is written so that any tool that accepts webhooks can carry it. The routing is in [`ops/alertmanager/alertmanager.yml`](../../ops/alertmanager/alertmanager.yml); the alert rules are in [`ops/prometheus/rules/`](../../ops/prometheus/rules/).

## Severities

Every alert carries a `severity` label and a link to its runbook. The label decides who is woken.

| Severity | Means | Examples | Who is told | Quiet hours |
|---|---|---|---|---|
| **Sev-1** | Customers cannot pay, enter or use the platform now, or money is at risk | API down, more than half of provider calls failing, 5xx above 5 percent, refund float empty | **The on-call engineer is paged at any hour.** Not acknowledged in 10 minutes: the secondary is paged. In 20 minutes: the engineering lead | **Do not apply.** A Sev-1 pages at 03:00 |
| **Sev-2** | Something is degrading and will become Sev-1 or lose money if left; a person must look today | Payments confirmed late, backlog in notifications or the outbox, holds not released, silent scanner at a live door, refund older than three days, SMS failing | Between 07:00 and 22:00 Addis Ababa time: the on-call engineer is paged. At night: a message in the on-call channel, and the page goes out at 07:00 if the alert still fires. For a live event the door manager's contact is used regardless of time (the event itself is the reason) | Apply |
| **Sev-3** | A ticket: needs doing, not now | A duplicate payment queued, a reconciliation exception, a stale float check, a scanner's old list | A ticket is opened. Nobody is woken. Read at the start of the next working day | Not paged |

Response targets (pilot): Sev-1 acknowledge in 5 minutes and be working in 15; Sev-2 acknowledge in 30 minutes within paging hours; Sev-3 by the end of the next working day.

## Who is who

| Role | Does |
|---|---|
| **On-call engineer (primary)** | Acknowledges, follows the runbook, mitigates, writes the incident log |
| **Secondary** | Takes over if the primary does not answer; helps on a big incident |
| **Engineering lead** | Decides on rollbacks, provider changes, restarting and data fixes; called for every unmitigated Sev-1 |
| **Finance lead** | Anything about money: refunds, the float, reconciliation, paying organizers' shortfalls. Called for float and reconciliation alerts |
| **Product owner** | Tells businesses, organizers and customers; called when customers are affected for over 30 minutes |
| **Door manager of an event** | On site at an event. The on-call engineer talks to them for scanner problems |

Names and phone numbers are kept in the team's secret manager or contact sheet, **never in this repository**. The sheet also holds the provider contacts (ArifPay, Chapa, the SMS provider, the hosting provider).

## The rota

- One primary and one secondary at a time, a week each, handover on Monday morning in a short meeting: open incidents, what is firing, what changed.
- Take the Ethiopian public holidays into account (they are in `ref.public_holidays`): nobody is on call alone on a day when they cannot respond. Trade with the secondary in advance.
- A person who was woken for more than two hours at night does not start work before 10:00 the next day.

## What the on-call person does

1. **Acknowledge** in the paging tool so the escalation stops.
2. **Open the runbook** named in the alert (annotation `runbook`) and the dashboard (annotation `dashboard`).
3. **Decide the severity again.** If the situation is worse than the alert, treat it as the higher severity and call the people for that level.
4. **Mitigate first, find the cause later.** Rolling back, suspending a provider, restarting an instance are all allowed by the runbooks. Do not edit data in the database by hand unless a runbook says so; ask the engineering lead.
5. **Tell people.** For a Sev-1 that lasts over 30 minutes, the product owner tells businesses and customers. Post an update in the on-call channel every 30 minutes until it is over.
6. **Write the incident log** (below) before going back to sleep, even three lines.

## The incident log

One entry per Sev-1 or Sev-2 that needed action, kept in the tracker (a ticket per incident):

- When it began and ended (Addis Ababa time and UTC).
- The alert, the dashboard panel that showed it, who was paged.
- What customers, businesses and organizers saw.
- What was done, in order, and by whom.
- The cause, if known; "unknown" is an acceptable answer.
- Money affected: payments confirmed late, refunds owed, amounts.
- What to change so it does not happen again, and who owns it.

## Silences and noise

- A silence needs a reason and an end time, at most 24 hours, and a ticket if it is longer. Nobody silences a Sev-1 without telling the engineering lead.
- An alert that fires and needs no action is a defect in the alert. Fix or remove it in the next working week. Thresholds were set for pilot volumes and are reviewed after the first month of the pilot (plan 10.2).
- Every alert must name a runbook that exists, and the dashboard it points to must exist. A backend test checks this, and that every metric a rule or dashboard names is one the API exposes (`OperationalMetricsTests`).

## Testing it

- Once a month the secondary sends a test page (a test alert at Sev-1) to check the whole path and that the contact sheet is right.
- Before each launch gate (plan 9.5) the paging path is tested end to end.

## What is not decided yet

- The paging tool, the on-call channel and the ticket tracker, and where Prometheus, Grafana and Alertmanager run (hosting D5/D6). The receivers in `alertmanager.yml` are placeholder webhooks.
- Who is on the rota in the pilot. The roles above assume at least two engineers.
- Real contact numbers and the provider contact sheet.
