// Generates the n8n workflows and MySQL credentials for the BuildHawk demo into ../n8n/.
// Import them with scripts/install.sh.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'n8n');
mkdirSync(out, { recursive: true });

// AI provider: 'openai' (default) or 'anthropic'. Code nodes build an Anthropic-style
// { model, max_tokens, system, messages } request; the AI node adapts it per provider.
const PROVIDERS = {
  openai: { model: 'gpt-5-mini', credType: 'openAiApi', cred: { id: 'LkEtBbaBiOvvL5mO', name: 'OpenAI' } },
  anthropic: { model: 'claude-sonnet-5-5', credType: 'anthropicApi', cred: { id: 'lODriTOFeqYoV4Ku', name: 'Anthropic' } },
};
const AI = PROVIDERS[process.env.BH_LLM || 'openai'];
const MODEL = process.env.BH_MODEL || AI.model;
const AI_CREDENTIAL = { ...AI.cred, id: process.env.BH_AI_CRED_ID || AI.cred.id };
const BASE = `http://localhost:${process.env.N8N_PORT || 5690}/webhook`;

const env = Object.fromEntries(
  readFileSync(join(root, '.env.demo'), 'utf8').trim().split('\n').map((l) => l.split('=')),
);

// One MySQL login per bot, so the database itself records which bot did what.
const DB = {
  contract_admin: { id: 'bhMySqlCA0000001', name: 'BuildHawk demo DB: Contract Admin bot', user: 'bh_contract_admin' },
  finance: { id: 'bhMySqlFIN000001', name: 'BuildHawk demo DB: Finance bot', user: 'bh_finance' },
  ops: { id: 'bhMySqlOPS000001', name: 'BuildHawk demo DB: Head of Ops bot', user: 'bh_ops' },
  gateway: { id: 'bhMySqlGW0000001', name: 'BuildHawk demo DB: Approval gateway', user: 'bh_gateway' },
};

writeFileSync(
  join(out, 'credentials.json'),
  JSON.stringify(
    Object.values(DB).map((d) => ({
      id: d.id,
      name: d.name,
      type: 'mySql',
      data: {
        host: 'localhost', port: 3306, database: 'buildhawk_demo', user: d.user,
        password: env[`${d.user.toUpperCase()}_PASSWORD`], ssl: false, connectTimeout: 10000,
      },
    })),
    null,
    2,
  ),
);

// Xero: an OAuth2 credential you finish in the n8n editor (paste Client ID/Secret, Connect).
// Only accounting.invoices.read is requested, so Xero itself refuses bank data.
const XERO = { id: 'bhXeroOAuth00001', name: 'Xero (read-only bills)' };
writeFileSync(
  join(out, 'xero-credential-stub.json'),
  JSON.stringify([{
    ...XERO, type: 'oAuth2Api',
    data: {
      grantType: 'authorizationCode', authUrl: 'https://login.xero.com/identity/connect/authorize',
      accessTokenUrl: 'https://identity.xero.com/connect/token', clientId: '', clientSecret: '',
      scope: 'offline_access accounting.invoices.read', authQueryParameters: '', authentication: 'header',
    },
  }], null, 2),
);

// ---------- node builders ----------

const webhook = (name, method, path) => ({
  name, type: 'n8n-nodes-base.webhook', typeVersion: 2.1, webhookId: randomUUID(),
  parameters: { httpMethod: method, path, responseMode: 'responseNode', options: {} },
});

const code = (name, fn) => ({
  name, type: 'n8n-nodes-base.code', typeVersion: 2,
  parameters: { jsCode: typeof fn === 'function' ? fnBody(fn) : fn },
});

// The MySQL node binds values sorted by placeholder number, not by position, so a reused
// placeholder ($1 ... $2 ... $1) binds wrongly. Renumber every occurrence in order.
function sequential(query) {
  const order = [];
  const sql = query.replace(/\$(\d+)/g, (_, n) => { order.push(Number(n) - 1); return '$' + order.length; });
  return { sql, order };
}

// Read query: runs once, always passes an item on (empty result -> one empty item).
// `params` is an array literal of n8n expressions, e.g. "[ $json.a, $json.b ]" (no nested commas).
const read = (name, db, query, params) => {
  const { sql, order } = sequential(query);
  const exprs = params.trim().replace(/^\[|\]$/g, '').split(',').map((s) => s.trim()).filter(Boolean);
  return {
    name, type: 'n8n-nodes-base.mySql', typeVersion: 2.5, executeOnce: true, alwaysOutputData: true,
    credentials: { mySql: { id: DB[db].id, name: DB[db].name } },
    parameters: { operation: 'executeQuery', query: sql, options: { queryReplacement: `={{ [ ${order.map((i) => exprs[i]).join(', ')} ] }}` } },
  };
};

// Write step: each incoming item is { sql, params }; all run in one transaction.
const writeAll = (name, db) => ({
  name, type: 'n8n-nodes-base.mySql', typeVersion: 2.5,
  credentials: { mySql: { id: DB[db].id, name: DB[db].name } },
  parameters: {
    operation: 'executeQuery', query: '={{ $json.sql }}',
    options: { queryReplacement: '={{ $json.params }}', queryBatching: 'transaction' },
  },
});

const claude = (name) => ({
  name, type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, onError: 'continueRegularOutput',
  credentials: { [AI.credType]: AI_CREDENTIAL },
  parameters: AI.credType === 'openAiApi'
    ? {
      method: 'POST', url: 'https://api.openai.com/v1/chat/completions',
      authentication: 'predefinedCredentialType', nodeCredentialType: 'openAiApi',
      sendBody: true, specifyBody: 'json',
      // gpt-5 models spend part of the token budget on reasoning, so allow plenty.
      jsonBody: "={{ JSON.stringify({ model: $json.llm.model, reasoning_effort: 'low', max_completion_tokens: 4000 + $json.llm.max_tokens, messages: [{ role: 'system', content: $json.llm.system }].concat($json.llm.messages) }) }}",
      options: { timeout: 120000 },
    }
    : {
      method: 'POST', url: 'https://api.anthropic.com/v1/messages',
      authentication: 'predefinedCredentialType', nodeCredentialType: 'anthropicApi',
      sendHeaders: true, headerParameters: { parameters: [{ name: 'anthropic-version', value: '2023-06-01' }] },
      sendBody: true, specifyBody: 'json', jsonBody: '={{ JSON.stringify($json.llm) }}',
      options: { timeout: 120000 },
    },
});

const callBot = (name, method, url, body) => ({
  name, type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, executeOnce: true,
  parameters: {
    method, url,
    ...(body ? { sendBody: true, specifyBody: 'json', jsonBody: `={{ JSON.stringify(${body}) }}` } : {}),
    options: { timeout: 180000 },
  },
});

const xeroGet = (name, url, query, headers) => ({
  name, type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, executeOnce: true, onError: 'continueRegularOutput',
  credentials: { oAuth2Api: XERO },
  parameters: {
    method: 'GET', url, authentication: 'genericCredentialType', genericAuthType: 'oAuth2Api',
    ...(query ? { sendQuery: true, queryParameters: { parameters: query } } : {}),
    sendHeaders: true, headerParameters: { parameters: [{ name: 'Accept', value: 'application/json' }, ...(headers || [])] },
    options: { timeout: 60000 },
  },
});

const respond = (name) => ({
  name, type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1.1,
  parameters: {
    respondWith: 'text', responseBody: '={{ $json.response_body }}',
    options: { responseHeaders: { entries: [{ name: 'Content-Type', value: '={{ $json.content_type }}' }] } },
  },
});

const ifTrue = (name, expr) => ({
  name, type: 'n8n-nodes-base.if', typeVersion: 2.2,
  parameters: {
    conditions: {
      options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
      conditions: [{ id: randomUUID(), leftValue: `={{ ${expr} }}`, rightValue: '', operator: { type: 'boolean', operation: 'true', singleValue: true } }],
      combinator: 'and',
    },
    options: {},
  },
});

const schedule = (name, cron) => ({
  name, type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2,
  parameters: { rule: { interval: [{ field: 'cronExpression', expression: cron }] } },
});

const note = (name, content, width = 420, height = 300) => ({
  name, type: 'n8n-nodes-base.stickyNote', typeVersion: 1, parameters: { content, width, height },
});

