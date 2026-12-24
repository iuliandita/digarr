#!/bin/sh
set -eu
umask 077

option() {
  bun -e 'const o = await Bun.file("/data/options.json").json(); console.log(o[process.argv[1]] ?? "")' "$1"
}

# A new key could not decrypt what the old one saved.
if [ ! -s /data/encryption_key ]; then
  if [ -n "$(ls -A "$DB_PATH" 2>/dev/null)" ]; then
    echo 'The database exists but /data/encryption_key is missing. Restore the add-on from a backup.' >&2
    exit 1
  fi
  head -c 32 /dev/urandom | base64 >/data/encryption_key.new
  mv /data/encryption_key.new /data/encryption_key
fi

mkdir -p "$DB_PATH" "$DIGARR_BACKUP_DIR"
chown -R bun:bun "$DB_PATH" "$DIGARR_BACKUP_DIR"

DIGARR_ENCRYPTION_KEY=$(cat /data/encryption_key)
ALLOWED_ORIGIN=$(option allowed_origin)
ALLOWED_ORIGIN=${ALLOWED_ORIGIN%/}
MCP_TOKEN=$(option mcp_token)
export DIGARR_ENCRYPTION_KEY ALLOWED_ORIGIN

if [ -n "$MCP_TOKEN" ]; then
  # shellcheck disable=SC2016
  MCP_TOKEN=$MCP_TOKEN MCP_URL="http://$(hostname):3000/api/v1/mcp" bun -e '
    const res = await fetch("http://supervisor/discovery", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.SUPERVISOR_TOKEN}` },
      body: JSON.stringify({
        service: "mcp",
        config: { url: process.env.MCP_URL, token: process.env.MCP_TOKEN },
      }),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
  ' || echo 'Could not offer the MCP server to Home Assistant.' >&2
fi

unset SUPERVISOR_TOKEN HASSIO_TOKEN MCP_TOKEN
exec su -s /bin/sh bun -c 'exec bun dist/server/index.js'
