#!/usr/bin/env bash
# Resolve every supported combination of the Compose files in deploy/docker.
set -euo pipefail

cd "$(dirname "$0")/../../deploy/docker"

export COMPOSE_PROFILES='*'
export MUSIC_DIR=/music DOWNLOADS_DIR=/downloads
export DIGARR_DOMAIN=digarr.example.com APPS_NETWORK=media

for base in docker-compose.pglite.yml docker-compose.yml; do
  for proxy in '' :docker-compose.caddy.yml :docker-compose.traefik.yml; do
    for apps in '' :docker-compose.apps.yml :docker-compose.existing-network.yml; do
      export COMPOSE_FILE="$base$proxy$apps"
      config=$(docker compose config --format json)
      echo "ok $COMPOSE_FILE"
      # A proxy must be the only way in, and sign-in must use its address.
      if [ -n "$proxy" ]; then
        jq -e '.services.app
          | (.ports // [] | length) == 0
            and .environment.ALLOWED_ORIGIN == "https://digarr.example.com"
            and .environment.DIGARR_ALLOW_INSECURE_COOKIES == "false"' <<< "$config" > /dev/null
      fi
      # The port override must not give postgres a way out, and stays on loopback.
      if [ "$base" = docker-compose.yml ]; then
        export COMPOSE_FILE="$COMPOSE_FILE:docker-compose.pgport.yml"
        config=$(docker compose config --format json)
        echo "ok $COMPOSE_FILE"
        jq -e '.networks.backend.internal == true
          and (.services.postgres.networks | keys) == ["backend"]
          and (.services.postgres.ports // [] | length) == 0
          and (.services.pgport.ports | map(.host_ip) == ["127.0.0.1"])' <<< "$config" > /dev/null
      fi
    done
  done
done