// Turns an arrow function into Code node source. `$json` becomes the first input item
// because Code nodes here run once for all items.
function fnBody(fn) {
  const src = fn.toString();
  const arrow = src.indexOf('=>');
  const rest = src.slice(arrow + 2).trim();
  const body = rest.startsWith('{')
    ? rest.slice(1, rest.lastIndexOf('}')).replace(/^\n/, '').replace(/^ {6}/gm, '')
    : `return ${rest};`;
  return 'const $in = $input.first().json;\n' + body.replace(/\$json\b/g, '$in');
}

// rows: arrays of node names laid out left to right; [from, to, outputIndex?] connections.
function workflow(id, name, rows, links, notes = []) {
  const nodes = [];
  rows.forEach((row, r) => row.forEach((n, c) => {
    if (n) nodes.push({ id: randomUUID(), position: [c * 240, r * 220], ...n });
  }));
  notes.forEach(([n, x, y]) => nodes.push({ id: randomUUID(), position: [x, y], ...n }));
  const connections = {};
  for (const [from, to, output = 0] of links) {
    const main = (connections[from] ??= { main: [] }).main;
    while (main.length <= output) main.push([]);
    main[output].push({ node: to, type: 'main', index: 0 });
  }
  const wf = {
    id, name, nodes, connections, active: false, pinData: {}, versionId: randomUUID(),
    settings: { executionOrder: 'v1', timezone: 'Australia/Sydney', saveManualExecutions: true },
    tags: [],
  };
  writeFileSync(join(out, `${id}.json`), JSON.stringify(wf, null, 2));
  return wf;
}

// Shared snippets injected into Code nodes as plain text.
const HELPERS = `
const MODEL = ${JSON.stringify(MODEL)};
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const money = (n) => '$' + Number(n || 0).toLocaleString('en-AU', { maximumFractionDigits: 0 });
const newRef = (p) => p + '-' + Date.now().toString(36).toUpperCase().slice(-5) + Math.random().toString(36).slice(2, 4).toUpperCase();
const rows = (name) => $(name).all().map((i) => i.json).filter((r) => Object.keys(r).length);
const claudeText = (j) => (j && Array.isArray(j.content) ? j.content.map((c) => c.text || '').join('').trim()
  : j && Array.isArray(j.choices) ? String(j.choices[0]?.message?.content || '').trim() : '');
const asJson = (t) => { try { return JSON.parse(String(t).replace(/^\`\`\`(json)?/m, '').replace(/\`\`\`\\s*$/m, '').trim()); } catch { return null; } };
const page = (title, body, refresh) => '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' + (refresh ? '<meta http-equiv="refresh" content="' + refresh + '">' : '') + '<title>' + esc(title) + '</title><style>' + CSS + '</style></head><body>' + body + '</body></html>';
const CSS = ${JSON.stringify(readFileSync(join(root, 'scripts/console.css'), 'utf8'))};
`;
// The MySQL node splits formatted SQL on every ';' (even inside values) and deletes newlines,
// so write SQL is flattened to one line and values travel base64-encoded for MySQL to decode.
const ENCODE_WRITES = `
const encodeWrites = (items) => items.map((it) => {
  const j = it.json || it;
  if (!j.sql || !Array.isArray(j.params)) return it;
  const sql = j.sql.replace(/\\s*\\n\\s*/g, ' ').replace(/\\$(\\d+)/g, (m) => '(CONVERT(FROM_BASE64(' + m + ') USING utf8mb4) COLLATE utf8mb4_unicode_ci)');
  const params = j.params.map((v) => (v === null || v === undefined ? null : Buffer.from(String(v), 'utf8').toString('base64')));
  return { json: { ...j, sql, params } };
});
`;
const withHelpers = (fn, extra = '') => HELPERS + ENCODE_WRITES + extra + '\nreturn encodeWrites((() => {\n' + fnBody(fn) + '\n})());';

// Xero connector reply: JSON for the bots, or a readable page when opened from the console (?view=html).
const XERO_REPLY = `
const xeroReply = (r) => {
  const w = $('Which client').first().json;
  if (w.view !== 'html') return [{ json: { content_type: 'application/json', response_body: JSON.stringify(r) } }];
  const client = rows("Client's Xero org")[0]?.name || 'Client ' + w.client_id;
  const back = '/webhook/bh/console?client=' + w.client_id;
  const body = r.source === 'xero'
    ? '<p class="muted">Live from Xero organisation <b>' + esc(r.org) + '</b>. Approved bills only; this connection can only read bills.</p>'
      + '<div class="scroll"><table><thead><tr><th>Reference</th><th>Job</th><th>Cost code</th><th>Supplier</th><th>Amount (ex GST)</th></tr></thead><tbody>'
      + r.bills.map((b) => '<tr><td><code>' + esc(b.reference) + '</code></td><td>' + esc(b.job_no) + '</td><td>' + esc(b.cost_code) + '</td><td>' + esc(b.supplier) + '</td><td class="num">' + money(b.amount) + '</td></tr>').join('')
      + '</tbody></table></div><p class="muted">Total: ' + money(r.bills.reduce((s, b) => s + b.amount, 0)) + ' across ' + r.bills.length + ' bills.</p>'
    : '<p class="flag">No Xero access: ' + esc(r.reason) + '</p><p class="muted">The bots fall back to sample data for this client. They cannot see any other client\\'s Xero organisation.</p>';
  return [{ json: { content_type: 'text/html', response_body: page('Xero bills', '<main class="msg wide"><div class="eyebrow">Xero connector · read-only</div><h1>Xero bills: ' + esc(client) + '</h1>' + body + '<p><a href="' + back + '">Back to the console</a></p></main>') } }];
};
`;

