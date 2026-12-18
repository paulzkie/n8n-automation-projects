#!/usr/bin/env bash
# Creates the demo n8n's local owner account once n8n is up (no-op if it already exists).
# The login is generated once and kept in .env.demo.
cd "$(dirname "$0")/.."
PORT="${N8N_PORT:-5690}"
grep -q '^N8N_OWNER_EMAIL=' .env.demo || echo "N8N_OWNER_EMAIL=owner@buildhawk-demo.test" >> .env.demo
grep -q '^N8N_OWNER_PASSWORD=' .env.demo || echo "N8N_OWNER_PASSWORD=Bh$(node -e "process.stdout.write(require('crypto').randomBytes(12).toString('base64url'))")9a" >> .env.demo
E=$(grep '^N8N_OWNER_EMAIL=' .env.demo | cut -d= -f2-)
P=$(grep '^N8N_OWNER_PASSWORD=' .env.demo | cut -d= -f2-)
# /healthz answers before the REST API is ready, so retry until setup succeeds or is already done.
for _ in $(seq 1 120); do
  out=$(curl -s -m 5 -X POST "localhost:$PORT/rest/owner/setup" -H "Content-Type: application/json" \
    -d "{\"email\":\"$E\",\"firstName\":\"Demo\",\"lastName\":\"Owner\",\"password\":\"$P\"}" || true)
  case "$out" in *'"data"'*|*'already setup'*) exit 0 ;; esac
  sleep 1
done
