// Creates the buildhawk_demo database, sample data and one MySQL login per bot.
// Passwords are generated once and kept in ../.env.demo (local demo only).
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const MYSQL = process.env.MYSQL_BIN || 'C:/wamp64/bin/mysql/mysql8.4.7/bin/mysql.exe';
const envFile = join(root, '.env.demo');

const BOTS = ['bh_contract_admin', 'bh_finance', 'bh_ops', 'bh_gateway'];

const env = existsSync(envFile)
  ? Object.fromEntries(readFileSync(envFile, 'utf8').trim().split('\n').map((l) => l.split('=')))
  : {};
for (const bot of BOTS) env[`${bot.toUpperCase()}_PASSWORD`] ??= randomBytes(18).toString('base64url');
writeFileSync(envFile, Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n') + '\n');

const run = (sql) => execFileSync(MYSQL, ['-uroot', '--default-character-set=utf8mb4'], { input: sql, stdio: ['pipe', 'inherit', 'inherit'] });

run(readFileSync(join(root, 'db/schema.sql'), 'utf8'));
run(readFileSync(join(root, 'db/seed.sql'), 'utf8'));

const pw = (bot) => env[`${bot.toUpperCase()}_PASSWORD`];
const grants = {
  // Prepares POs, variations and claims as proposals. Cannot write to Wunderbuild, cannot read Xero.
  bh_contract_admin: [
    'SELECT ON clients', 'SELECT ON jobs', 'SELECT ON budget_lines', 'SELECT ON sops',
    'SELECT ON wb_purchase_orders', 'SELECT ON wb_variations', 'SELECT ON wb_progress_claims',
    'SELECT, INSERT ON tasks', 'UPDATE (status, updated_at) ON tasks',
    'SELECT, INSERT ON approvals', 'INSERT ON email_drafts', 'INSERT ON audit_log',
  ],
  // Read-only on Xero bills. No grant at all on xero_bank_transactions.
  bh_finance: [
    'SELECT ON clients', 'SELECT ON jobs', 'SELECT ON budget_lines', 'SELECT ON sops',
    'SELECT ON wb_purchase_orders', 'SELECT ON wb_variations', 'SELECT ON wb_progress_claims',
    'SELECT ON xero_bills', 'SELECT ON approvals',
    'SELECT, INSERT ON tasks', 'UPDATE (status, updated_at) ON tasks',
    'INSERT ON email_drafts', 'INSERT ON audit_log',
  ],
  bh_ops: [
    'SELECT ON clients', 'SELECT ON jobs', 'SELECT ON sops', 'SELECT ON approvals',
    'SELECT, INSERT ON tasks', 'SELECT, INSERT ON email_drafts', 'INSERT ON audit_log',
  ],
  // Only the gateway writes to Wunderbuild, and only after a person approves.
  bh_gateway: [
    'SELECT ON clients', 'SELECT ON jobs', 'SELECT ON budget_lines', 'SELECT ON sops',
    'SELECT, INSERT, UPDATE ON wb_purchase_orders', 'SELECT, INSERT, UPDATE ON wb_variations',
    'SELECT, INSERT, UPDATE ON wb_progress_claims',
    'SELECT, UPDATE ON approvals', 'SELECT, UPDATE ON tasks', 'SELECT ON email_drafts',
    'SELECT, INSERT ON audit_log',
  ],
};

let sql = '';
for (const bot of BOTS) {
  sql += `DROP USER IF EXISTS '${bot}'@'localhost';\nCREATE USER '${bot}'@'localhost' IDENTIFIED BY '${pw(bot)}';\n`;
  for (const g of grants[bot]) {
    const [privs, table] = g.split(' ON ');
    sql += `GRANT ${privs} ON buildhawk_demo.${table} TO '${bot}'@'localhost';\n`;
  }
}
run(sql + 'FLUSH PRIVILEGES;\n');
console.log('buildhawk_demo ready; bot logins:', BOTS.join(', '));