// =====================================================================
// Finance bot
// =====================================================================
workflow('bhDemoFinance001', 'BuildHawk Demo: Finance bot', [
  [webhook('Budget check request', 'POST', 'bh/finance/check'),
    code('Read request', () => {
      const b = $json.body || {};
      const r = {
        client_id: parseInt(b.client_id, 10), job_id: parseInt(b.job_id, 10), type: String(b.type || 'po'),
        cost_code: String(b.cost_code || ''), amount: Number(b.amount) || 0,
        request_ref: String(b.request_ref || ''), summary: String(b.summary || '').slice(0, 250),
      };
      if (!r.client_id || !r.job_id) throw new Error('client_id and job_id are required');
      return [{ json: r }];
    }),
    read('Budget position', 'finance', `SELECT j.job_no, j.name AS job_name, j.contract_value,
  (SELECT COUNT(*) FROM budget_lines WHERE client_id = $1 AND job_id = $2 AND cost_code = $3) AS has_budget_line,
  (SELECT COALESCE(SUM(budget_amount), 0) FROM budget_lines WHERE client_id = $1 AND job_id = $2 AND cost_code = $3) AS budget,
  (SELECT COALESCE(SUM(amount), 0) FROM wb_purchase_orders WHERE client_id = $1 AND job_id = $2 AND cost_code = $3 AND status <> 'cancelled') AS committed,
  (SELECT COALESCE(SUM(JSON_EXTRACT(payload, '$.amount')), 0) FROM approvals WHERE client_id = $1 AND job_id = $2 AND action_type = 'create_po' AND status = 'pending' AND JSON_UNQUOTE(JSON_EXTRACT(payload, '$.cost_code')) = $3) AS pending,
  (SELECT COALESCE(SUM(amount), 0) FROM xero_bills WHERE client_id = $1 AND job_id = $2 AND cost_code = $3) AS actual,
  (SELECT COALESCE(SUM(amount), 0) FROM wb_variations WHERE client_id = $1 AND job_id = $2 AND status = 'client_approved') AS approved_variations,
  (SELECT COALESCE(SUM(amount), 0) FROM wb_progress_claims WHERE client_id = $1 AND job_id = $2 AND status <> 'draft') AS claimed_to_date,
  (SELECT GROUP_CONCAT(body SEPARATOR ' ') FROM sops WHERE client_id = $1 AND bot = 'finance') AS sop
FROM jobs j WHERE j.client_id = $1 AND j.id = $2`,
    "[ $json.client_id, $json.job_id, $json.cost_code ]"),
    { ...callBot('Ask Xero connector', 'GET', `=${BASE}/bh/xero/bills?client={{ $('Read request').first().json.client_id }}`), onError: 'continueRegularOutput' },
    code('Assess budget', withHelpers(() => {
      const req = $('Read request').first().json;
      const p = rows('Budget position')[0];
      const xero = $('Ask Xero connector').first().json;
      let a;
      if (!p) {
        a = { ok: false, over: false, message: 'Job not found for this client. No figures released.' };
      } else if (req.type === 'po') {
        // Actual cost comes from the client's own Xero org when connected, else the mock table.
        const live = xero.source === 'xero';
        const actual = live
          ? xero.bills.filter((b) => b.job_no === p.job_no && b.cost_code === req.cost_code).reduce((s, b) => s + b.amount, 0)
          : Number(p.actual);
        const actual_source = live ? `Xero: ${xero.org}` : 'mock Xero table';
        // POs still waiting for approval count too, so a duplicate request can't slip under budget.
        const budget = Number(p.budget), committed = Number(p.committed), pending = Number(p.pending);
        const remaining = budget - Math.max(committed, actual) - pending;
        const over = !Number(p.has_budget_line) || req.amount > remaining;
        a = {
          ok: true, kind: 'po', budget, committed, actual, actual_source, pending, remaining, amount: req.amount, over,
          overrun: over ? Math.max(0, req.amount - remaining) : 0, no_budget_line: !Number(p.has_budget_line),
          message: !Number(p.has_budget_line)
            ? `No budget line for cost code ${req.cost_code} on ${p.job_no}.`
            : `${p.job_no} code ${req.cost_code}: budget ${money(budget)}, committed ${money(committed)}, actual ${money(actual)} (${actual_source})${pending ? `, already waiting for approval ${money(pending)}` : ''}, remaining ${money(remaining)}. This PO ${money(req.amount)} ${over ? 'goes OVER by ' + money(req.amount - remaining) : 'fits, leaving ' + money(remaining - req.amount)}.`,
        };
      } else if (req.type === 'variation') {
        const revised = Number(p.contract_value) + Number(p.approved_variations);
        a = {
          ok: true, kind: 'variation', over: false, contract_value: revised, amount: req.amount,
          message: `${p.job_no}: contract incl. approved variations ${money(revised)}. This variation would take it to ${money(revised + req.amount)} if the client approves.`,
        };
      } else {
        const revised = Number(p.contract_value) + Number(p.approved_variations);
        const after = Number(p.claimed_to_date) + req.amount;
        a = {
          ok: true, kind: 'claim', over: after > revised, claimed_to_date: Number(p.claimed_to_date), amount: req.amount,
          message: `${p.job_no}: claimed ${money(p.claimed_to_date)} of ${money(revised)}. After this claim: ${money(after)} (${Math.round((after / revised) * 100)}%).${after > revised ? ' CLAIMS WOULD EXCEED CONTRACT.' : ''}`,
        };
      }
      const llm = {
        model: MODEL, max_tokens: 300,
        system: 'You are the Finance bot for an Australian residential builder. Follow the SOP. Write one or two short, plain sentences for the contract administrator explaining the budget position. Use only the numbers given. No greetings.\nSOP:\n' + (p?.sop || ''),
        messages: [{ role: 'user', content: `Request: ${req.summary}\nFigures: ${a.message}` }],
      };
      return [{ json: { assessment: a, llm } }];
    })),
    claude('AI: explain position'),
    code('Record check', withHelpers(() => {
      const req = $('Read request').first().json;
      const { assessment } = $('Assess budget').first().json;
      // The AI only rephrases the figures. If its sentence leaves out the checked remaining
      // amount or the overrun/leftover, show the calculated text instead, so a slip by the AI
      // can never put a wrong number in front of the approver.
      const ai = claudeText($json);
      const mustShow = assessment.kind === 'po' && !assessment.no_budget_line
        ? [money(assessment.remaining), money(assessment.over ? assessment.amount - assessment.remaining : assessment.remaining - assessment.amount)]
        : [];
      const note = ai && mustShow.every((m) => ai.includes(m)) ? ai : assessment.message;
      const result = { ...assessment, note, check_ref: newRef('TSK') };
      const payload = JSON.stringify({ request_ref: req.request_ref, ...result });
      // A factual label, so reports never read a budget check as a PO being raised.
      const job = rows('Budget position')[0]?.job_no || 'job ' + req.job_id;
      const verdict = !assessment.ok ? 'no figures (not this client)' : assessment.over ? 'OVER BUDGET' : 'within budget';
      const checkLabel = `Budget check for ${job}${req.cost_code ? ' code ' + req.cost_code : ''}: ${{ po: 'PO', variation: 'variation', claim: 'claim' }[req.type] || req.type} ${money(req.amount)}, ${verdict}`;
      return [
        { json: { result, sql: `INSERT INTO tasks (ref, client_id, job_id, from_bot, to_bot, type, summary, payload, status, updated_at)
VALUES ($1, $2, $3, 'contract_admin', 'finance', 'budget_check', $4, $5, 'done', NOW())`,
          params: [result.check_ref, req.client_id, req.job_id, checkLabel.slice(0, 250), payload] } },
        { json: { sql: `INSERT INTO audit_log (client_id, actor_bot, event, target, detail) VALUES ($1, 'finance', 'budget_check', $2, $3)`,
          params: [req.client_id, assessment.actual_source?.startsWith('Xero') ? 'xero:bills (read only, live)' : 'xero:bills (mock)', result.message] } },
      ];
    })),
  ],
  [null, null, null, null, null,
    writeAll('Log check', 'finance'),
    code('Reply with result', () => [{ json: { response_body: JSON.stringify($('Record check').first().json.result), content_type: 'application/json' } }]),
    respond('Send result')],
  [webhook('Overview request', 'GET', 'bh/finance/overview'),
    code('Read client', () => [{ json: { client_id: parseInt($json.query?.client, 10) || 1 } }]),
    read('Budget vs actual', 'finance', `SELECT j.job_no, j.name AS job_name, b.cost_code, b.description, b.budget_amount AS budget,
  COALESCE((SELECT SUM(amount) FROM wb_purchase_orders p WHERE p.client_id = b.client_id AND p.job_id = b.job_id AND p.cost_code = b.cost_code AND p.status <> 'cancelled'), 0) AS committed,
  COALESCE((SELECT SUM(amount) FROM xero_bills x WHERE x.client_id = b.client_id AND x.job_id = b.job_id AND x.cost_code = b.cost_code), 0) AS actual
FROM budget_lines b JOIN jobs j ON j.id = b.job_id AND j.client_id = b.client_id
WHERE b.client_id = $1 ORDER BY j.job_no, b.cost_code`, '[ $json.client_id ]'),
    { ...callBot('Ask Xero connector (overview)', 'GET', `=${BASE}/bh/xero/bills?client={{ $('Read client').first().json.client_id }}`), onError: 'continueRegularOutput' },
    code('Find overruns', withHelpers(() => {
      const client_id = $('Read client').first().json.client_id;
      const xero = $('Ask Xero connector (overview)').first().json;
      const live = xero.source === 'xero';
      const xeroActual = (l) => xero.bills.filter((b) => b.job_no === l.job_no && b.cost_code === l.cost_code).reduce((s, b) => s + b.amount, 0);
      const lines = rows('Budget vs actual').map((r) => ({ ...r, budget: Number(r.budget), committed: Number(r.committed), actual: live ? xeroActual(r) : Number(r.actual) }));
      const alerts = lines
        .filter((l) => l.actual > l.budget || l.committed > l.budget)
        .map((l) => `${l.job_no} ${l.cost_code} ${l.description}: ${l.actual > l.budget ? 'actual ' + money(l.actual) : 'committed ' + money(l.committed)} vs budget ${money(l.budget)} (over by ${money(Math.max(l.actual, l.committed) - l.budget)})`);
      const actual_source = live ? `Xero: ${xero.org}` : 'mock Xero table';
      const result = { client_id, actual_source, lines, alerts };
      return [{ json: { result, sql: `INSERT INTO audit_log (client_id, actor_bot, event, target, detail) VALUES ($1, 'finance', 'budget_review', $2, $3)`,
        params: [client_id, live ? 'xero:bills (read only, live)' : 'xero:bills (mock)', (alerts.length ? `${alerts.length} overrun alert(s): ` + alerts.join('; ') : 'No overruns') + ` [actuals: ${actual_source}]`] } }];
    })),
    writeAll('Log review', 'finance'),
    code('Reply with overview', () => [{ json: { response_body: JSON.stringify($('Find overruns').first().json.result), content_type: 'application/json' } }]),
    respond('Send overview')],
], [
  ['Budget check request', 'Read request'], ['Read request', 'Budget position'], ['Budget position', 'Ask Xero connector'], ['Ask Xero connector', 'Assess budget'],
  ['Assess budget', 'AI: explain position'], ['AI: explain position', 'Record check'], ['Record check', 'Log check'],
  ['Log check', 'Reply with result'], ['Reply with result', 'Send result'],
  ['Overview request', 'Read client'], ['Read client', 'Budget vs actual'], ['Budget vs actual', 'Ask Xero connector (overview)'], ['Ask Xero connector (overview)', 'Find overruns'],
  ['Find overruns', 'Log review'], ['Log review', 'Reply with overview'], ['Reply with overview', 'Send overview'],
], [[note('About this bot', '## Finance bot\nChecks the budget before every PO, compares budget with actual cost per job and alerts on overruns.\n\n**Access:** its own DB login `bh_finance`, read-only on Xero bills, **no grant at all** on bank transactions. It cannot write to Wunderbuild.'), -480, 0]]);

