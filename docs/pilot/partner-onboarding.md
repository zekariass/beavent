# White-glove onboarding of a partner

For the Beavent person who sets up a pilot partner by hand (D10: 10 to 20 businesses, 3 to 5 organizers). Screen names are the English labels in the apps. Allow one working session for the call and one short follow-up.

**Not possible yet (check before you promise anything):**

| What | Why |
| --- | --- |
| Real SMS (sign-in codes, step-up codes, reminders) | D4: only the `log` provider exists. Nothing reaches a phone. The "Send me a code" step on **Get paid** and every step-up code need a real SMS, so do not run a real onboarding before D4 |
| Real money | D1, D2, D3: no live provider account, no written terms, no legal confirmation. Payments run on stubs or the provider's sandbox |
| The partner uploading KYB documents | No business-console or app screen submits a verification case. The API accepts it (`verificationCases` in the tenancy API) and the admin **Verification queue** reviews it. Not verified whether staff can submit on the partner's behalf without an engineer |
| Recording an organizer's advance payment (pre-funding) when the money has not arrived | The admin page only records money that has reached Beavent's account; it does not collect it. Needs the finance permission and a fresh code, which is an SMS (D4) |
| An owner changing what their business does (appointments, events, event services) after sign-up | Only staff can, in the admin console (section 2, step 2). The API has a call for the owner (`PUT /v1/orgs/{orgId}/capabilities`) but no web or app screen uses it yet, although the sign-up page says "You can change this later" |
| The app on the partner's phone from a store | D11: no store accounts, no builds |

## 1. Collect before the call

| Item | Business | Organizer | Notes |
| --- | --- | --- | --- |
| Registered business name, TIN, tax regime (VAT or turnover tax), VAT number if VAT | Yes | Yes | Fields on **Set up your business**: "Registered name", "TIN", "Tax regime", "VAT number (for VAT only)" |
| Business licence and the owner's identity document | Yes | Yes | For KYB and owner identity (KYC). Exact document list: not verified; ask finance and counsel and write it here |
| Payout account: bank or wallet, account number, holder name | Yes | Yes | The holder name must be the registered business name (hint on **Get paid**). Wallet: the mobile number |
| A phone or email that can receive a code | Yes | Yes | The signed-in owner's verified phone or email is used |
| Services and prices, durations, categories, Amharic and English names | Yes | No | In **Menu** |
| Team members, their roles, working hours | Yes | Optional | **Team** and **Rota** |
| Booking rules: deposit mode and amount, cancellation window, late-cancel and no-show percentages | Yes | No | **Booking rules** |
| First location: name, sub-city, landmark | Yes | Optional | Landmark is how people find the place |
| Photos | Yes | Cover picture | Cover is optional for an event but advised |
| For an event-services business (catering, flowers, photography and the like): what it offers, a base location, the packages with all-in prices, its free days | Event services only | No | Same registration and payout details as a business. Packages and days are set in **Profile and packages** and **Availability** of the event-services pages |
| Event details: title and summary in Amharic and English, date and time, venue, ticket types, prices and counts | No | Yes | In **Events** |
| Who works the door and the box office | No | Yes | Needs the Box office role |

## 2. Console steps, in order

Web business console: sign in, then the left menu (top bar on a phone).

