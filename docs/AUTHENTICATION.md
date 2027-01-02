# Authentication

Digarr supports per-user sessions, personal API tokens, OIDC, trusted proxy authentication, and a legacy deployment token. Most deployments only need one interactive sign-in method.

## Users and targets

Restrict first-boot access until the intended admin exists and you have verified it.

A configured initial admin is created after migrations and before HTTP opens. For an empty database, set both `DIGARR_INITIAL_USERNAME` and `DIGARR_INITIAL_PASSWORD` with a password of at least 12 characters, or leave both unset for manual registration. Partial credentials, a short password, or a bootstrap database failure stop startup without serving requests. Existing users make bootstrap a no-op: these variables do not create another admin, reset a password, or change roles. Keep one app instance per database; a competing first-user write causes this startup attempt to fail rather than silently skip the configured admin.

The browser asks you to create the first account or sign in before opening the setup wizard. Connecting apps in the wizard, testing them and looking them up on the Docker network need a signed-in admin; AI-only API bootstrap retains its existing first-run access rules. Environment-based service setup remains separate and does not delay or suppress initial-admin creation.

The first user becomes admin; admins can promote additional users in Settings > Users. Concurrent first-user signups cannot create multiple bootstrap admins. Upgrading does not restore roles removed by older versions; an admin can reassign them after review.

In Settings > Targets, admins choose **Assigned user** when adding or editing a target. Each user's approvals use only their assigned targets. Create separate targets if several users need the same Lidarr instance. Admins manage the connection; ordinary users can test and use it without seeing saved credentials.

Deleting a user removes all their owned data, including recommendations, subscriptions, targets, sessions, personal API tokens, provider credentials, playlists, blocks, and library records. Job history entries for the user (including their errors, metadata, and source results) are deleted with them. Shared artists and batch history remain.

## Approval policies

Approval remains direct by default. Existing accounts and single-user installations keep their current behavior. In **Settings > Users**, an admin can choose a policy for each account:

- **Approve directly** sends approvals to that user's assigned targets immediately.
- **Request only** records a request for review without contacting acquisition targets.
- **Auto-approve above a score** permits direct approval at or above the admin-set threshold and requests review below it. The threshold uses the existing 0-1 recommendation score, with 0.8 as the default.

An optional maximum limits pending requests per account. Leave it empty for unlimited requests. A duplicate pending request does not consume another slot. At the limit, the server returns a translated problem response; resolving a request frees its slot. After a decline, requesting the same recommendation again returns a translated 409 for 24 hours. This also applies to the same missing album if its temporary recommendation has been removed.

Admins review the **Requests** section in user management. It shows the requester, recommendation score and reasons, and an optional decision note. Approval runs the normal artist or album approval with the saved choices, using the requester's currently assigned targets. An added or approved target outcome resolves the request as approved. A waiting Lidarr outcome also resolves it as approved, with a notification explaining that it is waiting for Lidarr. An add failure keeps the request pending, displays its error in the admin queue, and sends no outcome notification; the admin can retry or decline. Declining records the note without adding anything.

Missing-album requests use temporary recommendations marked separately from scored discovery. They never appear in Pending or contribute to feedback, taste, or analytics. Declining or failing to create the request deletes the temporary recommendation and its batch if empty; request history keeps the album identity. Pending lists and dashboard counts also exclude scored recommendations with an open request.

Members see their pending and declined requests, including decision notes, on their own **Discover > Approved** tab. To receive outcomes through webhooks, ntfy, Telegram, or Apprise, add a personal channel in **Settings > Account** and opt it into the request-outcome event, the imported-album event, or both. It is off by default in templates. These channels receive only events for your own requests and approvals, in your language; global admin channels are not used as a fallback. Notifications omit private decision notes. Personal destinations cannot opt out of the private-address protection.

Policies apply to individual and bulk approvals, missing-album batches, Quick Discover results, MCP tools, and personal API tokens. Changing authentication method does not bypass a policy. Only admins can read the shared queue, decide requests, or change policies, thresholds, and limits. A policy does not grant additional targets or access to another user's recommendations.

## Session auth (default)

