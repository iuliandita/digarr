# Docker deployment

This directory contains the Docker Compose stacks for running Digarr in
production or local development. Use Docker Compose 2.24.0 or newer: the stacks use optional `env_file` entries. Check with `docker compose version`. On an older installation, upgrade Compose or replace the optional entry with `env_file: [".env"]` and keep a protected `.env` file present.

For a new single-host installation, PGlite is the simplest starting point. Choose PostgreSQL when you need a separate database service and its standard backup and administration tools. Two bases are provided:

- `docker-compose.yml` - the default. Runs the app plus a bundled
  PostgreSQL container, sharing a single password secret. The database lives in
  the `pgdata` volume and persists across image re-pulls.
- `docker-compose.pglite.yml` - single container with the embedded PGlite
  database (real PostgreSQL compiled to Wasm, in-process). No database sidecar,
  no database-password secret. Data lives in the `data` volume.

An external PostgreSQL (via `DATABASE_URL`) must be version 15 or newer: migrations create `NULLS NOT DISTINCT` unique indexes. The bundled stack pins PostgreSQL 17.

The container build and both runtime variants pin a Bun version and
flavor-specific multi-platform digests in the `Dockerfile`. A runtime-only update
adds no settings or database migration; use the existing backup and rollback
guidance for the complete release batch.

## Production

