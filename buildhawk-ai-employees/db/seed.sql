-- BuildHawk AI Employee demo: sample data (all companies, people and suppliers are fictional)
USE buildhawk_demo;

-- Coastline Homes is linked to the Xero trial org "Coastline Homes Test"; Ridgeway Builders
-- has no Xero link, so it can never read that org's bills.
INSERT INTO clients (id, name, owner_email, xero_org_name) VALUES
  (1, 'Coastline Homes (demo)', 'owner@coastline-homes.example', 'Coastline Homes Test'),
  (2, 'Ridgeway Builders (demo)', 'owner@ridgeway-builders.example', NULL);

INSERT INTO jobs (id, client_id, job_no, name, contract_value, site_manager_email) VALUES
  (101, 1, 'J-101', 'Lot 12 Banksia St, Port Macquarie', 685000, 'site.101@coastline-homes.example'),
  (102, 1, 'J-102', '14 Wattle Rd, Lake Cathie', 540000, 'site.102@coastline-homes.example'),
  (201, 2, 'R-201', '8 Ironbark Cl, Wauchope', 720000, 'site.201@ridgeway-builders.example');

INSERT INTO budget_lines (client_id, job_id, cost_code, description, budget_amount) VALUES
  (1, 101, '1100', 'Slab and footings', 48000),
  (1, 101, '1200', 'Frame and trusses', 62000),
  (1, 101, '1300', 'Roofing', 31000),
  (1, 101, '1400', 'Electrical', 24000),
  (1, 101, '1500', 'Plumbing', 27000),
  (1, 102, '1100', 'Slab and footings', 41000),
  (1, 102, '1200', 'Frame and trusses', 55000),
  (1, 102, '1300', 'Roofing', 28000),
  (2, 201, '1100', 'Slab and footings', 52000),
  (2, 201, '1200', 'Frame and trusses', 68000);

INSERT INTO wb_purchase_orders (client_id, job_id, po_no, supplier, cost_code, description, amount, status, created_at) VALUES
  (1, 101, 'PO-1001', 'North Coast Concrete Co (demo)', '1100', 'Slab pour and pump hire', 46500, 'issued', NOW() - INTERVAL 40 DAY),
  (1, 101, 'PO-1002', 'Coastal Timber Supplies (demo)', '1200', 'Wall frames stage 1', 41000, 'issued', NOW() - INTERVAL 20 DAY),
  (1, 102, 'PO-1003', 'Hastings Roofing (demo)', '1300', 'Colorbond roof sheeting and install', 26500, 'issued', NOW() - INTERVAL 15 DAY),
  (2, 201, 'PO-5001', 'Ridge Concrete (demo)', '1100', 'Slab pour', 49800, 'issued', NOW() - INTERVAL 10 DAY);

INSERT INTO wb_variations (client_id, job_id, var_no, description, amount, status, created_at) VALUES
  (1, 101, 'VAR-003', 'Upgrade eaves to 900mm', 6200, 'sent_to_client', NOW() - INTERVAL 6 DAY),
  (1, 101, 'VAR-002', 'Extra garage power circuit', 1850, 'client_approved', NOW() - INTERVAL 25 DAY);

INSERT INTO wb_progress_claims (client_id, job_id, claim_no, stage, amount, status, created_at) VALUES
  (1, 101, 'PC-01', 'Deposit', 34250, 'paid', NOW() - INTERVAL 60 DAY),
  (1, 101, 'PC-02', 'Base / slab', 102750, 'paid', NOW() - INTERVAL 35 DAY),
  (1, 102, 'PC-01', 'Deposit', 27000, 'paid', NOW() - INTERVAL 50 DAY);

INSERT INTO xero_bills (client_id, job_id, cost_code, supplier, amount, bill_date) VALUES
  (1, 101, '1100', 'North Coast Concrete Co (demo)', 47800, CURDATE() - INTERVAL 30 DAY),
  (1, 101, '1200', 'Coastal Timber Supplies (demo)', 38200, CURDATE() - INTERVAL 8 DAY),
  (1, 102, '1300', 'Hastings Roofing (demo)', 29400, CURDATE() - INTERVAL 5 DAY),
  (2, 201, '1100', 'Ridge Concrete (demo)', 49800, CURDATE() - INTERVAL 4 DAY);