1. **Set up your business** (`/business/onboarding`, self-service: nobody at Beavent has to create the account). The first question is "What will you do on Beavent?", with three choices and at least one required: "Take appointments" (a salon, barbershop, spa), "Sell tickets to events" (an organizer) and "Offer event services" (catering, flowers, photography for other people's events). A person can choose more than one. The form then asks for business name, type, registered name, TIN, tax regime and first location (for an organizer who takes no appointments and offers no event services the location is optional; event services use it as their base). Button "Create my business". Works only when the market is `PILOT` or `LIVE` (it is, in the seed). The next screen says "Your business is created", that Beavent checks the business before money is paid out, and "Open your console". An event-services business is pointed to its settings, packages and free days.
2. Staff: open the **Verification queue** in the admin console and make sure a business verification case exists. If the partner chose wrongly at sign-up, or asks to add events or event services later, staff change it on the organization's page in the admin console (**Organizations**, then the organization, "What this organization does"): switch the parts on or off, say why in a few words (kept in the audit log), and confirm with a fresh code. At least one part must stay on. Until it is `VERIFIED`, **Get paid** shows "Online payments are off until your business is verified. Customers pay at the venue."
3. **Get paid**: "Add your payout account": bank or wallet, holder, number, "Send me a code", then "Confirm and send for review". Shows "Waiting for review".
4. Staff: admin **Payout accounts**: compare the masked account with the registered name and the KYB status, then approve. Showing the full number and deciding need a fresh code and a reason (audited). The partner sees "Ready".
5. Tell the partner: payouts to a new or changed account start only after the cooling-off period (72 hours, doc 04 §9); **Get paid** shows the date.
6. Business: **Menu**: sections and services with prices and durations. **Team**: add staff. **Rota**: working hours. **Booking rules**: deposits and cancellation. **Booking link**: the public link to share. **On Beavent**: list on the marketplace when ready.
7. Event services: in the console, open the event-services pages: **Profile and packages** (what customers see, settings and packages), **Availability** (free and closed days), then **Quote requests** (new, quoted, won, lost) and **Bookings**. To be found in search a business needs an active location and either a service people can book online or a package of event services; **On Beavent** shows what is still missing. Staff can suspend a listing from the admin console (**Event vendors**), which takes it out of search.
8. Organizer: **Events**, "New event". The page lists what must be done: Title and summary, Date and time, Place (required to publish); Tickets, Cover picture, "Both Amharic and English" (optional). Give team members the Box office role in **Team**.
9. Payment settings are on by default: `PAYMENT_REQUIRE_SELLER_READINESS=true` means online payment stays off until both checks pass (business verified, payout account ready). Only local development turns that off.

## 3. Test booking and test payment

| Step | Do | Caveat |
| --- | --- | --- |
| Booking | Book one service from the public site or the consumer app as a test customer. Check it in **Calendar** | A real confirmation SMS cannot be sent (D4) |
| Deposit | Set a small deposit in **Booking rules**, book, pay | **Sandbox or stub only until D1, D2, D3.** Tell the partner no real money moved. Do not call a sandbox payment a real sale |
| Real money | Do one real low-value payment, refund and payout only when D1, D2, D3 are done | This same test is the "capabilities `LIVE`" proof in [activation-gates.md](activation-gates.md) |
| Cash at the venue | **Sell** (web) or Sell in the business app; **Cash drawer** | Fees on cash sales are taken from the next payout (**Earnings**: "Fees to be taken from your next payout") |
| Event | Publish a free test event, claim a ticket, scan it at the door in the business app | Test on a real phone: real-device scanning is not verified |

Delete or void test data before the partner goes live. How to remove test bookings cleanly: not verified.

## 4. Staff training points

**All partners**
- **Refund requests** (web, with a count in the menu): customers ask, the business decides.
- A refund above Br 5,000 in one action, or any cancel, postpone or void-ticket of an event, asks for a fresh step-up code. The console and the business app ask and retry. The threshold is `beavent.refunds.step-up-threshold-minor` (500,000 minor units = Br 5,000; compared per refund). A refund at or below it needs none. Codes are SMS: not possible before D4.
- The finance spreadsheet (**Money report**) and the attendee list export also need a fresh code.
- Changing the payout account needs a code and restarts the cooling-off.
- ArifPay mode: online refunds are paid by hand by Beavent finance (doc 04 §17). Do not promise instant refunds. Chapa mode refunds through the API.

**Organizers**
- Box office: the business app, event, "Sell tickets" (door), cash at the door, refund of a cash sale at the door (code above the threshold).
- Door scanner: "Scan tickets" and "Find a ticket" in the business app. Download the list before doors open. If the phone goes offline, scans queue and send later. Runbook: [scanner-offline-at-the-door.md](../ops/runbooks/scanner-offline-at-the-door.md). Give the door manager's phone to support.
- Cancelling an event refunds every ticket holder. If Beavent would front too much money the cancellation waits in `AWAITING_PREFUND` until the organizer pays the shortfall. Explain this before the first event, not after ([refund-float-low.md](../ops/runbooks/refund-float-low.md)). When the transfer has reached Beavent, finance records it on the admin page **Record a pre-funding**: find the organization, confirm with a fresh code, enter the amount and the reference of the transfer (a repeated reference records nothing more), then "Record the pre-funding". Only people who can approve refunds see it.
- Caps apply to a new organizer's first events (plan risks table: caps before the first completed event). Exact caps: not verified; ask finance.

## 5. Fees and payout timing: only what the docs state

| Topic | What is documented | What is not |
| --- | --- | --- |
| Fee rates and plan prices | Rules sit in `billing.fee_rules` by market, fee code and payer; an organization can have its own rate; ticket service fees can be passed to the buyer or absorbed (doc 04 §11) | The actual percentages for Ethiopia: D8, not decided. Do not quote a number |
| Platform fee VAT | Platform fee carries VAT at the platform level (doc 04 §10, §11) | Final rate: D7 |
| When money is released | After the visit or event ends plus `payout_delay_days` (doc 04 §9) | The number of days for Ethiopia: not decided (risk defaults gate) |
| Payout schedule | Daily, weekly, monthly or manual, set per business. **Earnings** shows it | Which schedule pilot partners get: not decided |
| First payout | Approval by Beavent is required for a first payout, large amounts and a recent account change | Size of "large": not verified |
| ArifPay mode execution | A bank batch that finance pays and confirms by hand until wallet-to-bank automation is granted | Timing: D2 |
| Reserves | A share can be held and released on a rolling schedule | The share: not decided |
| Pre-event payouts for organizers | Allowed up to a share of not-yet-delivered revenue for trusted organizers | The share and who is trusted: not decided |

## 6. Sign-off checklist

Partner name: ____ Type: business / organizer Date: ____ Onboarded by: ____

- [ ] Registered name, TIN and tax regime entered and match the documents
- [ ] KYB case `VERIFIED` (admin **Verification queue**)
- [ ] Payout account approved; cooling-off date told to the partner
- [ ] Services and prices (or event) checked by the partner, in Amharic and English
- [ ] Team members have the right roles; step-up codes explained
- [ ] Booking rules saved; booking link shared
- [ ] Test booking or test ticket done; sandbox caveat told
- [ ] Organizer: door scanner tried on a real phone; box office role given; cancellation and pre-funding explained
- [ ] Fees and payout timing explained using only the table above
- [ ] Partner knows how to reach support and the hours ([support-playbook.md](support-playbook.md))
- [ ] Partner signed the merchant agreement (needs D3 terms published)
- [ ] Partner added to the feedback log ([pilot-exit.md](pilot-exit.md))
