#!/usr/bin/env bash
# Sets up a separate n8n instance for the demo (its own data folder, port 5690), so your
# main ~/.n8n instance and its active workflows are never touched.
# It copies only the AI credential across (still encrypted) and keeps a connected Xero one.
# Stop the demo n8n before re-running; start it with scripts/start.sh.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/demo-env.sh
# Keep your connected Xero credential (still encrypted) across the rebuild below.
if [ -f "$N8N_USER_FOLDER/.n8n/database.sqlite" ]; then
  n8n export:credentials --id=bhXeroOAuth00001 --output=n8n/xero-credential.keep.json >/dev/null 2>&1 || true
fi
# Always start the demo instance clean: re-importing over an existing one can leave n8n
# running an older copy of a workflow.
rm -rf "$N8N_USER_FOLDER" && mkdir -p "$N8N_USER_FOLDER"

if [ "${BH_LLM:-openai}" = anthropic ]; then DEFAULT_AI_CRED=lODriTOFeqYoV4Ku; else DEFAULT_AI_CRED=LkEtBbaBiOvvL5mO; fi
N8N_USER_FOLDER="$HOME" n8n export:credentials --id="${BH_AI_CRED_ID:-$DEFAULT_AI_CRED}" --output=n8n/ai-credential.json >/dev/null

node scripts/build-workflows.mjs
n8n import:credentials --input=n8n/ai-credential.json
n8n import:credentials --input=n8n/credentials.json
rm -f n8n/ai-credential.json
if [ -s n8n/xero-credential.keep.json ]; then
  n8n import:credentials --input=n8n/xero-credential.keep.json
else
  n8n import:credentials --input=n8n/xero-credential-stub.json
fi
for wf in bhDemoXeroRead01 bhDemoFinance001 bhDemoContrAdm01 bhDemoGateway001 bhDemoHeadOps001; do
  n8n import:workflow --input="n8n/$wf.json"
  n8n publish:workflow --id="$wf"
done
# Imports leave n8n flagged as "owner set up" with no usable login; reset so start.sh can create it.
n8n user-management:reset >/dev/null
echo "Done. Run scripts/start.sh, then open http://localhost:$N8N_PORT/webhook/bh/console"