The Compose stacks publish port 3000 on all host interfaces. Restrict access until the intended admin account exists and you have verified it. Configured admin creation finishes before HTTP opens; with no users, set both `DIGARR_INITIAL_USERNAME` and `DIGARR_INITIAL_PASSWORD` (at least 12 characters), or leave both unset for manual registration. Partial or short first-boot credentials stop startup, and existing users make these variables a no-op. For access only from this computer, change the published port to `127.0.0.1:3000:3000`. See [bootstrap recovery](../../docs/OPERATIONS.md#unattended-setup).

Before starting either stack, copy `.env.example` to `.env`. Set `ALLOWED_ORIGIN` to the exact browser URL, with no trailing slash, and restrict access to this file. The PGlite stack [creates its own encryption key](../../docs/AUTHENTICATION.md#encryption-key). For the PostgreSQL stack, [generate one](../../docs/AUTHENTICATION.md#generate-a-new-encryption-key) and save it as `DIGARR_ENCRYPTION_KEY` in `.env` with a trusted editor. Keep a separate backup of the key. For deliberate plain-HTTP access, also set `DIGARR_ALLOW_INSECURE_COOKIES=true`; HTTPS deployments should leave it false. See [authentication](../../docs/AUTHENTICATION.md#public-origin-and-reverse-proxies).

Open the WebUI and create the first account or sign in before completing the wizard. Pick the apps you run and use Test Connection on each one. Use addresses the container can reach, such as `http://plex:32400` for an app in the same Docker network or your server's IP address; `localhost` is the Digarr container itself. The wizard fills in the address when an app answers under its usual container name in the same network. All chosen apps save together with the setup settings; if saving fails, correct the problem and retry. Environment-based bootstrap remains separate.

### Embedded PGlite (single container)

```
cd deploy/docker
docker compose -f docker-compose.pglite.yml up -d
```

No secret to create and no separate database container. The app stores its
data in the `data` volume; `backups` holds the pre-migration auto-backups.

### Bundled PostgreSQL (default)

For a first installation, create and edit the database-password file before starting. On upgrades, reuse the existing file and encryption key.

```sh
(
set -e
cd deploy/docker
mkdir -p secrets
chmod 700 secrets
# Set ONE database password -- both Postgres and the app read this single file.
(set -C; umask 077 && printf '%s\n' 'change-this-password' > secrets/postgres_password)
vi secrets/postgres_password
# Digarr runs as UID 1000 and must be able to read this protected file.
sudo chown 1000:1000 secrets/postgres_password
# Use the .env configured above; do not overwrite it.
docker compose up -d
)
```

Services run on an isolated internal `backend` network; only `app` is exposed
on the host via `frontend`. The default image is the alpine variant; pull a
specific tag or swap in the `-debian` variant by editing `docker-compose.yml`.

When a reverse proxy or TLS terminator publishes Digarr on a different origin,
set `ALLOWED_ORIGIN` in `.env` to that exact external `https://` origin. Browser
session cookies and CSRF checks use its scheme and host. Production cookies stay
`Secure` even though the proxy reaches the container over HTTP, so an HTTPS
public origin needs no further flag. See
[Authentication](../../docs/AUTHENTICATION.md#public-origin-and-reverse-proxies).

An HTTPS public origin is strongly preferred. If you intentionally open the
production container directly over plain HTTP, use the `.env` configured above and
set `DIGARR_ALLOW_INSECURE_COOKIES=true` with a matching `http://`
`ALLOWED_ORIGIN`; otherwise the browser rejects the `Secure` session cookie.
Direct HTTP exposes the session cookie to network interception.

## Add your music apps or HTTPS

Four optional files build on either base. Pick what you need in `.env`, then run `docker compose up -d`. You need the base file, the optional files you use, and `.env` in one folder.

| File | Use it to |
| --- | --- |
| `docker-compose.apps.yml` | Run Lidarr, slskd, Navidrome, Jellyfin, Emby or Plex next to Digarr |
| `docker-compose.existing-network.yml` | Connect Digarr to apps you already run in Docker |
| `docker-compose.caddy.yml` | Get HTTPS with an included Caddy |
| `docker-compose.traefik.yml` | Get HTTPS through a Traefik you already run |

If you already have a Digarr installation, keep the same folder, base file, and `.env`, so it keeps its data. List the files in `COMPOSE_FILE` with the base first. Use that setting for backups and updates too: in the commands below, leave out the `-f` options.

### Start the apps with Digarr

Create the music and downloads folders first, owned by the user in `PUID` and `PGID`. For a stack with Lidarr and Navidrome, add this to `.env`:

```sh
COMPOSE_FILE=docker-compose.pglite.yml:docker-compose.apps.yml
COMPOSE_PROFILES=lidarr,navidrome
MUSIC_DIR=/srv/music
DOWNLOADS_DIR=/srv/downloads
```

The setup wizard finds these apps and fills in their addresses. Open each app once to finish its own setup and get its API key or login. Use `/music` as the music folder in every app.

- **Other devices:** the apps are only reachable from this computer. Set `APPS_BIND` to the server's LAN address to open them from your phone or another computer, after you set a login in each app.
- **slskd:** set `SLSKD_PASSWORD`, `SLSKD_API_KEY` (at least 16 characters) and your Soulseek account in `.env` before the first start. Without a password, slskd uses its default login `slskd` / `slskd`. It shares your music folder on Soulseek and opens port 50300 for that. In Digarr, use `/downloads` as the download folder that Lidarr sees.
- **Jellyfin and Emby:** Emby uses port 8097 on your computer, so both can run together. Digarr reaches either one on port 8096.
- **Updates:** the apps use their `latest` images. Back them up with their own tools; the Digarr backup does not include them.

### Connect to apps you already run

Find the network your apps use with `docker network ls`, then add:

```sh
COMPOSE_FILE=docker-compose.pglite.yml:docker-compose.existing-network.yml
APPS_NETWORK=media_default
```

Digarr then reaches your apps by container name, such as `http://lidarr:8686`. A reverse proxy in that network can forward to `http://digarr:3000`; set `ALLOWED_ORIGIN` to its HTTPS address.

### HTTPS with Caddy or Traefik

Both files close the direct port 3000 and set `ALLOWED_ORIGIN` from `DIGARR_DOMAIN`, so Digarr only opens at `https://` and that name. Create your admin account before the address is reachable from the internet, or set the [initial admin](../../docs/OPERATIONS.md#unattended-setup) in `.env`.

With Caddy, point the domain to your server and open ports 80 and 443. Caddy gets the certificate itself:

```sh
COMPOSE_FILE=docker-compose.pglite.yml:docker-compose.caddy.yml
DIGARR_DOMAIN=digarr.example.com
```

With Traefik, use `docker-compose.traefik.yml` instead. It expects a network named `traefik`, an entry point named `websecure` and a certificate resolver named `letsencrypt`; change them with `TRAEFIK_NETWORK`, `TRAEFIK_ENTRYPOINT` and `TRAEFIK_CERTRESOLVER`.

You can combine the files, for example `docker-compose.pglite.yml:docker-compose.apps.yml:docker-compose.caddy.yml`. The proxies publish only Digarr, not the other apps.

## Back up and update

Application JSON exports preserve persistent application state, with optional artist metadata caches; they exclude sessions, pending authorizations, and schema history. For exact rollback, back up the database consistently and keep the matching encryption key separately. Required automatic-backup failures stop migrations; see the recovery guide for the explicit native-backup procedure when an older schema cannot be read. See [backup boundaries](../../docs/guides/switching-backends.md#backup-boundaries-and-recovery). Keep the same Compose project directory and volume names when recreating services; do not use `docker compose down -v` unless you intend to delete the data.

**Upgrading from v1.19.0 to v2.0.x:** follow the [combined migration procedure](../../docs/OPERATIONS.md#upgrading-from-v1190-to-v200) before pulling the new app image. Migrations 0052/0053/0054 add digest positions, saved export bindings, and exact OIDC identities. First verify a native backup by restoring it separately. v2.0.1 and later snapshot the old schema without an override. Only v2.0.0 as released cannot read the new fields/tables; for that version, set `DIGARR_AUTO_BACKUP=false` for this one upgrade and re-enable it afterward. Legacy SSO bindings need verified historical-issuer recovery. Rollback uses the previous image with a separate restored database and original key; never point an older subject-only image at migrated identities.

### Compose database backups

Run these commands from your existing Compose project directory containing `.env` and the downloaded Compose files. Source-checkout users first run `cd deploy/docker` from the repository root. Retain every `-f` override and any project-name option used for your installation in every command below so the backup uses the existing database and volumes.

Stop every app instance and any other database writers for the backup. The commands below stop the bundled `app` service and leave it stopped on failure. Each block runs in a subshell, protects new files, and refuses to overwrite an existing backup.

For the bundled PostgreSQL stack, leave the `postgres` service running:

```sh
(
  set -eu
  set -C
  umask 077
  backup_dir="$HOME/digarr-backups"
  install -d -m 700 "$backup_dir"
  backup_file="$backup_dir/postgres-$(date -u +%Y%m%dT%H%M%SZ).dump"
  docker compose -f docker-compose.yml stop app
  docker compose -f docker-compose.yml exec -T postgres \
    sh -c 'pg_dump -Fc -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
    > "$backup_file"
  test -s "$backup_file"
  docker compose -f docker-compose.yml exec -T postgres \
    pg_restore --list < "$backup_file" > /dev/null
  printf 'Verified backup listing: %s\n' "$backup_file"
)
```

For embedded PGlite, the one-off container mounts the same data volume without starting the app or its dependencies:

```sh
(
  set -eu
  set -C
  umask 077
  backup_dir="$HOME/digarr-backups"
  install -d -m 700 "$backup_dir"
  backup_file="$backup_dir/pglite-$(date -u +%Y%m%dT%H%M%SZ).tar"
  docker compose -f docker-compose.pglite.yml stop app
  docker compose -f docker-compose.pglite.yml run -T --rm --no-deps \
    --entrypoint tar app -C /app/data -cf - . > "$backup_file"
  test -s "$backup_file"
  tar -tf "$backup_file"
  printf 'Verified backup listing: %s\n' "$backup_file"
)
```

Check that the PGlite listing contains your database files. A successful listing checks archive readability, not application recovery. Copy the backup off the host, along with separate protected recovery material containing the exact encryption-key bytes, Compose configuration, `.env`, and database credentials. Test a restore into a separate database or data volume with a compatible image and the matching key before relying on it. Never point a recovery test at the live database or volume.

Only after these checks succeed, restart the existing app with the matching command:

```sh
# Bundled PostgreSQL
docker compose -f docker-compose.yml start app
# Embedded PGlite
docker compose -f docker-compose.pglite.yml start app
```

Run only the command for your stack. If a backup check fails, keep the app stopped while resolving it; do not proceed with an update. Once recovery is verified, pull and recreate only the app, retaining your existing overrides:

```sh
# Bundled PostgreSQL
docker compose -f docker-compose.yml pull app
docker compose -f docker-compose.yml up -d --no-deps app
# Embedded PGlite
docker compose -f docker-compose.pglite.yml pull app
docker compose -f docker-compose.pglite.yml up -d --no-deps app
```

Run only the pair for your stack. Check `/health`, confirm the intended database backend, and sign in. Keep the previous image and backup until the upgrade is verified. PostgreSQL server upgrades need their own version-compatible procedure; these commands update only Digarr. An older app image may require restoring its compatible database backup after migrations.

### Restore a complete database backup

These steps use the existing Compose project and retain the old database or volume. Keep all app instances and other writers stopped through recovery. Use an image compatible with the backup and the exact encryption-key bytes saved with it. Before starting a restored app, decide whether it should resume scheduled work and connected-service writes; a recovery test should be isolated from those services.

For bundled PostgreSQL, select your custom-format dump and restore into a new database. `createdb` fails if `digarr_recovery` already exists; choose another unused name instead of dropping existing data. Use the same PostgreSQL major version as the backup source, or follow PostgreSQL's upgrade procedure separately.

```sh
(
  set -eu
  backup_file="$HOME/digarr-backups/postgres-REPLACE_WITH_TIMESTAMP.dump"
  test -s "$backup_file"
  docker compose -f docker-compose.yml stop app
  docker compose -f docker-compose.yml exec -T postgres \
    sh -c 'createdb -U "$POSTGRES_USER" digarr_recovery'
  docker compose -f docker-compose.yml exec -T postgres \
    sh -c 'pg_restore --exit-on-error --no-owner --no-privileges -U "$POSTGRES_USER" -d digarr_recovery' \
    < "$backup_file"
  docker compose -f docker-compose.yml exec -T postgres \
    sh -c 'psql -U "$POSTGRES_USER" -d digarr_recovery -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM users"'
)
```

If any step fails, leave the app stopped and preserve both databases. To use the restored database, set `DB_NAME=digarr_recovery` in the project's `.env`, retain the matching encryption key, and run `docker compose -f docker-compose.yml up -d postgres app`. Recreating both services updates their database-name environment; the old database remains in the same PostgreSQL volume. Do not set a conflicting `DATABASE_URL` in `.env`.

For PGlite, select the archive and extract it into a new named volume. This uses the existing app image only as an archive tool, with root access limited to preparing the new volume; the app still runs as UID 1000. Only restore archives you trust.

```sh
(
  set -eu
  backup_file="$HOME/digarr-backups/pglite-REPLACE_WITH_TIMESTAMP.tar"
  test -s "$backup_file"
  docker compose -f docker-compose.pglite.yml stop app
  digarr_image=$(docker compose -f docker-compose.pglite.yml images -q app)
  test -n "$digarr_image"
  if docker volume inspect digarr-recovery-data > /dev/null 2>&1; then
    printf '%s\n' 'digarr-recovery-data already exists; choose a new volume name.' >&2
    exit 1
  fi
  docker volume create digarr-recovery-data
  docker run --rm -i --user 0:0 --network none \
    -v digarr-recovery-data:/app/data --entrypoint sh "$digarr_image" \
    -c 'tar -C /app/data -xf - && chown -R 1000:1000 /app/data' < "$backup_file"
)
```

If extraction fails, keep the app stopped and use another fresh volume for the next attempt. Save this volume override as `recovery.override.yml`:

```yaml
services:
  app:
    volumes:
      - digarr-recovery-data:/app/data
volumes:
  digarr-recovery-data:
    external: true
```

The archive includes the key file Digarr created. If you set `DIGARR_ENCRYPTION_KEY` yourself, keep that key in `.env`. Ensure no PostgreSQL connection variables select another backend, and start only the restored app:

```sh
docker compose -f docker-compose.pglite.yml -f recovery.override.yml up -d --no-deps app
```

Retain this override in every later Compose command, including backups and updates. It replaces only the `/app/data` mount; the original volume is preserved. For the named-volume `docker run` installation below, use the same extraction procedure with the saved image ID and archive, then recreate the app using `-v digarr-recovery-data:/app/data` and, if you have one, the original protected `digarr.env`.

For either backend, check `/health`, sign in, and confirm expected users, recommendations, and settings before reopening access. Retain the original backup and database until recovery is verified. The dump/restore and PGlite archive mechanics were checked with synthetic data; this is not a claim of live provider, NAS, or full application recovery validation.

### Named-volume `docker run` backup

For the README's named-volume `docker run` example, stop the app before archiving its PGlite files. Installations made before v2.9.0 also have a `digarr.env` file with the encryption key:

```sh
(
set -eu
set -C
umask 077
install -d -m 700 "$HOME/digarr-backups"
backup_file="$HOME/digarr-backups/docker-run-pglite-$(date -u +%Y%m%dT%H%M%SZ).tar"
digarr_image=$(docker inspect --format '{{.Image}}' digarr)
docker stop digarr
docker run --rm --volumes-from digarr:ro --entrypoint tar "$digarr_image" \
  -C /app/data -cf - . > "$backup_file"
test -s "$backup_file"
tar -tf "$backup_file"
printf '%s\n' "$digarr_image" > "$backup_file.image-id"
printf 'Verified backup listing: %s\nImage ID saved in: %s.image-id\n' "$backup_file" "$backup_file"
)
```

Check that the archive command succeeds and the listing contains your database files. If it fails, keep the app stopped while resolving the backup failure before updating. Copy the archive, its `.image-id` sidecar, and, if you have it, a separate protected copy of `digarr.env` off the host. The archive holds both the database and the key file Digarr created, so anyone who has it can read your saved credentials; store it protected. The image ID identifies the local image used for recovery; retain that image locally or record an available compatible release tag too. Test recovery into a separate volume before relying on the backup.

Then recreate the container with the same volumes. If you have a `digarr.env` file from an earlier quick start, run this in its folder and add `--env-file ./digarr.env` to `docker run`; without it, Digarr stops with a message about the missing key:

```sh
docker pull docker.io/iuliandita/digarr:latest
docker rm digarr
docker run -d --name digarr --restart unless-stopped -p 127.0.0.1:3000:3000 \
  -e ALLOWED_ORIGIN=http://127.0.0.1:3000 \
  -e DIGARR_ALLOW_INSECURE_COOKIES=true \
  -v digarr-data:/app/data -v digarr-backups:/app/backups \
  docker.io/iuliandita/digarr:latest
docker logs --tail 100 digarr
```

`docker rm` without `-v` preserves these named volumes. This command matches the README example, which used `http://localhost:3000` before v2.8.1. If you keep the old address, leave `ALLOWED_ORIGIN` as it was; if you switch to `127.0.0.1`, open that address and sign in again. Retain your own ports, origin, environment, mounts, and restart policy if you changed them. Check `/health` and sign in after startup. Keep the previous image ID until the upgrade is verified. An older image may be incompatible with a migrated database; [recovery](../../docs/guides/switching-backends.md#backup-boundaries-and-recovery) can require restoring a compatible database backup rather than changing the image tag.

## Open Digarr from other devices

The README quick start publishes port 3000 on `127.0.0.1`, so only the computer running Docker can reach it. To open Digarr from a phone or another computer, recreate the container with a new port binding and a matching `ALLOWED_ORIGIN`. Create your admin account first, because the first account becomes admin.

Your data and the encryption key stay in the two named volumes. If you have a `digarr.env` file from an earlier quick start, run the command in its folder and add `--env-file ./digarr.env` to `docker run`.

### With HTTPS (recommended)

Use this when a reverse proxy such as Caddy, Traefik, or Nginx runs directly on the same computer and forwards `https://digarr.example.com` to `127.0.0.1:3000`. The port stays private, and only the address changes:

```sh
docker stop digarr && docker rm digarr
docker run -d --name digarr --restart unless-stopped -p 127.0.0.1:3000:3000 \
  -e ALLOWED_ORIGIN=https://digarr.example.com \
  -v digarr-data:/app/data -v digarr-backups:/app/backups \
  docker.io/iuliandita/digarr:latest
```

If the proxy runs in its own container, `127.0.0.1` there means the proxy itself. Put both containers on one Docker network, forward to `digarr:3000`, and leave out the `-p` option.

### Plain HTTP on your home network

Replace `192.168.1.50` with the address of the computer running Docker:

```sh
docker stop digarr && docker rm digarr
docker run -d --name digarr --restart unless-stopped -p 3000:3000 \
  -e ALLOWED_ORIGIN=http://192.168.1.50:3000 \
  -e DIGARR_ALLOW_INSECURE_COOKIES=true \
  -v digarr-data:/app/data -v digarr-backups:/app/backups \
  docker.io/iuliandita/digarr:latest
```

Anyone on that network can reach the sign-in page, and the session cookie travels unencrypted. Do not forward this port to the internet. On Linux, published Docker ports can bypass firewall rules such as ufw.

In both cases, open Digarr at exactly the `ALLOWED_ORIGIN` address, on the host computer too. Signing in at any other address fails. Spotify accepts the HTTPS address but not plain HTTP on a home network address. With Compose, change `ALLOWED_ORIGIN` in `.env` instead; the Compose stacks already publish the port on all interfaces.

## Development with compose

`docker-compose.dev.yml` is a base-agnostic override that only adds the app
build context, so it layers onto either base:

```
# Postgres base
docker compose \
  -f deploy/docker/docker-compose.yml \
  -f deploy/docker/docker-compose.dev.yml up

# PGlite base
docker compose \
  -f deploy/docker/docker-compose.pglite.yml \
  -f deploy/docker/docker-compose.dev.yml up
```

To reach the Postgres base's database from the host, add
`-f deploy/docker/docker-compose.pgport.yml`, which publishes it on `127.0.0.1:5432`
through a small forwarder, so `postgres` itself stays on the internal network.
Docker Engine before 28.0 lets hosts on the same network segment reach ports published on `127.0.0.1`.
Use it only with the PostgreSQL base: PGlite has no `postgres` service for it to reach.
Everything else (secrets, networks, healthchecks, resource limits) comes from
the chosen base file.

## Secrets

The PGlite base needs no database-password secret. The PGlite base creates its own encryption key; the Postgres base needs `DIGARR_ENCRYPTION_KEY` to encrypt saved service credentials. The rest of this section applies only to the
Postgres base (`docker-compose.yml`).

The Postgres base compose file uses the `_FILE` env convention with a single secret.
Postgres reads its password from `POSTGRES_PASSWORD_FILE`, and the app reads the
same file via `DB_PASS_FILE`, then assembles `DATABASE_URL` from `DB_HOST`,
`DB_USER`, `DB_NAME`, and that password. The password therefore lives in exactly
one configuration file - `secrets/postgres_password`. PostgreSQL reads it when initializing the database; changing the file later does not update the initialized role password. Coordinate password rotation with PostgreSQL before restarting the app. Digarr trims surrounding whitespace from `DB_PASS_FILE`, so password files must not contain intentional leading or trailing whitespace. Create that file before starting the stack; see
`secrets/postgres_password.example` for the format (one line, the password
only). File-backed Compose secrets retain host ownership and mode: the app runs as UID 1000 and must be able to read this file. If the host user differs, use `sudo chown 1000:1000 secrets/postgres_password` and keep mode `0600`; the PostgreSQL entrypoint reads it as root.

The `postgres` service does not read `.env`: it receives only the `POSTGRES_*` values that `docker-compose.yml` derives from `DB_USER`, `DB_NAME`, and the password file, so app secrets in `.env` stay out of the database container. If you set `POSTGRES_USER`, `POSTGRES_DB`, or `POSTGRES_PASSWORD` in `.env`, they no longer reach PostgreSQL; use `DB_USER` and `DB_NAME` instead, and keep the password in `secrets/postgres_password`.

A nonempty direct `DATABASE_URL` or `DB_PASS` takes precedence over its corresponding `_FILE` setting. Otherwise, a configured file must be readable: startup stops with a message naming the failed variable, without its path or contents. Verify the mount and UID 1000 read permission before restarting. Readable files are trimmed; empty files remain unset. This prevents unreadable database files from silently selecting another backend. Check `/health` for the intended backend when startup succeeds.

For an environment-only deployment on a platform without Compose secrets, copy the Postgres base into a standalone Compose file. Set `DATABASE_URL` for `app` and `POSTGRES_PASSWORD` for `postgres`, using the same password and an appropriately URL-encoded DSN. Remove `app.environment.DB_PASS_FILE` and `postgres.environment.POSTGRES_PASSWORD_FILE`, both services' `secrets` attachments, and the top-level `secrets.postgres_password` definition. Remove any other `_FILE` settings inherited from `.env`. Validate the resulting standalone file with `docker compose -f <file> config` before starting it. Setting plain environment values alone leaves the original secret-file dependency in place.

## Choosing an image variant

Use the default Alpine image unless you need glibc. Both variants are built from the same application code and configuration; only the runtime base image differs.

| | Alpine (default) | Debian |
| --- | --- | --- |
| Tags | `:latest`, or any version tag without a suffix | `:debian`, `:stable-debian`, or any version tag with a `-debian` suffix |
| C library | musl | glibc |
| Trivy HIGH/CRITICAL findings on 2.6.0 (Trivy 0.77.0, 2026-12-23) | 0 | 52 findings across 16 unique CVEs, all HIGH; none has a fix in Debian yet |

- Pick Debian only if the Alpine image does not work in your environment.
- The Debian findings are in OS packages (util-linux, systemd, acl, ncurses, perl, SQLite, dpkg and glibc). The app runs as uid 1000 and the image has no setuid or setgid binaries. The Bun runtime links only glibc, so glibc (CVE-2026-146838, in character conversion) is the one affected package it uses. Whether Digarr can reach that code has not been checked.
- The Debian image runs `apt-get upgrade` at build time, so a rebuild picks up fixes as Debian ships them. Track the open items in [#863](https://github.com/iuliandita/digarr/issues/863).
- If your policy fails images on HIGH findings, use Alpine. A Debian image will not pass that scan today.
- The weekly and `main` security workflow scans both variants and reports advisory results in the repository security tab.

## Image channels

`docker.io/iuliandita/digarr:latest` is the newest tagged release and the recommended channel for first-time home installs. `:stable` tracks only releases that have been live for at least seven days with no follow-up patch. Only the latest release receives security fixes; `:stable` and pinned versions can lag behind. Use `:MAJOR.MINOR` for patch updates on a release line, or `:MAJOR.MINOR.PATCH` to pin one release. See the [README](../../README.md#quick-start) for current examples. For bleeding-edge testing, `:nightly` (GHCR only) is rebuilt on each push to `develop` with an immutable `:nightly-<sha>` alongside it; the web footer and `GET /health` report the running `gitSha` so a nightly bug report can be pinned to a commit. Images are Alpine-based by default; a Debian/glibc variant ships alongside every release as `:debian`, `-debian`-suffixed version tags, and `:stable-debian`.

The v2.0.0 source archive contains stale 1.19 pin comments in both Compose files. The active image remains `:latest`; to pin v2.0.0, use `docker.io/iuliandita/digarr:2.0.0` or `:2.0.0-debian`, or `:2.0` for its patch line. Check `/health` for the running version and follow the [v2.0.0 upgrade procedure](../../docs/OPERATIONS.md#upgrading-from-v1190-to-v200) before updating an existing installation. The published tag remains unchanged; corrected examples are on the current branches.

The Debian/glibc variant carries HIGH findings with no upstream fix yet; see [choosing an image variant](#choosing-an-image-variant) and [#863](https://github.com/iuliandita/digarr/issues/863). Alpine remains the default. Variant availability and a successful signature verification do not establish a clean vulnerability scan.

## Verifying image signatures

Since v0.27.8, release images are signed with [cosign](https://github.com/sigstore/cosign) using GitHub OIDC. Signatures and build provenance are stored alongside both variants at `ghcr.io/iuliandita/digarr` and `docker.io/iuliandita/digarr`.

Starting with v2.0.0 ([#768](https://github.com/iuliandita/digarr/issues/768)), release automation generates a separate SPDX container SBOM for Alpine and Debian, scans each immutable build digest, and signs each inventory as an attestation at both registries. Each inventory covers **linux/amd64** and is attached to that variant's multi-architecture index digest; it does not establish arm64 or separate child-manifest SBOM coverage. v1.19.0 retains its Alpine-only container SBOM; this workflow change does not backfill existing releases. Nightly images have no signed SBOMs.

The release assets are `sbom-container.spdx.json` (Alpine), `sbom-container-debian.spdx.json` (Debian), and `sbom-source.spdx.json` (one checkout inventory). Source inventory does not replace either container inventory. Downloaded JSON assets alone do not verify a signed attestation.

Install cosign and verify the exact image digest you intend to run. Set the release tag used to publish it and select either variant's index digest, from either registry:

```sh
RELEASE_TAG='vX.Y.Z'
IMAGE='ghcr.io/iuliandita/digarr@sha256:<digest>'

cosign verify \
  --certificate-identity "https://github.com/iuliandita/digarr/.github/workflows/release.yml@refs/tags/$RELEASE_TAG" \
  --certificate-oidc-issuer 'https://token.actions.githubusercontent.com' \
  "$IMAGE"

# Debian container attestations require v2.0.0 or later.
cosign verify-attestation \
  --type spdxjson \
  --certificate-identity "https://github.com/iuliandita/digarr/.github/workflows/release.yml@refs/tags/$RELEASE_TAG" \
  --certificate-oidc-issuer 'https://token.actions.githubusercontent.com' \
  "$IMAGE"
```

For Docker Hub, use `docker.io/iuliandita/digarr@sha256:<digest>`. Alpine and Debian have different digests; select the one for your variant. Inspect the verified attestation payload's subject digest and SPDX inventory to confirm the intended image, OS packages, and amd64 scope. Keep the tag's exact workflow identity and issuer checks; do not relax them to make a failed verification pass. See [cosign verification](https://docs.sigstore.dev/cosign/verifying/verify/) for the verification contract.

A successful verify identifies this repository's publishing workflow and the supplied digest. It does not guarantee that the software is free of vulnerabilities. Registry publication and signed attestations for this change still need verification during the first release containing it.