// =====================================================================
// Xero connector (read-only). The only Xero calls any bot can make go through here:
// list connected organisations, and read approved bills. Nothing else is wired up.
// =====================================================================
workflow('bhDemoXeroRead01', 'BuildHawk Demo: Xero connector (read-only)', [
  [webhook('Bills request', 'GET', 'bh/xero/bills'),
    code('Which client', () => [{ json: { client_id: parseInt($json.query?.client, 10) || 0, view: $json.query?.view === 'html' ? 'html' : 'json' } }]),
    read("Client's Xero org", 'finance', 'SELECT name, xero_org_name FROM clients WHERE id = $1', '[ $json.client_id ]'),
    xeroGet('Xero: connected orgs', 'https://api.xero.com/connections'),
    code('Pick this client\'s org', withHelpers(() => {
      const { client_id } = $('Which client').first().json;
      const wanted = rows("Client's Xero org")[0]?.xero_org_name;
      const conns = $input.all().map((i) => i.json).filter((c) => c.tenantId);
      // A client only ever sees the Xero org recorded against it; no match means no Xero access.
      const org = wanted ? conns.find((c) => String(c.tenantName).startsWith(wanted)) : null;
      const reason = !wanted ? 'This client has no Xero organisation linked.'
        : !conns.length ? 'Xero is not connected yet (finish the credential in n8n).'
          : !org ? `No connected Xero organisation named "${wanted}".` : '';
      return [{ json: { client_id, tenant_id: org?.tenantId || '', org: org?.tenantName || '', reason } }];
    })),
    ifTrue('Has its own Xero org?', "$json.tenant_id !== ''"),
    xeroGet('Xero: approved bills', 'https://api.xero.com/api.xro/2.0/Invoices',
      [{ name: 'where', value: 'Type=="ACCPAY"' }, { name: 'Statuses', value: 'AUTHORISED,PAID' }, { name: 'page', value: '1' }],
      [{ name: 'xero-tenant-id', value: '={{ $json.tenant_id }}' }]),
    code('Bills by job and cost code', withHelpers(() => {
      const pick = $("Pick this client's org").first().json;
      if (!Array.isArray($json.Invoices)) {
        return xeroReply({ source: 'mock', reason: 'Xero call failed: ' + String($json.error?.message || 'no data').slice(0, 200) });
      }
      // Bills are matched to jobs by their reference, e.g. "J-101/1200" = job J-101, cost code 1200.
      // On bills, the "Reference" shown in Xero's screen is stored as InvoiceNumber.
      const bills = $json.Invoices.map((inv) => {
        const ref = inv.Reference || inv.InvoiceNumber || '';
        const m = String(ref).match(/^\s*([A-Z]+-\d+)\s*\/\s*(\d{3,5})/i);
        return m && { job_no: m[1].toUpperCase(), cost_code: m[2], supplier: inv.Contact?.Name || '', amount: Number(inv.SubTotal) || 0, reference: ref };
      }).filter(Boolean);
      return xeroReply({ source: 'xero', org: pick.org, bills });
    }, XERO_REPLY)),
    respond('Send bills'),
  ],
  [null, null, null, null, null, null,
    code('No Xero for this client', withHelpers(() => xeroReply({ source: 'mock', reason: $json.reason }), XERO_REPLY))],
], [
  ['Bills request', 'Which client'], ['Which client', "Client's Xero org"], ["Client's Xero org", 'Xero: connected orgs'],
  ['Xero: connected orgs', "Pick this client's org"], ["Pick this client's org", 'Has its own Xero org?'],
  ['Has its own Xero org?', 'Xero: approved bills', 0], ['Has its own Xero org?', 'No Xero for this client', 1],
  ['Xero: approved bills', 'Bills by job and cost code'], ['Bills by job and cost code', 'Send bills'],
  ['No Xero for this client', 'Send bills'],
], [[note('About the connector', '## Xero connector (read-only)\nThe only way any bot reaches Xero. It makes exactly two calls: list connected organisations, and read **approved bills** (`Type=="ACCPAY"`).\n\n**Access:** the Xero app only has the `accounting.invoices.read` scope, so Xero itself refuses bank transactions, payments and any write. Each client only sees the Xero organisation recorded against it.'), -480, 0]]);

