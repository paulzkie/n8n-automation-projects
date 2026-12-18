# Environment for the demo's own n8n instance. Sourced by install.sh and start.sh.
DEMO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export N8N_USER_FOLDER="$DEMO_ROOT/.n8n-demo"
export N8N_PORT="${N8N_PORT:-5690}"
export GENERIC_TIMEZONE="Australia/Sydney"
export N8N_DIAGNOSTICS_ENABLED=false
export N8N_PERSONALIZATION_ENABLED=false
# Same key as the main instance, so the copied Anthropic credential can be decrypted.
export N8N_ENCRYPTION_KEY="$(node -e "console.log(JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8')).encryptionKey)" "$HOME/.n8n/config")"
mkdir -p "$N8N_USER_FOLDER"
