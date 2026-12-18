# How the BuildHawk demo works

## 1. The big picture

Three AI "employees" that do office work for a builder. They are **workflows in n8n**, and they keep
all their work in **one MySQL database**. A person stays in control: bots prepare and propose, people
approve.

| Part | What it is | In real life it would be |
|---|---|---|
| **Console** (the web page) | Where staff send requests, approve or reject, and see everything | Microsoft Teams cards and Outlook |
| **Contract Admin bot** | Turns a request into a draft PO, variation or claim | Same |
| **Finance bot** | Checks budgets using live Xero figures | Same |
| **Head of Operations bot** | The lead bot: daily report and chasing stuck work | Same |
| **Approval gateway** | The *only* part that can write to Wunderbuild, and only after a person approves | Same, calling the Wunderbuild API |
| **Xero connector** | The only way any bot reaches Xero: reads approved bills, nothing else | Same (this one is already real) |
| **Database** | Jobs, budgets, tasks, approvals, email drafts and the change log | Same |
| **Wunderbuild** | **Mocked** as database tables, because its API is in beta | The real Wunderbuild API |

The AI (OpenAI) is used for only three things: **reading** a request, **explaining** Finance's
numbers in plain English, and **writing** the daily report. It never does the maths and never
changes anything by itself.

## 2. Flow 1: someone asks for a purchase order

Example: "Raise a PO for J-101: Coastal Timber Supplies, roof trusses, $18,000, cost code 1200."

1. **Contract Admin receives the request**, together with which client (builder) it's for. The
   client comes from the console, **never from the AI**.
2. It loads **only that client's** jobs and **written procedures (SOPs)**.
3. **The AI reads the request** and fills in a form: type (PO), job, supplier, cost code, amount,
   description. If something is missing, it asks a question instead of guessing.
4. **The system checks the job belongs to this client.** If not (R-201), it refuses, logs it and
   raises a task for a person. This is plain code, not AI.
5. **Hand-off to Finance** for a budget check.
6. **Finance works out the numbers** (code, not AI):
   - budget for that cost code: $62,000 (from the job budget)
   - actual spent: $43,000 (**live from Xero**, approved bills)
   - committed POs: $41,000 (Wunderbuild)
   - POs **still waiting for approval** for the same code (so duplicates are caught)
   - remaining = budget − the larger of actual or committed − waiting POs
   - the AI then explains this in one or two plain sentences
7. **Contract Admin files a proposal**: an approval request (with an OVER BUDGET flag if needed), a
   task "Human: approve this", and an **email draft** to the site manager. Nothing is sent and
   nothing is in Wunderbuild yet.
8. Every step is written to the **change log**.

## 3. Flow 2: a person approves or rejects

1. On the console, a person types their name and clicks **Approve** (or **Reject**).
2. The **approval gateway** checks the approval is still pending and belongs to this client.
3. **Approve**: it creates the record in Wunderbuild **as a draft** (a person still issues it in
   Wunderbuild), logs "change applied, approved by Paul", and marks the task done.
   **Reject**: nothing is created; it's logged and the task is closed.
4. The database stamps **bh_gateway** on the new record, because that's the login that wrote it.

## 4. Flow 3: the daily report (Head of Operations)

1. Runs **every weekday at 7am Sydney time**, for each builder separately (or on demand with the button).
2. Reads that client's tasks: **done** in the last 24 hours, **waiting for approval**, and **stalled**
   (no movement for 48+ hours; my choice for the demo).
3. **Asks Finance** for overrun alerts (another hand-off), e.g. roofing on J-102 is $1,400 over.
4. **The AI writes the report** from those facts only.
5. **Chasing**: for each stalled item, it creates an internal **follow-up task** for whoever owns it,
   at most once a day. It never contacts suppliers or anyone outside.
6. The report is saved as an **email draft** to the owner.

## 5. Flow 4: Xero (the live connection)

- Connected to the Xero trial organisation **Coastline Homes Test**, with **one permission only:
  read invoices and bills** (Xero's `accounting.invoices.read`). So Xero itself refuses bank data and
  any change.
- Each builder is linked to **its own** Xero organisation. Ridgeway Builders has none, so it gets
  nothing.
- Bills are matched to jobs by their reference, e.g. `J-101/1200` = job J-101, cost code 1200.
- If Xero is unavailable, Finance falls back to sample data and says so in its result.

## 6. The safety rules, and what actually enforces them

The key message: **the rules are enforced by permissions, not by asking the AI to behave.** Even a
confused or tricked AI can't break them.

| Rule from the brief | What enforces it |
|---|---|
| A person approves every change | Bots' database logins **can't write to Wunderbuild** and **can't change approvals**. Only the gateway can, and only after a click |
| Every change is logged; you can see which bot did what | Each bot has **its own database login**. The database stamps that login on every log entry and record; the bot can't choose it |
| The log can't be altered | The database **refuses any edit or delete** of the change log |
| Never look into a bank account | Finance's login has **no access to bank data**; the Xero app has **no bank permission** |
| Never approve contracts or commercial outcomes | Bots can only **propose**; there's no approve action available to them |
| Emails stay drafts | Bots can only save to **email drafts**; there's no send action |
| Each client's data kept separate | The client comes from the request, not the AI; **every query filters by client**; each client has its own Xero link |
| Follow the SOPs | Each bot is given **that client's written SOPs** with every request |

## 7. What's real and what's mocked

- **Real:** n8n workflows, the database and its permissions, the AI (OpenAI), the Xero connection
  (read-only, live), approvals, change log, client separation, the schedule.
- **Mocked:** Wunderbuild (API in beta), Microsoft 365 (emails saved as drafts in the database;
  approvals on a web page instead of Teams).
- **Sample data:** two fictional builders, their jobs, budgets and a few starting records
  (shown as `root` in the "Changed by" column).

## 8. In production (what changes)

- Wunderbuild tables → the real Wunderbuild API (same gateway, same approval rule)
- Console approvals → Microsoft Teams approval cards
- Email drafts table → real Outlook drafts
- Runs on a server in **BuildHawk's own account** in an Australian region
- Discovery in week 1 confirms the real SOPs, approval rules, "stalled" definition and how bills
  map to jobs

## 9. One-minute version

> "Three bots in n8n share one database. Contract Admin turns a request into a proposal, Finance
> checks it against live Xero numbers, and a person approves it before anything is written to
> Wunderbuild. Head of Ops reports every morning and chases stuck work. Each bot has its own login,
> so the database records who did what, and those logins simply don't have permission to approve,
> send, see bank data or touch another client. That's why it's safe."