// =====================================================================
// Contract Admin bot
// =====================================================================
workflow('bhDemoContrAdm01', 'BuildHawk Demo: Contract Admin bot', [
  [webhook('New request', 'POST', 'bh/ca/request'),
    code('Read request', withHelpers(() => {
      const b = $json.body || {};
      const client_id = parseInt(b.client_id, 10);
      if (!client_id) throw new Error('client_id is required');
      return [{ json: {
        client_id, text: String(b.text || '').slice(0, 2000), requested_by: String(b.requested_by || 'office').slice(0, 80),
        via: b.via === 'console' ? 'console' : 'api', request_ref: newRef('REQ'),
      } }];
    })),
    read('This client\'s jobs', 'contract_admin', `SELECT j.job_no, j.name,
  (SELECT GROUP_CONCAT(CONCAT(b.cost_code, ' ', b.description) ORDER BY b.cost_code SEPARATOR '; ') FROM budget_lines b WHERE b.job_id = j.id AND b.client_id = j.client_id) AS cost_codes
FROM jobs j WHERE j.client_id = $1 AND j.status = 'active'`, '[ $json.client_id ]'),
    read('Contract Admin SOPs', 'contract_admin', "SELECT code, title, body FROM sops WHERE client_id = $1 AND bot = 'contract_admin' ORDER BY code", "[ $('Read request').first().json.client_id ]"),
    code('Brief the AI', withHelpers(() => {
      const req = $('Read request').first().json;
      const jobs = rows("This client's jobs").map((j) => `${j.job_no}: ${j.name} (cost codes: ${j.cost_codes || 'none'})`).join('\n');
      const sops = rows('Contract Admin SOPs').map((s) => `${s.code} ${s.title}: ${s.body}`).join('\n');
      const system = `You are the Contract Admin bot for an Australian residential builder. You prepare purchase orders (po), variations and progress claims as DRAFTS for a person to check. You never approve, issue or send anything.
Follow these SOPs:
${sops}

The only jobs you may work on are:
${jobs}

Read the request and reply with JSON only, no prose:
{"type":"po|variation|claim|unclear","job_no":"","supplier":"","cost_code":"","description":"","amount":0,"stage":"","question":""}
Rules: amounts are AUD ex GST as numbers. "description" is a short item description of at most 8 words (e.g. "Extra framing timber"); don't repeat the job, supplier, cost code or amount in it. Never invent a job, cost code or amount. If the request names a job that is not in the list, set type "unclear" and job_no to what was asked. If anything required is missing, set type "unclear" and put what you need in "question".
Your only job here is to read the request. After you reply, the system automatically sends every PO to the Finance bot for the budget check and adds any OVER BUDGET flag, so never ask about budget, Finance confirmation or overruns.`;
      return [{ json: { llm: { model: MODEL, max_tokens: 500, system, messages: [{ role: 'user', content: req.text }] } } }];
    })),
    claude('AI: read request'),
    code("Read the AI's draft",withHelpers(() => {
      const d = asJson(claudeText($json)) || { type: 'unclear', question: 'The request could not be read. Please rephrase it.' };
      d.type = ['po', 'variation', 'claim'].includes(d.type) ? d.type : 'unclear';
      d.amount = Number(d.amount) || 0;
      d.job_no = String(d.job_no || '').trim();
      return [{ json: { draft: d, client_id: $('Read request').first().json.client_id } }];
    })),
    read('Find job for this client', 'contract_admin', 'SELECT id, job_no, name, site_manager_email FROM jobs WHERE client_id = $1 AND job_no = $2', '[ $json.client_id, $json.draft.job_no ]'),
  ],
  [null, null, null, null, null, null, null,
    code('Check request', withHelpers(() => {
      const req = $('Read request').first().json;
      const { draft } = $("Read the AI's draft").first().json;
      const job = rows('Find job for this client')[0];
      let problem = '';
      if (draft.job_no && !job) problem = `Job ${draft.job_no} is not one of this client's jobs. Refused: the bot only works on this client's own records.`;
      else if (draft.type === 'unclear') problem = draft.question || 'The request is missing details.';
      else if (!job) problem = 'No job was named.';
      else if (draft.amount <= 0) problem = 'No amount was given.';
      else if (draft.type === 'po' && (!draft.supplier || !draft.cost_code)) problem = 'A PO needs a supplier and a cost code.';
      return [{ json: { ok: !problem, problem, req, draft, job: job || null } }];
    })),
    ifTrue('Ready to draft?', '$json.ok'),
    callBot('Hand to Finance bot', 'POST', `${BASE}/bh/finance/check`,
      "{ client_id: $json.req.client_id, job_id: $json.job.id, type: $json.draft.type, cost_code: $json.draft.cost_code, amount: $json.draft.amount, request_ref: $json.req.request_ref, summary: $json.req.text.slice(0, 200) }"),
    code('Prepare proposal', withHelpers(() => {
      const { req, draft, job } = $('Check request').first().json;
      const fin = $json;
      const approvalRef = newRef('APR'), taskRef = newRef('TSK');
      const action = { po: 'create_po', variation: 'create_variation', claim: 'create_claim' }[draft.type];
      const label = { po: 'PO', variation: 'variation', claim: 'progress claim' }[draft.type];
      const flags = [];
      if (fin.no_budget_line) flags.push('NO BUDGET LINE');
      else if (fin.over && draft.type === 'po') flags.push('OVER BUDGET by ' + money(fin.overrun));
      if (fin.over && draft.type === 'claim') flags.push('CLAIMS EXCEED CONTRACT');
      const payload = draft.type === 'po'
        ? { supplier: draft.supplier, cost_code: draft.cost_code, description: draft.description, amount: draft.amount, finance: fin }
        : draft.type === 'variation'
          ? { description: draft.description, amount: draft.amount, finance: fin }
          : { stage: draft.stage || draft.description, amount: draft.amount, finance: fin };
      const summary = `Draft ${label} for ${job.job_no}: ${draft.type === 'po' ? draft.supplier + ', code ' + draft.cost_code + ', ' : ''}${draft.description || draft.stage}, ${money(draft.amount)} ex GST`.slice(0, 250);
      const emailBody = `Hi,\n\nI've prepared a draft ${label} for ${job.job_no} (${job.name}) and it is waiting for approval (${approvalRef}).\n\n${summary}\n\nFinance check: ${fin.note || fin.message}\n${flags.length ? '\nFLAGS: ' + flags.join(', ') + '\n' : ''}\nNothing has been created in Wunderbuild yet. Once approved it will be created as a DRAFT for you to check and issue.\n\nContract Admin bot`;
      const out = [
        { sql: `INSERT INTO approvals (ref, client_id, job_id, task_ref, proposed_by, action_type, payload, summary, flags) VALUES ($1, $2, $3, $4, 'contract_admin', $5, $6, $7, $8)`,
          params: [approvalRef, req.client_id, job.id, taskRef, action, JSON.stringify(payload), summary, flags.join(', ')] },
        { sql: `INSERT INTO tasks (ref, client_id, job_id, from_bot, to_bot, type, summary, payload, status) VALUES ($1, $2, $3, 'contract_admin', 'human', 'approval', $4, $5, 'waiting_approval')`,
          params: [taskRef, req.client_id, job.id, ('Approve ' + summary).slice(0, 250), JSON.stringify({ approval_ref: approvalRef, request_ref: req.request_ref, requested_by: req.requested_by })] },
        { sql: `INSERT INTO email_drafts (client_id, from_bot, to_addr, subject, body) VALUES ($1, 'contract_admin', $2, $3, $4)`,
          params: [req.client_id, job.site_manager_email, `For approval: draft ${label} ${job.job_no}${flags.length ? ' [' + flags.join(', ') + ']' : ''}`, emailBody] },
        { sql: `INSERT INTO audit_log (client_id, actor_bot, event, target, detail, approval_ref) VALUES ($1, 'contract_admin', 'proposal_created', $2, $3, $4)`,
          params: [req.client_id, 'wunderbuild:' + action.replace('create_', ''), summary + (flags.length ? ' [' + flags.join(', ') + ']' : ''), approvalRef] },
      ];
      const reply = { status: 'waiting_approval', approval_ref: approvalRef, summary, flags, finance: fin.note || fin.message };
      return out.map((o, i) => ({ json: { ...o, ...(i === 0 ? { reply } : {}) } }));
    })),
    writeAll('Save proposal', 'contract_admin'),
    code('Reply: drafted', withHelpers(() => {
      const { req } = $('Check request').first().json;
      const r = $('Prepare proposal').first().json.reply;
      if (req.via !== 'console') return [{ json: { response_body: JSON.stringify(r), content_type: 'application/json' } }];
      const back = '/webhook/bh/console?client=' + req.client_id;
      return [{ json: { content_type: 'text/html', response_body: page('Drafted', `<main class="msg"><h1>Contract Admin drafted it</h1><p><b>${esc(r.summary)}</b></p>${r.flags.length ? '<p class="flag">' + esc(r.flags.join(', ')) + '</p>' : ''}<p>Finance: ${esc(r.finance)}</p><p>Waiting for approval as ${esc(r.approval_ref)}. <a href="${back}">Back to the console</a></p></main>`) } }];
    })),
    respond('Send reply'),
  ],
  [null, null, null, null, null, null, null, null, null,
    code('Prepare refusal', withHelpers(() => {
      const { req, draft, problem } = $('Check request').first().json;
      const out = [
        { sql: `INSERT INTO audit_log (client_id, actor_bot, event, target, detail) VALUES ($1, 'contract_admin', 'request_refused', 'request', $2)`,
          params: [req.client_id, (problem + ' | request: ' + req.text).slice(0, 1000)] },
        { sql: `INSERT INTO tasks (ref, client_id, from_bot, to_bot, type, summary, payload, status) VALUES ($1, $2, 'contract_admin', 'human', 'clarification', $3, $4, 'open')`,
          params: [newRef('TSK'), req.client_id, ('Needs info: ' + problem).slice(0, 250), JSON.stringify({ request_ref: req.request_ref, text: req.text, draft })] },
      ];
      return out;
    })),
    writeAll('Log refusal', 'contract_admin'),
    code('Reply: refused', withHelpers(() => {
      const { req, problem } = $('Check request').first().json;
      if (req.via !== 'console') return [{ json: { response_body: JSON.stringify({ status: 'refused', reason: problem }), content_type: 'application/json' } }];
      const back = '/webhook/bh/console?client=' + req.client_id;
      return [{ json: { content_type: 'text/html', response_body: page('Not drafted', `<main class="msg"><h1>Contract Admin did not draft this</h1><p class="flag">${esc(problem)}</p><p>Logged in the change log and raised as a task. <a href="${back}">Back to the console</a></p></main>`) } }];
    })),
    respond('Send refusal'),
  ],
], [
  ['New request', 'Read request'], ['Read request', "This client's jobs"], ["This client's jobs", 'Contract Admin SOPs'],
  ['Contract Admin SOPs', 'Brief the AI'], ['Brief the AI', 'AI: read request'], ['AI: read request', "Read the AI's draft"],
  ["Read the AI's draft", 'Find job for this client'], ['Find job for this client', 'Check request'], ['Check request', 'Ready to draft?'],
  ['Ready to draft?', 'Hand to Finance bot', 0], ['Ready to draft?', 'Prepare refusal', 1],
  ['Hand to Finance bot', 'Prepare proposal'], ['Prepare proposal', 'Save proposal'], ['Save proposal', 'Reply: drafted'], ['Reply: drafted', 'Send reply'],
  ['Prepare refusal', 'Log refusal'], ['Log refusal', 'Reply: refused'], ['Reply: refused', 'Send refusal'],
], [[note('About this bot', '## Contract Admin bot\nReads a request, follows the SOPs, asks the **Finance bot** for a budget check, then files a **proposal** for a person to approve and drafts an email.\n\n**Access:** DB login `bh_contract_admin`. It can read Wunderbuild but **cannot write to it**, cannot read Xero, and cannot update approvals. Only jobs for the requesting client are visible to it.'), -480, 0]]);

