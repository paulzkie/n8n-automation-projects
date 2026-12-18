# BuildHawk AI employee demo

Three AI "employee" bots for a residential builder, built in n8n with MySQL.
Wunderbuild is mocked as database tables (`wb_*`). Xero is read live from a Xero trial
organisation once connected (see "Connect Xero"); until then Finance uses the mock `xero_bills` table.

| Bot | Workflow | What it does |
|---|---|---|
| Contract Admin | `BuildHawk Demo: Contract Admin bot` | Reads a request with the AI, follows the SOPs, asks Finance for a budget check, files a proposal for approval, drafts an email |
| Finance | `BuildHawk Demo: Finance bot` | Budget check before each PO; budget vs actual per job; overrun alerts. Read-only on Xero bills |
| Head of Operations | `BuildHawk Demo: Head of Operations bot` | 7am weekday report per client (done / waiting / stalled / finance alerts), chases stalled work once a day, saves the report as an email draft |
| Approval gateway | `BuildHawk Demo: Approval gateway and console` | The only path that writes to Wunderbuild, after a person approves; serves the console |
| Xero connector | `BuildHawk Demo: Xero connector (read-only)` | The only route to Xero: lists connected orgs and reads approved bills, nothing else |

## Safety rules, and where they are enforced

- **A person approves every change.** Bots can only insert proposals. Only the `bh_gateway` MySQL login can write to `wb_*` tables, and it only runs from the console's Approve button. Records are created as `draft`.
- **Which bot did what.** Each bot has its own MySQL login. Triggers stamp `audit_log.db_user` and `wb_*.last_changed_by` from the login itself, so a bot can't claim to be another.
- **Change log can't be altered.** Triggers block UPDATE and DELETE on `audit_log`.
- **No bank data.** The Xero app only has the `accounting.invoices.read` scope, so Xero itself refuses bank transactions and any write. In the mock, no bot login has any grant on `xero_bank_transactions`.
- **No contract approvals.** No bot login can UPDATE `approvals`.
- **Emails stay drafts.** Bots can only insert into `email_drafts`; nothing sends.
- **Clients kept apart.** The client comes from the request, never from the AI. Every query filters on it, and only that client's jobs and SOPs go to the AI. Each client can only read the Xero organisation linked to it.

## Run it

Needs Node, n8n (`npm i -g n8n`) and WAMP's MySQL 8.4 running.

```bash
node scripts/setup-db.mjs     # (re)creates buildhawk_demo, sample data and bot logins
bash scripts/install.sh       # builds a separate n8n instance in .n8n-demo (port 5690)
bash scripts/start.sh         # starts it
```

Open http://localhost:5690/webhook/bh/console

The demo n8n is separate from your main `~/.n8n`, so its active workflows are not touched.
It copies one saved AI credential (still encrypted): OpenAI `LkEtBbaBiOvvL5mO` by default, or Anthropic with `BH_LLM=anthropic`; override with `BH_AI_CRED_ID`.
The model is `BH_MODEL` (default `gpt-5-mini`, or `claude-sonnet-5-5` for Anthropic).
To use the n8n editor, open http://localhost:5690 and sign in with `N8N_OWNER_EMAIL` /
`N8N_OWNER_PASSWORD` from `.env.demo` (start.sh creates this local account automatically).

## Connect Xero (free trial organisation)

**Status: connected** to the Xero trial organisation "Coastline Homes Test" (Australia, GST).

1. **Xero account and organisation.** Sign up free at xero.com/signup/developers. A new login
   can't open the Demo Company until it has an organisation, so start a free 30-day trial
   organisation named **Coastline Homes Test** (country Australia). Coastline Homes is linked to
   it in `clients.xero_org_name`.
2. **Add bills the bots can match to jobs.** Business → Bills to pay → New bill. Put
   `job/cost code` in the **Reference**, use amounts ex GST (Amounts are: Tax Exclusive), and
   **Approve** each one (drafts are ignored):

   | Supplier | Reference | Amount (ex GST) |
   |---|---|---|
   | Coastal Timber Supplies | `J-101/1200` | 43,000 |
   | North Coast Concrete Co | `J-101/1100` | 47,800 |
   | Hastings Roofing | `J-102/1300` | 29,400 |

   With $43,000 actual on J-101 framing, the $18,000 PO leaves $1,000 and the $26,000 PO is
   over by $7,000. That is different from the mock figures, so you can see it's reading Xero.
3. **Developer app.** At developer.xero.com → My Apps → New app: type **Web app**, any company
   URL, and redirect URI `http://localhost:5690/rest/oauth2-credential/callback`. Copy the
   **Client ID** and generate a **Client secret**.
4. **Finish the credential in n8n.** Open http://localhost:5690 (sign in with the owner login in
   `.env.demo`) → Credentials → **Xero (read-only bills)**. Paste the Client ID and Secret, leave
   the scope as `offline_access accounting.invoices.read`, click **Connect**, sign in to Xero and
   allow access to Coastline Homes Test.
5. Check it: http://localhost:5690/webhook/bh/xero/bills?client=1 should show `"source":"xero"`
   and the three bills. Client 2 shows `"source":"mock"`, because it has no Xero org.

`install.sh` keeps the connected credential (still encrypted) when it rebuilds the demo instance.

## Demo script (for the Loom video)

1. Console: show the two clients and the rules box.
2. Ask Contract Admin for the $18,000 framing PO, which fits the budget. Show the Finance hand-off, the proposal and the email draft.
3. Ask for the $26,000 PO, which is flagged **OVER BUDGET by $7,000** (actual cost read live from Xero; $5,000 on mock data).
4. Ask for a PO on R-201 while in Coastline Homes. It is refused because the job belongs to another client.
5. Approve a proposal. The record appears in Wunderbuild as a draft, with `bh_gateway` as the changed-by login and your name in the change log.
6. Run the Head of Ops report. It shows the stalled items, chases them, includes Finance's roofing overrun, and saves the report as an email draft.
7. In a terminal, show the database refusing the bots:

```bash
mysql -ubh_finance -p buildhawk_demo -e "SELECT * FROM xero_bank_transactions"
mysql -uroot buildhawk_demo -e "DELETE FROM audit_log"
```

## n8n quirks worked around (n8n 2.41, MySQL node 2.5)

- The node binds `$n` values sorted by number, so reused placeholders bind wrongly. Read queries are renumbered at build time.
- It splits SQL on every `;` and deletes newlines before running, even inside values. Write SQL is flattened, and values are sent base64-encoded and decoded by MySQL.
- A backslash in the SQL text (e.g. `'\n'`) breaks the query.
- Re-importing over a running demo instance can leave the old workflow active, so `install.sh` always rebuilds `.n8n-demo`.
