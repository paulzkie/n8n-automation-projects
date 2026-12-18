#!/usr/bin/env bash
# Starts the demo's own n8n instance on port 5690 and makes sure its owner login exists
# (see N8N_OWNER_EMAIL / N8N_OWNER_PASSWORD in .env.demo).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/demo-env.sh
bash scripts/setup-owner.sh &
echo "Console: http://localhost:$N8N_PORT/webhook/bh/console"
exec n8n start