The password is hashed at rest with scrypt (`node:crypto`). The web UI
requests cookie mode when it registers or signs in, so the server returns an
`HttpOnly; SameSite=Lax; Path=/` `digarr_session` cookie and does not expose the
session token to JavaScript. In production the cookie is `Secure` by default,
even when the backend request arrives over HTTP behind a TLS-terminating proxy;
see [Public origin and reverse proxies](#public-origin-and-reverse-proxies) for
the direct-HTTP override. Session tokens expire after 30 days and are SHA-256
hashed before storage.

Local password registration is closed by default after the first user has been created. To
open registration in a fresh install or internal deployment, set
`DIGARR_DISABLE_REGISTRATION=false`. This switch does not gate OIDC account provisioning; restrict allowed users at the identity provider.

Bearer sessions remain supported for API clients. Calling
`POST /api/v1/auth/login` or `POST /api/v1/auth/register` without
`X-Digarr-Auth-Mode: cookie` returns the token in the JSON response; send it as
`Authorization: Bearer <token>` on later requests. Only pipeline SSE and the
preview-audio proxy also accept `?token=<token>`, for clients that cannot set a
header. A supplied `Authorization` header takes precedence over a cookie, even
when the header is malformed or invalid.

On the first page load after upgrading, the web UI attempts to rotate an active
per-user bearer session previously stored in `localStorage` into a new cookie
session, then removes the stored token. The old bearer is invalidated as part
of the same operation. The deprecated shared `DIGARR_AUTH_TOKEN` cannot be
migrated; affected users must sign in normally. Obsolete `#oidc_token` URL
fragments are removed but never imported.

Logout (`POST /api/v1/auth/logout`) deletes the session server-side (by both
the bearer and cookie token, if present) and clears the `digarr_session`
cookie by emitting `Set-Cookie ... Max-Age=0; Path=/`, so a stale browser
cookie cannot be replayed after sign-out.

Changing a password (`POST /api/v1/auth/change-password`) verifies the stored
password hash and replaces every session for the user in a single database
transaction, comparing and swapping the stored hash under a user-row lock. A
password verified before a concurrent reset therefore cannot mint a post-reset
session: the losing request sees the swapped hash and is rejected instead of
issuing a session against the old credential.

### CSRF protection

State-changing `/api/v1/*` requests authenticated by a session cookie or proxy
auth must include `X-Digarr-CSRF: 1` and exact same-origin browser evidence
from `Origin`, `Referer`, or `Sec-Fetch-Site`. The bundled web UI sends this
header automatically. Browser-shaped public mutations, including login and
registration, use the same check. Verified bearer requests do not rely on
ambient browser credentials and remain exempt, so existing API clients do not
need the CSRF header.

Custom browser clients should send requests with credentials enabled and add
`X-Digarr-CSRF: 1` to every `POST`, `PUT`, `PATCH`, or `DELETE`. Unsafe requests
authenticated through a query parameter are rejected.

### Public origin and reverse proxies

Set `ALLOWED_ORIGIN` to the exact public origin that serves Digarr whenever a
reverse proxy, ingress, or TLS terminator changes the scheme or host seen by
the application. Use only the scheme, host, and optional port, with no path or
trailing slash, for example `https://digarr.example.com`.

The value is the CORS allowlist and the trusted origin for CSRF checks, and
OIDC uses it to build the callback URL. An incorrect value can make browser
login appear to succeed while the browser rejects the cookie or later mutations
return `403`. TLS termination therefore requires
`ALLOWED_ORIGIN=https://public-host` for correct CSRF and public-URL behavior.

The TIDAL connect flow is the second consumer that builds a redirect URI from
it: when `ALLOWED_ORIGIN` is set, the server pins the callback to
`${ALLOWED_ORIGIN}/api/v1/auth/oauth/tidal/callback` and ignores the URI the
browser sends, so one shared TIDAL app controls its own callback. Two
consequences worth knowing before debugging a failed connect:

- A value that differs from the URI registered at TIDAL by so much as a scheme
  or a trailing slash sends a mismatched `redirect_uri`, and TIDAL rejects the
  authorization. The failure is opaque, and looks identical to the unvalidated
  flow simply not working.
- With `ALLOWED_ORIGIN` unset, the client-supplied URI is accepted only outside
  production, and only when it points at a loopback host. A production install
  with no `ALLOWED_ORIGIN` refuses to start the TIDAL flow rather than sending a
  header-derived callback.

Set `ALLOWED_ORIGIN` before registering the callback at TIDAL, and register
exactly the URI it produces.

TIDAL remains experimental. Live-account validation of the initial connect,
stored-token refresh, and the populated favorite-artist collection response is
deferred. If you test it, open a new GitHub issue following the
[TIDAL feedback guide](#tidal-feedback) for the reporting checklist
and privacy precautions.

### Provider OAuth transaction state

Spotify, Deezer, TIDAL, and Last.fm connect flows keep their in-flight state in a dedicated `oauth_pending_auths` table, never in the live `oauth_tokens` row. An abandoned or failed connect therefore cannot drop a working connection.

The pending row stores SHA-256 digests of the opaque `state` and browser binding, plus encrypted callback payloads and client secrets when supplied. It expires after 10 minutes and is deleted when its `state` is redeemed, whether or not the exchange succeeds. Starting a new flow replaces any earlier unfinished one for the same user and provider. Expired rows are swept every 6 hours.

Application JSON backups, backend migration, and the encryption-key rotation script omit pending provider transactions. Complete connects before rotation or let them expire, then restart unfinished attempts under the new key. Keep the fallback until no pending transaction needs it; see the [rotation runbook](runbooks/encryption-key-rotation.md).

Initiate also sets an `HttpOnly`, `SameSite=Lax` transaction cookie scoped to
that provider's callback path, mirroring the OIDC login flow. A callback whose
cookie is missing or does not match the pending row is refused, so a leaked
`state` alone cannot be redeemed from another browser. Finishing a connect in a
different browser than the one that started it therefore fails by design.

### Cookie `Secure` policy

In production, session and OIDC transaction cookies default to `Secure` even
when the backend request arrives over HTTP, so a TLS-terminating reverse proxy
still emits `Secure` cookies. The decision reads the public origin protocol
(from `ALLOWED_ORIGIN`, falling back to the request URL when it is unset), never
`X-Forwarded-Proto`.

`DIGARR_ALLOW_INSECURE_COOKIES` (default `false`) is the single opt-out. Setting
it `true` drops `Secure` **only** when the public origin is `http:`, which is
required to sign in against a production instance served directly over plain
HTTP. Pair it with a correctly set `http://` `ALLOWED_ORIGIN`; without
`ALLOWED_ORIGIN` the policy falls back to the request URL's protocol. Direct
production HTTP exposes the session cookie to network interception, so prefer an
HTTPS public origin and leave the override at `false` whenever a proxy or
terminator can provide TLS. Outside production the cookie is `Secure` only for
an `https:` public origin.

#### "The browser did not accept the session cookie"

This is the `Secure`-only cookie being discarded by the browser. Browsers keep
`Secure` cookies on `https://` origins and on `http://localhost`, which the
platform treats as a secure context, but drop them on any other plain-HTTP
address. The tell is that signing in works on the machine running Digarr and
fails from every other device on the network.

Either serve Digarr over HTTPS and set an `https://` `ALLOWED_ORIGIN`, or, for a
deliberate plain-HTTP deployment, set both:

```sh
DIGARR_ALLOW_INSECURE_COOKIES=true
ALLOWED_ORIGIN=http://<host-or-ip>:3000
```

`ALLOWED_ORIGIN` must match the URL typed into the address bar exactly, scheme
and port included. On plain HTTP the session cookie travels unencrypted, so
prefer TLS wherever a proxy can provide it. The README quick start also publishes
its port on `127.0.0.1` only, so these settings alone do not open it to other
devices. See
[Open Digarr from other devices](../deploy/docker/README.md#open-digarr-from-other-devices)
for the full commands. A production instance that would hit
this logs a warning naming both remedies at startup.

## OIDC (optional)

OIDC discovery and provider requests reject hosts that resolve to private/internal IPs, including split-DNS identity providers. The diagnostic is `OIDC issuer resolves to a private/internal IP`. Opening Kubernetes egress does not bypass this application check.

If your identity provider runs on a private LAN address, on the same host, or on a tailnet, set `DIGARR_OIDC_ALLOW_LOCAL=true` and restart. That allows private (10/8, 172.16/12, 192.168/16), loopback, CGNAT (100.64.0.0/10) and IPv6 ULA issuers. Cloud metadata and other link-local addresses stay blocked either way; for those the diagnostic is `OIDC issuer resolves to a blocked address (cloud metadata, link-local or reserved) that is never allowed`, and the setting does not help. The setting is off by default and applies to the discovery document, token and key requests. Only enable it when the issuer is a service you run; it also applies to an issuer URL saved in Settings.

Enable OIDC by setting:

- `OIDC_ISSUER_URL` - the issuer identifier, for example `https://auth.example.com/realms/main`
- `OIDC_CLIENT_ID` - registered client id
- `OIDC_CLIENT_SECRET` - registered client secret
- `OIDC_SCOPES` - requested scopes; defaults to `openid profile email`
- `ALLOWED_ORIGIN` - required, used to build the redirect URI

Use the issuer identifier rather than a `/.well-known/` discovery-document URL. Digarr passes this value to its OIDC client, which discovers the metadata from an issuer identifier and checks its returned issuer against the configured value. A direct discovery-document URL is accepted by the client but skips that configured-versus-discovered issuer comparison.

Users click "Sign in with OIDC" on the login screen, redirect to the IdP, and
come back to `/api/v1/auth/oidc/callback`. After a successful callback, Digarr
sets the same `HttpOnly` session cookie as password login and redirects to `/`;
no session token is placed in the URL. Failures still redirect with a stable
`#oidc_error` code so provider-sourced detail does not enter the frontend URL,
server logs, or Referer headers.

### OIDC login transaction

The authorization request state is browser-bound: `GET /api/v1/auth/oidc/login`
stores the state in a state-scoped `HttpOnly` transaction cookie and the
callback requires it. The transaction is one-time (consumed on the callback),
expires after 10 minutes, and is safe across multiple concurrent tabs, since
each login mints its own state-scoped entry. Pending transactions are
capacity-capped so an unbounded stream of login redirects cannot exhaust
memory. All in-memory rate limiters key on the client IP, with the authenticated user ID appended when available. Behind a reverse proxy, set `PROXY_AUTH_TRUSTED_PROXIES` to the proxy socket IPs or CIDRs so clients get separate budgets. Only a trusted socket peer may supply `X-Forwarded-For`; Digarr uses the right-most untrusted hop. Direct or untrusted peers, missing headers, and invalid forwarded chains use the socket IP. Limits and windows are unchanged.

`GET /api/v1/auth/oidc/login` is rate limited to 10 requests per minute
per IP; `GET /api/v1/auth/oidc/callback` is not rate limited, because it
consumes the one-time transaction cookie the login step set.

After validating the authorization response, Digarr retains only the identity
claims needed for the local account. Provider access, refresh, and ID tokens
are not retained or refreshed, copied between database backends, or written to
backups. OAuth tokens stored for separate provider connections such as Spotify,
Deezer, or TIDAL are unrelated to the OIDC callback session token.

### OIDC account matching

OIDC sign-ins match the exact validated ID-token issuer (`iss`) and
subject (`sub`) stored as `oidcIssuer` and `oidcSubject`. Both values identify
an account; the same subject from another issuer cannot select it. A new pair
can provision a separate account under the existing OIDC provisioning rules. A
conflicting email fails sign-in instead of linking accounts. Issuer strings
are preserved exactly, including path and trailing slash.

v1.19.0 stores only the raw subject. Migration 0054 preserves those subjects
with a null issuer, so existing SSO bindings no longer match until an operator
recovers them. It never guesses the old issuer from current settings, email,
or the next sign-in. Local passwords and existing sessions remain usable;
SSO-only accounts have no known local password. See the recovery procedure
below before upgrading an SSO deployment.

Digarr deliberately does **not** auto-link an OIDC identity to an existing
local account by matching the `email` claim. A local account's email can be
self-asserted (set under **Settings > Account > Email**) and is not verified
by Digarr, so matching on it would let an attacker pre-seed an account with a
victim's address and have the victim's first OIDC sign-in bind to it (pre-link
account takeover).

To link an existing local account, sign in with its password, open
**Settings > Account > OIDC / SSO**, enter the current password, and select
**Link SSO account**. Complete sign-in at the provider in the same browser.
The existing `/api/v1/auth/oidc/callback` redirect URI is reused; no additional
IdP redirect registration is needed.

Linking preserves the account's password, role, preferences, and saved data.
It requires the exact browser session that started the flow to remain active;
logging out or changing the password before returning invalidates the link
attempt. An identity already linked to another account is rejected. There is
no account merge, automatic email matching, or self-service unlink action.

Link transactions share the login flow's single-use state, browser binding,
PKCE, nonce checks, and 10-minute expiry. Pending state is held in memory, so a
server restart requires starting again. The server records the transaction's
purpose; a link callback cannot provision an account or create a login session.
The final link checks the session and password proof in one database
transaction before changing only the account's OIDC issuer and subject.

The callback returns to Account settings with `oidc_link=success`,
`oidc_link=identity_in_use`, or `oidc_link=failed`. The page displays a fixed
message and removes the parameter. Link initiation is limited to 5 requests
per minute and requires a browser cookie session plus normal CSRF protection.
If the transaction has already expired, been consumed, or been lost during a
restart, the callback uses the standard OIDC failure redirect instead.

### OIDC preferred_username sanitization

Digarr chooses `preferred_username`, then the email local part, then `oidc-<first 8 chars of sub>`. It sanitizes the chosen value before using it as the local username by:

- Stripping every character outside `[A-Za-z0-9._-]`.
- Capping length at 50 characters.
- Falling back to `oidc-<first 8 chars of sub>` when sanitization emptied
  the value.

If the resulting username already exists, Digarr appends `-<first 8 chars of sub>`. This limits which characters IdP-supplied usernames can contain; account matching still uses the exact OIDC issuer/subject pair.

### OIDC callback error handling

The callback returns stable, short error codes in the URL fragment rather
than echoing IdP-sourced error messages into the frontend URL. The server log
records a generic callback failure without provider-sourced detail.

Current codes:

| Code          | Meaning                                                       |
| ------------- | ------------------------------------------------------------- |
| `config`      | Server misconfiguration (e.g., `ALLOWED_ORIGIN` not set).     |
| `oidc_failed` | Callback processing threw (bad state, token exchange error).  |

### Recovering legacy OIDC bindings

Before upgrading, stop app writers, verify a native database backup by restoring
it separately, and retain the matching encryption key and previous image. The
automatic snapshot of v2.0.0 as released cannot read the old schema without
`oidc_issuer`; v2.0.1 and later can. For v2.0.0 only, use the understood,
one-upgrade `DIGARR_AUTO_BACKUP=false` override from
[Operations](OPERATIONS.md#backup--restore), then re-enable it. Fresh databases
need no override. Keep a working local-admin session or local login available.

For each legacy account, verify its numeric user ID, exact stored subject, and
historical issuer from trusted records or the original identity provider. The
current configured issuer is not proof of the historical binding. If that
identity cannot be verified, leave the account unbound and resolve ownership
outside this command; do not merge by email or create a replacement admin.

After migrations, keep the app stopped and run the helper with the same database
configuration and mounted data as the installation. From a source checkout:

```sh
bun scripts/recover-oidc-binding.ts --user-id 7 \
  --subject '<verified-subject>' --issuer 'https://identity.example/realms/original'
```

The default is a locked dry run. Check the reported backend, account and exact
issuer/subject, then repeat with `--apply`. In a published image, run
`bun dist/scripts/recover-oidc-binding.js` with those same flags; use the
installation's Compose file set and volumes, or an equivalent stopped-workload
maintenance container. Never point a second process at a live PGlite directory.
The helper requires the exact legacy subject and a null issuer, rejects an
already claimed pair, and changes only the selected issuer. Already bound
accounts are refused, including a repeat apply. Passwords, roles, sessions,
and other account data are unchanged. Test sign-in at the original provider
before restoring access for users.

New JSON exports and backend copies preserve exact issuer/subject pairs.
Restoring an older JSON backup without issuer information leaves its subjects
unbound and requires the same recovery. A composite-identity conflict aborts
the restore transaction. Back up the destination before restoring.

For rollback, stop the app and restore the previous image's matching native
backup into a separate database. Never run an older subject-only image against
the migrated database. Use the original encryption key with the restored
database. An older image cannot distinguish issuers, and subjects can now repeat
across issuers. Verify the original provider before enabling SSO on the
recovered instance; post-backup writes need a separately reviewed recovery.

## Proxy auth (optional)

For environments where a reverse proxy (Authelia, Traefik, NGINX +
oauth2-proxy) already authenticates users, Digarr trusts the
`X-Forwarded-User` header when the direct TCP peer IP matches a CIDR in
`PROXY_AUTH_TRUSTED_PROXIES`. Successful proxy auth uses the same cookie and
CSRF policy as password login.

Digarr matches `X-Forwarded-User` to an existing username regardless of its authentication provider, retaining that account's permissions, including admin access. Missing usernames are provisioned automatically even when local registration is closed; the first account becomes admin. The trusted proxy must overwrite client-supplied identity headers and control who can assert each username.

Set:

- `PROXY_AUTH_ENABLED=true`
- `PROXY_AUTH_TRUSTED_PROXIES=10.0.0.0/8,192.168.0.0/16,fd00::/8`
  (comma-separated IPv4 or IPv6 CIDRs; unbounded ranges like `0.0.0.0/0`
  are rejected at boot)

IPv6 CIDRs are supported, and IPv4-mapped IPv6 client addresses are normalized
to IPv4 before matching.

The CIDR parser validates strictly. Misconfigured entries crash boot with a
clear error rather than silently widening trust. Use tight ranges that match
your actual reverse-proxy network.

## Personal API tokens

For scripts and automation, open **Settings > Account > API tokens**. Create a token with a name, scope, and an optional expiry (never, 30, 90, or 365 days). Copy the value while it is shown: closing the dialog hides it permanently. The list shows its prefix, scope, creation time, last use, and expiry. Revoke a token to stop its access immediately; deleting its user also deletes it. Password changes and browser logout do not revoke personal tokens. Revoke them separately when retiring a script or if your password was compromised.

Send `Authorization: Bearer dga_<secret>` on API requests. Personal tokens are accepted only through that header, never through cookies or query parameters. They need no CSRF header. Browser cookies keep their existing same-origin and CSRF requirements. An explicit personal token takes precedence over sign-in proxy headers and browser cookies, so its permissions still apply behind a trusted proxy.

- `read` allows GET and HEAD with the user's ordinary permissions. It also permits POST to the [batch album coverage lookup](API.md#batch-album-coverage) and [MCP endpoint](MCP.md) for read operations. Mutating MCP tools remain denied.
- `write` allows ordinary user actions, including writes, but never admin privileges, even when the owner is an admin.
- `admin` can be created only by admins and permits admin operations only while the owner is currently an admin. Demotion removes that access on the next request; it does not turn the token into a read-only token.

Personal tokens can use ordinary per-user account and library actions; OIDC account linking still requires a cookie session. Listing, creating, and revoking tokens always require an active **cookie session**; personal tokens, bearer sessions, and proxy-only requests cannot manage tokens. On a proxy deployment, the cookie issued during sign-in must already be present and valid for the same user. There is no cross-user admin token listing or revocation endpoint; an owner manages their own tokens.

Batch album coverage allows 60 requests per minute per user. Sessions and personal tokens share the same quota across client addresses.

Only a SHA-256 hash is stored, alongside an eight-character display prefix. The full `dga_` value contains 32 random bytes encoded as base64url and is returned only on creation. Expired, revoked, unknown, and deleted-user tokens return the usual `401` problem details. Failed personal-token authentication is limited to 20 attempts per minute per client IP, in memory in one process, with `429` and `Retry-After` once exhausted. Behind a proxy, configure `PROXY_AUTH_TRUSTED_PROXIES`: only trusted socket peers may supply `X-Forwarded-For`, and the right-most entry outside the trusted proxy CIDRs identifies the client. Missing or malformed headers fall back to the socket IP. The failure budget is checked before any credential lookup; once exhausted, all personal-token attempts from that IP return `429` until the window resets. Successful requests do not consume the budget. Browser sessions remain available. Last-used updates happen at most once per minute per token.

Personal API tokens are not backed up or copied between backends. JSON exports omit the token table, and restore ignores any `apiTokens` data in older or newer files. A restore that replaces or removes users deletes those users' tokens by cascade; tokens remain valid when their users are left unchanged. Recreate tokens after restoring onto a fresh instance. Native database snapshots include the token table and can reactivate revoked credentials when restored; review and revoke them after native recovery. See [the migration and rollback instructions](guides/switching-backends.md#personal-api-token-migration) before upgrading.

## Legacy token auth (deprecated)

`DIGARR_AUTH_TOKEN` authenticates as `userId=1` without admin rights. It is
retained for backwards compatibility with older deployments and will be
removed in a future release. Its behavior is unchanged. Migrate scripts to [personal API tokens](#personal-api-tokens); use browser sessions or OIDC for interactive access. Startup logs this deprecation once when the variable is configured.

## Encryption key

Digarr encrypts saved API keys, tokens and passwords in its database.

- **Embedded database (PGlite):** from v2.9.0 on, if you set no key, Digarr creates one on first start and saves it as `digarr-encryption-key` in the data folder (`/app/data` in the container). Credentials saved without encryption by an earlier version are encrypted at the same time.
- **PostgreSQL:** Digarr does not create a key, because it may have no folder that survives recreating the container. Set `DIGARR_ENCRYPTION_KEY`; without it, credentials are stored unencrypted and startup logs a warning.
- **Your own key:** `DIGARR_ENCRYPTION_KEY` always wins over the created one. Values saved with the created key stay readable while its file exists. To stop depending on the file, set your key and follow the [rotation procedure](runbooks/encryption-key-rotation.md).

Keep a copy of the created key somewhere safe:

```sh
docker cp digarr:/app/data/digarr-encryption-key ./digarr-encryption-key
chmod 600 digarr-encryption-key
```

Backups you download and automatic pre-migration backups contain the encrypted values but not the key. To restore one on a new installation, set `DIGARR_ENCRYPTION_KEY` to the content of the old key file first. The key sits next to the database, so it protects those backups and database exports, not a copy of the whole data folder.

If the key file is missing while the database has encrypted credentials, Digarr stops at startup instead of creating a new key. Restore the file, or set `DIGARR_ENCRYPTION_KEY` to its content.

### Lost encryption key

If no copy of the key exists, the saved credentials cannot be recovered. Everything else in the database can: remove the unreadable credentials, start Digarr and enter them again. This works for both databases. First take a [backup](../deploy/docker/README.md#back-up-and-update) of the database, in case the key turns up later.

For the quick-start container, list what cannot be read. This changes nothing:

```sh
docker stop digarr
docker run --rm --volumes-from digarr docker.io/iuliandita/digarr:latest \
  bun dist/scripts/forget-unreadable-credentials.js
```

Then run the same command with `--confirm` at the end, and start Digarr with `docker start digarr`. With Compose, stop the app and use `docker compose run --rm --no-deps app bun dist/scripts/forget-unreadable-credentials.js`, adding `-f docker-compose.pglite.yml` after `docker compose` for the PGlite stack.

Notification channels and targets that lose a credential are turned off until you enter it again. Spotify, Deezer, TIDAL and Last.fm connections that cannot be read are removed, so connect them again.

## Generate a new encryption key

With the embedded database you only need this if you want to manage the key yourself. For a first installation with PostgreSQL, generate a key into a protected file instead of terminal output. Use a shell with OpenSSL available:

```sh
(set -C; umask 077;
  install -d -m 700 "$HOME/.config/digarr" &&
  digarr_new_key=$(openssl rand -hex 32) && \
    printf '%s\n' "$digarr_new_key" > "$HOME/.config/digarr/new-encryption-key")
```

The command refuses to overwrite an existing file. Open it in a trusted editor and copy the 64-character value into `DIGARR_ENCRYPTION_KEY` in your protected configuration. Retain the key separately from database backups. This is for a new key only; preserve the exact bytes of an existing key and follow the [rotation procedure](runbooks/encryption-key-rotation.md) before changing it.

## Streaming-provider app setup

### Spotify app setup

Spotify uses your own Spotify app credentials over OAuth. Spotify requires the owner of a Development Mode app to maintain an active Premium subscription, and listeners must be added to the app's allowlist (up to five users). A normal Spotify sign-in or PKCE does not remove these app requirements; Digarr does not provide a shared Spotify app. See [Spotify quota modes](https://developer.spotify.com/documentation/web-api/concepts/quota-modes).

Without a qualifying Spotify app, use Plex, Jellyfin, Emby, Subsonic, Last.fm, or ListenBrainz listening data, or import artists from CSV. These paths do not require a Spotify subscription.

1. Create an app at the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard).
2. In the app's **Redirect URIs**, add the exact callback URL for your Digarr instance:

   ```text
   <your-digarr-url>/api/v1/auth/oauth/spotify/callback
   ```

   Spotify does not accept `localhost` redirect URIs. The quick start already uses `127.0.0.1`. If you installed with `ALLOWED_ORIGIN=http://localhost:3000` (the quick start before v2.8.1), recreate the container with the new value first. For local HTTP use `http://127.0.0.1:3000/api/v1/auth/oauth/spotify/callback`, open Digarr at `http://127.0.0.1:3000`, and set `ALLOWED_ORIGIN` to that same origin. For a remote instance, use its public HTTPS URL, such as `https://digarr.example.com/api/v1/auth/oauth/spotify/callback`. See [Spotify redirect URI requirements](https://developer.spotify.com/documentation/web-api/concepts/redirect_uri).
3. In Digarr, open **Settings > Connections > Add connection > Spotify** (or expand the saved Spotify row), paste your **Client ID** and **Client Secret**, then click **Connect with Spotify**. The connect form shows the exact Redirect URI to register (with a copy button), so you can match it without guessing.

After Spotify is connected, Settings > Connections and Discover > Import Artists list the playlists on that account. Digarr can import playlists the connected user owns or collaborates on. Followed playlists appear in the list, but Spotify still refuses to read their tracks unless the user owns or collaborates on them.

Spotify playlist listing needs the `playlist-read-private` and `playlist-read-collaborative` permissions. If you connected Spotify before those scopes were requested, disconnect and reconnect it under Settings > Connections so the new permissions are granted. The reconnect is only needed once.

Spotify playlist imports use the current items endpoint, which Spotify restricts to playlists owned by the connected user or playlists they collaborate on. A `403` fails the subscription run; reconnecting does not grant playlist ownership. See [pagination and artist limits](API.md#subscriptions) and [Spotify's endpoint reference](https://developer.spotify.com/documentation/web-api/reference/get-playlists-items).

### TIDAL app setup

> [!WARNING]
> **Experimental and unverified.** Authorization, token refresh, and favorite-artist retrieval have not been tested against a live TIDAL account. Digarr ships with that limitation; [community feedback](#tidal-feedback) is needed. The Experimental badges remain until live results establish that these flows work.

TIDAL uses a single app registered by an admin, which every user then authorizes with their own TIDAL account:

1. An admin creates an app in the [TIDAL Developer Portal](https://developer.tidal.com/) and adds the callback URL for your Digarr instance to its **Redirect URIs**:

   ```text
   <your-digarr-url>/api/v1/auth/oauth/tidal/callback
   ```

   Digarr builds this URI from `ALLOWED_ORIGIN`, not from the URL your browser happens to be on. Set `ALLOWED_ORIGIN` first, then register exactly the URI it produces - a mismatched scheme or a trailing slash makes TIDAL reject the authorization with no useful error. Production requires `ALLOWED_ORIGIN`. Without it, only non-production loopback callback URLs are accepted.

2. The admin opens **Settings > Connections > Add connection**, enables **Show experimental integrations** at the bottom, selects **TIDAL app** in the server group, and pastes the **Client ID** and **Client Secret** (the same credentials that power experimental TIDAL search).
3. Each user then selects **Settings > Connections > Add connection > TIDAL** (or expands the saved TIDAL row) and clicks **Connect TIDAL**. The flow is Authorization Code + PKCE and requests the `user.read` and `collection.read` scopes, which grant read-only access to your TIDAL collection.

Once connected, the **TIDAL Favorite Artists** discovery mode seeds recommendations from the artists in your collection. TIDAL's public API exposes no separate followed-artists list, so favorites are the only user-artist signal.

Each user's connection stores a copy of the app credentials it was made with. Changing the shared client ID or secret in Digarr does not update those existing connections; they continue refreshing with their saved credentials. Disconnect and reconnect each account to adopt the new credentials. If the old credentials are revoked or invalidated at TIDAL, existing connections can fail at refresh even while an unexpired access token still works.

### TIDAL feedback

Live TIDAL testing is deferred because no account is available. This is an accepted release limitation, not a successful validation. The original [validation request (#553)](https://github.com/iuliandita/digarr/issues/553) records the decision; please [open a new issue](https://github.com/iuliandita/digarr/issues/new/choose) with your results so failures can be investigated individually.

After [connecting TIDAL](#tidal-app-setup), run **Discover > Discovery Modes > Run a mode > TIDAL Favorite Artists**. Try again after the connection's access token expires, without disconnecting first, to exercise refresh. The read-only `GET /api/v1/auth/oauth/tidal/status` endpoint reports `expiresAt`; a connected status alone does not prove refresh or discovery works.

Please include:

- Your Digarr version and, for nightly, the commit SHA from the footer or `GET /health`.
- Whether authorization, a later run after token expiry, and Favorite Artists each succeeded or failed. Say which steps you did not try.
- The Settings error message or relevant Job History error, with private details removed.
- Whether your TIDAL collection contains favorite artists, the artist count shown in Job History if available, and whether the run produced recommendations. Report an empty result or visible error as shown; it does not by itself identify a missing-name payload problem. Do not include actual artist names.

Do not post client secrets, access or refresh tokens, authorization codes, cookies, or full callback URLs. A successful catalog credential probe does not validate the per-user OAuth flow.

### Deezer app setup

Deezer connection requires your own working app credentials; Digarr does not register an app for you. Check [Deezer's developer portal](https://developers.deezer.com/) for current app availability before choosing it as a required source. If you cannot obtain credentials, use another listening service or an import.

1. Register the callback `<ALLOWED_ORIGIN>/api/v1/auth/oauth/deezer/callback` with your app, using the exact public origin.
2. Set `DEEZER_APP_ID` and `DEEZER_APP_SECRET` in the deployment environment and restart Digarr. These are deployment-wide credentials, not fields accepted from the browser.
3. Each user opens **Settings > Connections > Add connection > Deezer** (or expands the saved Deezer row) and selects **Connect Deezer**. Authorization requests `basic_access,email,listening_history`.

Deezer has no refresh-token flow in Digarr. Reconnect if its stored token becomes unusable. Flow discovery and favorites/followed-artist/playlist subscription feeds depend on this connection. Missing connections, token-resolution failures and provider error responses record failed subscription runs with Settings/reconnect guidance instead of successful empty feeds. The subscription row refreshes its saved error after a failed manual run; genuine empty feeds remain successful. Check Job History and reconnect in Settings when needed before retrying ([#774](https://github.com/iuliandita/digarr/issues/774)). Playlist feeds collect at most 500 distinct artists across the selected playlists.

## Rollback across the OIDC token-storage migration

Stop Digarr first, and never run an older image against a database that has already received the migration. Prefer a complete, consistent pre-migration database backup for recovery. The helper below only repairs the legacy JSON shape: it does not restore omitted artists or other missing state. Legacy v1.19.0 automatic JSON backups lack those referenced artist rows, so they cannot recover recommendations into an empty database by themselves. New exports include persistent application state and its dependencies, but a native consistent database backup is still required for exact schema rollback. See [backup boundaries](guides/switching-backends.md#backup-boundaries-and-recovery). Run the Compose commands from the existing project directory containing the Compose files (`cd deploy/docker` from a source-checkout root). Before changing the image tag, use the same Compose file set as the installation so the `app` service runs the current image with its mounted `/app/backups` volume. For example, a PGlite installation uses:

```sh
docker compose -f docker-compose.pglite.yml stop app
docker compose -f docker-compose.pglite.yml run --rm --no-deps app \
  bun dist/scripts/prepare-rollback-backup.js \
  '/app/backups/<automatic-pre-migration-v1.json>' \
  '/app/backups/<rollback-compatible-v1.json>'
```

For the bundled PostgreSQL installation, use `docker-compose.yml` and include every override file used by that installation. From the repository root of a source checkout at the same revision, the equivalent command is `bun scripts/prepare-rollback-backup.ts <input> <output>`.

The input must be the automatic pre-migration backup, use backup version 1, and have no existing `data.oidcTokens` key. The output path must not exist. Provision a separate fresh database with the older image so it creates the old schema, then restore the output copy; never point the old image at the migrated database. The helper writes the copy with mode `0600`, adds only an empty `data.oidcTokens` key, refuses an existing output, and never overwrites the source. It cannot recover retired provider tokens.


## Scrobbler write-back

Write-back is off by default. In **Settings > Connections**, each user controls ListenBrainz track loves and generated playlists on the ListenBrainz card, and Last.fm track loves on the Last.fm card, independently. Saving a connection alone does not consent to sending feedback.

Only successful approvals of exact tracks from previews or Audition send loves. ListenBrainz receives the recording MBID; Last.fm receives the artist and track title. A track without a recording MBID cannot send a ListenBrainz love. Artist-only approvals, rejects, and blocks stay local. Turning a switch off stops future sends and does not remove remote loves or playlists already sent. Generated playlists need the separate ListenBrainz playlist switch and are sent only when you generate them manually. Scheduled regenerations never send playlists. This sends the playlist title, artist/track names, and known recording MBIDs as a private ListenBrainz playlist. Tracks without recording MBIDs are skipped; no usable recordings produces a visible failure. Provider failures appear in Account settings and do not turn a local approval into a failure. A stale or ambiguous Audition track reference sends nothing and the approval still succeeds.

For ListenBrainz, save your token under **Settings > Connections > Your connections**, then enable the intended switches in Account. No other user's or shared fallback token grants write access.

For Last.fm:

1. The operator sets `LASTFM_SHARED_SECRET` (or `LASTFM_SHARED_SECRET_FILE` pointing to a readable secret file), retains `DIGARR_ENCRYPTION_KEY`, sets `ALLOWED_ORIGIN` to the public Digarr origin, and restarts Digarr. The secret must belong to the Last.fm API application whose key users configure. It stays server-side.
2. Each user saves that Last.fm API key in their own Connections settings. Read-only listening-history access does not require a write session.
3. In Account, turn on Last.fm track loves to start authorization. Digarr sends `{}` to its initiate endpoint and redirects the browser to Last.fm. Complete authorization in the same browser. The callback carries the one-time state in `/api/v1/auth/oauth/lastfm/callback/<state>`, leaving Last.fm to append only `?token=`. The transaction binds the callback to the initiating account and browser; changing credentials invalidates it.
4. On return to Account, check the connected message and turn on track loves again. Authorization stores an encrypted per-user session key but never enables sending. A pending callback cannot override an off choice. If Last.fm revokes a stored session, use **Reconnect Last.fm** in Account. Reconnecting preserves your existing sending preference, including an off choice.

For non-production loopback API use without `ALLOWED_ORIGIN`, initiation can accept a loopback `redirectUri`; the bundled Account UI uses the configured public origin. Missing API key, shared secret, or encryption key disables connection in Account. Treat session keys and the shared secret as credentials: never include them in reports, URLs you share, or logs. Keep the database backup and matching encryption key for recovery; disconnecting or disabling sending does not undo remote writes.

On Unraid, these are optional manual environment variables for write access; read-only Last.fm setup and the baseline template do not need them. Add the secret and encryption key privately rather than publishing their values in a template. Before upgrade, keep a consistent database backup and its matching encryption key. Rollback to an earlier image removes the write-back controls and processing; restore the matching backup if its schema requires it. Existing read-only connections remain the fallback when write-back is unavailable.