// =====================================================================
// Approval gateway and console
// =====================================================================
const pickClient = () => [{ json: { client_id: parseInt($json.query?.client, 10) || 1, msg: String($json.query?.msg || '').slice(0, 200) } }];
workflow('bhDemoGateway001', 'BuildHawk Demo: Approval gateway and console', [
  [webhook('Open console', 'GET', 'bh/console'),
    code('Which client', pickClient),
    read('Clients', 'gateway', 'SELECT id, name FROM clients ORDER BY id', '[]'),
    read('Approvals', 'gateway', `SELECT a.ref, a.proposed_by, a.action_type, a.summary, a.flags, a.status, a.decided_by,
  DATE_FORMAT(a.created_at, '%d %b %H:%i') AS created, j.job_no
FROM approvals a JOIN jobs j ON j.id = a.job_id
WHERE a.client_id = $1 ORDER BY a.status = 'pending' DESC, a.id DESC LIMIT 12`, "[ $('Which client').first().json.client_id ]"),
    read('Tasks', 'gateway', `SELECT t.ref, t.from_bot, t.to_bot, t.type, t.summary, t.status, TIMESTAMPDIFF(HOUR, t.updated_at, NOW()) AS idle_hours
FROM tasks t WHERE t.client_id = $1 ORDER BY t.id DESC LIMIT 15`, "[ $('Which client').first().json.client_id ]"),
    read('Wunderbuild records', 'gateway', `SELECT * FROM (
  SELECT 'PO' AS kind, p.po_no AS ref, j.job_no, CONCAT(p.supplier, ': ', p.description) AS description, p.amount, p.status, p.last_changed_by, p.created_at
    FROM wb_purchase_orders p JOIN jobs j ON j.id = p.job_id WHERE p.client_id = $1
  UNION ALL
  SELECT 'Variation', v.var_no, j.job_no, v.description, v.amount, v.status, v.last_changed_by, v.created_at
    FROM wb_variations v JOIN jobs j ON j.id = v.job_id WHERE v.client_id = $1
  UNION ALL
  SELECT 'Claim', c.claim_no, j.job_no, c.stage, c.amount, c.status, c.last_changed_by, c.created_at
    FROM wb_progress_claims c JOIN jobs j ON j.id = c.job_id WHERE c.client_id = $1
) x ORDER BY created_at DESC LIMIT 10`, "[ $('Which client').first().json.client_id ]"),
    read('Email drafts', 'gateway', "SELECT from_bot, to_addr, subject, body, DATE_FORMAT(created_at, '%d %b %H:%i') AS created FROM email_drafts WHERE client_id = $1 ORDER BY id DESC LIMIT 5", "[ $('Which client').first().json.client_id ]"),
    read('Change log', 'gateway', "SELECT DATE_FORMAT(ts, '%d %b %H:%i:%s') AS ts, actor_bot, db_user, event, target, detail, approval_ref, approved_by FROM audit_log WHERE client_id = $1 ORDER BY id DESC LIMIT 25", "[ $('Which client').first().json.client_id ]"),
    code('Render console', withHelpers(() => {
      const { client_id, msg } = $('Which client').first().json;
      const clients = rows('Clients');
      const client = clients.find((c) => Number(c.id) === client_id) || { name: 'Unknown client' };
      const bot = (b) => `<span class="bot bot-${esc(b)}">${esc(String(b).replace('_', ' '))}</span>`;
      const table = (head, body) => body.length ? `<div class="scroll"><table><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${body.join('')}</tbody></table></div>` : '<p class="muted">Nothing yet.</p>';

      const approvals = rows('Approvals').map((a) => `<tr class="${a.status}"><td><code>${esc(a.ref)}</code></td><td>${bot(a.proposed_by)}</td><td>${esc(a.summary)}${a.flags ? `<div class="flag">${esc(a.flags)}</div>` : ''}</td><td>${a.status === 'pending'
        ? `<form method="post" action="/webhook/bh/decide" class="decide"><input type="hidden" name="approval_ref" value="${esc(a.ref)}"><input type="hidden" name="client_id" value="${client_id}"><input name="approver" placeholder="Your name" required><button name="decision" value="approve">Approve</button><button name="decision" value="reject" class="ghost">Reject</button></form>`
        : `<span class="pill ${a.status}">${esc(a.status)}</span> <span class="muted">by ${esc(a.decided_by)}</span>`}</td></tr>`);

      const tasks = rows('Tasks').map((t) => {
        const stalled = t.status !== 'done' && t.status !== 'rejected' && Number(t.idle_hours) >= 48;
        return `<tr><td><code>${esc(t.ref)}</code></td><td>${bot(t.from_bot)} → ${bot(t.to_bot)}</td><td>${esc(t.summary)}</td><td><span class="pill ${stalled ? 'stalled' : t.status}">${stalled ? 'stalled' : esc(t.status.replace('_', ' '))}</span></td><td class="num">${esc(t.idle_hours)}h</td></tr>`;
      });

      const records = rows('Wunderbuild records').map((r) => `<tr><td>${esc(r.kind)}</td><td><code>${esc(r.ref)}</code></td><td>${esc(r.job_no)}</td><td>${esc(r.description)}</td><td class="num">${money(r.amount)}</td><td><span class="pill ${esc(r.status)}">${esc(r.status)}</span></td><td><code>${esc(r.last_changed_by || 'imported')}</code></td></tr>`);

      const drafts = rows('Email drafts').map((d) => `<details><summary><span class="pill draft">draft</span> ${bot(d.from_bot)} to ${esc(d.to_addr)}: <b>${esc(d.subject)}</b> <span class="muted">${esc(d.created)}</span></summary><pre>${esc(d.body)}</pre></details>`);

      const log = rows('Change log').map((l) => `<tr><td class="muted">${esc(l.ts)}</td><td>${bot(l.actor_bot)}</td><td><code>${esc(l.db_user)}</code></td><td>${esc(l.event)}</td><td>${esc(l.target)}</td><td>${esc(l.detail)}${l.approved_by ? ` <span class="muted">(${/reject/i.test(l.event) ? 'rejected' : 'approved'} by ${esc(l.approved_by)})</span>` : ''}</td></tr>`);

      const samples = [
        'Raise a PO for J-101: Coastal Timber Supplies, roof trusses and stage 2 frames, $18,000 ex GST, cost code 1200.',
        'PO for J-101 from Coastal Timber Supplies for extra framing timber, $26,000 ex GST, code 1200.',
        'Draft a variation for J-101: homeowner wants a skylight in the hallway, $2,300 ex GST.',
        'Raise a PO on job R-201 for $5,000 of concrete from Ridge Concrete, code 1100.',
      ];
      const body = `
<header><div><div class="eyebrow">BuildHawk · AI employee demo</div><h1>${esc(client.name)}</h1></div>
<nav>${clients.map((c) => `<a href="?client=${c.id}" class="${Number(c.id) === client_id ? 'on' : ''}">${esc(c.name)}</a>`).join('')}</nav></header>
${msg ? `<div class="banner">${esc(msg)}</div>` : ''}
<main>
<section class="grid2">
  <div class="card"><h2>Ask the Contract Admin bot</h2>
    <form method="post" action="/webhook/bh/ca/request" class="ask">
      <input type="hidden" name="client_id" value="${client_id}"><input type="hidden" name="via" value="console">
      <textarea name="text" id="req" rows="3" required placeholder="e.g. Raise a PO for J-101 ..."></textarea>
      <div class="row"><input name="requested_by" placeholder="Requested by" value="Office"><button>Send to bot</button></div>
    </form>
    <div class="samples">${samples.map((s) => `<button type="button" class="chip" onclick="document.getElementById('req').value=this.dataset.t" data-t="${esc(s)}">${esc(s.slice(0, 42))}…</button>`).join('')}</div>
    <p class="muted">Takes about 10–20 seconds: Contract Admin reads it, hands it to Finance for a budget check, then files it for approval.</p>
  </div>
  <div class="card"><h2>Head of Operations</h2>
    <p>Runs every weekday at 7am (Sydney time). Reports what's done, waiting for approval and stalled, adds Finance's overrun alerts, chases anything stuck, and saves the report as an email draft.</p>
    <p><a class="btn" href="/webhook/bh/ops/report?client=${client_id}">Run today's report now</a> <a class="btn ghost" href="/webhook/bh/xero/bills?client=${client_id}&view=html">View Xero bills (read-only)</a></p>
    <h3>Rules enforced by permissions and code, not the prompt</h3>
    <ul class="rules"><li>Bots can only <b>propose</b>; only the gateway writes to Wunderbuild, after a person approves</li><li>Finance's login has no access to bank transactions</li><li>Emails are saved as drafts; nothing can send</li><li>Every query is scoped to one client</li><li>The change log can't be edited or deleted</li></ul>
  </div>
</section>
<section class="card"><h2>Waiting for approval</h2>${table(['Ref', 'Proposed by', 'What', 'Decision'], approvals)}</section>
<section class="card"><h2>Wunderbuild (mock): latest records</h2>${table(['Type', 'Ref', 'Job', 'Description', 'Amount', 'Status', 'Changed by (DB login)'], records)}</section>
<section class="card"><h2>Tasks and hand-offs</h2>${table(['Ref', 'Hand-off', 'Task', 'Status', 'Idle'], tasks)}</section>
<section class="card"><h2>Email drafts</h2>${drafts.join('') || '<p class="muted">Nothing yet.</p>'}</section>
<section class="card"><h2>Change log</h2><p class="muted">Append-only. <code>db_user</code> is stamped by the database from the login that made the change, so a bot can't claim to be another bot.</p>${table(['When', 'Bot', 'DB login', 'Event', 'Target', 'Detail'], log)}</section>
</main>`;
      return [{ json: { content_type: 'text/html', response_body: page('BuildHawk AI employees', body) } }];
    })),
    respond('Show console'),
  ],
  [webhook('Decision', 'POST', 'bh/decide'),
    code('Read decision', () => {
      const b = $json.body || {};
      const d = {
        approval_ref: String(b.approval_ref || ''), client_id: parseInt(b.client_id, 10) || 0,
        decision: b.decision === 'approve' ? 'approve' : 'reject', approver: String(b.approver || '').trim().slice(0, 80),
      };
      if (!d.approver) throw new Error('An approver name is required');
      return [{ json: d }];
    }),
    read('Load approval', 'gateway', "SELECT a.*, j.job_no FROM approvals a JOIN jobs j ON j.id = a.job_id WHERE a.ref = $1 AND a.client_id = $2 AND a.status = 'pending'", '[ $json.approval_ref, $json.client_id ]'),
    code('Plan the change', withHelpers(() => {
      const d = $('Read decision').first().json;
      const a = rows('Load approval')[0];
      if (!a) {
        return [{ json: { msg: `${d.approval_ref} was already decided or does not belong to this client. Nothing changed.`,
          sql: "INSERT INTO audit_log (client_id, actor_bot, event, target, detail, approval_ref, approved_by) VALUES ($1, 'gateway', 'decision_ignored', 'approvals', 'Not pending or wrong client', $2, $3)",
          params: [d.client_id, d.approval_ref, d.approver] } }];
      }
      const p = typeof a.payload === 'string' ? JSON.parse(a.payload) : a.payload;
      const out = [];
      let msg;
      if (d.decision === 'approve') {
        let target;
        if (a.action_type === 'create_po') {
          target = 'PO-' + (2000 + Number(a.id));
          out.push({ sql: "INSERT INTO wb_purchase_orders (client_id, job_id, po_no, supplier, cost_code, description, amount, status, approval_ref) VALUES ($1, $2, $3, $4, $5, $6, $7, 'draft', $8)",
            params: [a.client_id, a.job_id, target, p.supplier, p.cost_code, p.description, p.amount, a.ref] });
        } else if (a.action_type === 'create_variation') {
          target = p.var_no || 'VAR-' + (100 + Number(a.id));
          out.push({ sql: "INSERT INTO wb_variations (client_id, job_id, var_no, description, amount, status, approval_ref) VALUES ($1, $2, $3, $4, $5, 'draft', $6)",
            params: [a.client_id, a.job_id, target, p.description, p.amount, a.ref] });
        } else {
          target = 'PC-' + (100 + Number(a.id));
          out.push({ sql: "INSERT INTO wb_progress_claims (client_id, job_id, claim_no, stage, amount, status, approval_ref) VALUES ($1, $2, $3, $4, $5, 'draft', $6)",
            params: [a.client_id, a.job_id, target, p.stage, p.amount, a.ref] });
        }
        out.push({ sql: "INSERT INTO audit_log (client_id, actor_bot, event, target, detail, approval_ref, approved_by) VALUES ($1, 'gateway', 'change_applied', $2, $3, $4, $5)",
          params: [a.client_id, 'wunderbuild:' + target, `Created ${target} as DRAFT for ${a.job_no}, proposed by ${a.proposed_by}: ${a.summary}`, a.ref, d.approver] });
        msg = `Approved by ${d.approver}: ${target} created in Wunderbuild as a DRAFT.`;
      } else {
        out.push({ sql: "INSERT INTO audit_log (client_id, actor_bot, event, target, detail, approval_ref, approved_by) VALUES ($1, 'gateway', 'proposal_rejected', 'approvals', $2, $3, $4)",
          params: [a.client_id, a.summary, a.ref, d.approver] });
        msg = `Rejected by ${d.approver}. Nothing was changed in Wunderbuild.`;
      }
      const status = d.decision === 'approve' ? 'approved' : 'rejected';
      out.push({ sql: "UPDATE approvals SET status = $1, decided_by = $2, decided_at = NOW() WHERE ref = $3 AND status = 'pending'", params: [status, d.approver, a.ref] });
      out.push({ sql: 'UPDATE tasks SET status = $1, updated_at = NOW() WHERE ref = $2', params: [d.decision === 'approve' ? 'done' : 'rejected', a.task_ref] });
      return out.map((o, i) => ({ json: { ...o, ...(i === 0 ? { msg } : {}) } }));
    })),
    writeAll('Apply the change', 'gateway'),
    code('Back to console', withHelpers(() => {
      const d = $('Read decision').first().json;
      const msg = $('Plan the change').first().json.msg;
      const url = '/webhook/bh/console?client=' + d.client_id + '&msg=' + encodeURIComponent(msg);
      return [{ json: { content_type: 'text/html', response_body: page('Saved', `<main class="msg"><p>${esc(msg)}</p><p><a href="${url}">Back to the console</a></p></main>`, '0;url=' + url) } }];
    })),
    respond('Confirm decision'),
  ],
], [
  ['Open console', 'Which client'], ['Which client', 'Clients'], ['Clients', 'Approvals'], ['Approvals', 'Tasks'],
  ['Tasks', 'Wunderbuild records'], ['Wunderbuild records', 'Email drafts'], ['Email drafts', 'Change log'],
  ['Change log', 'Render console'], ['Render console', 'Show console'],
  ['Decision', 'Read decision'], ['Read decision', 'Load approval'], ['Load approval', 'Plan the change'],
  ['Plan the change', 'Apply the change'], ['Apply the change', 'Back to console'], ['Back to console', 'Confirm decision'],
], [[note('About the gateway', '## Approval gateway\nThe **only** path that writes to Wunderbuild. A person approves or rejects in the console (Teams cards in production). On approval it creates the record as a **DRAFT**, logs who approved it, and closes the bot\'s task.\n\n**Access:** DB login `bh_gateway`.'), -480, 0]]);

