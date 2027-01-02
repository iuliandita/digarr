# Changelog

All notable user-facing changes are documented here.

The `:stable` Docker channel follows the newest release once it has been live for at least seven days with no follow-up patch.

## Unreleased

### Upgrade notes

If you use the embedded database and never set `DIGARR_ENCRYPTION_KEY`, this version creates a key on first start and encrypts your saved credentials with it. Back up the `/app/data` volume before you upgrade. Afterward, [keep a copy of the key](docs/AUTHENTICATION.md#encryption-key). To go back to an older version, set `DIGARR_ENCRYPTION_KEY` to the content of the key file, because older versions do not read that file. If you already set a key, keep it; nothing changes. If you removed your key earlier and the database still has encrypted credentials, Digarr now stops at startup and says how to fix it. No database migrations and no new settings.

### Added

- Digarr creates its own encryption key with the embedded database, so the quick start is now one `docker run` command without OpenSSL or an extra file. Settings > System shows where the key is saved, because backups do not include it.
- The setup wizard now starts with the apps you run: Lidarr, Plex, Jellyfin, Emby, Navidrome or another Subsonic server, and slskd. Pick as many as you use, test each connection (and the AI provider) before you save, and Digarr sets up library sync, playlist export and downloads for all of them in one go. If an app runs in the same Docker network under its usual container name, the wizard fills in the address.
- Ready-to-use Compose files to run Digarr with Lidarr, slskd, Navidrome, Jellyfin, Emby or Plex, connect it to apps you already run in Docker, or get HTTPS with Caddy or your own Traefik. See [Add your music apps or HTTPS](deploy/docker/README.md#add-your-music-apps-or-https).
- Settings > Check my setup tests your address, sign-in cookie, connected services and folders in one go, and says how to fix each problem: for example a wrong container name, `localhost` inside a container, a refused API key, or a folder Lidarr cannot see. See [Check my setup](docs/OPERATIONS.md#check-my-setup).
- A recovery command for a [lost encryption key](docs/AUTHENTICATION.md#lost-encryption-key). It removes only the saved credentials that can no longer be read, so Digarr starts again with everything else in place.

### Fixed

- A long scan that is still working is no longer marked as stuck after 10 minutes. It now only counts as stuck after 10 minutes without progress (#1433).

### Removed

- The `docker-compose.pgport.yml` override. It never opened the database port, because PostgreSQL runs on an internal network. Use [`docker compose exec`](deploy/docker/README.md#development-with-compose) to open a SQL prompt instead.

## v2.8.2 - 2027-01-02

Playlist export to Jellyfin and Emby works again with their current versions.

### Upgrade notes

No database migrations and no new settings. If you export playlists to Jellyfin, some may be missing tracks after an earlier refresh. Run the export again after upgrading to fill them.

### Fixed

- Playlist export to Jellyfin and Emby works again with current server versions (checked with Jellyfin 12.4 and Emby 4.10). Digarr could not find your tracks, Jellyfin 12 refused the sign-in, a Jellyfin refresh removed tracks that should have stayed, and Emby refused new playlists. A Jellyfin username now works for playlist export too, not only the user ID (#1443).

## v2.8.1 - 2027-01-02

Scans that use ListenBrainz finish faster, the web app loads with less data, and Last.fm errors say what is wrong.

### Upgrade notes

No database migrations and no new settings. If your Last.fm API key belongs to an account without Last.fm Pro, Last.fm refuses it; connect ListenBrainz instead, which is free and can import your Last.fm history.

### Changed

- Last.fm now only accepts API keys whose owner has Last.fm Pro. Digarr says so on the Last.fm card, in the connection test and in Job History, instead of showing a raw error or "no seeds". When Last.fm refuses a lookup and you have no ListenBrainz account connected, scans and Add to discovery queue get similar artists from ListenBrainz's public lookup, which needs no account (#1424).
- The quick start now uses `http://127.0.0.1:3000` instead of `http://localhost:3000`, because Spotify does not accept `localhost`. Existing installs keep working as they are (#1429).
- The Docker guide has full commands for [opening Digarr from other devices](deploy/docker/README.md#open-digarr-from-other-devices), and the setup docs now say that AI is optional and that the Windows quick start needs WSL 2 (#1429).

### Fixed

- The web app loads with much less data. Scripts, styles and translations are now sent compressed; before, they were only compressed if your reverse proxy did it (#1430).
- Scans with ListenBrainz need fewer MusicBrainz lookups. Digarr now keeps the artist IDs that ListenBrainz sends, so it skips the name search and drops artists you already have or rejected before looking them up. It also waits as long as ListenBrainz asks when it hits the request limit (#1432).
- Similar-artist lookups on ListenBrainz are sent at a steady pace, so ListenBrainz no longer refuses some of them during a scan. Job History shows a short reason instead of a whole HTML page when a service answers with one (#1435).
- TIDAL search works with TIDAL's current API. The old address stopped answering and every search came back empty. Failed searches are now logged, and the connection test reports them. Not tested with a live TIDAL account yet (#1425).

## v2.8.0 - 2026-12-31

Spotify playlists can be picked from a list, Digarr runs as an experimental Home Assistant app, and scans cope better with long Claude replies and busy MusicBrainz servers.

### Upgrade notes

No database migrations. To list your Spotify playlists, disconnect and reconnect Spotify under Settings > Connections.

### Added

- Spotify connections now show the playlists on the connected account in a dropdown in Settings > Connections and Discover > Import Artists. Check one or more playlists, or use Select all, then import them without pasting a URL. The imports run one after another, and each schedule is named after its playlist. Listing needs the `playlist-read-private` and `playlist-read-collaborative` permissions. If you connected Spotify before this change, disconnect and reconnect it under Settings > Connections so those permissions are granted.
- A Home Assistant app (add-on) that runs Digarr with its database included. With an API token, Home Assistant also offers Digarr's tools to your voice assistant. Experimental. See [Digarr for Home Assistant](deploy/home-assistant/DOCS.md) (#1379).

### Fixed

- Repeated global MusicBrainz 503s slow down requests automatically. Library Sources and scan progress explain the delay, logs group retries, and discovery gives temporarily unavailable candidates one more pass before skipping them (#1412, #1413, #1414).

- Rejecting an artist while auto-approve is still running keeps the rejection. Before, the artist could still be added and shown as approved (#1391).
- The search page waits for a short pause in typing before it searches, and searches that time out or are abandoned no longer keep MusicBrainz busy. Artist search is limited to 60 requests per minute per user.
- Responses from Plex, Jellyfin, Emby, Subsonic and Music Assistant servers are limited to 64 MiB each, so a misbehaving server cannot use up Digarr's memory.
- Scans with Claude no longer lose the AI picks when the model needs more than 4,096 output tokens. The limit is now 16,000, and a reply that still reaches it is reported as cut off and not requested again (#1405).

## v2.7.0 - 2026-12-23

### Upgrade notes

Migration 0065 adds a nullable column for imported recommendations and runs automatically at startup. Take a database backup before upgrading. Rollback to v2.6.0 is safe: it ignores the column.

### Added

- Lidarr can tell Digarr when an approved album has been imported. The recommendation shows "Imported", and admins and the person who approved it can get a notification. See [Lidarr import webhook](docs/OPERATIONS.md#lidarr-import-webhook) (#1377).
- Notification channels can report new approval requests. Requesting several albums at once sends one message (#1376).
- The scan-complete webhook includes the IDs of the new recommendations, so an automation can approve or reject them (#1376).
- A guide for [Home Assistant and dashboards](docs/guides/home-assistant-and-dashboards.md): a pending sensor, a scan button, approving from a phone notification, and Homepage and Glance widgets (#1378).
- Snow on December 25. It falls over the app and piles up on the cards. The snowflake button at the top right turns it off, and the browser remembers that. It starts off when your system asks for reduced motion (#1375).
- Music Assistant favorites seed scans, and scans can ask Music Assistant for similar artists. Both are on by default for a connected Music Assistant and can be switched off on its connection card. Optionally, a suggested artist is approved once you favorite them or their music, and artists that exist only as local files can be ignored (#1386).
- Playlists exported to Music Assistant pick up the provider's cover (#1386).

### Changed

- The header, login and setup pages show the Digarr logo and wordmark instead of plain text. Narrow phones show only the logo (#1382).

### Fixed

- Approving an album while Lidarr's metadata service is down now waits and retries instead of failing right away (#1387).

## v2.6.0 - 2026-12-23

### Upgrade notes

Playlist targets for Plex, Jellyfin, Emby and Navidrome now refuse loopback (`localhost`), tailnet (100.64.0.0/10) and IPv6 ULA addresses, as the connections in Settings already did. If one of your targets uses such an address, set `DIGARR_MEDIA_SERVER_ALLOW_LOCAL=true` and restart, or its exports will fail. Public and private LAN addresses keep working without changes.

Migration 0064 adds two nullable columns for the Music Assistant connection and runs automatically at startup. Take a database backup before upgrading. Rollback to v2.5.0 is safe: it ignores the new columns, Music Assistant connections and targets stop working, and playlist targets reach local addresses again.

### Added

- Mood playlists accept several comma-separated keywords, such as `jazz, soul`; an artist matches when any of them fits its genre tags.
- Music Assistant integration. A playlist target creates and refreshes playlists in one of Music Assistant's music providers (such as Tidal), and a per-user connection syncs the Music Assistant library so recommendations skip artists you already have.

### Changed

- The container images now run on Bun 1.5.0 instead of 1.4.5. No configuration changes are needed.

### Security

- Playlist targets for Plex, Jellyfin, Emby, Navidrome and Music Assistant check and pin the server address before each request, so a target can no longer reach loopback or cloud metadata addresses. `DIGARR_MEDIA_SERVER_ALLOW_LOCAL=true` allows loopback and tailnet addresses; cloud metadata stays blocked.
- Hono, the web server library, is updated to 5.0.5. A crafted `Content-Type` header can no longer slow down request validation, and a `HEAD` request no longer leaves a response stream running (#1362).

## v2.5.0 - 2026-12-17

### Upgrade notes

There are no migrations. `DIGARR_OIDC_ALLOW_LOCAL` is a new optional environment variable and is off by default, so OIDC issuers must still resolve to a public address until you set it. Existing slskd targets keep queuing albums and EPs until you change their new release types setting. Artist genres stored from MusicBrainz from now on leave out tags without positive votes; genres already stored stay as they are until the artist is looked up again. Rollback to v2.4.0 is safe: it ignores the slskd release types setting, so targets go back to albums and EPs, and it ignores `DIGARR_OIDC_ALLOW_LOCAL`, so an OIDC issuer on a private address stops working after a rollback.

### Added

- `DIGARR_OIDC_ALLOW_LOCAL=true` lets Digarr use an OIDC identity provider on a private LAN address, loopback, a tailnet or IPv6 ULA. It is off by default, so issuers must still resolve to a public address until you set it, and cloud metadata and link-local addresses stay blocked either way. Testing an issuer on a private address says which setting to change, testing one on a cloud metadata, link-local or other never-allowed address says it is never allowed, and Settings > Auth shows the server's reason after "OIDC connection failed" (#1293, #1322, #1323, #1329).
- Each slskd target has a **Release types to queue** setting for artist approvals: albums, EPs, singles, compilations and live releases. The default stays albums and EPs, so existing targets behave as before. Live and Compilation releases need their own tick whatever their primary type, and same-title skipping only happens among ticked releases: an EP is skipped when an album or earlier EP with that title is queued, a single when an album, EP or earlier single is. Remix, DJ-mix and Soundtrack releases stay excluded, and at least one type must stay ticked (#1291, #1324).

### Changed

- Search results show the MusicBrainz disambiguation under the artist name, such as "1960s band from the UK", so artists that share a name can be told apart. `GET /api/v1/search` returns it as an optional `disambiguation` field (#1324), and so does the MCP `search_artists` tool (#1329).
- Quick Discover sends Last.fm the seed's MusicBrainz ID when MusicBrainz confirmed one, falls back to the artist name when Last.fm does not know that ID, and skips Last.fm when the artist you chose could not be confirmed on MusicBrainz (#1324, #1328).

### Fixed

- Same-name artists no longer leak into each other's results. Quick Discover sends the resolved seed's top tags to the AI, plus its MusicBrainz ID and disambiguation when MusicBrainz has one, drops AI picks that repeat or confuse the seed's name (ignoring a leading "The", and checking the resolved MusicBrainz name as well as the one typed), and skips the AI when an explicit MusicBrainz ID cannot be confirmed. A Last.fm name retry now drops its results when Last.fm's artist has a different MusicBrainz ID. Search folds a name-only row into a same-name MusicBrainz row only when that row clearly dominates on tag votes, otherwise ranks it below them. That check counts every same-name artist in the MusicBrainz response, including ones cut from the results shown. Search also shows only well-voted MusicBrainz genres. Artist genres stored from MusicBrainz now leave out tags without positive votes and list the most-voted first (#1335, #1336, #1337).
- Spotify search results show up again. Search asked Spotify for 20 or more artists, above the API's limit of 10, so Spotify answered with an error and dropped out of every search; it now asks for at most 10 (#1339).
- Quick Discover from Search now adds the artist you clicked even when other MusicBrainz artists share the name, such as Nirvana. The Search page sends the result's MusicBrainz ID, so the name is not searched again, and Quick Discover on a genre page does the same. A seed that MusicBrainz could not resolve shows "seed artist could not be resolved on MusicBrainz" in Job History instead of completing silently (#1306, #1321, #1324).
- The Alpine image now upgrades its OS packages at build time, as the Debian image already did. It picks up the OpenSSL and BusyBox fixes the weekly scan reported (CVE-2026-107494, CVE-2026-124709, CVE-2026-140044) (#1315).
- The settings connection test for Jellyfin, Emby and Subsonic now rejects a `skipTlsVerify` value that is not true or false, as Lidarr and AudioMuse already did. Before, a string such as "false" turned TLS verification off for that test (#1313).
- With `DIGARR_MEDIA_SERVER_ALLOW_LOCAL` set, Digarr still refuses the AWS IPv6 metadata address `fd00:ec2::254` and the Alibaba Cloud metadata address `100.100.100.200`. Both sit inside the IPv6 ULA and tailnet/CGNAT ranges that setting allows (#1322).
- On an expanded recommendation card, two top tracks with the same name and length no longer both show the playing state (#1288).

## v2.4.0 - 2026-11-29

### Upgrade notes

There are no migrations and no new environment variables. The default `DIGARR_MUSICBRAINZ_INTERVAL_MS` is now 1100; a value you set yourself is kept. Apple Music previews are a new per-user option under Settings > Account and are off by default, so previews behave as before until you turn them on. Cached MusicBrainz catalogs are now kept up to 30 days and refreshed in the background. Rollback to v2.3.0 is safe and ignores the new preview preferences, but it would trust catalogs cached for up to 30 days, so Release Radar could miss recent releases until they expire. The cache only holds rebuildable MusicBrainz data; to avoid that after a rollback, clear it with `DELETE FROM musicbrainz_cache WHERE kind = 'release-groups';`.

### Added

- Settings > Account has a new Previews option: play Apple Music clips instead of the Spotify player. It is off by default, so previews behave as before until you turn it on. With it on, the play button plays a 30-second Apple Music clip and never loads the Spotify player, and the inline player on expanded cards and Today's Pick is Apple's song player, with the artist's three most popular songs to switch between. That player plays clips, or full songs if it already has an Apple Music session. Sign-in is unavailable inside the inline player. It loads only after a click, unless you let Today's Pick load it automatically, a choice kept separate from the one for the Spotify player. Digarr's server looks the songs up in Apple's public iTunes Search API (new route `GET /api/v1/preview/apple`): by Apple artist ID when MusicBrainz has an Apple Music link, otherwise by name, used only when exactly one artist has exactly that name. The audio plays through Digarr's preview proxy, so your browser contacts Apple only when you load the inline player. If Apple has no clip, Deezer is tried next. Until your preferences have loaded, neither the Spotify nor the Apple player is used (#1274).
- The Docker guide has a section on choosing between the Alpine and Debian images, with current scan results. The weekly security scan now covers the Debian image as well as Alpine (#1270).
- The Lidarr approve dialog remembers the last monitoring option you confirmed in this browser, so the plain Approve button no longer resets it to None each time. An option picked from the Approve menu still wins, Popular and Selected albums are never remembered, and None stays the default until you change it (#1264).

### Fixed

- Discover loads album coverage in batches as cards approach the viewport. Badge lookups go ahead of library sync refreshes, and only cards still waiting for a catalog are polled. Returning to those cards starts a new polling run (#1285).
- Album coverage can display cached MusicBrainz catalogs for up to 30 days and refreshes them in the background after 24 hours. Release Radar still requires a catalog fetched within the last 24 hours. Digarr warms uncached catalogs in the background as new recommendations are saved (#1285).
- Restarts skip a global library sync or health scan when its latest attempt completed within the configured interval. Failed or interrupted attempts retry after the randomized startup delay. MusicBrainz retry logs now show the rate-limit zone, and retries honor the global reset time up to 10 seconds (#1285).
- Loading the inline Apple Music player stops other previews, and switching artists asks you again before loading either inline player unless you enabled dashboard autoload. Apple Music can find clips for artists that have only a name (#1280).
- Deezer clips play from the global preview button again (#1281).
- MusicBrainz lookups are lost less often to 503s. The default `DIGARR_MUSICBRAINZ_INTERVAL_MS` is now 1100 instead of 1000, which left no headroom under the one-request-per-second limit, and two requests no longer start less than one interval apart after a slow response. An interval you set yourself is kept; values under 1000 are still refused for public MusicBrainz (#115).
- Nightly images from 2026-11-25 could not open an embedded PGlite database written by v2.3.0 and crash-looped on start. A dependency update had moved PGlite to 0.6.0, which runs PostgreSQL 19 and cannot read PostgreSQL 18 data. PGlite is back on the PostgreSQL 18 line (0.5.17), which opens existing data unchanged; no released version was affected. A nightly install that created a new embedded database in that window has PostgreSQL 19 data that this version cannot open: restore it from a Digarr backup into a fresh data directory (#1273).
- Apple Music and Tidal links from MusicBrainz are read again. MusicBrainz names that relationship `streaming`, and Digarr accepted only its former name, so the Apple Music button always opened a search. An artist with only an iTunes Store link now gets an Apple Music link as well. Artists already in the database pick the links up the next time they are resolved (#1277).
- slskd artist approvals now search only studio albums and EPs, skipping singles, compilations and live releases. An EP sharing a normalized title with an album or another EP is skipped, so a same-named single or EP cannot trigger a duplicate album download; distinct albums with the same title, such as self-titled records, are all kept (#1252).
- The slskd target test now translates Lidarr timeout, HTTP error, and connection failure details into your selected language, while keeping upstream errors secret-redacted (#1254).
- Navidrome/Subsonic library sync now uses tagged artist MusicBrainz IDs and album titles to resolve more artists. A specific Album/EP can break an otherwise empty tie among the first three name candidates; unresolved names get up to two cached exact album-and-artist searches. Part-name matches in combined credits need two agreeing albums. Conflicting matches remain unresolved; failed optional hint reads sync without hints, while real artist/album fetch failures preserve the previous snapshot (#1255).
- MusicBrainz lookups of a merged artist's old MBID no longer fail. MusicBrainz redirects them to the surviving artist on the same server, and Digarr now follows that redirect instead of retrying the refused request three times and dropping the artist. Redirects that leave your configured MusicBrainz URL are still refused.

## v2.3.0 - 2026-11-14

### Upgrade notes

There are no migrations and no new environment variables. Existing Lidarr targets keep searching for albums when they add them; the new **Search for albums when adding** switch is on by default. Rollback to v2.2.1 is safe: it ignores the new target setting and searches on add again.

### Added

- Lidarr targets have a **Search for albums when adding** switch (on by default). Turn it off to add and monitor artists and albums without Lidarr searching for them, when another tool such as Soularr handles downloads (#1249).

### Fixed

- The slskd target test with a linked Lidarr target always reported "Lidarr cannot find or list the download path" without asking Lidarr, because the linked Lidarr connection was dropped before the path check ran. The test now checks the folder through the linked Lidarr, including targets that use the server Lidarr connection.
- The slskd target test no longer blames your mount when the linked Lidarr target cannot be used (disabled, removed, owned by another user, or set to the server connection while none is configured). It now says the linked Lidarr target cannot be used and that the download path was not checked (#1247).
- Plex listening sources with more than 5,000 plays no longer fail during scans. Scans rank artists from the most recent 5,000 plays and log a warning, instead of reporting `Plex history exceeds the bounded retrieval limit` and leaving the scan without Plex listening data. The dashboard's paged listing still requires complete history for its period.
- The slskd target test no longer reports every Lidarr failure as "Lidarr cannot find or list the download path". A timeout, authentication failure, server error or unreachable Lidarr now shows its real cause, and the Lidarr folder listing waits up to 30 seconds instead of 10 so large downloads folders on slow shares can pass.

## v2.2.1 - 2026-11-06

### Upgrade notes

Plex, Jellyfin, Emby and Subsonic connections no longer reach loopback (`localhost`, `127.0.0.1`, `::1`), tailnet/CGNAT (100.64.0.0/10) or IPv6 ULA addresses by default. Public addresses and private LAN ranges (10/8, 172.16/12, 192.168/16) keep working, which covers Docker service names and Kubernetes services. If your media server runs on the same host as Digarr or is only reachable over Tailscale, set `DIGARR_MEDIA_SERVER_ALLOW_LOCAL=true` and restart; otherwise saving or testing those connections fails and library sync and listening sources stop reaching them. Rollback to v2.2.0 restores the old behavior with no data changes. No database migrations.

### Security

- Media server URLs can be set by any user, so requests to them now go through the same resolve-check-and-pin guard as notifications, on every redirect hop. Cloud metadata and link-local addresses are always blocked. Saving a blocked URL returns `400`, and the Plex connection test no longer shows the remote response body to non-admin users. See [Media server addresses](docs/OPERATIONS.md#media-server-addresses).
- Password checks run off the event loop and one at a time, so failed logins no longer stall other requests and health checks.
- XSPF playlist import parses in linear time; a crafted file could previously tie up the server for tens of seconds.
- Plex and Jellyfin library sync stop at the same 1,000-page / 200,000-item ceiling Emby already used, and reject an invalid or oversized reported total.
- `GET /api/v1/albums/:mbid` is limited to 30 requests per minute, and MusicBrainz work for a request that disconnects is cancelled instead of staying queued ahead of other users.
- Anonymous `POST /api/v1/setup/complete` is accepted only on a true first run (no users, no `DIGARR_AUTH_TOKEN`). Once an account exists, completing setup needs a signed-in admin.

## v2.2.0 - 2026-11-03

### Upgrade notes

Upgrade from v2.1.x directly. There are no database migrations and no new required settings. Take a normal backup first as usual. The in-app API reference needs nothing from you; it ships in the image. Container images move to Bun 1.4.4, with ports, volumes and configuration unchanged.

### Added

- `/api/v1/docs` now shows a searchable API reference rendered from the OpenAPI document, instead of a page that only linked to it. It is the Redoc standalone bundle (about 0.9 MB, 290 KB gzipped) served from your own instance: nothing loads from a third party, and it has the same public access as `openapi.json`. The page has its own Content Security Policy that allows a blob worker for search; the rest of the app keeps its policy. No configuration or migration.

- Lidarr targets have a **Monitor new albums** setting (All albums, Future releases only, None) for the albums Lidarr finds later when it refreshes an artist. Digarr sends it as Lidarr's `monitorNewItems` with every artist the target adds, including artists an album approval adds unmonitored. Before, Digarr never sent it, so Lidarr fell back to All albums and monitored every album it found later, even for artists approved with no monitoring. All albums stays the default, so existing targets behave as before. `POST /api/v1/lidarr/add` accepts the same `monitorNewItems` field. No migration.

### Changed

- New logo and wordmark: a record inside a chip. The favicon, installed-app icons, README and Unraid icon use it, and the installed-app colors now match the default dark theme. Installing to an iPhone home screen now gets a real icon instead of a page screenshot. Logo files, usage rules, colors and the art style for release posters are in `docs/brand/` (#1171).

- Container images and CI move to Bun 1.4.4 (Alpine and Debian runtimes, build stages, workflows). Container configuration, ports, volumes and database schema are unchanged. CI also moves to Node 24.22.2 and Helm 3.22.1, and refreshes pinned action revisions.

- The bundled PostgreSQL 17 Alpine image pin moves to a newer digest in the Helm chart, the Compose file, the Synology guide, the contributor setup script and CI. The Dockerfile syntax frontend moves to 1.28. Ports, volumes and database schema are unchanged.

### Fixed

- AudioMuse-AI seeds whose name differs only in letter case from the indexed spelling (for example "gojira" vs "Gojira") are no longer skipped as unknown. When the first lookup finds nothing, Digarr checks the server's artist search for a case-insensitive exact match and retries once. The docs and the connection help now say plainly that results come only from artists the AudioMuse instance indexes, so it adds new artists only if it indexes music outside your library (#1049).

- AI recommendations work with Claude Sonnet 5.5 and Opus 5.5. These models reject a forced tool call with HTTP 400, so every scan failed while the connection test, which sends no tools, still passed. The Anthropic provider now offers the recommendation tool with automatic tool choice and a strict schema, tells the model to call it, and asks once more if a reply has neither the tool call nor a JSON array. Older models such as the default Claude Haiku 4.5 use the same request.

- The Spotify player no longer sits in a white box on dark themes; it now shows on the theme background, in the artist streaming links and in the preview player (#1177).

## v2.1.0 - 2026-10-23

### Upgrade notes

Upgrade from v2.0.x directly. On startup Digarr takes the automatic pre-migration backup, then applies migrations 0055-0063. They add tables, nullable columns and indexes, and backfill data; none drops or renames anything. Take a normal backup first anyway. Each migration and its rollback behavior is described in [docs/OPERATIONS.md](docs/OPERATIONS.md). Upgrading from v1.19.0 still goes through the [v2.0.x upgrade procedure](docs/OPERATIONS.md#upgrading-from-v1190-to-v200) first.

API clients: `GET /api/v1/recommendations` no longer returns the artist cache fields (`topTracks`, `description`, `externalLinks` and the Wikidata/cache timestamps); read them from `GET /api/v1/recommendations/:id` or the artist endpoints. Error responses from `/api/*` now use RFC 9457 problem details.

### Added

- ListenBrainz Weekly Exploration is available as a feed in Run a mode > ListenBrainz and in ListenBrainz subscriptions. It reads the newest Weekly Exploration playlist ListenBrainz generates for you on Mondays, which is aimed at music you haven't heard, unlike Weekly Jams. Each artist keeps the track ListenBrainz picked (#1150).
- Scans can skip recordings you played recently. Turn on "Skip recordings I played recently" under Settings > Recommendations > Advanced and pick a window (1-365 days, default 30). It uses your ListenBrainz listens and only skips recommendations tied to a specific recording; anything without a known recording, or a run where history can't be read, is kept. Job History shows how many listens were read, how many were skipped, and whether the history was complete, capped, partial, or missing. When the filter leaves too few results the scan says so instead of loosening it. Off by default, no migration (#1055).
- Tag Radio recommendations keep the ListenBrainz recording that put the artist on the list. The card shows it as "Recommended track". Audition and playlist exports use that exact recording; when no exact match exists, the track is reported as unresolved, so a different song by the same artist no longer takes its place. Approving one still adds the artist, the same as any artist recommendation. Migration 0062 adds two nullable columns; see the upgrade notes in `docs/OPERATIONS.md` (#1046).
- Today's Pick on the dashboard can load the Spotify player automatically. It stays click-to-load by default; tick "Load automatically on the dashboard" under the load button to opt in, and use "Don't load automatically" under the player to turn it off. Other places that embed Spotify are unchanged (#1125).
- Saved notification channel secrets that are optional (webhook signing secret, ntfy token) can be removed from the channel editor with a Remove action next to the "Saved" hint, instead of deleting and recreating the channel. Telegram bot tokens and Apprise URLs are required and can only be replaced (#1068).

- Playlist details now list each export target's result from the latest run: Submitted, Partial, or Failed with the error, so one failing target no longer hides another's success. Navidrome, Plex, Jellyfin, and Emby results are confirmed by reading the remote track count back; Spotify and failed checks show Unverified. No database migration; results live with the run's job record (#1047).
- The Discover pending view now says how many pending artists had no playable track in your latest Audition playlist runs, split into no track source, no match, and lookup failure, plus how many are not checked yet. It reads saved playlist outcomes only, sends no extra provider requests, and leaves approve and reject unchanged. Backed by `GET /api/v1/recommendations/playability`; no migration (#1045).
- System settings show the last success and last error per integration (Lidarr and other targets, library sync sources, discovery sources including the AI provider, subscriptions, and scrobble write-back) from the past 30 days of recorded jobs, and `GET /api/v1/jobs/health` returns them as `integrations`. Nothing is probed; errors are secret-redacted and capped at 300 characters. Notification channels don't record deliveries yet, so they aren't listed (#1050).
- Discovery recipes guide: setup to a first playable recommendation for discovery-only and existing-library installs (which credentials each route needs), seasonal and decade tag recipes, and familiar versus adventurous tuning with the existing scoring weights and radio controls (#1044).
- Optional signing secret on webhook notification channels. When set, requests carry `X-Digarr-Timestamp` and an HMAC-SHA256 `X-Digarr-Signature` so receivers can verify them; off by default. The secret is encrypted at rest, masked in the API, and covered by key rotation. All 15 languages are supported (#1051).
- `POST /api/v1/recommendations/bulk` accepts an optional `Idempotency-Key` header so a timed-out bulk approve can be retried safely. A repeat with the same key and body replays the stored response for 24 hours, a different body returns 422, and a repeat while the first is still running returns 409. Keys are kept in memory per process and are forgotten on restart. No migration (#1052).
- Optional per-user approval policies for shared instances: direct approval remains the default; request-only accounts and below-threshold trusted approvals enter an admin queue. Admin decisions retain the requester's targets and approval choices, with notes, opt-in outcome notifications, and pending/declined history on Approved. Admins can cap open requests. All approval interfaces enforce the same policy. Migration 0059 adds the request table and user policy fields on PostgreSQL and PGlite. Back up the database and encryption key before upgrading; JSON exports and backend copies include requests. Older images ignore approval policies, so restoring the previous image also restores unrestricted direct approval. For exact rollback, restore the matching pre-upgrade native backup into a separate database. (#980)
- Optional AudioMuse-AI audio-similarity source, marked Experimental in the Connections picker. Admins can save a URL, optional encrypted token, and per-connection TLS choice, then test authentication. Normal scans reuse library/listening seeds, exclude owned and blocked names before resolution, deduplicate across seeds, and cap AudioMuse at 50 candidates per scan. Per-seed rank normalization maps similarity to 0.5-1.0 with the best match at 1.0, using the existing similarity weight. Seed failures retain summary counts and partial success; invalid saved URLs or unreadable tokens skip the source without failing the scan. Unconfigured users get no AudioMuse job entry. Requires AudioMuse-AI v3.6.4 or newer. No database migration; normal backups retain the preferences and encryption key, and older versions ignore them. No live AudioMuse instance was available for validation. (#982)
- Your decisions on the Dashboard can show 2-6 columns and 1-4 rows, set in Customize; the default stays 3x3 (#1074).
- Customize the Dashboard per account: show or hide every card, drag or use move buttons and arrow keys to reorder, choose one to three desktop columns, and reset to the curated layout. Empty cards hide by default with an option to keep them visible. Your decisions combines approvals and rejections; Listening switches between top artists and recent plays. Card titles link to their source pages, which have a Show on dashboard switch. All 15 languages are supported (#995).

- The OpenAPI document at `/api/v1/docs/openapi.json` now covers every route operation instead of 19, with parameters, auth requirements (admin, cookie-only, and personal-token-only operations marked), request bodies from the route validators, and problem+json errors. Many response bodies are still loose objects; `docs/API.md` stays the detailed response contract. `bun run check:api-docs` now fails when a route is missing from the spec or its admin marker is wrong (#1054).
- Built-in Streamable HTTP MCP endpoint at `/api/v1/mcp` for recommendations, approvals, rejections, blocks, scans, discovery modes, job status, artist search, and playlists. Personal API tokens are required; read scope permits read tools only. Account settings shows a copyable client configuration after token creation in all 15 languages. No extra service or MCP session store is needed. (#979)
- slskd targets now let you set a minimum search gap (3 seconds by default, 1-60 seconds) and keep jobs retryable with bounded backoff when slskd returns HTTP 409/429 (#971).
- The slskd connection test checks the linked Lidarr download directory, reports missing or unlistable paths and likely incomplete folders, and shows the result in your language (#972).
- Personal API tokens in Settings > Account for scripts and automation, with read, write, or admin scope, optional expiry, one-time reveal, last-used metadata, and immediate revocation. Stored as SHA-256 hashes only and excluded from application backups and backend copies. Recreate tokens after recovery onto a fresh instance; password changes and logout keep them active, so revoke them if a password was compromised. Read/write tokens never inherit admin access, and exhausted failed-auth budgets block credential lookups. Legacy `DIGARR_AUTH_TOKEN` keeps working with a startup deprecation pointing at personal tokens. Migration 0057 adds a table; take a complete backup before upgrading. Rolling back leaves it unused and tokens stop working on older images; existing sessions remain supported. (#978)
- Opt in per account to ListenBrainz track loves and manually generated playlists, or Last.fm track loves. Scheduled regenerations never send playlists. Preview and Audition approvals send only known tracks; stale or ambiguous Audition track references skip sending without blocking approval; rejects, blocks, and artist-only approvals stay local. Last.fm uses an encrypted per-user session and requires explicit enabling after connection. Turning sending off preserves remote data already sent. Deezer previews keep their existing single-request playback lookup, while loves require an exact artist match and track title. Last.fm callback state uses a path segment, connection errors have translated explanations, and write-back job rows name the service (#977).
- Keep Lidarr approvals waiting through temporary Lidarr or metadata outages, retry with backoff for 24 hours, and check for existing artists/albums before adding again. Cards show the next retry and keep immediate Retry; optional approval-failure notifications report expiry. Queue state survives restarts without a schema migration. (#973)

- Get an artist's missing studio albums in one step from a recommendation's details, a Gap-Fill result, or an approved artist. Review the count, untick albums, and approve the rest together. The same Gap-Fill selection and single-album Lidarr monitoring apply, with per-album failures shown for retry (#976).

- Lidarr approvals and auto-approval now offer missing, existing, latest and first-album monitoring. Each Lidarr target can set default tags, with per-approval overrides and tag creation from its own instance. Tags also apply when an album approval adds a missing artist (#974) (#975).

- Helm: `networkPolicy.extraEgress` (empty by default) appends your own egress rules, for an external database, Lidarr, a local AI server, or a media server on a private network. The install notes now warn when `postgresql.enabled=false` runs with the default NetworkPolicy, or when no `ALLOWED_ORIGIN` is set behind an Ingress or Gateway. Documented `image.digest: null` to float a tag (#911).
- Documented the PostgreSQL 15 or newer requirement for an external database in the README and the Docker, Helm, and Synology guides (#911).
- Maintainer docs: `docs/NORMALIZATION.md` lists every stored normalized artist and album key and the migration, collision, and backup-restore plan for changing a normalizer. A contract test pins the current outputs so a rule can't change by accident (#920).

- Import artists from M3U, M3U8 and XSPF playlist files in the same import section as CSV. Artists come from `#EXTINF` lines and XSPF `creator` tags. A path-only M3U entry counts only when it reads `Artist/Album/NN - Title` or a flat `Artist - Title`; anything else is skipped and reported as "N entries couldn't be read" after the import instead of guessed. Duplicates are merged, and the existing 1 MB and 500-artist limits apply (#981).

### Changed

- Scans are no longer slow right after a restart: MusicBrainz artist lookups, searches, release groups and recordings are stored in the database (24 hours for release groups so new releases show up as quickly as before, 3-30 days for the rest, 1 day for "not found"; a forced "Sync now" refreshes them), and scans, discovery and other interactive lookups go ahead of background library sync and reconciliation in the shared 1 request/second queue. Migration 0063 adds the `musicbrainz_cache` table; it is a rebuildable cache, left out of backups and safe to truncate. See the upgrade notes in `docs/OPERATIONS.md` (#1143).
- System integration health rows are per integration instead of per type: each Lidarr or slskd target, subscription, and per-user connection gets its own row with its owner, so one user's broken integration no longer marks everyone's `failing`. Only integration-level failures (unreachable, timeouts, auth, HTTP 5xx) flip a row; per-item failures such as a missing album or an unconfigured target show as a softer count. `GET /api/v1/jobs/health` entries gain `id`, `label`, `owner` and `itemFailures`. Target job history from before this release is not attributed to a target, so those rows reappear after the next run (#1069).
- Scrobbler write-back moved from Settings > Account to the ListenBrainz and Last.fm cards in Settings > Connections, next to the credentials and the Last.fm connect button. Preferences and API are unchanged, and returning from Last.fm authorization now lands on Connections (#1123).
- Settings tabs and the setup wizard load on demand, so the main web bundle is smaller (the Settings chunk went from 217 kB to 9 kB), and the audio preview context no longer re-renders every consumer on each app update (#1098).

- `GET /api/v1/recommendations` no longer includes the artist cache fields `topTracks`, `description`, `externalLinks`, `wikidataId`, `wikidataFetchedAt`, `wikidataFailedAt`, `cachedAt` and `genresCachedAt`. A 50-row page with populated caches went from about 1.3 MB to about 35 KB. Use `GET /api/v1/artists/:id/top-tracks` and `/enrichment`, or `GET /api/v1/recommendations/:id`, for those fields. Exports query only the fields they write, and bulk reject with a reason or permanent block now runs in one transaction with 3 statements instead of about 2000 for 500 rows (#1095).
- Approving, rejecting or undoing on Discover updates the visible list in place: one action now sends the PATCH plus one counts request and, in grid and list views, a reload of the current page, instead of refetching the current page (or every loaded stack page) plus four separate count requests. In the All view an acted card stays with its new status. The tab counts come from the new `GET /api/v1/recommendations/counts`. Warm-status polling stops once every artist on the page is warm, paging keeps the current grid visible until the next page loads, and a Today's Pick action on the Dashboard reloads only the cards it changes (#1097).
- The Easy/Advanced choice on discovery modes is now a small toggle next to the close button instead of two large buttons above the form; it only shows when a mode has both views, and subscription forms keep it at the top right of the mode settings (#1118).
- Discovery scans skip resolution for artists already excluded, overlap and reuse artist images, and save recommendations in bulk; download syncs share one inventory read per target (#1094).

- Hashed web assets are now cached for a year and the app shell revalidates on each load, API JSON is gzip-compressed when the client asks for it (event streams and audio are untouched), static file requests no longer fill the request log, the setup check is remembered once setup is complete, and the first library sync, health scan and slskd warmup now start 60 seconds after boot instead of immediately. The Docker image only ships the PGlite runtime dependency and a minified server bundle, going from 204 MB to 137 MB (#1091).
- Repeated album views and scheduled library syncs reuse complete MusicBrainz catalogs for 24 hours; manual syncs still fetch fresh data, and transient retries retain their backoff (#1090).

- The web app now downloads only the selected language instead of all 15. The JavaScript loaded on first visit went from about 2.4 MB (662 KB gzipped) to about 711 KB (210 KB gzipped); a non-English language adds one catalog of about 115 KB (32 KB gzipped). A stored non-English language loads before the app renders, and switching keeps the current language on screen until the new one has loaded; if a catalog cannot load, the app falls back to English.
- Spotify Charts subscriptions now reject an unknown region or a chart type the region does not have (400 on create/update, a clear error on run) instead of silently using the global Top 50. When Spotify answers 403/404, the error says it no longer serves its editorial chart playlists to newer apps (since 2024-11-27), and the setup text warns that charts may not work. Upgrade note: an existing Spotify Charts subscription saved with an unknown region or a chart type its region lacks (for example Viral 50 outside Global) now fails each run with that error instead of quietly fetching the global Top 50; edit it to a supported region/chart (#1040).
- Discovery Modes combines manual runs and schedules in one page, with compact saved/recent rows, a searchable mode picker, and presets and imports in its add flow. Scheduling stays in the picked mode card, with one schedule select, presets that show their run time in server time, Custom cron validation, and More options for name, artist limit, and scoring. Saved rows use the same compact editor and their switch handles pause/resume. Old URLs and mode deep links keep working. Settings > Schedule lists schedules with edit links and now holds the admin playlist scheduling switch (#983).

- First-time Lidarr artist approvals now reuse artists already in that instance instead of failing as duplicates. Deferred approvals retain waiting work across slskd failures, honor user blocks, preserve partial successes and approval ordering, and isolate failing candidates. HTTP 408/429 retry; missing albums retry only immediately after adding their artist. Scheduled retry errors in stored actions, Job History and expiry alerts redact secrets and URLs (#973).
- A playlist now runs automatically only when it has a schedule, so the playlist Enabled switch is gone. A playlist without a schedule is generated by hand. On upgrade, a disabled playlist that had a schedule has the schedule cleared, so it stops running on its own and keeps its tracks and exports. The API still accepts `enabled` but ignores it. When a playlist has exactly one export target, it is picked automatically and shown as text instead of a one-item checklist (#996).
- Combine Library Health and Reconciliation into one Library page with tabs, and Jobs and System Health into one System settings tab. Old links still open the matching tab or section; Tools keeps one Job History shortcut. (#984)

- Connections lists saved services, including incomplete credentials, with a searchable Add connection picker grouped by what each service enables. Admins can show experimental TIDAL and Bandcamp choices; the setting defaults to off, including for legacy Bandcamp users. On upgrade, only saved TIDAL app credentials or any user's TIDAL OAuth connection default it to on; an explicit saved choice always wins. Enable the toggle to reach Bandcamp search. Artist image keys and switches move from Recommendations > Advanced into Connections > Artist images, with the same API keys and scopes (#987) (#986) (#988).

- Notification channels start collapsed. The card summarizes them ("2 channels, 1 enabled"), each channel is a collapsed row showing its type, target and enabled state, and Add channel opens the type picker. The digest schedule moved from the notifications card to Settings > Schedule, next to the other schedules. (#990)
- Make Discover consistent across views. Reject opens the same reason picker in stack, grid and list (and from the `r` key), and the picker's button reads "Reject without a reason" until you choose one, so skipping stays one click. In stack view `a` and `r` now work next to the arrow keys. The mood search collapses to a button until you click it or press `/`, and stays open while it has text or focus. On Subscriptions, Pause all and Resume all only show from two subscriptions up, and Presets moved into the New button's menu as From a preset (#985) (#993).
- Trim three Settings and Analytics screens. Blocked is no longer its own Settings tab: it is a collapsed section at the bottom of Recommendations that shows the number of blocked artists and albums ("Blocked - 12"), and `?tab=blocked` links still work and open it. Analytics keeps Discovery over time, Approval rate trend and Time to act open, and moves Score distribution, Top genres by approval rate and Source effectiveness into a collapsed "More charts" section that remembers whether you opened it in this browser. Account settings now groups email, SSO link and change password under one Security section, and the SSO part only appears when SSO is configured on the server. [#989](https://github.com/iuliandita/digarr/issues/989), [#991](https://github.com/iuliandita/digarr/issues/991), [#992](https://github.com/iuliandita/digarr/issues/992).
- Start the web UI refresh with a shared foundation: Digarr now ships its own variable font (Roboto Flex, served from the app, covering Latin, Cyrillic, Greek and Vietnamese; Japanese, Korean and Chinese keep the system font), a type scale, control and surface radius, elevation and focus-ring tokens derived from each theme, and native controls that follow the theme's light or dark mode. Every theme and palette is unchanged. Status colors (success, error, warning) now follow the active theme instead of fixed colors, and accent buttons use the theme's accent text color. The Dashboard shows its page title, sentence-case section headings and consistent empty and error states. With reduced motion requested by the system, transitions and scroll animations are skipped; loading spinners keep turning. Collapsible sections in Settings and Administration stay loaded while closed, so input inside them is no longer reset when you close and reopen them. [#889](https://github.com/iuliandita/digarr/issues/889).
- Reorganize navigation around daily use. The top bar and the mobile bottom bar now show Dashboard, Discover, Search, Playlists and Subscriptions. Recommendations, Genres and Discovery Modes are tabs at the top of Discover; albums stay one click away through Discover's Albums filter. Admins get a Tools menu with Health, Reconciliation, Analytics and Job History, and Settings moved to a gear button in the header. All page addresses are unchanged. Menus now work from the keyboard (arrow keys, Home/End, Escape returns focus) and close when you navigate. Discover's keyboard shortcuts no longer fire while a menu or dialog is open or when Enter or Space activates a focused button. Opening `/users` without admin rights now returns to the Dashboard instead of loading the user list. The language picker on the sign-in screen, setup and the header is now a globe button that lists each language in its own name; Settings > Account keeps a labelled language field. [#889](https://github.com/iuliandita/digarr/issues/889).
- Restructure Settings. Sections sit in a grouped side menu (Personal, Library & services, Admin) instead of a scrolling tab strip, with a grouped select on small screens; tab links are unchanged. Each service is a collapsed row with its status, and unsaved edits survive collapsing. Status is now honest: stored credentials read Saved until a test passes, a passing test of unsaved edits reads "Test passed - not saved yet", editing a field clears the last result, and Connected is kept for OAuth links. The two TIDAL rows are now TIDAL app (admin) and TIDAL (personal), with the Experimental badge visible while collapsed and a TIDAL mark that shows on dark themes. The AI provider row uses a generic icon instead of the selected vendor's logo. Rarely used fields (Lidarr public URL, digest cron, ntfy priority, private notification targets, raw schedule cron, library sync interval, OIDC scopes, reverse-proxy notes, Lidarr approval defaults, the integration capability table) move into collapsed blocks that open on their own when they hold a non-default value.
- Rework Discover around the decision. The toolbar is one row (two on phones): status, kind and view up front, sort order and decades in a Filters popover, and bulk and rare actions (approve above or reject below a threshold, Audition, Select, export, refresh, Clear All, feedback insights) in a keyboard-navigable More menu. Grid cards lead with the artist image and have one action row; the duplicate hover-edge buttons are gone and streaming links move into the expanded card. The tip that repeated inside every card is replaced by one page-level tip on desktop. Search sources fold into a collapsed Sources section that counts active filters.
- Polish first run. Setup's "Skip TLS verification" checkbox now sits under a collapsed Advanced section with a warning that it disables certificate checks, and it opens by itself when already on. The sign-in gate shows a loading indicator (after a short delay, so fast loads don't flash) instead of a blank screen while it checks your session. The crash screen shows a plain explanation with Reload and Go home buttons, and the raw error and build version move into a Details section you can copy into a bug report. [#889](https://github.com/iuliandita/digarr/issues/889).
- Give the remaining pages the same page header: Analytics, Genres, genre and playlist detail, Subscriptions, Playlists, Health, Reconciliation, Search, Settings and Users show a visible title with their main actions beside it, and section headings share one size. Analytics leads with the key numbers, discovery over time and the approval trend, and the batch history table is collapsed at the bottom. Health puts Sync now in the header and folds the per-source sync controls into a collapsed Library sources section. Reconciliation shows the Ignore selected button only once something is selected. Subscriptions lists your subscriptions before the import section. Playlist detail is as wide as the other pages. On the Dashboard, the subscriptions empty state has one link instead of two, the feedback tip waits until the taste profile has data (its empty state says the same thing), and repeated identical activity rows such as empty scans collapse into one row with a count. [#889](https://github.com/iuliandita/digarr/issues/889).
- Trim and refresh the dismissible help tips. The Dashboard keeps only the feedback tip (listening already has a connect prompt, and subscriptions have their own page), Settings > Account gains a Show tips again button, and a discovery mode's "not available because" reason is now status that can't be dismissed. The playlists empty-state help is always shown. (#900)
- Every translation now addresses you informally, matching the English (du, tu, je, ты, sen and so on); German, French, Romanian, Russian, Ukrainian, Turkish and part of Dutch used the formal form. Dashes in all languages are plain hyphens; em dashes, en dashes and `--` are gone. Translators: changing an English string now fails `bun run i18n:check` until its translations are updated and `bun run i18n:stamp` records it. (#903)
- Boolean environment settings (`DIGARR_DISABLE_REGISTRATION`, `DIGARR_ALLOW_INSECURE_COOKIES`, `PROXY_AUTH_ENABLED`, `SKIP_TLS_VERIFY`) accept `true`, `false`, `1` or `0` in any case, and any other value stops startup with an error naming the variable. Before, anything except lowercase `true` or `1`, including `TRUE`, counted as false. Check these before upgrading. (#908)
- Stopping a pipeline run is limited to the user who started it or an admin, and only removes your own queued run; other users' queued runs keep their place. The progress stream shows only your own runs. (#908)
- Recommendations stored without an owner, from single-user releases, now belong to the first admin (migration 0055), and only their owner can act on them. Restoring an older backup applies the same rule. See [the upgrade note](docs/OPERATIONS.md#backup--restore). (#908)
- API: every error response from `/api/*` routes now uses RFC 9457 problem details (`application/problem+json` with `type`, `title`, `status` and `detail`), including request validation failures and the routes that returned plain `{ "error": "..." }` bodies. The `/health` probe's `503` `{ "status": ... }` body and plain-text `404`s outside `/api/*` are deliberately unchanged. Those errors keep the old message in a deprecated `error` member, so clients that read `error` keep working; switch to `detail`. Clients that check for an `application/json` content type on errors need to accept `application/problem+json`. The preview proxy's upstream status moved from `status` to `upstreamStatus`, and a failed single-source library sync (`502`) no longer carries `status: "failed"` because `status` is now the HTTP status. The OpenAPI document and docs/API.md now match these responses (#936).
- CI: the macOS Docker (Colima) compatibility job now runs only weekly and on manual dispatch, so pull requests and release PRs no longer wait on it. The Podman job still runs on pull requests that touch `deploy/docker/` (#878).
- CI: a release is now one PR, from a branch cut off `develop` straight to `main`, and the release-readiness report finds its boundary from that PR. The deploy digest-sync PR gets its required checks from a dispatched `ci.yml` run, since PRs opened with the workflow token start no checks. The `-debian` image is built (not pushed) on pull requests that touch `deploy/docker/`. The `verify-digest-sync` release job is removed because `bun run check:versions` already compares the same digests (#878, #938).
- Retrying a saved playlist export after a timed-out write is now covered by tests against fake Spotify, Navidrome, Plex, Jellyfin, and Emby servers: each rewrites the bound playlist instead of appending, so no tracks or playlists are duplicated. No code change was needed; no live server was tested. A create whose response was lost still needs explicit recovery, now spelled out in the operations guide's known limitations (#1048).

### Fixed

- zod is updated to 4.6.7 for GHSA-mrhx-c7xc-m3w5, where validating an oversized request body could exhaust memory (#1159).
- Audition and playlist exports find Deezer tracks for more artists. An artist with an empty duplicate listing on Deezer (like Alice in Chains) now resolves when one listing clearly dominates, names that differ only by a hyphen variant now match, and Deezer quota errors are retried once and reported instead of being treated as no result (#1147).
- The scheduled scan (Settings > Schedule) now runs like Run Scan for the admin account. It ignored that account's connections, so listening sources were empty and batches found nothing, and it never auto-approved or wrote a Job History entry. It now uses the account's connections, resolved preferences and auto-approve settings, and records a `pipeline` job with trigger `scheduled`. A scheduled scan that fires while another scan is running now waits for it instead of being skipped (#1152).
- A scan killed by a server restart no longer keeps showing as running on the dashboard: once the server reports no scan is running, the progress card switches to "The scan stopped - the server restarted. Run it again to finish." On startup, jobs and batches left `running` by the previous process are marked `failed` ("Interrupted by a server restart") right away instead of waiting for the stuck detector (#1141).
- ListenBrainz Weekly Jams feed returns tracks again. Digarr read your own playlists, where ListenBrainz does not put Weekly Jams, so the feed was always empty. It now picks the newest "Weekly Jams" from the playlists ListenBrainz created for you and reads its tracks, with artist MBIDs and the recommended recording, so Audition and exports use that track (#1139).
- Deezer track lookup works again for Audition and playlists, and the Discover preview. Deezer stopped answering `artist:"..."` searches, so nearly every artist fell through to MusicBrainz titles. Digarr now finds the artist by exact name and takes its top tracks, or falls back to a plain search filtered to that exact artist. The MusicBrainz fallback also skips placeholder and non-song titles (`[untitled]`, broadcasts, rehearsals, demos, live sessions) when it has other recordings (#1135).
- The pending-artist playability summary no longer counts artists whose only match is a MusicBrainz title as playable; they show as "Title only, nothing to play" and `GET /api/v1/recommendations/playability` returns a new `reasons.titleOnly` count. Runs saved before this change keep their old classification until the next Audition run (#1135, #1045).
- Playlist generation is no longer marked stuck after 2 minutes; a full-size Audition takes longer than that, so the limit is now 15 minutes (#1136).
- Integration health no longer keeps showing `failing` for up to 30 days after the failing target, subscription or scrobbler connection was removed (#1069).
- The TheAudioDB image proxy also covers images hosted on `r2.theaudiodb.com`, which were loaded straight from the browser even with proxying on (#1131).
- fanart.tv and TheAudioDB artist images and logos are stored and served over https, so browsers no longer log mixed-content warnings. Migration 0061 upgrades the existing `http://` URLs for those hosts; other hosts are unchanged (#1128).
- Library Sources "Sync now" and "Sync all" no longer hit a 504 behind a reverse proxy: the sync runs in the background, the request returns 202 at once, and the card shows running, then the final counts or error. A sync that is already running returns 409 (#1127).
- Library Gap-Fill no longer fails every run with `function lower(uuid) does not exist`, and a failed job no longer shows the raw SQL and query params in its error; it says a database error happened and the details stay in the server log (#1117).
- Library sync no longer counts Lidarr albums that have no files as owned: they were hiding album recommendations and inflating coverage and Library Sources counts. A new "Only count albums with files" setting under Connections > Lidarr is on by default and applies on the next sync (#1115).
- Adding artists from mood search results no longer fails after five clicks: adds are queued, wait out the server rate limit or a running scan, and show a Queued state; real failures now say why (#1109).
- The Spotify player bridge no longer gets blocked by CORS in production: built `/assets/` files now send `Access-Control-Allow-Origin: *` so the sandboxed iframe can load its scripts, and asset filenames use longer hashes once so browsers drop copies cached without the header (#1119).
- With a Lidarr target, album recommendations skip release types the Lidarr metadata profile filters out (for example compilations under a studio-only profile), and an album add that still fails for that reason says which type the profile blocks instead of "album not found in Lidarr" (#1108).
- The pre-migration auto-backup streams each table to disk in pages instead of building the whole database in memory first, so upgrades on large libraries no longer risk running out of memory before the server starts. Snapshots are now compact JSON (about 30% smaller) and restore exactly as before (#1092).
- Genre counts, library reconciliation pages, and Job History use less database work and transfer less data; migration 0060 adds a backward-compatible job ordering index (#1096).
- Listening pages no longer wait on one Lidarr image lookup per artist: known images come from the artist cache, the rest are looked up four at a time and cached (50 uncached artists went from ~10 s to ~2.7 s, repeats ~0.1 s) (#1093).
- The release digest-sync and eval workflows now pin Bun 1.4.3 like the other jobs (#1042).
- A weekly workflow prunes `:nightly-<sha>` images older than 30 days, keeping the newest 20; `:nightly`, `:latest`, `:stable*` and release tags are never touched. Manual runs default to a dry run (#1053).
- Approve All Above on Discover now asks for confirmation first, stating how many recommendations will be approved and that targets like Lidarr may receive adds; cancelling does nothing (#1036).
- System Health rows show a text status (OK, Degraded, Error) and a distinct icon per state instead of a color-only dot, in all 15 languages (#1041).
- Auto-approved deliveries to Lidarr, slskd and playlist targets now record Job History rows like manual approvals, so a failed auto-approved push shows up there (#1039).
- The legacy listening-source migration logs only when it actually copies connections or clears the global settings, instead of on every boot (#1035).
- The production boot warning for a missing `ALLOWED_ORIGIN` now names the cookie, CSRF and OIDC/TIDAL redirect consequences, not just CORS (#1043).
- The bottom Spotify player shows a loading state in the theme colors instead of a blank white box until Spotify's player is ready (#1070).
- Clicking Load Spotify player or a streaming link inside an expanded recommendation card no longer collapses the card (#1071).
- Smaller Dashboard cards fill the gap next to a medium card instead of leaving an empty column (#1072).
- Dashboard genre bars are scaled to the top genre, so they are readable when every genre is a small share; the percentages are unchanged (#1073).

- Approval requests keep failed target adds pending with an error and admin retry, while deferred Lidarr adds count as approved and notify the requester that they are waiting. Declines enforce a 24-hour cooldown. Temporary missing-album requests no longer appear in Pending or affect feedback, taste, or analytics, and their recommendation/batch rows are cleaned up after decline or failed creation. Pending counts match mixed-status lists, MCP distinguishes requests and request limits, and member scans keep global admin notification channels out. Unreleased migration 0059 includes the recommendation-reference index and preserves request history when temporary recommendations are deleted. (#980)
- Skip Various Artists and other MusicBrainz special-purpose artists in library album reconciliation, missing-album checks, and discovery recommendations (#1021).
- Linked slskd targets now require the Lidarr download path when saving, and existing targets missing it fail jobs before searching or downloading. Job failures log one redacted line instead of a bundled-source stack trace (#1019).
- The logo keeps each theme's brand color where it reaches 3:1 contrast, with minimal lightness adjustments where needed. Sign-in and registration logos are now large bold text too (#1020).
- MCP requests now accept single messages only and enforce a 1 MiB body limit. Scan-start rate limits apply only to MCP tools, preserving REST scan behavior. Client configuration includes the HTTP transport type. (#979)
- Rate limits behind a trusted reverse proxy now use the real client IP, so one client cannot exhaust every client's login budget. Configure `PROXY_AUTH_TRUSTED_PROXIES`; untrusted peers still use their socket IP. Limits and windows are unchanged (#1008).
- Lidarr is configured in one place again. Lidarr targets now point at the Lidarr connection in Settings > Connections instead of keeping their own copy of the URL and key, so changing the connection reaches approvals right away. The default quality profile, metadata profile and root folder moved into the Lidarr card. A target for another Lidarr instance stays possible under "Use a different Lidarr instance", with its own profile and folder defaults loaded from that instance; it no longer gets the main instance's IDs. The approve dialog shows monitoring up front and the profile pickers under a collapsed "Lidarr options", loaded from the target actually used, and `GET /api/v1/lidarr/approve-options` accepts `?targetId=` and returns the effective defaults. On upgrade, targets matching the connection's URL and key are linked automatically; see the OPERATIONS upgrade note for other targets and rollback (#994).
- slskd now auto-queues a release that several peers share instead of sending it to manual review. Identical releases from different peers are no longer treated as ambiguous; the peer is picked by free upload slot, then shorter queue, then faster upload speed (#969).
- slskd no longer re-searches and re-downloads a failed release every hour forever. Automatic retries from the Lidarr wanted list stop after three retries (waits of 1 hour, 6 hours, then 24 hours) and the job stays failed until you approve it again, which resets the count. A retry skips the peer and folder that already failed, and the job error shows the attempt number (#970).
- Green, blue and amber status text (approve, info, warning) and the filled Approve button now reach the 4.5:1 contrast minimum in every color theme, including on the tinted badge and notice backgrounds; most light themes were well below it. Each color moved only in lightness, so the hue is unchanged (#966).

- The Playlists page header now describes the page instead of repeating the schedule status; the next generation time now shows in the Scheduled generation row, and the lint run is clean again after removing an unused admin check from the Dashboard. (#954, #957, #962)
- Library reconciliation now matches an artist stored under a MusicBrainz alias or sort name, such as 아이유, 방탄소년단 or 블랙핑크, instead of leaving it without a candidate. Matching is still exact after normalization, a match on the primary name wins over an alias match, and several alias matches still count as ambiguous (#958).
- Every theme now reaches 4.5:1 for text, muted text, button text, links and red text on the surfaces they sit on. Muted text is lighter in dark themes and darker in light themes, red text is adjusted where it was too faint, links get their own shade where the theme's accent was too dark or too light to read, and a few light themes use a slightly deeper accent behind white button text. Spotarr, light Tidarr and dark Qobuzarr buttons now use dark text on the accent, and dark Deezarr and Applarr buttons darken on hover instead of lightening. Hues stay the same, so each palette keeps its look. A test now checks every theme so a token change can't drop below the minimum unnoticed (#953).
- Library reconciliation now matches an album stored under a MusicBrainz release-group alias, such as "A Flower Bookmark" for 꽃갈피, instead of leaving it without a candidate. The release-group lookup now asks MusicBrainz for aliases in the same requests, the same exact-match, primary-title-first and ambiguity rules as artists apply, and `GET /api/v1/albums/:mbid` returns an optional `aliases` list (#964).
- The default Youtarr dark theme now reaches 4.5:1 for text: muted text is lighter, primary buttons use a darker red behind white text, and red text, links, chips and score badges use a lighter red. Other themes look the same. Page tips use the info color instead of the accent, so they no longer read like errors in red themes. Health's "Building your library catalog" banner only shows while a first library sync is actually running, not when no library source is configured. Setup's Lidarr step asks for the API key before the Advanced section, Reconciliation hides "Select visible" when a list is empty, phone bottom-bar labels such as "Subscriptions" fit at 390px, the Discover toolbar divider lines up with the content, and the Dashboard's Recently Approved and Listening History cards match heights (#951).
- Container images drop all setuid/setgid bits. The Debian base shipped 11 (mount, umount, su, passwd and others), which the unfixed util-linux findings could reach; the app runs as uid 1000 and never needs them. The scan findings themselves stay until Debian ships fixes (#863).
- The Library sources health summary ("N artists - N MBID, N exact, ...") is now translated instead of hard-coded English. `bun run i18n:check` also flags bare words and double hyphens in JSX text next to expressions, which it missed before (#955).
- The analytics batch history pager shows a translated range with a plain hyphen ("1-10 of 25") instead of hard-coded English with a double hyphen (#950).
- Release Radar no longer recommends albums already in your synced library. Owned albums are matched by release-group MBID, with a normalized artist and title match for library albums that have no MBID (#935).
- The Spotify embed on recommendation cards no longer loads on page render (about 50 third-party requests, telemetry included). A local "Load Spotify player" button stands in, and nothing is requested from Spotify until you click it (#934).
- Outbound requests to public services, notification channels, the OIDC issuer and the Bandcamp scraper now share one SSRF guard instead of three drifted copies. The Bandcamp scraper now pins the resolved IP like the others, and guarded requests that follow redirects re-check each hop instead of letting fetch follow them unchecked (#937).
- Default dark theme: red and accent-colored text now reaches the 4.5:1 contrast minimum on cards, and tinted red and accent badges use a lighter tint to do the same. Also: the AI provider tip sits inside the AI card and the OpenAI-compatible note under the API key field, a second Discover tip waits until the first is dismissed, rows of tabs and filters that scroll sideways fade at the edge that has more, dashboard and analytics cards in the same row match heights, and opening an admin-only Settings tab as a non-admin replaces the URL with the tab you actually see (#939).
- Helm: with `database.existingSecret` and the bundled PostgreSQL, the server now reads `POSTGRES_PASSWORD` from that Secret instead of a chart-managed Secret that was never created. The Secret needs both `DATABASE_URL` and `POSTGRES_PASSWORD`. `values.schema.json` also rejects unknown top-level values, so a typo like `replicaCnt` fails `helm lint` instead of being ignored (#924).
- CI: the back-merge conflict PR now carries main's changes instead of an empty diff, and the release workflow refuses a `v*` tag whose commit is not on `main` (#924).
- Upgrades from releases before migrations 0024 and 0028 no longer fail on databases with duplicate rows. After the pre-migration backup, Digarr removes duplicate library sync state and match override rows (keeping the newest) and clears a duplicate email or SSO subject from every account but the oldest, then logs counts and affected user ids (#925).
- Jellyfin library sync pages artists in a stable name order when no library is selected, so artists are no longer repeated or skipped between pages. A Plex library response with no sections now reads as empty instead of crashing, and a failed Plex server check is retried on the next request instead of failing until restart. A trailing slash on a service URL no longer produces `//` in request paths. The Deezer preview proxy re-checks every redirect against its host allowlist. An IPv6 `DB_HOST` now connects. (#926)
- The notification digest now counts recommendations approved or added during the period by when you acted on them, not when they were created, so older recommendations approved this week are included (#927).
- The ListenBrainz subscription source now respects the subscription's maximum artists per run (#927).
- Subscription runs report the number of recommendations actually saved as new artists, not the number that passed filtering (#927).
- CSV imports handle quoted fields that contain line breaks, escaped quotes and Windows line endings (#927).
- The library album sync keeps the album ID your source provided when the MusicBrainz lookup fails or finds no match, instead of discarding it (#927).
- slskd: if saving the job state right after starting a Lidarr import fails, it is retried so the import is tracked to completion instead of being marked failed while Lidarr moves the files (#927).
- Shutdown now waits for running subscription and playlist jobs, as well as the pipeline, before closing the database (#927).
- Small visible leftovers: the Analytics score chart's top bucket now reads "90-100%" and includes a score of exactly 1.0 instead of showing "100-100%", the unreconciled library row no longer prints a "Normalized: ..." debug line, a CSRF origin rejection now says the browsed address must match `ALLOWED_ORIGIN` (translated, error code `errors.csrf.originMismatch`), and the Administration hygiene results show translated labels instead of raw field names (#928).
- Playlists: the page header now says "Schedule paused" when scheduled generation is switched off and your playlists use different schedules; before, it said "No schedule configured" even though each playlist showed its schedule. Scheduled generation still needs the admin-only `playlistEnabled` switch; see [Operations](docs/OPERATIONS.md).
- Unraid: the bundled template now maps `/app/backups`, so the automatic pre-migration backups survive container updates. Stores that still show only the Data path need the same Path added by hand; see the Unraid guide (#911).
- Docker Compose: the `postgres` service no longer loads the whole `.env`, so app secrets stay out of the database container. `POSTGRES_USER`, `POSTGRES_DB`, and `POSTGRES_PASSWORD` set in `.env` no longer reach PostgreSQL; use `DB_USER`, `DB_NAME`, and `secrets/postgres_password` instead (#911).
- Helm: bundled PostgreSQL with `postgresql.persistence.enabled=false` now gets an `emptyDir` for its data directory instead of a read-only path, and its NetworkPolicy carries the release namespace (#911).
- Helm: the app switches to the `Recreate` update strategy when `backups.persistence.enabled=true`, so a rolling update no longer waits on a ReadWriteOnce volume held by the old pod (#911).
- Helm: the egress rules now exclude IPv6 `fc00::/7` and `fe80::/10`, and the unused `LOG_LEVEL` setting is removed from the chart and the raw manifests (#911).
- Docs: `GET /api/v1/library/sources` is documented as available to any signed-in user, the OpenAPI document now says it is partial and marks admin operations, and `bun run check:api-docs` compares the Auth column with route admin guards. Also corrected stale details (OIDC identity, Albums kind filter, album override table, probe text), documented `DB_PORT`, `DB_POOL_MAX`, and `DB_CONNECT_TIMEOUT_MS`, and replaced ` -- ` dashes in prose (#911).

- About 700 translated strings across all 14 languages were wrong, stale or misspelled: mistranslations (an AI model shown as a fashion model, a library health hint describing the wrong action), descriptions that predate English changes, missing diacritics (many in Polish and Turkish), and two different words for the same screen element. (#903)
- About 80 more strings had lost their accents, mostly in French ("Bibliotheque", "donnees"), plus a few in Spanish, Dutch, Romanian, Turkish and Portuguese. A new advisory spell check (`bun run i18n:spell`, also a non-blocking CI job) found them and will flag new ones. (#906)
- Help tips no longer give stale advice: the schedule tip suggested a Monday run the Weekly preset doesn't use, the playlists help said a media server was required, library health pointed to a scan button that is called Sync Now, and the AI, connections, targets and sign-in tips listed only part of what is supported. (#900)
- Settings now validates the `?tab=` link: an unknown tab, or an admin tab opened by a member, falls back to Connections instead of mounting admin panels that then fail their requests. Admin links still open once the account's role has loaded. [#888](https://github.com/iuliandita/digarr/issues/888).
- User API responses (sign-in, registration, `/auth/me` and the admin user list) no longer include stored connection fields; each is replaced by a `has...` flag such as `hasPlexToken`. (#908)
- Connection values saved before encryption was enabled are now encrypted at startup when `DIGARR_ENCRYPTION_KEY` is set; nothing needs to be re-entered. (#908)
- Genre trending and deep cuts lists show only your own recommendations. (#908)
- Provider and sign-in error messages no longer repeat configured keys, client secrets or tokens in logs, job history or responses, including keys without a recognizable prefix and values inside JSON error bodies. (#908)
- A provider rate-limit wait can now be interrupted by the request timeout. (#908)
- An OAuth token refresh that was in flight while you disconnected or reconnected the service no longer restores the old connection or overwrites the new one. (#908)
- Pre-migration backups are written readable only by the app user, named to the second so restarts in the same minute don't overwrite each other, and a failed write no longer leaves a partial file that counted as the latest backup. [#873](https://github.com/iuliandita/digarr/issues/873).
- Saving personal preferences with an invalid value, such as a non-numeric rejection cooldown, is refused instead of breaking later date checks. Clearing a saved credential to an empty value now stays empty. (#908)
- Discover no longer shows a failed load as an empty queue, tells a decade-filtered empty result apart with Clear filters, and keeps stack arrow keys from approving or rejecting while a dialog or menu is open. The bulk and undo bars, preview player, toasts and Run Scan button now stack above the mobile bottom nav and home indicator instead of overlapping it. Dialogs trap focus and restore it on close, the shortcuts dialog labels the stack arrows correctly (left rejects, right approves), and the mood tip no longer asks for plain English: any language works.
- Rebuild Genres no longer empties the genre catalog when two names share a slug (`hip hop` and `hip-hop`): the rebuild runs in one transaction, merges such names, and rebuilt genres show on the Genres page again. (#909)
- Dedupe Repair only marks pending recommendations as duplicates and treats album recommendations for different releases by one artist as distinct, so approved, rejected and per-album recommendations survive it. (#909)
- A failed AI reasoning audit no longer blocks every later audit until restart, and scheduled jobs skip a tick instead of overlapping when the previous run is still going. (#909)
- Library sync keeps an artist's existing match when MusicBrainz is unavailable instead of marking it unmatched, and an artist synced from several sources now counts as one cached match. A failed last sync is retried on the next tick, and scheduled syncs no longer skip every other tick. (#909)
- Saved album corrections and ignores now change which albums count as owned, and library syncs no longer reset gap-fill's progress through your library. (#909)
- Library health no longer reports a Lidarr outage as "0 missing": failed album lookups mark the results as partial or fail the scan, failed scans keep their error, fixing a check after a restart uses the saved results instead of reporting an empty success, and a manual scan with Lidarr unconfigured is reported instead of looking like an empty, healthy library. Scheduled scans skip quietly when Lidarr isn't configured. (#909)
- Updating a Jellyfin or Emby playlist adds the new tracks before removing the old ones, in batches, so a failed or very long update no longer leaves the playlist empty. (#909)
- Genre Focus and Mood Mix playlists find matching artists outside your top-scored approvals instead of coming out nearly empty, and regenerating a playlist keeps its previous tracks when no tracks resolve or most lookups fail. (#909)
- Editing a subscription no longer fails: the form sends only the fields the update accepts, genre subscriptions get a source picker that fills in once settings load, and Tag Radio edits keep the saved tags instead of showing `[object Object]`. Editing a target no longer turns a saved "verify TLS" setting into text that disables verification, and auto-created Spotify playlist targets can be renamed and toggled. Clearing the digest schedule now turns the digest off. Non-admin users can pick their Lidarr defaults again. (#910, [#881](https://github.com/iuliandita/digarr/issues/881))
- Undoing a "Don't show again" reject also removes the block it created, and the undo bar names the artist or album and what happened. Album recommendations show the album title in the stack view, and recommendation cards no longer nest their buttons inside a clickable card, so screen readers and keyboards get a proper expand button named after the artist or album. The approve dialog shows Popular albums when opened with it instead of silently showing None. (#910, [#883](https://github.com/iuliandita/digarr/issues/883), [#884](https://github.com/iuliandita/digarr/issues/884))
- A backend outage or server error during sign-in check shows a "Can't reach Digarr" screen with Try again instead of the login form and "Login failed". Downloads (exports, playlist exports, backups) return to the login screen when the session has expired. (#910)
- Analytics and Library Health are admin-only pages and now say so by sending members back to the Dashboard instead of showing zeros and failing buttons; they show an error when data fails to load. The admin Dashboard no longer starts a library rescan on every visit when some artists lack images, and Recently Approved shows only real items. (#910)
- Library Health check names and descriptions, "not available" placeholders, Job History status labels and a few admin strings are translated in every language; German calls the Dashboard "Übersicht". Job History rows name the library source, say "failed" in text instead of a red "!", and can be filtered to failures only. (#910)
- Smaller fixes: preview audio stops on logout, confirming a playlist delete no longer opens the playlist, blocked-artists Load More no longer adds duplicates, resetting tips rolls back if saving fails, the AI reasoning audit keeps updating while fixes run, Today's Pick recovers its image when the pick changes, the first-sync banner stops polling once dismissed or done, mobile nav labels wrap instead of being cut off, the Users page fits small screens, subscription cards show readable schedules and provider names, and a "Skip to content" link leads keyboard users past the navigation. (#910, [#901](https://github.com/iuliandita/digarr/issues/901))
- Rejected artists and albums come back as recommendations once your rejection cooldown has passed, in scans, Quick Discover and subscriptions. Before, any rejection blocked them for good.
- Subscriptions no longer add an artist again on every run when it is already among your recommendations.
- Release Radar uses Spotify top artists as seeds again: they are matched to MusicBrainz by exact name instead of being dropped for having no MusicBrainz ID.
- An artist with no popularity data is scored as average instead of least popular, and gap-fill albums are no longer sunk by an old release date, so missing back catalogue can pass the default threshold.
- An invalid schedule (scan, digest or playlist) is refused with a 400 when you save settings, and one bad stored schedule no longer stops the other schedules from starting.
- `GET /api/v1/pipeline/status` shows members only their own run and queue entry; admins still see the whole queue and the last batch.
- Deleting a user also deletes their job history, including its errors and source results, as the docs already promised.
- The discovery mode run request documents and validates `rawUserSettings` and `normalizedSettings`, the fields the server actually reads.
- Playlist CSV exports neutralize cells that a spreadsheet would run as a formula.
- Integrations retry server errors with a backoff instead of immediately, honor `Retry-After` on rate limits (capped at 30 seconds), keep the request timeout running while the response body downloads, and no longer repeat non-repeatable calls such as Lidarr commands or slskd searches and downloads.
- Library health reads every page of Lidarr's missing albums instead of the first 10, with the artist included.
- slskd searches that find nothing are failed with a message instead of waiting forever, a release is picked only after its search has finished, the oldest jobs are processed first, and names like "Dr. Dre" are no longer cut at the dot.
- Album coverage returns an empty result for an artist MusicBrainz does not know instead of a server error, and an MBID containing "404" is no longer mistaken for a missing artist. (#898)
- Deezer top-track errors are no longer treated as "no tracks", so the artist page falls back to cached or MusicBrainz tracks.
- A Wikidata outage no longer marks an artist as having no Wikidata entry; the English Wikipedia link is used when your language has none.
- The TIDAL connection test fails when search fails instead of reporting success, and its auth errors are redacted and shortened.
- Deezer playlists, favorites and playlist tracks are read past the first page, and tracks without an artist are skipped.
- Discogs artist names drop the " (2)" style suffix, collections and wantlists read past 300 items, and usernames are encoded in requests, as are ListenBrainz usernames and MBIDs.
- Last.fm error responses show Last.fm's message instead of a type error, and Emby syncs no longer stop at 200 items when the server omits the total count.
- The Bandcamp scraper caps the response size, times out a stalled download, and refuses private or internal addresses, including after redirects.
- A failed cache write no longer fails a whole Tag Radio track lookup.
- Search matches names in non-Latin scripts (Japanese, Korean, Chinese, Cyrillic) exactly, and merges an artist's MusicBrainz and name-only results into one row.
- Artist Relationships only uses a MusicBrainz match with the same name, Similar Artists (Web) reports a failure when every lookup failed, and Tag Radio keeps a popularity bound of 0 instead of reading it as 100.
- Interface polish: Library Health checks with nothing to fix look healthy and drop the Fix button; the phone-only floating scan button on Discover, which looked like a play button and covered score badges, is gone (the header Scan button remains); tip close buttons, streaming chips, filter and source pills and the stack arrows are at least 44px tall on phones; reject reasons no longer look disabled and Reject is styled as destructive; stack genre chips and the add-failed banner are easier to read; setup shows example model names as "e.g.", says which fields are still needed when Continue is disabled, names the AI provider in the summary, offers Back on the summary step and labels the step indicator for screen readers.
- Admins can turn scheduled playlist generation on or off from the Playlists page. Before, the switch was only reachable through the API, so weekly playlists never regenerated. It stays off by default, and the page explains what the paused state means. ([#921](https://github.com/iuliandita/digarr/issues/921))
- Library Health shows a warning with the stored error when the last scan failed or only partly completed, instead of presenting possibly stale or partial counts as current.
- Undoing a "Don't show again" reject no longer removes an artist or album block that already existed before the reject, such as one you added by hand; it only removes the block the reject created. Rejecting through `PATCH /api/v1/recommendations/:id` now returns `blockCreated`.
- The Discover stack view no longer stops at the first 50 recommendations: it loads the next batch as you near the end, always starts from the top instead of the grid page you were on, and stays on the current card when the list refreshes after an action. ([#882](https://github.com/iuliandita/digarr/issues/882))
- Blocked albums in Settings show the album title, with the artist and release-group ID underneath, so two blocked albums by the same artist are easy to tell apart. The title is stored when you block the album (migration 0056, included in full backups); albums blocked before this release keep showing the ID. `GET /api/v1/album-blocks` returns the new `albumTitle` field. ([#886](https://github.com/iuliandita/digarr/issues/886))
- Setup no longer requires an AI provider. The AI step has a Skip for now button, and discovery then uses the listening sources you connect in Settings to find similar artists; you can add a provider later. The setup API accepts no AI fields from a signed-in user, but `aiProvider` and `aiModel` still have to come together. ([#887](https://github.com/iuliandita/digarr/issues/887))
- The saved theme is applied before the first paint again: the pre-paint theme script was inline, so the production Content Security Policy blocked it and every page load logged a console error. It is now a same-origin file, and with nothing saved it falls back to the real default theme (Youtarr). Added the standard `mobile-web-app-capable` tag next to the deprecated Apple one. ([#890](https://github.com/iuliandita/digarr/issues/890))

## v2.0.1 - 2026-10-16

### Upgrade notes

Upgrading from v1.19.0 no longer needs `DIGARR_AUTO_BACKUP=false`: the automatic pre-migration backup now works against the v1.19.0 schema. Use v2.0.1 instead of v2.0.0 for that upgrade. The [v1.19.0 to v2.x procedure](docs/OPERATIONS.md#upgrading-from-v1190-to-v200) still applies, including a verified native backup first. v2.0.0 itself is unchanged and still needs the override.

### Fixed

- Make the pre-migration auto-backup read only the tables and columns the database already has, so upgrading from the previous release no longer fails with a missing-column error before migrations run (v2.0.0 from v1.19.0 needed `DIGARR_AUTO_BACKUP=false`). The snapshot lists what it omitted under `absentSchema`; backup format version and retention are unchanged. A real backup failure still stops startup before migrations, now with one log line on what to do. New upgrade test builds the v1.19.0 schema on PGlite and PostgreSQL. Found by independent review. [#872](https://github.com/iuliandita/digarr/issues/872).

### Documentation

- Correct the API reference scope and release guidance after v2.0.0. Require copyable README/Compose version examples to match the release before tagging, independently of post-publication digest updates. The v2.0.0 source archive retains its old 1.19 examples; use the [correct image pins](deploy/docker/README.md#image-channels). [#870](https://github.com/iuliandita/digarr/issues/870).

## v2.0.0 - 2026-10-15

### Upgrade notes

This release changes the database and SSO identity contract. Before upgrading from v1.19.0, stop writers, take a native consistent database backup, and verify a restore into a separate database or data directory. Retain the exact encryption key, previous image, and configuration. Application JSON exports do not provide schema rollback.

- Migration 0052 adds per-channel digest delivery positions; 0053 adds saved playlist export bindings; 0054 binds OIDC accounts to the exact validated issuer and subject. Legacy issuer-less subjects remain intentionally unbound. Verify each historical issuer and subject with the [operator recovery helper](docs/AUTHENTICATION.md#recovering-legacy-oidc-bindings); email matching is never recovery evidence.
- The current JSON pre-migration snapshot can fail on fields or tables absent from the old schema. Only after verifying the native backup and separate restore, set `DIGARR_AUTO_BACKUP=false` for this one upgrade, then re-enable it. Do not bypass an unexplained backup failure.
- Never run an older subject-only image against migrated identities. Rollback requires the previous image, a separate database restored from its matching native backup, and the original encryption key. Remote playlist writes and notification sends are not undone.

Follow the [combined upgrade procedure](docs/OPERATIONS.md#upgrading-from-v1190-to-v200). TIDAL remains experimental without live-account validation. The Debian fallback retains 43 HIGH findings across eight unique upstream vulnerabilities with no available fix ([#863](https://github.com/iuliandita/digarr/issues/863)); Alpine remains the default. Community Unraid template corrections remain pending in [Selfhosters PR #697](https://github.com/selfhosters/unRAID-CA-templates/pull/697).

### Fixed

- Bind OIDC login and account linking to the exact validated issuer/subject pair, preventing a replacement issuer from selecting an existing account with the same subject. Migration 0054 leaves old issuer-less bindings unbound; SSO deployments require verified operator recovery with the bundled dry-run helper. Preserve a tested native backup, matching key and previous image; use the documented one-upgrade automatic-backup override, then re-enable it. Rollback requires that native backup in a separate database; older images cannot safely read migrated identities. [Recovery guide](docs/AUTHENTICATION.md#recovering-legacy-oidc-bindings). [#799](https://github.com/iuliandita/digarr/issues/799).

- Restrict album coverage and Library Gap-Fill to MusicBrainz Album groups with explicit empty secondary-type arrays, excluding Live, Compilation and all other secondary types. Reject missing or malformed Album metadata for retry. Counts may decrease; existing recommendations remain. Shared catalog selection stays broad for other consumers. No schema migration is added; rollback restores broader coverage. [#798](https://github.com/iuliandita/digarr/issues/798).

- Fail Gap-Fill runs when any coverage lookup fails, wait for queued lookups to settle, and leave the whole selected slice eligible for retry without submitting partial candidates. Genuine empty coverage remains successful. Manual and subscription jobs record the error; subscriptions retain their previous result count. Persistent lookup errors can hold a slice until resolved. No schema migration or repair of existing cursor values is added; rollback restores swallowed failures. [#797](https://github.com/iuliandita/digarr/issues/797).

- Paginate shared MusicBrainz release-group reads for album coverage, Gap-Fill and other catalog consumers instead of stopping after 100 groups. Deduplicate IDs and reject failed, invalid, stalled or incomplete reads at the 100-page/10,000-group bound. Larger catalogs can take longer. No schema migration or row rewrite is added; rollback restores first-page truncation. [#796](https://github.com/iuliandita/digarr/issues/796).

- Apply library, recommendation deduplication, permanent-block, owner-cooldown and threshold filters to Quick Discover's explicit seed while retaining its score of 1.0. Count actual successful seed and similar-result writes in Job History, including seed-only runs; fatal storage or batch-statistics failures fail the job without undoing saved rows. Existing recommendations are unchanged; no schema migration is added. Rollback restores the seed bypass and old counts. [#795](https://github.com/iuliandita/digarr/issues/795).

- Honor arbitrary Last.fm top-artist offsets by combining at most two provider pages, preserving the provider total and existing failure/fallback behavior. Page-aligned callers remain compatible. No schema migration is added; rollback restores repeated pages for unaligned offsets. [#794](https://github.com/iuliandita/digarr/issues/794).

- Mask global fanart credentials and legacy webhook URLs as `***` in admin settings responses, and omit both for non-admins. Masked PATCH values preserve the exact saved value; explicit replacements and empty-string clearing still work. Clients can no longer read these secrets through settings responses. No schema migration or encryption-policy change is added; rollback restores the exposure. [#793](https://github.com/iuliandita/digarr/issues/793).

- Save Recommendations settings for non-admins without a forbidden global write. Restrict shared AudioDB/Wikidata controls and writes to admins, refresh personal preferences and recommendations after their successful save, and show a translated partial-save notice if an admin's later global save fails. Personal image settings remain available to everyone; server permissions are unchanged. [#792](https://github.com/iuliandita/digarr/issues/792).

- Persist the default-off net-new album discovery preference through user and admin-global APIs, retaining explicit `false` and unrelated saved preferences. Clients must send a boolean or omit the key; non-boolean values now return `400` instead of being silently ignored by the user API. No schema migration is added; rollback restores the previous save limitation. [#791](https://github.com/iuliandita/digarr/issues/791).

- Keep pipeline cancellation busy until in-flight operations and bookkeeping settle, stop new storage and target work at safe checkpoints, and retain completed outcomes. Remove the 15-second forced unlock; hung operations now remain busy. Cancellation is declined once success finalization begins. Cleanup failures surface without hiding the original error. No schema migration is added; rollback restores the previous cancellation behavior. [#790](https://github.com/iuliandita/digarr/issues/790), [#850](https://github.com/iuliandita/digarr/issues/850).

- Count only actual rejections in genre feedback summaries and expose the remaining acted-on outcomes as `other`. API consumers must include `other` when reconciling totals. Approval rates and recommendation scoring retain their existing denominator; no migration or row rewrite is added. Rollback restores the old response calculation. [#789](https://github.com/iuliandita/digarr/issues/789).

- Scope rejection cooldowns to the run owner across scans, Quick Discover similar results, and subscriptions. Account runs exclude other accounts and legacy unowned rejections; unowned subscriptions consult only unowned rejections. Existing cooldown windows, permanent blocks, and the separate Quick Discover seed behavior are unchanged. This change adds no migration or row rewrite; rollback restores shared cooldowns. [#788](https://github.com/iuliandita/digarr/issues/788).

- Give the advisory macOS compatibility VM 15 minutes to finish startup, configure explicit guest DNS resolvers, and collect bounded startup/network diagnostics. Existing Compose retries and the final PostgreSQL/PGlite assertion gate remain in place; actual hosted macOS checks are required to validate the bootstrap. [#787](https://github.com/iuliandita/digarr/issues/787), [#824](https://github.com/iuliandita/digarr/issues/824).

- Reject bulk permanent blocks with reason `not_right_now` before any updates, using the same compatibility rule as individual rejection. API clients sending that combination now receive `400`; use a temporary rejection or a compatible permanent-block reason. Nullable or omitted bulk reasons, bulk approval, and the lack of bulk free-text support are unchanged. No schema migration is added. [#786](https://github.com/iuliandita/digarr/issues/786).

- Finish configured initial-admin creation before opening HTTP, independently of environment-based service setup. On an empty database, partial bootstrap credentials, a password shorter than 12 characters, or a creation failure now stop startup; leaving both unset retains manual registration. Existing accounts are never changed by bootstrap variables. No schema migration is added; retain a consistent backup and matching key before upgrade. Rollback restores the old first-boot race. See [bootstrap recovery](docs/OPERATIONS.md#unattended-setup). [#785](https://github.com/iuliandita/digarr/issues/785). Bundled and personal Unraid help now describe paired credentials; the community template update remains tracked in [#843](https://github.com/iuliandita/digarr/issues/843).

- Confirm backup replacement before uploading from the browser and include `confirm=true` in normal and forced restores. Encryption-key mismatches require a separate explicit confirmation; canceling does not submit the next restore request. Existing server safeguards, transaction behavior, and backup formats are unchanged; no schema migration is added. [#784](https://github.com/iuliandita/digarr/issues/784).

- Save initial setup settings, requested Emby credentials, and requested Lidarr/Emby targets atomically, with an existing authenticated service owner and complete connection fields. Failed persistence returns an error, rolls back, and permits retry; serialized completion prevents duplicate setup targets. The browser now creates or signs into an account before the wizard. AI-only API bootstrap and environment-based setup retain their existing access and startup behavior; no schema migration is added. [#783](https://github.com/iuliandita/digarr/issues/783).

- Include `DATABASE_URL_FILE` in the embedded-backend migration hint so file-backed PostgreSQL settings are cleared before restarting with PGlite. No schema, configuration precedence or authentication behavior changes; the email-schema comment also no longer describes removed OIDC email auto-linking. [#780](https://github.com/iuliandita/digarr/issues/780), [#781](https://github.com/iuliandita/digarr/issues/781).

- Paginate Spotify playlist imports and subscriptions through the current items endpoint and honor the saved distinct-artist cap across pages. Preserve collaboration credits and case-insensitive deduplication; fail incomplete or invalid reads instead of storing partial results. Reads are bounded to 20 pages/1,000 items and require playlist ownership or collaboration. Existing import/default caps remain 100/20 artists; no schema migration is added. See [subscription limits](docs/API.md#subscriptions). [#779](https://github.com/iuliandita/digarr/issues/779).

- Refuse backend migration into any populated copy-managed destination table unless overwrite is explicit, including targets with settings, artists or caches but no users. Recheck emptiness under table locks before clearing rows, and abort on inspection failures. No schema migration is added; target schema preparation and explicit-overwrite session/rate-limit clearing remain outside the copy transaction. Retain complete backups, the matching encryption key and stopped writers through cutover; rolling back restores the older users-only check. See [migration precautions](docs/guides/switching-backends.md#step-by-step). [#775](https://github.com/iuliandita/digarr/issues/775).

- Fail Deezer subscriptions on missing connections, token-resolution errors and provider error envelopes instead of reporting successful empty feeds or silently skipping disconnected accounts. Record the failure, preserve genuine empty results, refresh the saved error after failed manual runs, and provide Settings/reconnect guidance without exposing access tokens. Existing feed limits and token refresh policy are unchanged; no migration is added. [#774](https://github.com/iuliandita/digarr/issues/774).

- Encode raw `DB_USER` and `DB_NAME` and preserve exact PostgreSQL database identifiers, including reserved characters, literal percent signs and dot segments, in application startup and backend-copy connections. Explicit DSNs retain precedence and existing TLS/query behavior; pool controls stay application-owned. An old installation may have connected to a different escaped or fallback name: take a native backup, confirm the exact database, and retain the previous image/settings before upgrading. No schema migration or automatic rename is added. See [upgrade and rollback precautions](docs/guides/switching-backends.md#database-identifier-upgrades). External Drizzle Kit parsing is unchanged. [#773](https://github.com/iuliandita/digarr/issues/773), [#834](https://github.com/iuliandita/digarr/issues/834).

- Percent-encode raw username, password, and database-name components in Helm-generated PostgreSQL URLs while retaining raw bundled server values and existing-Secret precedence. Existing ordinary values need no changes; do not pre-encode chart inputs. Use the matching runtime database-name correction described above for [#834](https://github.com/iuliandita/digarr/issues/834). [#772](https://github.com/iuliandita/digarr/issues/772).

- Keep cached dashboard listening history and recent plays visible with the failure/retry notice when a refresh returns a source error. Successful retries and legitimate empty or disconnected results still replace previous rows; query and session boundaries are unchanged. [#770](https://github.com/iuliandita/digarr/issues/770).

- Exclude skipped discovery sources from System Health failure rates. Count only successful and failed attempts in the existing recent-run sample, omit skip-only sources, and retain skip reasons in Job History. Stored jobs, schema, and backups are unchanged. [#769](https://github.com/iuliandita/digarr/issues/769).

- Generate separate digest-bound signed container SBOMs for Alpine and Debian at both registries, with explicit amd64 inventory scope. Publish both inventories and the source SBOM after both image variants succeed. Existing releases are not backfilled; signed publication still needs verification at the next release. [#768](https://github.com/iuliandita/digarr/issues/768).

- Wire playlist `local` priority to the owner's connected Jellyfin, Emby, Subsonic/Navidrome, and Plex libraries with saved user/library/section filters. Try local connections before configured catalog fallbacks, retain only exact-artist tracks with real file paths, and preserve API defaults. Paths do not prove player access or playback. Honor the saved TLS setting for Jellyfin, Emby, and Subsonic. No migration is added. [#767](https://github.com/iuliandita/digarr/issues/767), [#828](https://github.com/iuliandita/digarr/issues/828).

- Send repeated `songIdToAdd` parameters when populating Navidrome playlists, matching the Subsonic API contract for both saved and create-only exports. [#826](https://github.com/iuliandita/digarr/issues/826).

- Refresh saved remote playlists by persisted target IDs instead of creating a copy on every generation. Checkpoint creation, preserve known IDs after failures, and require explicit API recovery for uncertain creation or destination changes. Empty/unmatched exports preserve remote contents; there is no remote rollback or cross-replica replacement lock. Migration 0053 adds bindings to backups and backend copies; existing-schema upgrades need the verified native-backup override, and rollback needs the previous image's matching backup. See [operations](docs/OPERATIONS.md#playlists-and-notifications) for recovery and provider identity limits. [#765](https://github.com/iuliandita/digarr/issues/765).

- Apply playlist size and source defaults to partial config objects at save and generation time. Reject invalid values and unknown keys before saving, and fail invalid legacy configs before replacing tracks or exporting. PATCH still replaces the supplied config object; null resets to runtime defaults. No database migration is added. [#764](https://github.com/iuliandita/digarr/issues/764).

- Stop startup when a configured database secret file cannot be read, with an error naming only the variable. Keep direct-value precedence and readable-file trimming/empty behavior; unreadable files no longer silently act as unset configuration. Verify mounts and read permissions before restarting. No database migration is added; rollback restores the previous silent fallback. [#763](https://github.com/iuliandita/digarr/issues/763).

- Keep digest delivery positions per channel so a successful channel cannot discard a failed channel's window. Persist the first start before sending, pause disabled channels, and retain positions across edits, restarts and backups. Adds a nullable settings column; existing-schema upgrades require a verified native backup and the explicit automatic-backup override described in the recovery guide. Rollback requires the previous image's matching native backup. Live restores of older backups initialize from their restored legacy position on the next scheduled tick. Crash duplicates remain possible. [#762](https://github.com/iuliandita/digarr/issues/762), [#821](https://github.com/iuliandita/digarr/issues/821).

- Preserve release identity in automatic album approval and use album targets to monitor/search only the recommended release. Missing identity or incompatible acquisition targets fail without artist acquisition; the monitoring setting applies only to artist recommendations. Slskd queueing remains approved with a queued target action, and album IDs stay separate from artist IDs. [#761](https://github.com/iuliandita/digarr/issues/761), [#818](https://github.com/iuliandita/digarr/issues/818).

- Use saved Lidarr TLS settings for empty-object probes, preserve explicit boolean overrides, and return `400` for missing, malformed, non-object, or invalid TLS input before reading saved credentials. [#759](https://github.com/iuliandita/digarr/issues/759).
- Include encrypted per-user preferences in both key-rotation passes. Keep unrelated preferences unchanged and fail without exposing unreadable secrets. No schema migration is added; retain both exact keys and a consistent pre-rotation backup until verification succeeds. Pending OAuth transactions remain excluded and must complete or expire. [#760](https://github.com/iuliandita/digarr/issues/760).
- Skip unmatched tracks in Navidrome, Jellyfin, Emby, and Plex playlist exports instead of substituting search results. Require exact artist/title matches after case and whitespace normalization; report added/skipped counts in failed Job History entries while retaining local tracks and partial remote playlists and attempting other targets. [#758](https://github.com/iuliandita/digarr/issues/758).
- Include persistent application state and artist dependencies in default consistent backups; optional caches add artist metadata. Refuse unsafe partial restores with `422 partial_backup_conflict` before writes, even when forced. Required automatic-backup failures now stop migrations; older schemas may need a verified native database backup and the explicit automatic-backup override. Retain the encryption key for recovery. No schema migration is added; native backups remain required for exact rollback. [#757](https://github.com/iuliandita/digarr/issues/757).
- Send bulk album approvals to album-capable targets and monitor/search only the recommended release. Missing release identities or incompatible targets fail without acquiring the artist discography. Queued slskd albums remain approved instead of claiming Lidarr completion. [#756](https://github.com/iuliandita/digarr/issues/756), [#810](https://github.com/iuliandita/digarr/issues/810).
- Match Audition playlist hints to pending artists and describe generation before tracks exist. The empty Discover queue message now describes pending recommendations in all 15 languages. [#748](https://github.com/iuliandita/digarr/issues/748), [#752](https://github.com/iuliandita/digarr/issues/752).
- Restore Plex recent listening and top-artist history when Plex returns artist and track IDs as metadata paths. Log a warning when an in-range track page has no usable entries, reload saved music-library names in Settings, and name the supported Release Radar providers in all 15 languages. [#807](https://github.com/iuliandita/digarr/issues/807).

### Maintenance

- Remove the unused create-only playlist export orchestrator after saved playlists moved to persisted export bindings. File exports and active target failure reporting are unchanged. [#864](https://github.com/iuliandita/digarr/issues/864).

- Align container build stages, Alpine/Debian runtimes and CI on Bun 1.4.3, retaining flavor-specific multi-platform digest pins. Container configuration and database schema are unchanged by this update; rollback uses the previous image subject to the batch's migration precautions. [#862](https://github.com/iuliandita/digarr/issues/862).

- Add documentation checks for source changes, local links, environment names, and review receipts. Contributor checks require Bun and Node.js 22.18 or newer. PRs and releases run the checks; Unraid companion templates have a separate advisory comparison. Manual releases check the requested tag before publishing its image; tag/version mismatches fail and both images use the checked commit. [#776](https://github.com/iuliandita/digarr/issues/776), [#777](https://github.com/iuliandita/digarr/issues/777), [#778](https://github.com/iuliandita/digarr/issues/778).

### Documentation

- Shorten the README and move operator details into linked guides. Correct v1.19.0 API contracts, deployment requirements, and known limitations, including Helm install messages, Compose comments, and Unraid template help. Application defects remain tracked separately. [#755](https://github.com/iuliandita/digarr/issues/755).
- Clarify backup boundaries, album approval, and key rotation. The v1.18.0-to-v1.19.0 upgrade has no migrations and creates no pre-migration auto-backup; take a complete database backup first. [#755](https://github.com/iuliandita/digarr/issues/755).
- Correct historical descriptions in v0.20.3 (inline discovery controls), v1.11.0 (migration key checks), and v1.13.0 (digest bookmarks), checked against their release tags on October 7, 2026. The v1.19.0 wording is also clarified, including the remaining name filter and section ordering. These corrections describe existing behavior, not new features. Older README anchors remain as pointers to the guides. [#755](https://github.com/iuliandita/digarr/issues/755).

## v1.19.0 - 2026-10-06

### Added

- Playlist details show the latest generation status and per-artist outcomes, including unmatched artists, missing providers, lookup errors, and size-limit exclusions. Counts separate selected, resolved, and included artists from tracks; local outcomes remain visible when a target export fails. [#744](https://github.com/iuliandita/digarr/issues/744).
- Optional genre priorities support several equally preferred genres while keeping score ordering as the default. Discover can order preference groups or browse either group separately; scores, thresholds, and auto-approval are unchanged. Matches use explicit genre tags, with no inferred taxonomy. [#732](https://github.com/iuliandita/digarr/issues/732).

### Fixed

- Similarity discovery rotates exact positive taste-weight ties before capping seeds, keeps stronger evidence first, and backfills duplicate or unavailable library slots. Known artist identities remain distinct; scoring and genre priorities are unchanged. [#743](https://github.com/iuliandita/digarr/issues/743), [#746](https://github.com/iuliandita/digarr/issues/746).
- Playlist searches require the returned artist to match before selecting tracks and continue through configured fallback sources. Generation no longer invents track titles when no resolver is available. [#745](https://github.com/iuliandita/digarr/issues/745), [#744](https://github.com/iuliandita/digarr/issues/744).
- Discovery profiles normalize artist evidence within each source instead of comparing incompatible numeric scales. Spotify uses personal top-artist order and Subsonic treats starred artists as equal membership; raw values remain separate, and overlapping sources do not multiply an artist's contribution. Scoring formulas, stored recommendation scores, and history windows are unchanged. [#741](https://github.com/iuliandita/digarr/issues/741).
- AI profiles retain each seed artist's genre context and describe source-dependent seed weights without calling popularity or favorites play counts. Guidance supports distinct musical interests and treats missing history or tags as unknown. The advisory baseline adds eclectic and sparse-history cases. [#739](https://github.com/iuliandita/digarr/issues/739).
- Maintenance rescoring preserves stored score components and album modifiers, skips incompatible legacy evidence, and uses the current user's weights only for their recommendations. Concurrently changed rows are left untouched. [#734](https://github.com/iuliandita/digarr/issues/734).
- Listening profiles split semicolon-separated genre lists and ignore numeric artifacts before genre weighting. Valid genres are deduplicated, and coverage counts only usable genres. Stored library and cache metadata are unchanged. [#736](https://github.com/iuliandita/digarr/issues/736).
- Name-only discovery validates MusicBrainz names and catalog aliases before genre matching, preventing unrelated artists from inheriting another artist's AI explanation and starter album. Tied matches remain unresolved. [#731](https://github.com/iuliandita/digarr/issues/731).
- Discover Audition retains unavailable-preview reasons after skipped items or queue completion, including missing links, lookup failures, and playback failures. Only an actual browser permission rejection is labeled blocked playback. [#729](https://github.com/iuliandita/digarr/issues/729).
- Discovery skips listening sources without similar-artist support instead of reporting them as failed. Job History distinguishes missing seeds, successful empty lookups, and actual or partial source failures, with localized skip explanations. [#722](https://github.com/iuliandita/digarr/issues/722).
- AI recommendations retain legitimate comparisons to listening-profile artists. The description check now targets shared-name collisions, and prompts request the recommended artist's name explicitly. A separate name-containment filter remains and can suppress legitimate similarly named artists. This remains a heuristic, not identity verification (wording clarified after release). [#719](https://github.com/iuliandita/digarr/issues/719).
- Dashboard listening history distinguishes unconfigured accounts, empty history, and fetch failures, with retry actions for failures. ListenBrainz artist statistics treat HTTP 204 as empty history. [#721](https://github.com/iuliandita/digarr/issues/721).

### Development

- Recommendation evaluation uses the production prompt with representative synthetic profiles, field-level checks, and replayable reports. Expected-neighbor checks remain advisory; subjective fit and listening outcomes require separate review. [#718](https://github.com/iuliandita/digarr/issues/718).

## v1.18.0 - 2026-09-20

### Security

- Alpine images install patched OpenSSL libraries, and Debian images apply available distribution updates. The Debian fallback still carries upstream advisories without available patches.
- slskd result identifiers use SHA-256.

### Added

- Plex listening sources use an explicit per-user server-account selection, isolated playback history, and Plex similar-artist metadata. Shared-library sync remains independent; existing connections need a listener selection for history. [#647](https://github.com/iuliandita/digarr/issues/647), [#684](https://github.com/iuliandita/digarr/issues/684).
- Audition playlists select one track per pending artist without approving recommendations, with on-demand or scheduled generation and existing playlist targets. [#390](https://github.com/iuliandita/digarr/issues/390).

### Fixed

- The password-change hint now states the required 12-character minimum in all 15 locales. [#692](https://github.com/iuliandita/digarr/issues/692).
- An expired session now returns to sign-in even when it expires immediately after authentication, instead of briefly opening registration. [#696](https://github.com/iuliandita/digarr/issues/696).
- Key rotation now includes notification credentials and fails if any cannot be re-encrypted. [#694](https://github.com/iuliandita/digarr/issues/694).
- Plex playlist exports send all selected track IDs in one content URI and report when no tracks exist in the Plex library. Plex, Jellyfin, and Navidrome playlist targets now use their provider connection tests. [#687](https://github.com/iuliandita/digarr/issues/687), [#688](https://github.com/iuliandita/digarr/issues/688).
- slskd searches send the correct request field, and failed jobs retry after a cooldown without inserting a new row each time. [#677](https://github.com/iuliandita/digarr/issues/677).
- Linked slskd downloads import into Lidarr only after every expected file succeeds and the release passes identification checks. Completion requires verified album track files. Existing linked targets must set `lidarrDownloadPath` to a completed-download directory visible to Lidarr, with the shared mount or path mapping configured before imports can resume. [#678](https://github.com/iuliandita/digarr/issues/678).
- slskd release downloads are bounded to 500 files and 20 GiB, and oversized manifests are rejected before enqueue. [#685](https://github.com/iuliandita/digarr/issues/685).

### Changed

- Installation guides now spell out HTTP cookie settings, the 12-character password minimum, persistent backups, and database-backend choices. The README and project descriptions focus on discovery, review, and playlist workflows.
- TIDAL Favorite Artists continues to ship as experimental without live-account validation. Authorization, refresh, and favorite-artist retrieval remain unverified; live testing is deferred to community feedback. The [TIDAL feedback guide](docs/AUTHENTICATION.md#tidal-feedback) explains setup and what to report. [#553](https://github.com/iuliandita/digarr/issues/553).
- Spotify setup documents the Premium app-owner requirement and Development Mode allowlist limits, with alternatives that do not need Spotify. [#395](https://github.com/iuliandita/digarr/issues/395).

### Upgrade notes

- Startup migrations add Plex listener fields and consolidate duplicate slskd retry jobs without deleting their history. Keep a pre-upgrade backup. Existing Plex connections need a listener selection for history; linked slskd targets need a completed-download path visible to Lidarr. See the [Plex](docs/OPERATIONS.md#connecting-plex-listeners) and [slskd](docs/OPERATIONS.md#importing-slskd-downloads-into-lidarr) setup notes.

## v1.17.0 - 2026-09-16

### Fixed

- Generated playlists now reach selected Spotify targets with their chosen tracks. Spotify exports use the current playlist endpoints, and lookup or write failures appear in Job History instead of silently creating an empty playlist. [#663](https://github.com/iuliandita/digarr/issues/663).
- Navidrome, Jellyfin, Emby, and Plex playlist target failures now fail the playlist job and appear in Job History after every selected enabled target of those types has been attempted. The locally generated playlist remains available when a remote push fails. [#661](https://github.com/iuliandita/digarr/issues/661).
- Emby library sync fetches all pages of artists and albums instead of stopping at 200 items. [#659](https://github.com/iuliandita/digarr/issues/659).
- A failed source album fetch leaves the previous library snapshot intact and marks the sync failed. It no longer clears cached albums while reporting success. [#660](https://github.com/iuliandita/digarr/issues/660).

### Added

- Existing local accounts can link an SSO identity from Settings > Account after confirming the current password. Linking preserves the account's role and data, requires the same active browser session, and rejects identities already linked elsewhere. [#657](https://github.com/iuliandita/digarr/issues/657).
- MusicBrainz lookups can use a self-hosted mirror through `DIGARR_MUSICBRAINZ_URL`, with `DIGARR_MUSICBRAINZ_INTERVAL_MS` controlling request spacing. The public service keeps its one-request-per-second limit. [#426](https://github.com/iuliandita/digarr/issues/426).

## v1.16.0 - 2026-09-14

### Added

- **Playlists can now be pushed to Navidrome, Plex, and Jellyfin, and each playlist picks its own targets.** The Navidrome, Jellyfin, and Plex playlist targets existed on the server but were missing from the Add Target dropdown, and a playlist had no way to choose a destination, so generated playlists were never pushed anywhere. All three types can now be created in Settings > Targets, and the playlist form lists the playlist-capable targets you own so you can attach one or more. Reported in [discussion #644](https://github.com/iuliandita/digarr/discussions/644).

### Fixed

- Admin promotion and user deletion now work with existing user data. Admins can assign targets to ordinary users, so their approvals reach the configured destination. First-user setup remains protected against concurrent signups. [#634](https://github.com/iuliandita/digarr/issues/634).
- **Approving an artist with the "New releases" monitor option now works instead of always failing.** Digarr sent its own name for the option, `new`, straight through to Lidarr, whose monitor list has no such value -- so Lidarr rejected the request outright and the recommendation landed in `add_failed` with nothing in the interface explaining why. Every other monitor option happened to be translated somewhere along the way; this one was not. It now maps to Lidarr's equivalent, `future`. The same setting is available for auto-approval, where the failure was quieter and larger: an instance configured to auto-approve with "New releases" failed on every artist it tried to add, on every scan, with no click involved. Reported in [#611](https://github.com/iuliandita/digarr/issues/611).
- **The `:stable` channel now updates itself.** Promotion to `:stable` was a manual step, and it did not happen: the channel served v1.12.0 from 2026-07-19 while v1.13.0, v1.14.0, v1.15.0 and v1.15.1 shipped past it. The documented rule -- a release reaches `:stable` once it has been live seven days and nothing newer has superseded it -- is now enforced by a daily job rather than by memory, so `:stable` follows the newest eligible release on its own. `:stable` has also been moved to v1.15.1, which is three minor versions ahead of where it was stuck; anyone tracking that tag crosses those migrations on the next pull.
- **Logging out or switching accounts no longer leaves the previous user's data on screen.** The query cache is a module-level singleton, so a new session reused the old account's cached settings and recommendations until a browser refresh. It is now cleared on logout, on a 401, and after login, and the clear is broadcast to any other open tabs, which previously kept the old account's data until a 401 or a refocus. Reported in [#648](https://github.com/iuliandita/digarr/issues/648).

## v1.15.1 - 2026-08-17

### Security

- **The web framework moved to a version that carries four published advisories' fixes.** Hono went from 4.12.32 to 4.13.1, crossing four advisories patched in 4.12.34: a ReDoS in the CORS middleware ([GHSA-8j4g-w8fx-2239](https://github.com/advisories/GHSA-8j4g-w8fx-2239)), an algorithmic-complexity denial of service in the language middleware ([GHSA-54fx-42gc-7vw4](https://github.com/advisories/GHSA-54fx-42gc-7vw4)), `memo()` retaining server-rendered output across requests ([GHSA-f23p-vx2j-j53r](https://github.com/advisories/GHSA-f23p-vx2j-j53r)), and the proxy helper leaving hop-by-hop response headers in place ([GHSA-79qm-7rj5-m7r9](https://github.com/advisories/GHSA-79qm-7rj5-m7r9)). Digarr mounts only the CORS middleware of those four, so the other three were not reachable in this application; the version floor is raised regardless. Sixteen other dependencies were updated in the same pass, and two transitive dev-tree packages (`postcss`, `nanoid`) are now pinned through `overrides` so an audit of the repository reports clean. Neither dev-tree package ships in the runtime image.

### Fixed

- **Large Lidarr libraries no longer fail to sync with an unexplained "The operation was aborted."** Lidarr returns the whole artist list in one response and offers no pagination, so a large library can take well over a minute to serialize -- one report measured ~54 MB and ~83 seconds for 7100 artists. Digarr allowed 10 seconds and then retried three times, so the sync died after ~43 seconds having asked Lidarr to serialize the entire library four times over. The full-library fetch now gets 120 seconds and no retries, tunable with `DIGARR_LIDARR_TIMEOUT_SECONDS`; every other Lidarr call keeps its short timeout so an unreachable Lidarr still fails fast. Timeouts now report the budget that elapsed instead of a bare abort, and the library fetch names the environment variable to raise. Separately, approving an album no longer downloads the entire artist list just to check whether the artist is already tracked -- it asks Lidarr for that one artist -- which is why approvals could fail on large libraries even when the scan was not running. Reported in [#589](https://github.com/iuliandita/digarr/issues/589).
- **A discovery mode whose streaming connection has gone stale now says so, instead of claiming you never connected.** Spotify, Deezer, and TIDAL discovery modes reported every failure -- an expired token that could not be refreshed, an encryption-key mismatch, a database error -- as "Connect <provider> to use this mode.", even while Settings still showed the provider as connected. Those cases now say the connection is no longer usable and to reconnect, and the underlying error is logged instead of being discarded. A genuinely missing connection still reads as before.
- **TIDAL token refresh now authenticates the same way the initial connect does.** The authorization-code exchange sends HTTP Basic credentials while the refresh sent them in the form body. Only one of the two can be right for a given TIDAL app, and a mismatch would have surfaced as an unexplained disconnect roughly an hour after connecting. Refresh now mirrors the exchange. Relevant to the unvalidated TIDAL flow tracked in [#553](https://github.com/iuliandita/digarr/issues/553).
- **Spotify and Deezer connect failures now report the same detail TIDAL already did.** A token endpoint that could not be reached, or that answered without an `access_token`, previously surfaced as a generic failure (or, for an unreachable Spotify endpoint, a server error page). All three providers now map to the same `oauth_error` stages, and the upstream error body is logged secret-redacted.
- **Credential redaction now catches `client_secret=` and `refresh_token=`.** The redactor keyed on a word boundary, which snake_cased parameter names slip past, so those two could reach logs unredacted.
- **A failed login over plain HTTP now says which setting to change.** Signing in from another machine on a direct-HTTP install failed with "The browser did not accept the session cookie", which named the symptom but not the fix. The cause is that session cookies are `Secure` in production and browsers keep those only over HTTPS and on `http://localhost` -- so logging in works on the machine running Digarr and fails everywhere else. When the page is served over plain HTTP from a non-localhost address, the login screen now explains that and names both remedies (serve over HTTPS, or set `DIGARR_ALLOW_INSECURE_COOKIES=true` with a matching `ALLOWED_ORIGIN`). A production instance in that configuration also logs a warning at startup, before anyone reaches a login screen, and `docs/AUTHENTICATION.md` gained a troubleshooting entry under the error text. Translated across all 15 shipped locales.

## v1.15.0 - 2026-07-29

### Security

- **Provider OAuth connect flows are hardened, and starting one no longer risks your existing connection.** In-flight Spotify, Deezer, and TIDAL authorizations moved out of the stored-token row into their own table, so abandoning a re-connect leaves the working connection untouched (previously it was replaced by a pending marker and the provider went silently disconnected). The one-time `state` is now stored only as a SHA-256 digest, its 10-minute expiry is enforced instead of merely recorded, and the row is deleted the moment the state is redeemed, so an abandoned or failed flow can no longer leave a redeemable state behind. Starting a connect also sets a short-lived `HttpOnly` transaction cookie, mirroring the OIDC login flow: the callback must arrive from the browser that started it, which closes an account-injection path where someone holding a leaked `state` could bind their own streaming account to another user's Digarr account. Two new `oauth_error` stages report the new refusals (`state_expired`, `browser_mismatch`), `POST /api/v1/auth/oauth/:provider/initiate` is rate limited to 5/min, and OAuth token-refresh failures no longer log the upstream response body unredacted. Note for TIDAL: with `ALLOWED_ORIGIN` unset, the browser-supplied callback URI is now accepted only outside production and only for a loopback host -- production installs must set `ALLOWED_ORIGIN` to connect TIDAL. Any authorization that was in flight during the upgrade needs to be restarted; completed connections are unaffected.
- **Webhook notification URLs are now encrypted at rest and masked in the settings API.** Discord and Slack webhook URLs carry their secret in the URL path, so they now get the same protection as the other channel secrets: field-encrypted in the database, and returned partially masked by the settings API (the host and path structure stay visible so you can recognize the destination, while the secret tail and any query-string values become `***`). Leaving the masked value untouched on save keeps the stored URL; entering a new URL replaces it. Existing webhook URLs are encrypted on their next save.

### Added

- **TIDAL Favorite Artists discovery mode (experimental, unproven).** A new runnable discovery mode seeds recommendations from the artists in your TIDAL collection (Discover -> Discovery Modes). TIDAL is now a per-user connection: an admin registers one shared TIDAL app under Settings (the existing TIDAL client ID/secret, plus a redirect URI of `<your-app-url>/api/v1/auth/oauth/tidal/callback`), and each user connects their own account from Settings -> Your Connections with an Authorization Code + PKCE flow requesting the `user.read` and `collection.read` scopes. Favorites are the only user-artist signal TIDAL's public API exposes -- there is no separate followed-artists list. Translated across all 15 shipped locales.

  **This flow has not been validated against a live TIDAL account.** It was implemented from TIDAL's published OpenAPI description rather than from a completed connect, so the token exchange, the shared-app PKCE registration, and the collection payload shape are all unverified -- both the connect card and the mode card carry an "Experimental" badge for that reason. A failed connect now shows the reason as a banner on the Settings page -- report that message (or, on success, the artist count the mode returned) on [#553](https://github.com/iuliandita/digarr/issues/553) so the flow can be confirmed or fixed. The TIDAL callback distinguishes four token-exchange failures (`token_exchange_unreachable`, `token_exchange_failed`, `token_exchange_malformed`, `token_exchange_no_token`) so a single tester report identifies the stage, and it logs the upstream error body. Collection pagination is capped and stops on a non-advancing cursor, and a response carrying collection items with no sideloaded artists now fails loudly instead of returning zero recommendations. Existing connections retain their saved app credentials when the shared settings change. Users must disconnect and reconnect to adopt new credentials; invalidating the old credentials at TIDAL can cause refresh failures.
- **Spotify Followed Artists discovery mode.** A new runnable discovery mode seeds recommendations from the artists you follow on Spotify (Discover -> Discovery Modes). It needs the `user-follow-read` OAuth scope: new Spotify connections request it automatically, but users who connected Spotify before this release must disconnect and reconnect once to grant it. Until then the mode stays visible but unavailable, with a "Reconnect Spotify to grant follow access." reason. Translated across all 15 shipped locales.
- **Spotify top-artists genre signal now spans all three listening windows.** The Spotify listening signal that feeds genre-profile scoring aggregates your top artists across the short, medium, and long term windows instead of medium term only, for a richer taste profile. No new scope or reconnect is required; it applies to existing Spotify connections immediately, and a single window that fails to load degrades gracefully instead of dropping the whole signal.
- **Failed and successful streaming connections now say so.** Finishing a Spotify, Deezer, or TIDAL connect returned you to an unchanged Settings page whether it worked or not, with the outcome visible only as a query string in the address bar. Settings now shows a dismissible banner explaining what happened, with wording specific to each cause -- the attempt expired, it was finished in a different browser than it was started in, the stored credentials are gone, the provider refused the exchange, and so on -- then clears the parameter from the URL. Anything the provider itself reports renders through a generic message with the raw code shown as inert text, so an unrecognized value is readable without being trusted. Translated across all 15 shipped locales.
- **Library reconciliation review is faster and clearer.** Unresolved artists and albums now explain whether no MusicBrainz match exists, multiple matches remain, or a lookup failed. Admins can select visible artists or the current album page and confirm one atomic "Ignore selected" action; transient lookup failures stay out of bulk selection, existing per-row MBID controls remain available, and the workflow is translated across all 15 shipped locales.

## v1.14.0 - 2026-07-19

### Added

- **Stop a running scan.** The pipeline progress card now has a "Stop scan" button, and a new `POST /api/v1/pipeline/cancel` endpoint lets any authenticated user stop the in-flight discovery run without restarting the container. Cancellation is cooperative -- the run checks an abort signal at every stage boundary and inside artist resolution, so a stop lands within about one request timeout -- and it clears anything queued behind the stopped run. The run is recorded in job history with a new `cancelled` status, and a run that ignores the stop request is force-reset after a short grace window so the app is never left stuck in a permanent "running" state. Once stopped, the normal "Run Scan" button starts a fresh scan. Translated across all 15 shipped locales.
- **Multiple notification channels (webhook, ntfy, Telegram, Apprise).** Notifications are no longer a single webhook URL: Settings now holds a list of channels of any count and mixed type. Webhook keeps the Discord/Slack auto-formatting; ntfy takes a server, topic, and optional priority and access token; Telegram takes a bot token and chat ID (plain-text messages); Apprise posts to an Apprise API endpoint and fans a newline-separated URL list out to 80+ services. Each channel has its own enabled toggle and event subscriptions (scan complete and/or the scheduled digest). Any existing single webhook URL is migrated into a webhook channel automatically -- no action needed, nothing breaks. Channel secrets (Telegram bot token, ntfy token, Apprise URLs) are encrypted at rest and returned masked (`***`) by the settings API; sending `***` back preserves the stored value. All delivery flows through one SSRF-guarded transport (DNS-pinned resolution, no redirects, private/link-local/cloud-metadata blocked); an admin-only per-channel opt-in relaxes only RFC1918 ranges for that one channel so a self-hosted ntfy/Apprise on the LAN is reachable, while cloud-metadata (`169.254.169.254`) and link-local stay blocked regardless. The digest still fires on the existing digest cron; only the delivery target moved to channels. Translated across all 15 shipped locales.

### Security

- **Session cookies now fail closed to `Secure` in production.** Production session and OIDC transaction cookies are marked `Secure` even when the backend request arrives over HTTP, so a TLS-terminating reverse proxy no longer emits plaintext-eligible cookies. TLS termination requires `ALLOWED_ORIGIN=https://public-host` for correct CSRF and public-URL behavior. Direct production over HTTP needs the explicit `DIGARR_ALLOW_INSECURE_COOKIES=true` opt-in (default `false`) and remains vulnerable to network interception; pair it with a matching `http://` `ALLOWED_ORIGIN`.
- **OIDC login state is now browser-bound and single-use.** The authorization state lives in a state-scoped `HttpOnly` transaction cookie, is consumed on the callback, expires after 10 minutes, and is safe across multiple concurrent tabs. Pending transactions are capacity-capped, and `GET /api/v1/auth/oidc/login` is rate limited to 10/min per IP (the callback is not rate limited).
- **Password change and session replacement are now one atomic transaction.** The change verifies the stored password hash and replaces every session under a single user-row lock, so a password verified before a concurrent reset can no longer mint a post-reset session.

### Changed

- **Browser sessions now stay in HttpOnly cookies instead of JavaScript storage.** Web password and registration flows, OIDC, and trusted-proxy sign-ins use `SameSite=Lax` cookies. Production session and OIDC transaction cookies default to `Secure` even when the backend request arrives over HTTP (for example behind a TLS-terminating proxy); direct-HTTP production must opt in with `DIGARR_ALLOW_INSECURE_COOKIES=true`, which drops `Secure` only when the public origin is `http:`. State-changing browser requests now require same-origin evidence plus a CSRF header. Existing per-user browser bearer sessions are rotated once into cookies and removed from storage; OIDC no longer hands a session token through the URL. Bearer login remains supported for API clients, and query-token compatibility remains limited to pipeline SSE and preview audio.
- **OIDC provider tokens are retired after sign-in validation.** Digarr now keeps only the identity claims needed for the local account, minimizing retained provider data. The unused token table, backup and backend-copy paths, and encryption-rotation coverage are removed. Restoring a legacy backup ignores an empty `oidcTokens` table and skips nonempty rows with a warning. A binary downgrade requires stopping Digarr, provisioning a fresh old-schema database, and restoring a prepared compatibility copy of the pre-migration backup; an older image must never run against the migrated database.

### Removed

- **Unversioned API compatibility redirects have ended after their published sunset.** Requests to `/api/*` now return `404 Not Found`; clients must use the corresponding `/api/v1/*` route.

### Fixed

- **Spotify's preview controller no longer runs inside the authenticated app.** Continuous audition now loads the supported controller in a no-same-origin sandbox and exchanges only validated commands and playback events over a private channel. Standalone previews retain the standard Spotify iframe fallback when the bridge fails.
- **Slow OpenAI-compatible providers no longer fail with opaque abort errors.** Connection tests now honor `DIGARR_AI_TIMEOUT_SECONDS` instead of stopping after 10 seconds, recommendation timeouts report their configured duration, and Open WebUI `/api` base URLs use its documented chat-completions route. Standard `/v1` bases and full completion URLs are normalized without duplicate path segments.
- **Release candidates can no longer bypass the nightly soak channel.** Release and digest-sync tooling now accepts stable `vX.Y.Z` tags only. Development builds continue to publish through `:nightly`; accepted builds promote through `main` to the normal version and `:latest` tags.
- **Digest synchronization validates every deployment example before writing.** A changed file format now stops the release helper before its first write, avoiding a partially updated set of digests and example tags.
- **Advisory macOS compatibility runs no longer pass after skipping their backend checks.** Docker installation and startup have independent time budgets, and the job fails visibly unless both PostgreSQL and PGlite assertions complete. The advisory job remains non-blocking.
- **Contention-sensitive encryption rotation coverage has more CI headroom.** The real PGlite subprocess keeps its failure assertions while using nested timeouts with enough margin for a loaded runner, and temporary state is removed even when setup or assertions fail.
- **Forgejo Helm setup failures are bounded and easier to distinguish from manifest drift.** Package and pinned Helm downloads now have retry and timeout limits, while checksum verification, chart linting, deterministic rendering, and the final clean-diff assertion remain strict.

## v1.13.0 - 2026-07-15

New discovery inputs and review controls, continuous audition playback, broader genre coverage, and safer library and operations paths.

### Added

- **Genre backfill for non-Spotify listening sources.** Discovery-only scans now use genre metadata already returned by Plex, Jellyfin, Emby, and Discogs, then fill remaining gaps from synchronized library rows and the artist cache. After the foreground scan finishes, a maintenance-aware background warmer enriches at most 10 artists through the existing MusicBrainz rate gate, with optional Last.fm top-tag fallback and 180-day negative caching. Ambiguous name-only matches are skipped. Dashboard and Settings show covered and pending listening artists, translated across all 15 shipped locales.
- **Subsonic Starred discovery mode.** Starred artists from a connected Subsonic-compatible server can now seed a manual discovery run or saved subscription. The mode reuses the account's existing Subsonic connection and honors the global TLS verification setting. Translated across all 15 shipped locales.
- **Experimental TIDAL search.** Cross-provider artist search can include TIDAL when an admin configures client credentials. Unconfigured installs leave the source disabled, and connection settings and probes remain admin-managed.
- **Continuous Audition queue.** Discover can queue the loaded pending recommendations that have playable previews, order them by score, and move through them with previous, next, and position controls in the global preview bar. Deezer advances from its native end event, Spotify uses one persistent supported controller, and YouTube retains a bounded fallback. Translated across all 15 shipped locales.
- **Reject all below a score threshold.** Discover can select every loaded pending recommendation below a chosen score for one reviewed bulk rejection while preserving higher-scored candidates.

### Changed

- **Notification digests now persist their last-sent bookmark.** Ordinary restarts resume from the saved activity-window bookmark. A crash after webhook delivery but before the bookmark is saved can still repeat delivery; delivery remains at-least-once (wording clarified after release).
- **Database backend migration now copies and verifies one table at a time.** The admin migration tool no longer holds whole-source and whole-target backup objects in application memory. It keeps the consistent read-only source transaction and atomic target transaction, restores in bounded chunks, and reports the same count/content verification result while the working set follows the largest individual table.
- **Playlist targets now share one safe HTTP transport policy.** Jellyfin, Emby, Plex, and Navidrome playlist requests use the shared timeout, TLS, JSON parsing, response-body error, and credential-redaction path. Read-only requests and best-effort metadata updates may retry; duplicate-producing playlist creation and song-add requests make exactly one attempt, including Subsonic's GET-shaped mutation endpoints.
- **Lidarr library-health repairs use the bulk editor first.** Unmonitored-artist repairs make one bulk request on compatible Lidarr versions and retain a per-artist fallback when the bulk endpoint is unavailable.
- **Deezer OAuth requests only the permissions Digarr uses.** The unused library-management scope was removed from new authorization requests.

### Fixed

- **Permanent rejection of an album no longer blocks its artist.** Album recommendations now create an album-level block, preserving future recommendations for other releases by the same artist.
- **Library Gap-Fill is runnable again.** The availability evaluator now recognizes the mode, so the UI enables it, manual runs no longer return 400, and saved subscriptions can execute.
- **Backend migration pauses background schedulers.** Scheduled work no longer starts against a backend while the admin migration lock is active.
- **Notification digest windows now derive from the previous successful delivery.** Irregular schedules no longer calculate the wrong activity interval, and credential-shaped values are redacted from related errors.
- **IPv6 reverse-proxy trust checks now honor configured CIDR ranges.** Pure IPv6 clients behind an authorized proxy no longer miss the trusted-proxy match.
- **AI source errors no longer expose credential-shaped values.** Provider failures are redacted before they reach logs, persisted job source results, or live scan-progress warnings.
- **New discovery-mode connection reasons are translated.** Disabled-state guidance for Charts, Deezer Flow, Spotify Saved Albums, and Subsonic Starred no longer falls back to English in the other 14 shipped locales.
- **Subsonic Starred now honors Skip TLS Verify.** Self-signed Subsonic servers behave consistently between the normal listening pipeline and the Starred discovery mode.
- **Malformed slskd jobs no longer send empty searches or repeat HTTP 400 errors.** New jobs must contain an artist name or release title, while legacy jobs that still need a search are retained as terminal failures before any request reaches slskd.
- **Subsonic library syncs no longer fail when one album appears under multiple artists.** Digarr now collapses duplicate source-album rows before replacing the library snapshot and reports the underlying database cause as a short, credential-redacted error instead of dumping generated SQL.
- **Overflowing Settings tabs now reveal and expose the hidden tabs.** Conditional left/right chevrons and edge fades show when more tabs exist in either direction, while native touch, trackpad, shift-wheel, and horizontal-wheel scrolling remain available. Selecting or deep-linking a tab brings it into view. Both controls have translated accessible labels across all 15 shipped locales.
- **Discovery over time bars are visible again.** Each batch column now owns the full chart height, so its existing percentage segments render instead of resolving to zero. Scaling, ordering, date labels, and tooltips are unchanged.
- **Spotify audition no longer advances silently when browser autoplay is blocked.** The queue now reuses Spotify's supported iframe controller across recommendations, treats an item as playing only after the controller confirms it, and advances only after playback completes. When autoplay is blocked, the current embed remains usable so one manual play can activate the persistent controller for later entries. A controller initialization failure skips that audition item instead of parking the queue; outside a queue, it falls back to the standard usable embed. Deezer still advances from its native `ended` event, while YouTube keeps the bounded 30-second fallback.
- **An empty Albums view now explains how album recommendations are created.** A normal scan remains artist-focused; the empty state links directly to Library Gap-Fill, Release Radar, and the net-new album discovery preference. Discovery-mode links scroll to and focus the requested mode, while the settings link opens Advanced and focuses the preference. Translated across all 15 shipped locales.
- **Nightly containers now report their real build identity.** The image keeps the build-time commit SHA and release channel in the runtime stage, so the web footer and `GET /health` no longer fall back to `dev` / `local` in deployed nightly images.
- **Artist metadata rescans now survive Lidarr/SkyHook failures.** Rescans use the same AudioDB -> Lidarr/SkyHook -> fanart.tv -> musicinfo.pro image chain as normal discovery, refresh MusicBrainz disambiguation independently, safely cache complete misses from shared image providers for seven days, and report attempted, updated, and failed artist counts in both the API and UI. Artists shared by multiple recommendations are attempted once. The admin-only operation is rate limited and single-flight to protect shared metadata and upstream quotas. The result toast is translated across all 15 shipped locales.

## v1.12.0 - 2026-07-05

AI provider problems are now visible everywhere they matter, plus a batch of Lidarr, library-sync, and OIDC fixes.

### Added

- **A failing AI provider is now surfaced instead of silently skipped.** Discovery runs kept completing on listening-source fallbacks when the configured AI provider was broken (for example a retired Gemini model returning 404), so the only symptom was Mood/Genre search -- the one surface without a fallback -- failing with no detail. Now the scan progress stream shows a warning when the AI source fails ("AI provider failed: ... - continuing without AI suggestions"), job history records the real provider error for the AI source instead of a generic "No artists returned", failed connection tests show the provider's actual error message, and saving AI settings immediately re-tests the saved configuration -- so a stale or tested-but-never-saved model is caught at save time instead of during the next mood search. Translated across all 15 shipped locales.

### Fixed

- **Mood/Genre search errors now carry the provider's actual message.** A provider failure during mood search previously showed a generic toast while the server logged only "client error 404" with no body. The upstream detail (with credential-shaped substrings redacted) now flows through the retry layer into a 502 with provider and model context, and the mood toast appends it.
- **The Ollama connection test now verifies the configured model is actually pulled** (tag-aware match) instead of only checking that the server responds. The other providers already ping with the exact model.
- **Fenced or truncated LLM responses no longer crash OpenAI and Gemini parsing.** Both providers now use the shared response parser (already used by Anthropic, Ollama, and OpenAI-compatible), which strips code fences and reasoning blocks and fails with a clear message instead of an opaque SyntaxError.
- **Lidarr adds from non-interactive paths no longer fail on stale profile ids.** Auto-approve, subscriptions, bulk approve, and the album-picker flow sent the preference default profile ids straight to Lidarr, which rejects an id that no longer exists ("Quality Profile does not exist"). Profile ids are now validated against Lidarr's live profile lists inside the client and snapped to the first available profile, mirroring the approve-dialog fix shipped in v1.11.1.
- **Approving selected albums right after adding a new artist no longer fails with "album not found in Lidarr".** Lidarr populates a just-added artist's album list asynchronously; the album add now polls until the albums appear, the same way the artist add path already did.
- **A new user's first library sync no longer runs inside their first scan.** A shared global sync state (for example from the Lidarr source) made first-sync detection believe every user had synced before, so a brand-new user's full first sync ran awaited inside the pipeline instead of fire-and-forget in the background. Detection is now scoped to the user's own sync states.
- **OIDC sign-in with a mixed-case email claim no longer creates a duplicate, lookup-invisible account.** The OIDC callback stored the raw email claim while local registration and email lookups lowercase theirs; the claim is now lowercased before user creation.

## v1.11.1 - 2026-07-01

Patch release for Lidarr approval profile selection.

### Fixed

- **Lidarr approval no longer submits stale profile id 1 when that profile does not exist.** The approve dialog now snaps stale quality-profile and metadata-profile defaults to the first real Lidarr option, matching the already-fixed root-folder behavior. This fixes cases where the browser visibly showed the only available profile (for example `Stefan`, id 3) while React state still submitted `qualityProfileId: 1` / `metadataProfileId: 1`, causing Lidarr to reject the add. Per-user Lidarr preferences now apply the same stale-id correction before saving.

## v1.11.0 - 2026-07-01

Self-hostable with zero external database, a new Subsonic source, in-app backend migration, and a security hardening pass on account identity.

### Added

- **Migrate between PGlite and PostgreSQL from the admin panel (admin-gated, source never modified, verified copy).** A new "Migrate Database Backend" section in Settings -> Administration lets admins copy all stateful data from the current backend to a different one without taking the server offline for reads. The tool takes a consistent read-only snapshot (`REPEATABLE READ READ ONLY`), blocks write API calls during the copy (reads still serve normally), restores atomically into the target, then verifies every table by row count and content hash. On success, the panel shows the exact env var to set before restarting. `sessions` and rate-limit counters are intentionally excluded (all users must re-login after the switch). The migration does not modify the source. Switching the environment back resumes its pre-cutover state and omits later writes to the new backend; preserve those changes through a backed-up, verified reverse copy or recovery before switching back. Encrypted values transfer unchanged under the running process's key; retain that `DIGARR_ENCRYPTION_KEY` when restarting on the new backend. This same-process migration does not independently verify source and target keys. See [Switching the Database Backend](docs/guides/switching-backends.md) (wording clarified after release).
- **Embedded PGlite database backend.** Run digarr with no separate PostgreSQL container via `docker run` (no DB env) or `docker-compose.pglite.yml`. The existing `docker-compose.yml`, Helm, and raw k8s are unchanged and still default to PostgreSQL. External PostgreSQL remains fully supported via `DATABASE_URL`/`DB_*`. Upgrade note: existing deployments are unaffected -- the app uses PostgreSQL whenever a DSN is present (it already required one to boot), and the default backend plus your existing Postgres connection are unchanged. The startup log prints the selected backend (`[db] backend=...`).
- **Subsonic listening and library source.** Digarr can now connect to a Subsonic-compatible server (Navidrome, Airsonic, Gonic, or plain Subsonic) as a first-class source, at parity with Plex/Jellyfin/Emby. It seeds discovery from your starred/favorite artists and syncs your library (artists and albums) for filtering and gap-fill. Matching is name-based -- Subsonic artists and albums carry no MBIDs, so the reconciler name-matches them against MusicBrainz; the source does not provide similar-artists or genre tags. Configure it under Settings -> Connections with the server URL, username, and password (token auth). Translated across all 15 shipped locales.
- **Set your account email in-app.** A new **Settings -> Account -> Email** field lets you set or clear your account's email without touching the database (operators previously had to edit the `email` column by hand). Emails are stored case-insensitively and are unique across users -- claiming one already in use is rejected. Note: OIDC/SSO identities link to local accounts by the issuer subject only, not by email, so a self-set email cannot be used to bind an IdP identity to your account. Translated across all 15 shipped locales.
- **Last.fm fallback for popular-album approval.** When you approve an artist by its most popular albums, Digarr ranks them by Spotify popularity; if Spotify is not connected for your account it now falls back to Last.fm global playcounts (when a Last.fm API key is configured) instead of giving up. The two scales are never blended -- the first source that returns albums wins -- and the approve options now gate on which popularity source is actually reachable for you.

### Changed

- **Partial multi-target approvals are now surfaced and retryable.** Approving a recommendation can push it to several targets at once (e.g. two Lidarr instances plus slskd). Previously, if one target failed while others succeeded, the toast still read as a plain success and the half-applied state was only discoverable by inspecting the card afterwards. Now the approve toast reports the per-target outcome ("Added to 2 of 3 targets -- failed: ...") at submit time, a "Retry failed" action re-attempts only the targets that failed, and retrying no longer wipes the targets that already succeeded or regresses the recommendation to "Add Failed". Adds remain best-effort -- a failed target never rolls back ones that already took the artist. Translated across all 15 shipped locales.
- **A scan started while another is running is now queued, not rejected.** Digarr runs one discovery pipeline at a time (shared external-API and memory budgets). Previously a "Run Scan" while a run was already in progress was refused outright; on a multi-user instance one person's scan blocked everyone. Now the request is queued behind the active run and starts automatically when it finishes -- the toast reports your position in the queue. Clicking twice does not stack duplicate runs. Pipeline status now also reports queue length and your position. Translated across all 15 shipped locales.
- **Spotify connect form now shows the Redirect URI to register.** Connecting Spotify requires adding an exact callback URL to your Spotify app, but Digarr previously computed that URL silently and never displayed it -- so it was easy to misconfigure the Spotify app and have the connection fail. The Settings -> Connections -> Spotify form now shows the exact Redirect URI for your instance with a copy button, and the README documents the full create-app -> register-redirect-URI -> paste-credentials flow. Translated across all 15 shipped locales.
- **Database-migration errors now use a single `application/problem+json` shape.** The `POST /api/v1/admin/migrate-backend` endpoint returns the `MigrationReport` body only on `200`; every error (including a `422` verification failure, which now carries the report under a `report` field) uses the standard problem envelope `{ type, title, status, code }`. This removes the previous ambiguity where a `422` could carry two different body shapes.
- **Default Docker image is now the alpine variant.** The unsuffixed tags (`:latest`, `:stable`, `:vX.Y.Z`) now ship on the Alpine base instead of Debian slim, which removes unused OS packages (perl, ncurses, and others) and the bulk of their CVEs -- the runtime image drops from 13 HIGH/CRITICAL OS-package advisories to 2. The image is smaller and behaves identically (Bun on musl, PGlite is WASM, the healthcheck shells out to `bun`). Upgrading in place is transparent -- all durable state lives in volumes, the PGlite on-disk format is identical across bases, and the container UID is unchanged (`bun:bun` 1000:1000), so a debian `:latest` deployment can pull the new alpine `:latest` and restart with no data migration. Deployments that need the Debian/glibc base -- e.g. those that exec glibc tooling inside the container -- can pin the new `-debian` suffixed tags (e.g. `:1.10.0-debian`, `:debian`).

### Fixed

- **Approving an artist with selected albums now actually monitors and downloads those albums.** When you approved an artist but picked only specific albums, Digarr added the artist to Lidarr unmonitored and then tried to monitor the chosen albums immediately -- but Lidarr populates an artist's album list asynchronously, so that lookup usually ran before the albums existed and silently monitored nothing. The album never got grabbed, and the approval still reported success. Digarr now polls Lidarr until the selected albums appear, monitors them, and triggers an album search so they download. If an album genuinely never shows up, the artist is still added and its Lidarr link is kept -- so a retry reconciles against the existing artist instead of creating a duplicate -- and the approve toast warns that the album could not be monitored yet. The job record also captures the monitor mode and selected album IDs so the case is debuggable from the job list.
- **Lidarr root folder is resolved dynamically instead of assuming id 1.** Adding an artist to Lidarr previously sent a hardcoded root-folder id of 1, which failed on instances whose root folder had a different id. Digarr now resolves the first available root folder from the Lidarr API.
- **Setup wizard no longer 400s when AI fields are left blank, and webhook credentials are redacted in logs.** Completing setup without filling in the optional AI provider fields previously returned a 400 because null values failed validation; those fields are now correctly optional. Separately, webhook URLs and tokens are now redacted in application logs so notification credentials are not written to disk in plaintext.
- **The setup wizard now tells you why it failed.** When the initial setup submission was rejected by the backend (a missing or invalid field, a validation error, or a setup-already-complete conflict), the wizard showed a single generic "Setup failed" toast and discarded the actual reason, leaving new users stuck with nothing to act on. The wizard now surfaces the backend's specific error message -- including the list of missing fields when applicable -- so the problem is fixable without reading server logs.
- **The "Approve with monitoring options" dropdown is now fully keyboard-operable.** Opening it moves focus into the menu, Up/Down arrows move between options (skipping any disabled one and wrapping at the ends), Enter/Space activates the focused option, and Escape closes the menu and returns focus to the trigger. The menu now also exposes proper `menu`/`menuitem` semantics for screen readers.
- **Fixed stripped accents in several translations.** The "scan queued" message (and a few related strings) had lost their diacritics in Spanish, French, Italian, Romanian, Polish, and Brazilian Portuguese (e.g. Romanian "dupa" -> "după", Polish "sie" -> "się"). The locale linter now guards these languages so the regression cannot recur.
- **Hardened a couple of external-API edge cases.** A non-Subsonic response from a misconfigured Subsonic server (e.g. a reverse-proxy login page) now surfaces a clear error instead of an uncaught type error, and a retrying MusicBrainz request during a rate-limit storm no longer holds the shared rate-limit slot for the duration of its backoff -- so one slow request can't stall all other MusicBrainz traffic.

### Security

- **Fixed an OIDC/SSO account-takeover path and hardened self-service email** ([GHSA-w643-583p-vm6m](https://github.com/iuliandita/digarr/security/advisories/GHSA-w643-583p-vm6m)). OIDC identities are now linked to local accounts by the issuer subject (`sub`) only -- never by email -- so an attacker who can set an arbitrary, unverified email at their IdP can no longer bind their login to an existing local account. Account emails are normalized to lowercase and uniqueness-checked case-insensitively (closing a duplicate-claim bypass), email writes are rate-limited, and the migration connection pool now enforces TLS and a statement timeout. Operators running OIDC should upgrade. No action is required beyond upgrading; existing subject-based links are unaffected.

## v1.10.0 - 2026-06-24

Get a single periodic summary instead of a ping after every scan.

### Added

- **Scheduled notification digest.** Alongside the existing per-batch webhook, you can now receive one periodic roll-up of recent activity -- albums discovered, recommendations added, and discovery runs completed -- on your own schedule. Set a cron expression in the new "Digest schedule (cron)" field under Settings -> webhook (leave it empty to disable; example `0 6 * * 1` for Mondays at 6am). Changes apply immediately, no restart needed. The digest reuses your existing webhook (with the same SSRF protections) and Discord auto-formatting, derives its summary window from the schedule itself, and stays quiet when there was no activity. Translated across all 15 shipped locales. The per-batch notification is unchanged.

## v1.9.0 - 2026-06-23

Your Spotify saved albums are now a discovery signal.

### Added

- **Spotify Saved Albums discovery mode.** The albums you have saved on Spotify are now a first-class discovery signal. A new discovery mode reads your saved albums (`/me/albums`) and surfaces their artists as recommendation candidates, run on demand from Discover -> Discovery Modes like any other mode. It reuses the Spotify connection you already set up -- the required `user-library-read` access was already granted (it powers Liked Songs today), so there is nothing new to authorize. Translated across all 15 shipped locales.

## v1.8.0 - 2026-06-23

Deezer Flow is now a runnable discovery mode, not just a background subscription source.

### Added

- **Deezer Flow discovery mode.** Deezer Flow -- Deezer's personalized artist-recommendation feed -- is now a first-class discovery mode you can run on demand from Discover -> Discovery Modes, the same way you run ListenBrainz radio, Release Radar, or Charts. Previously the Flow feed was only reachable by configuring a standing Deezer subscription; now you can fire it as a one-shot discovery action. It needs a connected Deezer account (the OAuth connection you already set up in Settings) and nothing more. Translated across all 15 shipped locales.

## v1.7.0 - 2026-06-23

A new Charts discovery mode seeds recommendations from what is trending now, not just taste-adjacency.

### Added

- **Charts discovery mode.** A new discovery mode that seeds from global or regional chart movement rather than the similarity/relationship graph every other mode uses. Pick a region (Global or one of seven countries) and Digarr surfaces the artists currently trending there as recommendation candidates. Backed by Last.fm's chart endpoints, so it needs only the Last.fm API key you already configure -- no extra connection. Run it from Discover -> Discovery Modes or save it as a subscription, like any other mode. Translated across all 15 shipped locales.

## v1.6.0 - 2026-06-23

Discovery-only installs (no Lidarr library) now score recommendations on genre fit.

### Added

- **Genre signal from your listening data.** Genre-overlap scoring previously contributed nothing when Digarr ran without a Lidarr library, because it compared candidates only against your library's genres. Digarr now derives a genre profile from the artists in your connected listening sources (Spotify, which already returns genre tags) and uses it as the genre reference when no library is present. Installs with a Lidarr library are unaffected: the library's genres remain the reference and scores are unchanged. Plex/Jellyfin/Emby/Last.fm/ListenBrainz are not yet genre sources (their top-artist data does not carry genres without extra lookups).

## v1.5.0 - 2026-06-23

slskd download targets gain album-level acquisition, reaching parity with Lidarr.

### Added

- **Queue individual albums to slskd.** Album recommendations under the Albums tab can now be approved to a slskd target, not just Lidarr. Previously an album approval to a slskd-only target silently failed; slskd now declares the `addAlbum` capability and queues a download job for the chosen release group through the existing slskd pipeline (search, match, and import all behave as they do for artist-level approvals). No new configuration is required, and the existing approve-to-target menu surfaces slskd for album recommendations automatically.

## v1.3.0 - 2026-06-22

Third and final album-discovery producer: net-new album discovery promotes a specific album by a new-to-you artist into a first-class album recommendation, completing the album-discovery producer trilogy.

### Added

- **Net-new album discovery (Producer C).** When the AI suggests a specific album by an artist you do not yet track and that title resolves to a real MusicBrainz release group, Digarr can surface it as a first-class album recommendation under the Albums tab instead of folding it into a plain artist recommendation. The new **Net-new album discovery** toggle in Settings > Recommendations > Advanced defaults off, but its per-user save key is omitted from the route allowlist, so the UI cannot persist enablement; the conditional resolver exists (wording clarified after release). Translated across all 15 shipped locales.

## v1.2.0 - 2026-06-22

Second album-discovery producer: Library Gap-Fill recommends missing primary-type Album release groups from artists you already track. Secondary types are not checked, so selection is not studio-only (wording clarified after release).

### Added

- **Library Gap-Fill discovery mode (Producer A).** A new discovery mode that turns missing Album-type release groups from tracked artists into first-class album recommendations under the Albums tab. Each run checks a rotating, bounded slice of tracked artists (default 25, configurable); release-group lookup uses one returned page and does not check secondary types (wording clarified after release).

### Changed

- **Release-radar now surfaces all new releases per artist in a single scan.** Previously a tracked artist that dropped several releases in one window produced only one album recommendation per run, with the rest trickling out on later runs. Album recommendations now dedup per release group instead of per artist, so every new release from an artist appears in the same scan.

## v1.1.0 - 2026-06-22

First album-discovery producer: release-radar new releases now fill the Albums tab.

### Added

- **Release-radar album discovery (Producer B).** The release-radar discovery mode now creates first-class album recommendations for new releases from artists you already track, surfacing them under the Albums tab. This is the first producer to populate the album-discovery substrate shipped in v1.0.0; the library-gap fill and net-new album discovery producers are still to come.

## v1.0.0 - 2026-06-22

GA release. Headline feature: album-level discovery substrate.

### Added

- **Album-level discovery (substrate).** Albums are now a first-class recommendation unit alongside artists. The recommendation queue can surface individual albums -- gap-fills for artists you already track, new releases, or net-new album finds. Foundation is shipped; the recommendation producers (new-release radar, library-gap fill, net-new album discovery) roll out in follow-up work.
- `kind` discriminator on recommendations (`'artist'` | `'album'`). All recommendation objects and list responses now expose `kind`; the `GET /api/v1/recommendations?kind=artist|album` filter lets callers fetch one type at a time.
- `album_blocks` table: a per-user, forever-block layer for albums keyed on release-group MBID, independent of the existing artist block layer. Rejection cooldown for albums is handled by the rejected recommendation row itself.
- Album scoring modifier: album recommendations are scored as the artist-similarity base plus a bounded recency / popularity / gap-priority modifier, clamped to [0, 1].
- Single-album Lidarr approval (`addAlbum` target capability): approving an album recommendation adds the artist to Lidarr **unmonitored** (no whole-discography grab) and monitors and searches only the approved album. If the artist is already in Lidarr, it is reused (gap-fill safe).
- Kind filter on the Discover page (All / Artists / Albums) and a dedicated **Albums** navigation entry that deep-links to album-filtered discovery.
- Full i18n coverage for all album-discovery UI strings across all 15 shipped locales.

## v1.0.0-rc.12 - 2026-06-22

Hardening release: API error-leak fix, worker resilience, and database query performance.

### Fixed

- API responses no longer expose raw internal error details (stack messages, host:port, connection errors). Failures are logged server-side and the client receives a generic message instead.
- Background workers now isolate per-item failures. A single failing slskd job, enrichment, or tag lookup is recorded and skipped instead of aborting the entire run.

### Changed

- Added database indexes on `job_runs(type, started_at)` and `recommendation_batches(created_at, id)` to speed up the jobs/admin views and batch pagination.
- Added a "missing Wikidata" check to the library health route.

## v1.0.0-rc.11 - 2026-06-22

Maintenance release: dependency and toolchain updates. No behaviour changes.

### Changed

- Updated runtime and build dependencies to their latest patch and minor releases, including `@anthropic-ai/sdk`, `openai`, `pg`, React 19.2.7, TanStack Query, Tailwind CSS, Vite, Vitest, Biome 2.5.0, and Playwright 1.61.
- Bumped pinned GitHub Actions (`actions/checkout` v6, `github/codeql-action` v4).

## v1.0.0-rc.10 - 2026-06-21

Bug fix: Spotify Liked Songs import.

### Fixed

- Importing Spotify Liked Songs no longer fails with a `403 forbidden` error. The Spotify connection now requests the `user-library-read` permission that the Liked Songs endpoint requires.

### Upgrade note

- If you connected Spotify before this release, disconnect and reconnect it under Settings > Connections so the new `user-library-read` permission is granted. The reconnect is only needed once.

## v1.0.0-rc.9 - 2026-06-20

Feature release: two new discovery modes, preview volume, smarter rejection feedback.

### Added

- Two new discovery modes. **Artist Relationships** discovers collaborators, band members, and aliases from the MusicBrainz relationship graph (filterable by relationship type). **Labels** discovers other artists on the same record labels as your seeds, via a connected Discogs account.
- A volume control on the audio preview bar. Your chosen level is remembered across sessions and applies to both the global preview and per-card track previews.
- Bulk rejection can now apply a shared reason (and an optional permanent block) to every selected recommendation at once.

### Changed

- Recommendation scoring now learns from why you reject. Marking artists "tried it, didn't like it" or "wrong genre or style" downweights that genre in future scans; "maybe later" stays neutral.

### Fixed

- A discovery scan that fails after it has started is now correctly recorded as failed instead of appearing stuck in "running".
- Emby playlist requests now time out cleanly instead of potentially hanging on a slow server.

## v1.0.0-rc.8 - 2026-06-19

Authorization hardening release candidate.

### Security

- The target list (`GET /api/v1/targets`) no longer exposes other users' targets to non-admins. Each account now sees only its own targets; admins keep the full cross-user view. Previously a non-admin could read every user's target name, type, and connection URL/host (secrets were already masked).
- Closed several authorization and IDOR gaps so non-admins can no longer reach admin-scoped data or actions through unguarded read endpoints.
- Patched a CORS advisory by updating the HTTP framework (hono) to 4.12.26. Digarr did not use the vulnerable wildcard-credentials configuration, but the dependency is updated as a precaution.

### Added

- The approve dialog now loads its quality/metadata profiles and root folders from a dedicated non-admin endpoint that returns only the names and paths it needs, without leaking Lidarr free-space or library-structure details.

### Fixed

- The "Seed Genres" control is now hidden from non-admin users, matching the server-side permission (it always returned a permission error for them before).

## v1.0.0-rc.7 - 2026-06-17

Startup resilience release candidate.

### Fixed

- The app no longer crash-loops when Postgres is still starting up (SQLSTATE 57P03 "not yet accepting connections"). The initial DB connection now retries with exponential backoff (1s to 30s cap) until Postgres finishes recovery, and the HTTP server only starts after the database is reachable.

## v1.0.0-rc.6 - 2026-05-29

Dependency and toolchain maintenance release candidate.

### Changed

- Completed the Bun 1.3.14 alignment across the runtime image, CI workflows, and the release build matrix (slim and alpine variants), so the build and runtime stages no longer straddle two Bun versions.
- Bumped every npm dependency to its latest version, including a major step for the esbuild build tool (0.27 to 0.28).
- Reworked the dependency overrides from exact version pins to caret floors, so the security minimums no longer cap forward upgrades.
- Widened Dependabot coverage so it surfaces major updates for build tooling, groups all packages, and groups the Docker and GitHub Actions ecosystems.

## v1.0.0-rc.5 - 2026-05-28

Dependency and CI maintenance release candidate.

### Changed

- Updated the Bun runtime base image to 1.3.14 and refreshed the production dependency group.
- Refreshed pinned CI actions (docker/login-action, docker/metadata-action, docker/build-push-action, github/codeql-action, actions/stale).

### Fixed

- The Dependabot bun.lock sync workflow now authenticates its PR-head fetch with basic auth, so npm dependency updates regenerate the lockfile and pass CI instead of failing the frozen-lockfile check.

## v1.0.0-rc.4 - 2026-05-13

Popular album approval release candidate.

### Added

- Recommendation approval now includes a Popular albums option that uses Spotify popularity to monitor the top 3 album releases when adding an artist to Lidarr.
- Today's Pick now exposes the same approval monitoring menu as Discover for all, new, selected, popular, or unmonitored album adds.

## v1.0.0-rc.3 - 2026-05-05

Recommendation clearing fix release candidate.

### Fixed

- Clear All now rejects pending recommendations in API-sized batches instead of requesting an oversized `limit=10000` page, fixing the 400 response from the recommendations list endpoint.

## v1.0.0-rc.2 - 2026-05-05

Spotify OAuth fix release candidate.

### Fixed

- Spotify connection setup now decrypts the pending callback credentials before exchanging the authorization code, fixing `oauth_error=token_exchange_failed` redirects on Kubernetes and other deployments with field-level encryption enabled.

## v1.0.0-rc.1 - 2026-05-05

Dashboard layout polish release candidate.

### Changed

- Dashboard Listening History and Recent Activity now sit beside Recently Approved above the fold, while Subscription Pulse is grouped with Taste Profile lower on the page.

## v1.0.0-rc.0 - 2026-05-03

Release candidate for the v1 line. This consolidates the v1 audit follow-ups across API contracts, security hardening, CI release safety, accessibility, i18n, Docker/Kubernetes deployment defaults, and UI polish.

### Added

- `:stable` Docker channel support and a manual stable-promotion workflow, so release candidates and fresh releases can ship without moving the recommended self-hosting channel.
- Probe success metadata for service test routes and expanded API documentation coverage for the v1 endpoint surface.
- Warning theme token coverage across all shipped themes.

### Changed

- Docker release automation keeps prerelease tags off floating stable-style channels and creates GitHub prereleases automatically for prerelease tags.
- Dashboard, discovery, mobile navigation, recommendation hover controls, touch targets, and focus-visible states were tightened for the v1 candidate.
- AI provider settings copy now describes privacy behavior based on the configured host instead of making a blanket provider claim.

### Fixed

- DNS rebinding and pinned-IP handling for outbound HTTP checks, including AI base URL validation.
- Problem-details responses for auth failures and validation for numeric route inputs.
- Hardcoded English strings in navigation and health-check UI paths.
- Bandcamp scraping sanitization for encoded and incomplete HTML tags.
- Kubernetes app/database selector isolation, pod termination timing, shell script robustness, foreign-key index coverage, and release/security scan pinning.

## v0.44.0 - 2026-04-26

UX release. Rejecting a recommendation now opens a structured picker with six fixed reasons (already own, wrong style, not interested, tried it didn't like it, maybe later, other) plus a "Don't show again" checkbox that promotes the rejection to a permanent per-user blacklist. Settings gets a new Blocked tab to view, search, and unblock entries. The new blocklist filters pipeline and subscription candidates and Quick Discover similar results independently of the existing rejection cooldown, so unblocking does not bypass the cooldown. Quick Discover's separately stored seed bypasses these filters (wording clarified after release).

### Added

- Permanent per-user artist blacklist (`artist_blocks` table) keyed on `(user_id, artist_id)` with cascade FKs and unique upsert semantics
- Structured rejection reasons (6 fixed + freeform "Other") captured via a bottom-sheet/modal picker on the existing reject action
- `Settings > Blocked` tab with debounced name search, cursor pagination, and unblock-with-undo toast
- `POST /api/v1/artist-blocks`, `GET /api/v1/artist-blocks`, `DELETE /api/v1/artist-blocks/:artistId` routes (auth required, scoped to the calling user)
- `rejection_reason` and `rejection_reason_text` columns on `recommendations` so the reason persists with the rejection record
- Pipeline filter, subscription runner, and Quick Discover similar-result filtering honor the blocklist independently of the rejection cooldown; the separately stored Quick Discover seed is an exception (wording clarified after release)
- 28 new i18n keys translated across all 15 shipped locales
- Backup/restore round-trips include `artist_blocks`
- Server-side Zod validation enforces UI invariants (`not_right_now` is incompatible with permanent; `reasonText` only valid when `reason='other'`)

### Changed

- `POST /api/v1/recommendations/:id/status` with `status: 'rejected'` now accepts optional `reason`, `reasonText`, and `permanent` fields; legacy callers that omit them continue to work unchanged
- `StoreDb` interface gains `getBlockedMbids(userId)`; production wiring and all test mocks updated
- New `Digarr` signature theme added to the theme picker (cool slate-navy + muted moss + warm-dim crimson)

## v0.43.0 - 2026-04-23

Dashboard fix release. ListenBrainz `range=week/month/year` returned the previous full calendar period, not the current or rolling window the UI implied; the dashboard tile showed March's top artist when asked about April. The single Listening tile is split into two endpoints with explicit semantics.

### Changed

- `GET /api/v1/listening/recent` is replaced by two endpoints:
  - `GET /api/v1/listening/top-artists` (ListenBrainz primary, Last.fm fallback) accepts `this_week`, `this_month`, `this_year`, `all_time` ranges with `offset`+`limit` pagination. Last.fm `7day`/`1month`/`12month`/`overall` periods are mapped as best-effort approximations.
  - `GET /api/v1/listening/recent-tracks` (Last.fm primary, then ListenBrainz listens, Jellyfin, Emby) returns a `hasSource` flag so the UI can hide the tile when no scrobble source is connected.
- Dashboard splits into Listening History (four range chips + prev/next pagination) and Recent Activity (hidden when `hasSource=false`).
- i18n keys added across all 15 locales; stale week/month/listening keys removed.
- Back-compat maps the old `range=week|month|year` to the new `this_*` values so bookmarked URLs keep working.

### Added

- `getTopArtistsPaged` and `getListens` on the ListenBrainz client; `getTopArtistsPaged` on the Last.fm client with page-based pagination.

## v0.42.0 - 2026-04-20

Metadata enrichment release. TheAudioDB becomes the primary artist-image source ahead of the existing Lidarr/SkyHook + fanart.tv + musicinfo.pro chain, and recommendation cards now carry a short Wikidata-sourced bio plus external-link pills (Wikipedia, official site, Discogs, MusicBrainz).

### Added

- TheAudioDB is now the primary source for artist images, with the existing Lidarr/SkyHook, fanart.tv, and musicinfo.pro chain as fallback. A Postgres-backed token-bucket rate limiter keeps AudioDB traffic under the free-tier budget and survives process restarts.
- Recommendation cards expose a short artist description and external links (Wikipedia, official site, Discogs, MusicBrainz) sourced from Wikidata. Responses are cached per locale for 30 days with a 24h negative cache on SPARQL misses.
- Settings > Recommendations: TheAudioDB premium API key (optional), image-proxy toggle, and Wikidata enable toggle.
- Optional image proxy route (`GET /api/v1/media/image-proxy`) hides the client IP from the TheAudioDB CDN when enabled. Allowlisted to AudioDB hosts, SSRF-guarded, off by default.
- Library health check "Artists missing Wikidata enrichment" backfills descriptions and external links in bulk at a polite 1 rps.

## v0.41.0 - 2026-04-19

Phase 9 of the deep-audit remediation: API hygiene. The entire HTTP surface moves to `/api/v1/*`; legacy `/api/*` paths respond with `308 Permanent Redirect` + `Deprecation` + `Sunset` headers (sunset 2026-07-19). Mutation routes now return `204 No Content` instead of `{ok:true}`-family JSON bodies. The probe endpoint reports probe failure via HTTP status codes (502/504 + problem+json) rather than a `success:false` body flag. Six list endpoints opt into cursor pagination via `?limit=N&cursor=OPAQUE`.

### Changed (breaking)

- `/api/*` -> `/api/v1/*`. Old prefix 308-redirects for one release, removed in the next major. Clients that post-date RFC 7538 (2015+) handle 308 POST bodies correctly. Re-register OIDC callback URLs at your IdP. Update any webhook targets that point at `/api/` paths.
- Mutation endpoints (auth password change, logout; settings update; subscription/target/playlist/user CRUD; library overrides/reconcile; setup complete; slskd accept; OAuth disconnect) return `204 No Content` with empty body. Two endpoints retain a body: `PATCH /api/v1/auth/me/locale` returns `{preferredLocale}`; `POST /api/v1/auth/change-password` returns `{token}`.
- `POST /api/v1/settings/test/:service` returns `200 {message}` on success; `502 Bad Gateway` with `application/problem+json` on failure. The `success` field is gone; read the HTTP status. `POST /api/v1/settings/test-webhook` returns `204` on success and problem+json on failure.

### Added

- `readPagination(c)` accepts `?limit` + `?cursor` on subscriptions, targets, batches, users, playlists, and analytics/batches endpoints. Absence of both query params preserves the legacy naked-array response.
- `src/server/helpers/pagination-cursor.ts` - opaque base64url-encoded `{id, ts}` cursor. Malformed cursors are treated as a fresh request.
- `src/server/middleware/api-version.ts` - 308 redirect with `Deprecation: true` and `Sunset: Sat, 19 Jul 2026 00:00:00 GMT`.

## v0.40.6 - 2026-04-19

Closes the last Phase 2 SSRF gap from the deep audit (item 2.3). NAT64 (RFC 6052, `64:ff9b::/32`) and Teredo (RFC 4380, `2001::/32`) encode arbitrary IPv4 inside IPv6, so an attacker controlling DNS for an IPv6 hostname could previously tunnel webhook/probe traffic back into RFC1918 space. `isPrivateIp` now rejects both prefixes.

### Security

- `src/core/validation.ts` rejects NAT64 and Teredo IPv6 prefixes when screening webhook targets and other outbound hosts. The companion test assertions are flipped from `false` to `true`.

## v0.37.5 - 2026-04-18

Phase 10 of the deep-audit remediation: AI/LLM hardening. Anthropic and OpenAI now respect `baseURL` so proxy deployments work; Gemini, Ollama, and OpenAI-compatible providers retry with exponential backoff and honour `Retry-After`; Ollama's timeout is configurable via `DIGARR_AI_TIMEOUT_SECONDS`; the mood endpoint wraps user input in `<user_query>` delimiters with control-character sanitation. Every recommendation response is now Zod-validated, Anthropic requests use tool-use + prompt caching (`cache_control: { type: 'ephemeral' }` on a static prelude), and per-request token usage lands in `job_runs.metadata.aiUsage`. Promptfoo fixtures ship as an advisory eval gate.

### Added

- `DIGARR_AI_TIMEOUT_SECONDS` env var overrides the per-provider request timeout (Ollama defaults to 120 s, others 30 s).
- `src/core/providers/retry.ts` - shared `fetchWithRetry` helper distinguishes 429 (honours `Retry-After`), 5xx (exp-backoff), and 4xx-not-429 (non-retriable via p-retry `AbortError`).
- `AiRecommendationItemSchema` + `validateAiRecommendations()` replace the ad-hoc per-field filter. Items that fail schema validation are dropped.
- Anthropic prompt caching: the ~40-line system prelude is sent as a cached ephemeral block; listener profile moves to the user turn for per-request variability.
- `lastUsage` per-provider property surfaces `inputTokens`, `outputTokens`, and (for Anthropic) `cacheReadInputTokens` / `cacheCreationInputTokens`. The pipeline and quick-discover job paths merge `aiUsage` into `job_runs.metadata`.
- `promptfooconfig.yaml` + `prompts/recommendation.txt` with 10 neighbour-assertion fixtures across genres. `.github/workflows/evals.yml` runs them on `workflow_dispatch`; results are advisory (`continue-on-error: true`).

### Changed

- Anthropic and OpenAI provider constructors accept an optional `baseUrl`; the SDK receives it as `baseURL`. Threaded through the provider registry from settings.
- OpenAI uses `response_format: { type: 'json_schema' }` with the shared recommendations schema and `max_completion_tokens: 4096` (was `max_tokens`, now deprecated).
- Anthropic requests force-call the `emit_recommendations` tool with the recommendations JSON schema as `input_schema`; parses tool-use output directly and falls back to text parsing when the block is absent (proxy deployments).
- Gemini adds a sanitised `responseSchema` to its `generationConfig` (dropping `$schema`, `additionalProperties`, and other JSON-Schema fields Gemini rejects).
- Mood endpoint wraps user input in `<user_query>...</user_query>` and restates the task after the closing tag. Control characters and attempted nested `<user_query>` tags are stripped before wrapping.
- `parseRecommendationResponse` strips `<think>...</think>` blocks from reasoning-model output before the bracket-depth parser runs. `unwrapRecommendationArrayPayload` does the same before JSON.parse.

### Security

- Settings test endpoint (`POST /api/settings/test/:service`) now carries an inline comment documenting that the route-wide `resolveAdmin` check already blocks legacy-token callers from reaching the stored-apiKey fallback - the previously-unclear admin gate is preserved and made explicit.

## v0.32.3 - 2026-04-18

Phase 5 of the deep-audit remediation: supply chain and release integrity. Forgejo demoted to CI-only so GitHub is the sole release surface. SLSA v1.0 build provenance attestations now ride alongside cosign signatures on every published image. Image digests are kept in lockstep across `deploy/k8s/deployment.yaml`, `deploy/helm/digarr/values.yaml`, and `deploy/unraid/digarr.xml` by a new sync script, with a CI assertion that fails the release pipeline on drift. Buildx now caches across runs via GitHub Actions cache, and the docker job is gated on a `production` environment with required reviewer.

### Added

- `actions/attest-build-provenance@v4.1.0` produces SLSA v1.0 build-provenance attestations for both GHCR and Docker Hub on every release. Attestations are pushed to the registry referrers API and to the GitHub attestations API.
- `scripts/sync-deploy-digests.ts` fetches the multi-arch manifest digest from ghcr.io and rewrites all three deploy artefacts. Run it post-release as `bun scripts/sync-deploy-digests.ts vX.Y.Z`.
- `verify-digest-sync` job in `.github/workflows/release.yml` asserts that the Kubernetes manifest, Helm chart values, and Unraid template all carry the same `sha256:` digest. The release pipeline fails on drift.
- Docker job gated on `environment: production` with `iuliandita` as required reviewer; tag pushes now block at the publish step until acknowledged.
- Buildx now uses `cache-from: type=gha` / `cache-to: type=gha,mode=max`, cutting cold-cache build time on subsequent releases.

### Changed

- Forgejo no longer publishes release artefacts. `.forgejo/workflows/release.yml` deleted; the GitHub release workflow is canonical.
- `.forgejo/workflows/ci.yml` annotated with mirror-origin comments on every `actions/checkout` step so future Dependabot bumps to `.github/` can be mirrored manually without ambiguity.
- SBOM step in the release workflow routes the image arg through `IMAGE_REF` env, matching the pattern used by the `Resolve tag` step.
- Unraid template (`deploy/unraid/digarr.xml`) carries an explicit digest-pin comment, kept in sync with the other deploy files by the sync script.

## v0.31.7 - 2026-04-18

Phase 4 of the deep-audit remediation: database-layer correctness and performance. Six missing foreign-key indexes added, three check-then-write upsert races closed, N+1 loops in backup restore and hygiene batched into chunked statements, per-row JS genre aggregation pushed into SQL via `unnest`, and `DIGARR_ENCRYPTION_KEY_NEXT` dual-key rotation landed with a runbook. Three migrations; no user action required beyond standard deploy.

### Fixed

- `upsertLibrarySyncState`, `upsertOverride`, and `upsertAlbumOverride` no longer race under concurrent writes. Rewritten as atomic `INSERT ... ON CONFLICT DO UPDATE` with the three natural-key unique indexes migrated to `NULLS NOT DISTINCT` so shared-cursor rows (nullable `user_id`) participate in conflict matching.
- `preferencesSchema` no longer accepts arbitrary unknown keys. `.passthrough()` replaced with `.strict()` on both the outer and `scoringWeights` objects, closing a storage-bloat surface where a hostile admin client could inflate the `preferences` jsonb indefinitely.
- Backup key-mismatch detection now flags `settings.preferences.fanartApiKey` alongside top-level sensitive columns so a restore into a different-key deployment surfaces every field that may be unreadable.
- `getGenreArtists` deep_cuts view no longer wraps `artistMetadata.nameNormalized` in `lower()`. The column is already lowercased at write time; the wrapper defeated any btree index on it.

### Performance

- Six missing foreign-key indexes added: `genres(parent_genre_id)`, `recommendation_batches(subscription_id)`, `job_runs(user_id)`, `job_runs(batch_id)`, `slskd_jobs(target_id)`, `slskd_jobs(recommendation_id)`. Postgres does not auto-index FK columns; cascades and joins previously degraded to sequential scans as row count grew.
- GIN indexes on `artists.genres[]` and `artists.tags[]` so array-membership queries like `genres @> ARRAY['indie']` can use an index instead of a sequential scan.
- `pg.Pool` defaults: `max=20` (up from the libpg default of 10), `idleTimeoutMillis=30s`, server-side `statement_timeout=30s`. Caps runaway queries at the connection level.
- Backup restore batches rows (1000 per chunk) using `ON CONFLICT DO UPDATE` with an `excluded.*` set clause. Round-trips for a 10k-row restore drop from 10k to ~10.
- Hygiene `rebuildGenres` batches inserts (2000 per chunk). `rescoreRecommendations` replaces per-row `UPDATE` with `UPDATE ... FROM unnest(ids, scores)` chunked at 5000; two array parameters regardless of row count.
- `getTopGenresForUser` and `getGenreFeedbackHistory` push their genre tallies into SQL via `unnest` + `GROUP BY` instead of materializing every row in JS and reducing.

### Added

- `DIGARR_ENCRYPTION_KEY_NEXT` environment variable enables dual-key rotation mode. `decryptField` tries primary -> NEXT -> legacy; writes always use the primary. See [docs/runbooks/encryption-key-rotation.md](docs/runbooks/encryption-key-rotation.md) for the 3-deploy procedure.
- `scripts/rotate-encryption-key.ts` re-encrypts every `enc:v1:` value (including nested jsonb paths and `targets.config`) with the current primary key. Safe to re-run; idempotent.

## v0.30.5 - 2026-04-18

Phase 3 of the deep-audit remediation: 15 correctness bugs closed across pipeline, OAuth, scheduler, backup, recommendations, and rate-limit surfaces, plus a hono CVE bump. No user action required; all fixes are internal to the running deployment.

### Fixed

- Auto-approve no longer marks a recommendation as `added_to_lidarr` when the Lidarr target's `addArtist` actually failed. The status now keys off the Lidarr result's `success` flag; a Lidarr failure surfaces as `add_failed` even when a secondary target (Emby, slskd, playlist) succeeded. Lidarr is treated as the authoritative downloader for status purposes.
- CSV import and export share a formula-injection guard (`cellSafe` / `parseCell`) that strips leading `= + - @ \t \r` characters and applies RFC 4180 quote handling. Import additionally tokenizes rows with a proper quoted-field parser instead of a naive split on commas.
- OAuth `clientSecret` is now always encrypted at rest, including during the pre-auth pending window. Only `accessToken` stays plaintext when it is a pending marker, because the LIKE-prefix state lookup requires it. Existing encrypted rows are unaffected.
- OAuth token refresh preserves `clientId`, `clientSecret`, and `scopes` instead of nulling them out on every refresh. Rows previously reduced to `{accessToken, refreshToken, expiresAt}` after the first refresh are now restored on the next successful refresh.
- Shutdown handling: the slskd cron, library sync cron, library health cron, and stuck-detector cron are now captured as handles and `.stop()`'d on SIGTERM/SIGINT, alongside the pipeline and playlist schedulers.
- `imageFailedAt` insert-path priority now matches the update path: artist with an `imageUrl` always clears the negative cache, regardless of the `imageFailed` flag.
- `PipelineOrchestrator._currentUserId` resets in the `finally` block so subsequent non-pipeline emits don't inherit a stale userId.
- Admin reasoning-generation prompts interpolate `artistName` through `JSON.stringify` to neutralize artist-name injection into the prompt structure.
- Recommendation status filters (`?status=foo,bar,...`) are allowlisted against `VALID_STATUSES` before hitting the DB. Unknown tokens (including SQL-looking payloads) are dropped instead of being passed to `inArray`.
- Jellyfin playlist `searchTrack` now logs transport errors with the artist and track context, instead of swallowing them silently with a `catch {}`.
- Login pays the scrypt cost for missing usernames too (a pre-computed `DUMMY_PASSWORD_HASH` is verified in the `user == null` branch), closing a timing-based user-enumeration oracle.
- Backup restore (`POST /api/admin/restore`) now requires `?confirm=true` in addition to `?force=`. The `data` object schema is strict: unknown keys are rejected, closing a prototype-pollution surface that `.passthrough()` previously left open.

### Changed

- Rate-limit middleware shares one `setInterval` prune loop across all limiter instances via a module-level registry, instead of each instance owning its own. Exposes `__shutdownRateLimiter()` for test cleanup.
- `hono` pinned >=4.12.14 (GHSA-458j-xx4x-4375, medium HTML-injection in `hono/jsx` SSR; Digarr does not use that path but the dep-scan gate required it).
- Vestigial `BatchStats.scored` field dropped from the `batches` query type; the orchestrator, webhook payload, and jobs API already used `discovered`.

## v0.29.3 - 2026-04-18

Phase 2 of the deep-audit remediation: SSRF hardening for outbound HTTP and Last.fm api-key redaction in error logs.

### Fixed

- Webhook and outbound HTTP callers now pin the resolved IP after DNS lookup to defeat DNS-rebinding TOCTOU attacks. HTTPS callers preserve SNI via a bracketed-host fallback; HTTP callers rewrite the hostname to the pinned address while setting the `Host` header back to the original value.
- `isPrivateIp` covers more reserved ranges (link-local v6, loopback variants, cloud-metadata IPs) and normalizes bracketed IPv6 hosts before evaluation. Webhook SSRF allowlists tightened accordingly.
- OIDC test endpoint and other admin-adjacent test URL helpers are now gated behind the admin role, closing a bypass where an authenticated non-admin could probe arbitrary hosts via the test path.
- Last.fm API keys (and other sensitive query params like `apikey`, `key`, `token`, `secret`, `password`) are redacted from `HttpError` messages, `redactUrlForLog` output, and blocked-redirect error paths. A URL-parser-failure fallback (`redactQueryStringFallback`) handles malformed inputs that break `new URL()`.

### Changed

- Zod schemas migrated to the `z` namespace import across all `src/server/schemas/*` modules and matching tests, settling on a single import style.

## v0.28.5 - 2026-04-17

Security-critical release: closes the three-step unauthenticated admin-takeover chain identified in the deep audit, plus surrounding auth-surface hardening. All authenticated users should keep working without action; the tightenings only affect new registrations and newly-rotated passwords.

### Fixed

- CIDR matching now supports IPv6 with a strict parser. The prior IPv4-only implementation silently passed IPv6 addresses through an integer-only check, allowing an IPv6 address like `2400:beef::1` to match an unrelated `2400:cb00::/32` CIDR and bypass proxy-auth trust boundaries. The new parser validates each family independently and rejects leading-zero octets (CVE-2021-29923 class).
- `PROXY_AUTH_TRUSTED_PROXIES` entries are validated at boot. Unbounded ranges (`0.0.0.0/0`, `::/0`, plus every textual variant that normalizes to `/0`) are refused so a misconfigured deployment fails loudly instead of silently trusting the internet.
- Session tokens are no longer cached in an in-memory per-user map. Proxy-auth previously reused any active session for the resolved user, which could hand a password-mode session's raw token back via `/api/auth/status` when the same user had also signed in through the proxy. Each proxy-auth request now mints a fresh session pinned to an httpOnly, SameSite=Lax cookie.
- `/api/auth/status` no longer echoes session tokens to the client. Authenticated callers rely on the cookie for follow-up requests; the response exposes `authenticated`, `userId`, and `isAdmin` instead.
- First-admin bootstrap is now serialized via a unique partial index on `users(is_admin) WHERE is_admin = true`. Two concurrent setup or registration requests can no longer both succeed as admin; the losing request is resolved to the existing admin or retried as a non-admin. The migration auto-demotes extra admins (keeping the oldest) with a `RAISE NOTICE` when applied against a database that previously accumulated duplicates.
- OIDC callbacks sanitize the `preferred_username` claim (allowlist `[A-Za-z0-9._-]`, 50-char cap) so an untrusted IdP cannot inject arbitrary characters into usernames that flow into filesystem, SQL, or UI contexts.
- Verbose OIDC error messages no longer leak into the login-screen URL fragment. Short stable codes (`config`, `oidc_failed`) replace them; detail stays in the server log.
- Auth middleware returns `503 re-run setup` for the degenerate state where setup is flagged complete but no users exist (orphaned DB state). Callers no longer retry against a dead deployment indefinitely.

### Changed

- OIDC email-verified auto-link is now opt-in. A new `OIDC_TRUST_EMAIL_VERIFIED` environment variable (default `false`) must be set to `true` before an OIDC sign-in will automatically link to an existing local account on matching `email_verified=true` claim. `docs/AUTHENTICATION.md` documents the threat model (single-tenant IdPs safe to enable, public issuers not).
- `/api/auth/status` no longer exposes `version` or `proxyAuthEnabled` to unauthenticated callers. Those fields moved to a new auth-gated `GET /api/auth/meta` endpoint. `oidcEnabled` stays public so the login screen can still render the OIDC sign-in button.
- Password minimum length is now 12 characters across registration and password changes. Existing users with shorter passwords continue to log in; the new minimum only applies when a password is set or rotated.
- Hono bumped to 4.12.14 to pick up GHSA-458j-xx4x-4375 (medium-severity HTML injection in `hono/jsx` SSR; Digarr does not use that path, but the upstream CI scan blocks without the fix).

## v0.27.12 - 2026-04-16

### Fixed

- Library sync no longer aborts when MusicBrainz returns a transient error (HTTP 503, timeouts, network blips). The affected artist or album is left unreconciled and retried on the next sync run. A warning with the failure count appears on the Library Sources panel so the user knows some data was skipped. Applies to all library sources (Plex, Jellyfin, Emby, Lidarr) since they share the same reconciler. Fixes #115.

### Changed

- The MusicBrainz client now retries transient failures (5xx, 429, network errors) up to 3 times with exponential backoff plus jitter, honoring `Retry-After` when provided. This absorbs short MB hiccups before the graceful-degrade path kicks in.

## v0.27.11 - 2026-04-15

### Fixed

- Self-hosted Plex, Jellyfin, Emby URLs behind reverse proxies on a LAN are no longer rejected as SSRF targets. The "URL resolves to a private/internal IP" block treated the user's own media server like an untrusted webhook destination, which broke split-horizon DNS deployments (public hostname resolving to a private IP) and every direct-LAN setup.
- Self-hosted AI base URLs are accepted for the same reason. Local Ollama at the default `http://localhost:11434` and any OpenAI-compatible endpoint on a private address now work without tripping the private-IP guard on connect or at request time.

### Changed

- The private-IP guard stays in place for user-configurable outbound URLs that can plausibly be adversarially set (webhooks, OIDC issuer, metadata fallback, fanart.tv, musicinfo.pro). It's only relaxed on admin-owned service URLs where private IPs are the expected default.

## v0.27.10 - 2026-04-14

Batch 8b of the 0.27.x hardening sweep: Zod validation extended to the remaining write routes.

### Added

- Zod schemas for subscriptions, playlists, recommendations, pipeline, setup, OAuth, and jobs write routes. Reusable croner-verified `cronSchema` and enum types for statuses, sort orders, export formats, and job types.
- Array size caps at the schema layer: deezer-playlist import max 100, bulk recommendations max 500, `selectedAlbumIds` max 200, `targetIds` max 50. Prevents a single payload from starving the worker.

### Changed

- Strict PATCH on subscriptions and playlists rejects unknown keys with 400 instead of silently dropping them.
- Jobs list query: out-of-range `limit` / `offset` returns 400 instead of clamping.
- OAuth `redirectUri` restricted to `http(s)` at the schema boundary; `javascript:` / `data:` URIs rejected before they can reach auth-URL rendering.
- Dead code removed: `ALLOWED_UPDATE_FIELDS` sets in subscriptions and playlists; `parseOptionalInteger` helper in recommendations.

## v0.27.9 - 2026-04-14

Batch 8a of the 0.27.x hardening sweep: Zod validation on the highest-risk write/admin endpoints.

### Added

- `zod@4`, `@hono/zod-validator`, and `drizzle-zod` dependencies. New `src/server/schemas/` foundation with `zJson` / `zQuery` / `zParam` helpers returning a consistent `{ error, code: 'validation_failed', details: [...] }` shape on 400. `error` stays human-readable for the existing frontend; `code` is the stable machine identifier.
- 15 invalid-input regression tests in `tests/server/routes/validation.test.ts`.

### Changed

- `POST /api/auth/register`, `POST /api/auth/change-password`, `POST` + `PATCH /api/users`, `POST` + `PATCH` + `DELETE /api/targets`, `PATCH /api/settings`, and `POST /api/admin/restore` now validate input with Zod before touching business logic. Login stays on the manual handler so its `credentialsRequired` error remains i18n'd in 15 locales.
- Targets: `type` constrained to the `TARGET_TYPES` enum, `config.url` forced to `http(s)`, PATCH `.strict()` rejects unknown keys.
- `/api/settings` preferences: enums and `[0, 1]` ranges enforced at the edge. Unknown top-level keys still silently dropped to preserve allowlist semantics.
- `/api/admin/restore`: backup envelope validated before `restoreBackup` runs. Non-array table payloads, missing envelope keys, and wrong types all 400 out at the edge.

## v0.27.8 - 2026-04-14

Batch 7 of the 0.27.x hardening sweep: SHA-pinned runner images and keyless cosign signing.

### Added

- Cosign keyless signing in `.github/workflows/release.yml` via `sigstore/cosign-installer@v4.1.1` (SHA-pinned). Signs each pushed image at both ghcr.io and docker.io by immutable digest using Sigstore OIDC, so there are no private keys, no secret rotation, and the signing identity is the workflow run itself.
- `cosign attest` binds the existing SPDX SBOM to the image digest.
- README verification recipe with `cosign verify` and `cosign verify-attestation` showing the `certificate-identity-regexp` + `certificate-oidc-issuer` flags that pin the signer to this repo's `release.yml`.

### Changed

- SHA-pinned every runner and base image: `oven/bun:1.3.11` (4 + 2 occurrences in Forgejo CI and release workflows), `postgres:17-alpine` (2 occurrences), the Dockerfile builder FROM and its default `RUNTIME_IMAGE` ARG, and both bun-slim and bun-alpine matrix variants in the GitHub release workflow. Closes SEV-009 (mutable-tag exposure).

## v0.27.7 - 2026-04-14

Batch 6 of the 0.27.x hardening sweep: Kubernetes posture - ServiceAccount, PodDisruptionBudget, Pod Security Standards restricted.

### Added

- Dedicated ServiceAccount on both the Helm chart and raw manifests, with `automountServiceAccountToken: false` as defense-in-depth on top of the existing pod-level flag. New `serviceAccount.*` values let operators swap in a pre-existing SA for IRSA / Workload Identity.
- PodDisruptionBudget template in the Helm chart, gated on `podDisruptionBudget.enabled && replicaCount > 1` so the default (replicas=1) behavior is unchanged. Commented example in `deploy/k8s/poddisruptionbudget.yaml`.
- Pod Security Standards namespace template with `enforce=restricted`. Helm `NOTES.txt` emits the equivalent `kubectl label` command.

### Changed

- Postgres StatefulSet container securityContext now drops `ALL` capabilities and sets pod-level `runAsNonRoot: true` explicitly so the bundled Postgres passes PSS restricted.
- `values.schema.json` extended with `serviceAccount` and `podDisruptionBudget` blocks.

## v0.27.6 - 2026-04-14

i18n batch 6: finish component coverage and extend translator into the library sync.

### Fixed

- Hardcoded English strings translated in `preview-player`, `streaming-links` (PLAY / STOP and the Spotify embed iframe title), `mood-prompt-bar` toasts, `album-picker` (close + empty state), `genre-grid` empty state, `hint` (3 aria-labels + dismiss), `library-first-sync-banner` (dismiss + MusicBrainz rate-limit body), `bottom-nav` aria-label, `discover` undo-toast, and `admin/upgrade-section` loading fallback.
- Library-sync `Syncing {source}...` SSE progress messages translate via a translator threaded through the orchestrator into `SyncOptions`. Graceful English fallback when no translator is provided.

### Added

- 3 new keys (`firstSyncBanner.title`, `firstSyncBanner.body`, `librarySync.message.syncingSource`) plus translations across all 14 shipped locales. Catalog parity restored.

## v0.27.5 - 2026-04-14

i18n batch 5: pipeline progress messages, card-stack / approve-dialog coverage, and a machine-translation quality pass.

### Fixed

- Pipeline progress SSE messages from `orchestrator.ts` and `resolve.ts` no longer leak English into non-English UIs. A small `src/core/i18n/translator.ts` gives the server-side paths a locale-aware `getMessages(locale)` with `{0}` interpolation, threaded through via the existing `responseLocale` plumbing.
- `targetActionLabel(type, name, t)`, the `ApproveDialog` button and loading state, card-stack approve / reject / view-details labels and aria-labels, prev/next nav aria-labels, and the "No more recommendations" empty state all translate.
- Source-score chips (`consensus`, `popularity`, `similarity`, `aiConfidence`, `genreOverlap`, `feedbackBoost`) now map to the existing `analytics.source.*` keys instead of falling through to the raw key.
- Bad machine translations corrected across 11-13 locales for `recommendation.match`, `pipeline.stage.score`, and `pipeline.runningFor`, which previously read as "sports match" or "physical running" instead of compatibility / execution senses. The `recommendation-card` chip variable was also shadowing the i18n `t` function; renamed.

### Added

- 43 new i18n keys in `en.ts` covering card-stack nav, preview player, streaming PLAY / STOP, mood-discover toasts, album picker, genre grid, hint dismiss, mobile nav, target actions, and pipeline messages, plus translations across all 14 shipped locales.
- PLAY / STOP added to the `i18n-check` allowlist (intentionally identical across locales; render as icon-style labels).

## v0.27.4 - 2026-04-14

Full SSRF sweep of the remaining outbound-URL surfaces.

### Security

- CGNAT range (`100.64.0.0/10`) added to `isPrivateIp`.
- LIKE-injection escape on `findPendingOAuthByState`: attacker-controlled OAuth state can no longer widen the suffix match via `%` or `_`.
- OIDC DNS rebinding hardened. `OidcService` passes a custom fetch to `openid-client` that resolves DNS per request, rejects private IPs, and pins the resolved IP for `http://` via the Host header.
- URL validation at write paths: `POST /api/setup/complete` validates `embyUrl`; `PATCH /api/settings` validates `aiBaseUrl`; user-scoped Plex / Jellyfin / Emby URLs validated for admins too; `POST /api/settings/test/ai` validates `body.baseUrl`.
- Client-level `publicIpOnly: true` on the Plex, Jellyfin, Emby, and fanart HTTP clients.
- `OllamaProvider` and `OpenAICompatibleProvider` now run `validatePublicServiceUrl` before every `getRecommendations()` and `testConnection()` call.

### Added

- `src/core/url-safety.ts` houses `validatePublicServiceUrl`. Kept out of `src/core/validation.ts` so the React bundle does not pull `node:dns/promises` into the browser module graph. `src/core/notifications.ts` re-exports `isPrivateIp` / `isPrivateUrl` for backward compatibility with its existing callers.

## v0.27.3 - 2026-04-14

Hotfix for broken manual scans.

### Fixed

- Manual scans from the UI no longer fail with "Pipeline orchestrator requires librarySync, userId, and library StoreDb methods". `POST /api/pipeline/run` now passes `librarySync: deps.librarySync` through to `orchestrator.run()`; the scheduled-run and discovery-mode paths were already correct. The `as unknown as PipelineDeps` cast in the manual-trigger path had hidden the missing field at compile time. Fixes #105.

### Changed

- `.github/ISSUE_TEMPLATE/bug.yml` Environment field split into required structured inputs (digarr version, deployment method, host OS, Postgres version) plus an optional browser field, so future bug reports are actionable instead of arriving as `_No response_`.

## v0.27.2 - 2026-04-14

### Security

- `oidc_tokens.accessToken`, `refreshToken`, and `idToken` are now covered by a new `SENSITIVE_OIDC` encryption field map. Previously the table had two gaps: `ENCRYPTED_FIELD_MAP` used the wrong field set (`SENSITIVE_OAUTH`, which lists `clientSecret` that `oidc_tokens` does not have while omitting `idToken`), and there was no query-helper module to force encryption on future writes. No rows are currently persisted (the OIDC flow returns tokens to the caller without storing them), so this is a preventive fix.
- New `src/db/queries/oidc-tokens.ts` with `getOidcTokensByUserId`, `upsertOidcTokens`, and `deleteOidcTokensByUserId`, all transparently encrypted via `encryptFields` / `decryptFields`.
- Migration `0025_oidc_tokens_user_unique.sql` marks `oidcTokens.userId` as `.unique()` so `upsertOidcTokens()`'s `ON CONFLICT (user_id)` target is valid. The table is empty, so no duplicates exist.

### Added

- 17 new crypto round-trip tests covering `encryptField` / `decryptField` (simple, unicode, 10 KB), fresh-IV property, idempotency, null / undefined preservation, wrong-key throw behavior, malformed-prefix tolerance, legacy plaintext pass-through, and `getKeyFingerprint` stability. `crypto.ts` previously had zero direct unit tests (only indirect coverage via backup tests).

## v0.27.1 - 2026-04-14

Six data-safety fixes from the deep audit.

### Fixed

- `analyze.ts` now uses `Promise.allSettled` over listening sources instead of `Promise.all`. A single flaky Last.fm / ListenBrainz / Spotify call no longer aborts the entire pipeline run. Activity merge is deterministic (first fulfilled source wins).
- Pipeline `store` adds optional `upsertArtistAndRecommendation` to `StoreDb`. Production wiring runs artist upsert and recommendation insert inside a single DB transaction, so a crash in the middle no longer leaves an orphan artist row.
- Backup restore (`POST /api/admin/restore`) no longer swallows errors into `warnings[]`. Errors bubble up; the admin route returns HTTP 500 instead of 200-with-empty-`tablesRestored`, so silent restore failures are no longer possible.
- `artistMetadata.bulkUpsert` and `recordingArtistCache.insertCachedRecordingArtists` chunk at 5000 rows. The prior single-INSERT path crashed above ~9362 rows due to Postgres's 65535 bind-parameter ceiling.
- `!Number.isFinite(id)` guards added on `batches/:id`, `recommendations/:id` (2 handlers), `subscriptions/:id` (4 handlers), and `targets/:id` (3 handlers). Bad IDs now return 400 instead of 500, matching the pattern already in place for `artists/:id`, `jobs/:id`, and `users/:id`.

### Added

- `DbOrTx` type in `src/db/index.ts` so query helpers can accept either `Database` or an in-flight Drizzle transaction. Used by `upsertArtist` and `insertRecommendation`.

## v0.27.0 - 2026-04-14

### Security

- `trivy-version: "0.69.3"` pinned on both `trivy-fs` and `trivy-image` scan steps in `.github/workflows/security.yml`. `aquasecurity/trivy-action@v0.35.0` previously resolved the latest trivy binary at runtime and was not pinned, which exposed the workflow to the compromised trivy v0.69.4-v0.69.6 releases distributed during the 2026-03-19 to 2026-03-23 window (CVE-2026-33634, credential-stealing malware). `security.yml` ran ~100 times during that window; `DOCKERHUB_TOKEN` and any other secrets exposed to those runs should be rotated as a precaution.

## v0.26.7 - 2026-04-14

### Fixed

- Legacy shared-token auth can no longer write user locale, password, or preference settings that are meant for session-authenticated users only
- Docker, Helm, raw Kubernetes, CI, and issue-template defaults were audited and brought back in line with the current release surface

### Changed

- Top-level docs and roadmap docs were tightened to reduce duplicated release detail and point readers at the changelog for per-release history
- Dev helper scripts were simplified and cleaned up for more predictable local setup and teardown behavior

## v0.26.6 - 2026-04-14

### Fixed

- Backup restore now resets serial sequences after replaying explicit row ids, so later inserts do not fail with duplicate-key errors
- User identity lookups now enforce unique non-null email and OIDC subject values at the database level
- Linked `slskd` workers now accept Lidarr's paginated wanted-release payloads instead of assuming a top-level array, fixing repeated sync failures against current Lidarr builds

## v0.26.5 - 2026-04-13

### Fixed

- Large library syncs now batch `library_artists` and `library_albums` inserts instead of sending a single oversized statement that can exceed database host-parameter limits
- Library sync batching now sizes inserts against SQLite-compatible parameter ceilings so the write path stays safe across current and future database backends

## v0.26.4 - 2026-04-13

### Fixed

- Remaining shared UI forms, dialogs, and admin surfaces now use locale catalogs instead of hardcoded English copy
- Settings and subscription server errors now resolve through the active request locale instead of leaking raw English into localized screens
- Shipped locale catalogs now pass stricter translation-quality checks, including same-as-English detection and corrected native orthography for languages that use accents or diacritics

## v0.26.3 - 2026-04-13

### Changed

- Settings now exposes `Job History` and `System Health` as first-class tabs in the shared settings shell, and the dashboard no longer carries the full system-health block at the top
- Settings > Targets now mirrors the connections-style admin controls more closely, including inline editing, enabled/shared state, linked Lidarr context, and visible test results

### Fixed

- Discover > Subscriptions now uses the same content width as the other primary app pages
- Library Health now persists the latest scan snapshot, shows last-sync timing, auto-rescans on the configured library-sync interval, and keeps a manual `Sync Now` action
- Jobs health now includes library-sync status so the new system-health tab can surface it alongside pipeline, subscription, playlist, and source state
- Fresh databases now skip pre-migration auto-backups until the app tables exist, avoiding noisy startup warnings during first boot and Playwright setup

## v0.26.2 - 2026-04-13

### Fixed

- Completing setup no longer leaves the app in an unauthenticated zero-user state; public setup routes still work, but registration or login is required once setup is finished
- Settings now preserve unset secrets instead of masking them as saved credentials, so service status no longer shows false connected states
- Settings now show Deezer and Emby service icons, and more admin-facing copy is routed through shipped locale keys

### Changed

- README multilingual docs now list all shipped languages and note that translations are machine-generated pending community fixes
- API docs, roadmap notes, and both CI pipelines were updated to match the current setup and i18n checks

## v0.26.1 - 2026-04-13

### Fixed

- Shipped ListenBrainz radio modes no longer appear as "not shipped yet", and unavailable cards now explain why they are blocked
- Manual discovery-mode runs now return a `jobId` immediately, so the UI can track the accepted job instead of showing a blind success toast
- ListenBrainz Artist Radio now resolves artist-name seeds to MusicBrainz IDs before the run is accepted, so invalid free-text seeds fail up front instead of dying silently in the background
- Discovery-run feedback now surfaces quick job failures to the user instead of only logging them server-side
- Discovery-mode availability reasons now fall back to the original message when a locale-specific alias is missing

## v0.26.0 - 2026-04-13

### Changed

- Discovery Modes now live on their own page under the Discover menu, keeping the main Discover view focused on recommendation review

## v0.25.0 - 2026-04-13

### Added

- Settings > Targets now supports creating `slskd` download targets, including an optional linked Lidarr target for combined approvals
- Linked `slskd` targets now run a background wanted-release worker with import-verified completion, plus admin sync and active-job endpoints

### Fixed

- Combined `slskd` approvals can now target an explicit Lidarr destination instead of guessing when multiple Lidarr targets exist
- Recommendation cards now surface partial target failures when Lidarr succeeds but the follow-up `slskd` step fails

## v0.24.4 - 2026-04-12

### Fixed

- Discovery mode cards, field labels, availability notices, and monitoring options now use the active locale across all shipped languages
- Job and system health "last run" relative times now follow the active locale instead of always showing English `ago`

## v0.24.3 - 2026-04-12

### Fixed

- Stored API tokens are now validated against an authenticated auth endpoint instead of the public setup status route
- Recommendation approval and export routes now reject invalid `batchId` values, and approval to an unknown target now returns a clear `400` instead of a false success
- Non-admin users can no longer save private or internal Plex, Jellyfin, or Emby URLs that would later be used for server-side requests
- OIDC connection tests are now admin-only and reject private or internal issuer URLs

### Changed

- OpenAI and OpenAI-compatible providers now share the same wrapped JSON response unwrapping helper
- README, API docs, contributing notes, and screenshots were refreshed to match the current setup and integration surface

## v0.24.2 - 2026-04-12

### Fixed

- Translate all remaining hardcoded English strings across 12 UI areas (settings admin, search reasons, mood bar, genre cards, service status, job history, album coverage, integration table, analytics sources)
- Add proper translations for all 89 new keys across all 15 supported languages

## v0.24.1 - 2026-04-12

### Fixed

- Translate all hardcoded English strings across the main UI surfaces (navigation, dashboard, discover, settings, analytics, job history, playlists, subscriptions, setup wizard, search, genre detail, library health, user management)

## v0.24.0 - 2026-04-12

### Added

- **Tag Radio discovery mode** (`lb-tag-radio`): discover artists by genre/style tags via ListenBrainz radio. Supports multiple tags with per-tag weights, raw LB syntax, and popularity filtering.
- **Tag Radio subscription feed**: recurring tag-based artist discovery via the ListenBrainz adapter.
- **Recording-artist cache**: persistent cache for MusicBrainz recording-to-artist lookups, improving performance on repeat tag radio runs.

## v0.23.0 - 2026-04-12

### Added

- Artist Radio discovery mode seeded from any artist via ListenBrainz radio API
- User Radio discovery mode that generates radio from a user's top listened artist
- Similar Users (Deep) discovery mode that samples top artists from taste-matched ListenBrainz users
- Artist Radio and Similar Users subscription feed types for scheduled ListenBrainz discovery
- Renamed existing Similar Users mode to Similar Users (Quick) for clarity

## v0.22.0 - 2026-04-12

### Added

- Deezer OAuth2 connect flow with server-side credentials (DEEZER_APP_ID / DEEZER_APP_SECRET)
- Authenticated Deezer data sources: favorites, followed artists, Flow recommendations, and playlist import
- Deezer subscription adapter with four feed types for scheduled discovery
- One-click import buttons for Deezer favorites and followed artists on the Settings page
- Integration capabilities table on the Settings Connections tab and in the README
- 19 new i18n keys across all 15 locales for Deezer UI and subscription feeds

## v0.21.1 - 2026-04-12

### Fixed

- Locale catalogs now read naturally across the shipped languages instead of leaving large English fallback blocks in genre browsing, job history, library reconciliation, and common UI actions
- Register and voice are more consistent across translations, including Romanian formal UI copy and less literal machine-translated wording in multiple locales
- Translation copy around pull-to-refresh, queueing, playlist actions, and "you're all caught up" states now fits the app context better across languages

## v0.21.0 - 2026-04-11

### Added

- Broad multilingual UI support across 15 shipped locales, with visible language switchers before and after login
- Persisted per-user locale preference plus localized auth, setup, dashboard, discover, settings, analytics, subscriptions, and library surfaces
- Translation maintenance tooling and browser coverage for language switching and localized flows

### Fixed

- Manual full scans now propagate the resolved UI locale into AI discovery, so generated reasoning matches the active interface language
- Interactive discovery requests now prefer the explicit request locale over stale saved locale state, so immediate language switches do not leak old-language AI output

### Changed

- AI-assisted discovery now separates `promptLocale` from `responseLocale`, so mood and quick-discover prompts can stay language-aware while the returned reasoning follows the selected UI locale
- Translation catalogs are now explicit and complete per locale instead of silently inheriting missing keys from English

## v0.20.4 - 2026-04-11

### Fixed

- Settings preference updates now merge partial values safely instead of dropping stored defaults or restarting schedulers on unrelated saves
- Backup restore now recreates the backed-up state cleanly by clearing included tables before re-importing data
- Similar Artist subscriptions now respect the configured result limit consistently
- Setup no longer exposes pre-auth connection-test routes, OIDC only auto-links verified emails, and private-host webhook guards now catch IPv4-mapped IPv6 bypasses

### Changed

- Playlist target matching now uses a shared scoring helper across Plex, Jellyfin, and Emby
- README, contributing guidance, Synology docs, screenshots, and roadmap text were tightened for clarity and release accuracy

## v0.20.3 - 2026-04-11

### Added

- Discovery modes within Discover, with runnable ListenBrainz, Release Radar, and Similar Artist Web flows (wording clarified after release).
- Discovery-mode subscriptions that reuse the existing subscription runner, scheduler, job history, and browser coverage

### Fixed

- Manual discovery-mode runs now return immediately with a 202 response instead of blocking on the full run
- Discovery-mode routes now reject unavailable modes explicitly instead of allowing silent no-op runs
- Discovery-mode subscriptions now persist the selected provider/fallback execution context so scheduled runs match the manual form

### Changed

- Labels and Artist Relationships remain visible in the discovery-mode catalog, but are explicitly marked unavailable until they have real executors
- Release Radar no longer exposes the unused `includeReissues` toggle
- README, API docs, and roadmap docs are aligned with the shipped discovery-mode surface

## v0.20.2 - 2026-04-10

### Fixed

- Search and job API query validation now match the documented contract, including limits, offsets, and allowed job types
- Query-token auth is now limited to the documented SSE and preview-audio endpoints
- Playlist ordering now follows stored track positions consistently

### Changed

- CI now separates mocked API route contract tests from browser E2E coverage, and the browser suite runs against an isolated Playwright database
- PostgreSQL pool sizing and SSL behavior can now be configured explicitly through environment variables
- Hot recommendation, playlist, subscription, target, and session query paths now have supporting indexes, and older migrations are safer to re-run

## v0.20.1 - 2026-04-09

### Fixed

- Emby and Jellyfin connection tests now validate the configured user library scope instead of only checking server info
- Playlist export to Emby and Jellyfin now respects TLS-skip settings, and Emby track matching prefers exact title and artist hits
- Metadata fallback HTTP requests now block redirects, reject private hosts at request time, and keep no-content delete responses typed honestly

### Changed

- Provider and admin config typing is stricter at shared boundaries
- API, README, roadmap, and issue template docs are aligned with shipped Emby support and local tooling rules

## v0.20.0 - 2026-04-09

### Added

- Emby media server support with library sync and playlist push capabilities
- Per-user Emby connection management in setup wizard
- Emby album coverage and reconciliation features

### Changed

- Updated Helm chart version alignment with app version
- Improved library sync robustness for all media server types

## v0.19.2 - 2026-04-09

### Changed

- Listening sources (ListenBrainz, Last.fm) are now scoped to individual users instead of shared global settings

### Fixed

- Settings route tests no longer hit public ListenBrainz and Last.fm APIs, fixing a flaky 5s timeout that blocked the v0.19.1 release build

## v0.19.0 - 2026-04-09

### Added

- Album coverage service and API surface, with persistent album overrides
- Album coverage badge on recommendation cards showing owned/missing counts
- Unreconciled album rows in the library reconciliation review
- Album sync coverage summary in the admin Library Sources panel

### Changed

- Helm chart version now tracks the app version (single number per release)

## v0.18.0 - 2026-04-08

### Added

- Album-level library sync for Lidarr, Plex, and Jellyfin
- Per-source album sync counts in the admin Library Sources panel
- MusicBrainz-backed album reconciliation during library sync

### Changed

- Library sync writes artist and album snapshots atomically to avoid partial source updates

## v0.17.1 - 2026-04-08

### Fixed

- Playlist-only approval targets now work correctly

## v0.17.0 - 2026-04-07

### Added

- Plex and Jellyfin library sync alongside Lidarr
- Library reconciliation review with correct and ignore override flows
- Library sync status surfaces in the admin UI and setup wizard

### Changed

- Pipeline and quick-discover flows can use the library cache when available

## v0.16.0 - 2026-04-06

### Added

- Admin job history and health endpoints for pipeline, subscription, target, and playlist work
- API route tests, Playwright browser tests, and CI gates for critical workflows
- Application-level backup and restore with encrypted field handling

### Changed

- Startup now performs a pre-flight migration check and auto-backup before applying schema changes

## v0.15.0 - v0.15.5 - 2026-04-04

### Added

- Data hygiene tools for genre rebuilds, rescoring, dedupe repair, AI reasoning audit, and session cleanup

### Fixed

- Security and resilience hardening across auth, backup/restore, scoring, webhooks, and deployment manifests