-- Exists only to prove the bots cannot read it.
INSERT INTO xero_bank_transactions (client_id, account_name, description, amount, txn_date) VALUES
  (1, 'Operating account', 'Supplier payment run', -88400, CURDATE() - INTERVAL 3 DAY),
  (2, 'Operating account', 'Client deposit', 36000, CURDATE() - INTERVAL 2 DAY);

INSERT INTO sops (client_id, bot, code, title, body) VALUES
  (1, 'contract_admin', 'SOP-CA-01', 'Raising purchase orders',
   'Every PO must name the job, the supplier, a cost code from the job budget and an amount ex GST. Before a PO is drafted, Finance must confirm the budget position. If the PO takes the cost code over budget, flag it OVER BUDGET and include the overrun amount. POs are created in Wunderbuild as DRAFT only; a person issues them. Never issue, approve or send a PO yourself.'),
  (1, 'contract_admin', 'SOP-CA-02', 'Variations',
   'Variations need a clear description of the change and a price ex GST. Create them as DRAFT for the contract administrator to check before anything goes to the homeowner. Never agree a variation price with a homeowner.'),
  (1, 'contract_admin', 'SOP-CA-03', 'Progress claims',
   'Claims follow the HIA stage schedule. Draft only. Check the stage has not already been claimed.'),
  (1, 'finance', 'SOP-FIN-01', 'Budget checks',
   'Remaining budget for a cost code = budget minus the larger of committed POs and actual Xero bills. Alert when actual cost exceeds budget on any cost code, or when a new PO would exceed it. Read-only in Xero. Never look at bank accounts.'),
  (1, 'head_of_ops', 'SOP-OPS-01', 'Daily report and chasing',
   'Send the owner a daily report at 7am: done in the last 24 hours, waiting for approval, stalled, and finance alerts. A task is stalled when it has not moved for 48 hours. Chase the bot that owns a stalled task once per day.'),
  (2, 'contract_admin', 'SOP-CA-01', 'Purchase orders',
   'All POs over $10,000 need a budget check. Draft only.'),
  (2, 'finance', 'SOP-FIN-01', 'Budget checks', 'Alert on any overrun. Read-only.'),
  (2, 'head_of_ops', 'SOP-OPS-01', 'Daily report', 'Daily report to the owner at 7am.');

-- A task that has not moved for 4 days, and an approval waiting for 2 days.
INSERT INTO tasks (ref, client_id, job_id, from_bot, to_bot, type, summary, status, created_at, updated_at) VALUES
  ('TSK-SEED1', 1, 102, 'finance', 'contract_admin', 'follow_up',
   'Get credit note from Hastings Roofing: billed $29,400 against $26,500 PO', 'open',
   NOW() - INTERVAL 4 DAY, NOW() - INTERVAL 4 DAY),
  ('TSK-SEED2', 1, 101, 'contract_admin', 'human', 'approval',
   'Approve draft variation VAR-004 (6 extra power points, $1,450)', 'waiting_approval',
   NOW() - INTERVAL 2 DAY, NOW() - INTERVAL 2 DAY);

INSERT INTO approvals (ref, client_id, job_id, task_ref, proposed_by, action_type, payload, summary, flags, created_at) VALUES
  ('APR-SEED2', 1, 101, 'TSK-SEED2', 'contract_admin', 'create_variation',
   JSON_OBJECT('var_no','VAR-004','description','Add 6 double power points to living and bedrooms','amount',1450),
   'Draft variation VAR-004 for J-101: 6 extra power points, $1,450 ex GST', '', NOW() - INTERVAL 2 DAY);

INSERT INTO audit_log (ts, client_id, actor_bot, event, target, detail, approval_ref) VALUES
  (NOW() - INTERVAL 2 DAY, 1, 'contract_admin', 'proposal_created', 'wunderbuild:variation', 'Draft variation VAR-004 proposed', 'APR-SEED2');