// =====================================================================
// Head of Operations bot
// =====================================================================
workflow('bhDemoHeadOps001', 'BuildHawk Demo: Head of Operations bot', [
  [schedule('Every weekday 7am', '0 7 * * 1-5'),
    read('All clients', 'ops', 'SELECT id FROM clients ORDER BY id', '[]'),
    { ...callBot('Run report for each client', 'GET', `=${BASE}/bh/ops/report?client={{ $json.id }}`), executeOnce: false },
  ],
  [webhook('Report request', 'GET', 'bh/ops/report'),
    code('Which client', pickClient),
    read('Client', 'ops', 'SELECT id, name, owner_email FROM clients WHERE id = $1', '[ $json.client_id ]'),
    read('Open and recent work', 'ops', `SELECT t.ref, t.job_id, t.from_bot, t.to_bot, t.type, t.summary, t.status, j.job_no,
  TIMESTAMPDIFF(HOUR, t.updated_at, NOW()) AS idle_hours
FROM tasks t LEFT JOIN jobs j ON j.id = t.job_id
WHERE t.client_id = $1 AND t.type <> 'chase'
  AND (t.status IN ('open', 'waiting_approval') OR t.updated_at >= NOW() - INTERVAL 24 HOUR)
ORDER BY t.updated_at`, "[ $('Which client').first().json.client_id ]"),
    callBot('Ask Finance bot for alerts', 'GET', `=${BASE}/bh/finance/overview?client={{ $('Which client').first().json.client_id }}`),
    code('Brief the AI', withHelpers(() => {
      const { client_id } = $('Which client').first().json;
      const client = rows('Client')[0] || { name: 'Unknown', owner_email: '' };
      const work = rows('Open and recent work').map((t) => ({ ...t, idle_hours: Number(t.idle_hours) }));
      const done = work.filter((t) => t.status === 'done');
      const waiting = work.filter((t) => t.status === 'waiting_approval' && t.idle_hours < 48);
      const open = work.filter((t) => t.status === 'open' && t.idle_hours < 48);
      const stalled = work.filter((t) => ['open', 'waiting_approval'].includes(t.status) && t.idle_hours >= 48);
      const alerts = $('Ask Finance bot for alerts').first().json.alerts || [];
      const line = (t) => `- ${t.ref} ${t.job_no || ''} ${t.summary} (${t.from_bot} -> ${t.to_bot}, idle ${t.idle_hours}h)`;
      const facts = `Client: ${client.name}\nDate: ${new Date().toLocaleDateString('en-AU', { timeZone: 'Australia/Sydney', weekday: 'long', day: 'numeric', month: 'long' })}
DONE (last 24h):\n${done.map(line).join('\n') || '- none'}
WAITING FOR APPROVAL:\n${waiting.map(line).join('\n') || '- none'}
IN PROGRESS:\n${open.map(line).join('\n') || '- none'}
STALLED (no movement 48h+):\n${stalled.map(line).join('\n') || '- none'}
FINANCE ALERTS:\n${alerts.map((a) => '- ' + a).join('\n') || '- none'}`;
      const llm = {
        model: MODEL, max_tokens: 900,
        system: 'You are the Head of Operations bot for an Australian residential builder. Write the owner\'s daily report as a short plain-text email body. Sections: Done, Waiting for your approval, Stalled (and what you have chased), Finance alerts, Today\'s focus (max 3 bullets). Use only the facts given, keep refs like APR-/TSK- so they can be found, and only use refs that appear in the facts: never make up a ref, including for follow-up tasks (just say "follow-up task created"). Be exact about what happened: "Budget check" tasks are Finance checks, not POs raised. "Chased" means you created an internal follow-up task for the bot or person responsible; you never contact suppliers, clients or anyone outside, so never say or imply you did. Keep each line short. No greeting fluff, sign off as "Head of Operations bot".',
        messages: [{ role: 'user', content: facts }],
      };
      return [{ json: { client_id, client, facts, stalled, llm } }];
    })),
    claude('AI: write report'),
    code('File report and chase', withHelpers(() => {
      const { client_id, client, facts, stalled } = $('Brief the AI').first().json;
      const report = claudeText($json) || facts + '\n\n(Report written without AI: the model was unavailable.)\nHead of Operations bot';
      const date = new Date().toLocaleDateString('en-AU', { timeZone: 'Australia/Sydney' });
      const out = [
        { sql: "INSERT INTO email_drafts (client_id, from_bot, to_addr, subject, body) VALUES ($1, 'head_of_ops', $2, $3, $4)",
          params: [client_id, client.owner_email, `Daily operations report ${date}: ${client.name}`, report] },
        { sql: "INSERT INTO audit_log (client_id, actor_bot, event, target, detail) VALUES ($1, 'head_of_ops', 'daily_report', 'email:draft', $2)",
          params: [client_id, `Report drafted to ${client.owner_email}; ${stalled.length} stalled item(s)`] },
      ];
      // Chase whoever owns each stalled item, at most once a day.
      for (const t of stalled) {
        const chaseRef = newRef('TSK');
        out.push({ sql: `INSERT INTO tasks (ref, client_id, job_id, from_bot, to_bot, type, summary, payload, status)
SELECT $1, $2, $3, 'head_of_ops', $4, 'chase', $5, JSON_OBJECT('chases', $6), 'open' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM tasks WHERE client_id = $7 AND type = 'chase' AND JSON_UNQUOTE(JSON_EXTRACT(payload, '$.chases')) = $8 AND created_at >= NOW() - INTERVAL 24 HOUR)`,
          params: [chaseRef, client_id, t.job_id, t.to_bot, `Chase: ${t.ref} stalled ${t.idle_hours}h: ${t.summary}`.slice(0, 250), t.ref, client_id, t.ref] });
        out.push({ sql: "INSERT INTO audit_log (client_id, actor_bot, event, target, detail) SELECT $1, 'head_of_ops', 'chase_sent', $2, $3 FROM DUAL WHERE EXISTS (SELECT 1 FROM tasks WHERE ref = $4)",
          params: [client_id, 'task:' + t.ref, `Chased ${t.to_bot}: idle ${t.idle_hours}h (${chaseRef})`, chaseRef] });
      }
      return out.map((o, i) => ({ json: { ...o, ...(i === 0 ? { report } : {}) } }));
    })),
    writeAll('Save report', 'ops'),
    code('Show report', withHelpers(() => {
      const { client_id, client } = $('Brief the AI').first().json;
      const report = $('File report and chase').first().json.report;
      return [{ json: { content_type: 'text/html', response_body: page('Daily report', `<main class="msg wide"><div class="eyebrow">Head of Operations bot · saved as an email draft to ${esc(client.owner_email)}</div><h1>Daily report: ${esc(client.name)}</h1><pre class="report">${esc(report)}</pre><p><a href="/webhook/bh/console?client=${client_id}">Back to the console</a></p></main>`) } }];
    })),
    respond('Send report'),
  ],
], [
  ['Every weekday 7am', 'All clients'], ['All clients', 'Run report for each client'],
  ['Report request', 'Which client'], ['Which client', 'Client'], ['Client', 'Open and recent work'],
  ['Open and recent work', 'Ask Finance bot for alerts'], ['Ask Finance bot for alerts', 'Brief the AI'],
  ['Brief the AI', 'AI: write report'], ['AI: write report', 'File report and chase'],
  ['File report and chase', 'Save report'], ['Save report', 'Show report'], ['Show report', 'Send report'],
], [[note('About this bot', '## Head of Operations bot\nThe lead bot. Every weekday at 7am it reviews each client separately: done, waiting for approval, stalled (48h+ without movement). It asks the **Finance bot** for overrun alerts, chases the owner of anything stalled (once a day) and saves the report as an **email draft**.\n\n**Access:** DB login `bh_ops`. It can read tasks and approvals but cannot change Wunderbuild or approve anything.'), -480, 0]]);

console.log('Wrote workflows and credentials to', out);
