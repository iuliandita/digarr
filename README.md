<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/digarr-lockup-dark.svg" />
    <img src="docs/brand/digarr-lockup.svg" alt="Digarr" width="360" />
  </picture>
</h1>

[![CI](https://github.com/iuliandita/digarr/actions/workflows/ci.yml/badge.svg)](https://github.com/iuliandita/digarr/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Bun](https://img.shields.io/badge/runtime-Bun-f9f1e1?logo=bun)](https://bun.sh)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Docker](https://img.shields.io/badge/Docker-ready-2496ED?logo=docker&logoColor=white)](deploy/docker/)
[![Tests](https://img.shields.io/badge/tests-vitest%20%2B%20playwright-brightgreen)](https://github.com/iuliandita/digarr/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/tag/iuliandita/digarr?label=release)](https://github.com/iuliandita/digarr/releases)

**Self-hosted music discovery for your library.** Digarr finds artists and albums from your listening history or a mood. Review the suggestions, listen to previews, then send what you like to Lidarr, slskd, or a playlist. Bring your own AI provider or local model. Lidarr is optional. Website: [digarr.app](https://digarr.app).

> [!NOTE]
> **v2.8.2 is out.** Playlist export to Jellyfin and Emby works again with their current versions. There are no database migrations; see the [upgrade notes](CHANGELOG.md#v282---2027-01-02) if you export playlists to Jellyfin. Coming from v2.7.x, read the [v2.8.0 upgrade notes](CHANGELOG.md#v280---2026-12-31) too: listing your Spotify playlists needs a reconnect. Coming from v2.6.x or older, read the [v2.7.0 upgrade notes](CHANGELOG.md#v270---2026-12-23). Coming from v2.5.x, read the [v2.6.0 upgrade notes](CHANGELOG.md#v260---2026-12-23) too: playlist targets on loopback or tailnet addresses need `DIGARR_MEDIA_SERVER_ALLOW_LOCAL=true`. From v2.4.x, read the [v2.5.0 upgrade notes](CHANGELOG.md#v250---2026-12-17) as well, from v2.3.x the [v2.4.0 upgrade notes](CHANGELOG.md#v240---2026-11-29), and from v1.19.0 follow the [v2.0.x upgrade procedure](docs/OPERATIONS.md#upgrading-from-v1190-to-v200) first.

![Dashboard](docs/screenshots/dashboard-dark.png)

[More screenshots](docs/SCREENSHOTS.md) | [Quick start](#quick-start) | [Configuration](#configuration) | [Documentation](#documentation)

## Works with the apps you already use

Digarr does one job: it finds music worth hearing and lets you decide what to keep. Your player, media server, and downloader stay as they are. If you want one app that also plays and downloads music, Digarr isn't that.

## What you can do

- **Find artists and albums.** Connect a listening source, scan, and review scored suggestions. Release Radar finds new releases; Library Gap-Fill finds missing albums. Use **Get missing albums** on an artist to review and approve missing studio albums together. Mood search (needs an AI provider) and artist search work without a listening history.
- **Review before adding.** Preview, approve, reject, or permanently block suggestions. Individual and bulk album approval monitor and search only the recommended album in Lidarr. Automatic album approval also uses only the recommended release; its monitoring setting applies to artist recommendations.
- **Keep discovery running.** Run or schedule a mode from one Discovery Modes page, review all schedules in Settings > Schedule, or generate playlists from your connected libraries and catalog searches for Spotify and supported media servers. Saved playlists refresh their bound remote playlists; [explicit recovery](docs/OPERATIONS.md#playlists-and-notifications) handles uncertain creation and changed destinations. Audition playlists use pending artists without approving them. You can also export M3U/XSPF files. Media-server exports use music already in that server's library.
- **Share an instance.** Each user has their own queue, connections, and preferences; admins assign targets to each user. Optional [approval policies](docs/AUTHENTICATION.md#approval-policies) let members request additions for admin review, with score-based trust and open-request limits. Local accounts and OIDC/SSO are supported, with 15 languages and light and dark themes.

AI suggestions and MusicBrainz matches can be wrong, so check the artist and release before approving. Playlist generation reports local results; it doesn't verify remote playback. Media-server exports require an exact artist/title match after case and whitespace normalization. Unmatched tracks are skipped, and omissions are reported in Job History. See [known limitations](docs/OPERATIONS.md#known-limitations).

### Connections at a glance

| Use | Services |
|-----|----------|
| Scan taste-profile sources | ListenBrainz, Last.fm, Spotify, Plex, Jellyfin, Emby, Subsonic, Music Assistant, Discogs |
| [Deezer feeds](docs/AUTHENTICATION.md#deezer-app-setup) | Flow, favorites, followed artists, and playlists (own app required) |
| Library sync | Lidarr, Plex, Jellyfin, Emby, Subsonic, Music Assistant |
| Approval and acquisition | Lidarr, slskd |
| Playlist export | Spotify, Navidrome, Jellyfin, Emby, Plex, Music Assistant |
| Search | Spotify, Deezer, MusicBrainz; Bandcamp and TIDAL (both experimental) |
| [Audio similarity](docs/OPERATIONS.md#audiomuse-ai-audio-similarity) | AudioMuse-AI (optional, experimental; v3.6.4+) |
| AI recommendations | Anthropic, OpenAI, Gemini, Ollama, OpenAI-compatible endpoints |
| Notifications | Webhooks, ntfy, Telegram, Apprise |

If MusicBrainz is busy, Digarr [slows down scans automatically](docs/OPERATIONS.md#musicbrainz-mirrors). No Compose changes are needed.

Navidrome/Subsonic library sync uses tagged MusicBrainz artist IDs and exact album evidence to resolve untagged names. See [matching and retry behavior](docs/OPERATIONS.md#navidrome-and-subsonic-matching).

A connection's capabilities differ by service. Last.fm needs an API key from a Last.fm Pro account; ListenBrainz is free. Release Radar requires ListenBrainz, Spotify, or Last.fm. Spotify Saved Albums and Followed Artists, Deezer Flow, and Subsonic Starred have focused discovery modes.

In **Settings > Connections**, on the ListenBrainz and Last.fm cards, you can opt in separately to ListenBrainz track loves, ListenBrainz playlists from manual generation, and Last.fm track loves. Scheduled playlist regenerations never send to ListenBrainz. Only exact-track approvals from previews or Audition send loves; rejects and artist-only approvals stay local. Last.fm requires an encrypted per-user connection. See [scrobbler setup and privacy](docs/AUTHENTICATION.md#scrobbler-write-back).

### Privacy and credentials

Your database runs on your server. Connected services still receive requests: hosted AI providers receive discovery prompts, metadata services receive lookups, and embedded previews contact their providers. A local AI model keeps AI requests local, but does not make all of Digarr offline.

Digarr encrypts saved service credentials. With the embedded database it [creates the key itself](docs/AUTHENTICATION.md#encryption-key); with PostgreSQL, set `DIGARR_ENCRYPTION_KEY` before saving credentials, or they are stored unencrypted. Keep a copy of the key apart from your backups; if you lose it, you have to [remove and enter those credentials again](docs/AUTHENTICATION.md#lost-encryption-key). Application exports preserve persistent state; a native consistent database backup is still required for exact schema rollback. Required automatic-backup failures stop migrations. See the [key rotation guide](docs/runbooks/encryption-key-rotation.md) before changing an existing key.

## Quick start

> **Installing v2.8.2 (the current `:latest`)?** Use the [v2.8.2 quick start](https://github.com/iuliandita/digarr/blob/v2.8.2/README.md#quick-start). Digarr creates its own encryption key only from v2.9.0 on, which is not released yet. With v2.8.2, the command below stores your service credentials unencrypted.

You need Docker. An AI provider or local model is optional; only mood search and AI suggestions need one. Digarr includes an embedded PostgreSQL database (PGlite), so this runs as one container. On Windows, run the command in a [WSL 2 shell](docs/guides/docker-desktop.md), not in PowerShell.

```sh
docker run -d --name digarr --restart unless-stopped -p 127.0.0.1:3000:3000 \
  -e ALLOWED_ORIGIN=http://127.0.0.1:3000 \
  -e DIGARR_ALLOW_INSECURE_COOKIES=true \
  -v digarr-data:/app/data -v digarr-backups:/app/backups \
  docker.io/iuliandita/digarr:latest
```

Only this computer can open Digarr with this command, because it publishes the port on `127.0.0.1`. To use it from your phone or another computer, [recreate the container with a different address](deploy/docker/README.md#open-digarr-from-other-devices). On first start, Digarr creates a key that encrypts your saved credentials and stores it in the `digarr-data` volume; [keep a copy of it](docs/AUTHENTICATION.md#encryption-key). The cookie override is needed for plain HTTP.

Open `http://127.0.0.1:3000` and complete setup. Use that address rather than `localhost`: it must match `ALLOWED_ORIGIN`, and Spotify does not accept `localhost`. Create the first account or sign in before the wizard. Passwords need 12 characters. The first account becomes admin; further local self-registration is closed by default. OIDC can still create accounts, so restrict access at your identity provider.

For unattended first boot, set both `DIGARR_INITIAL_USERNAME` and `DIGARR_INITIAL_PASSWORD` before starting. The configured admin must be created before HTTP opens; partial credentials or a password shorter than 12 characters stop startup. Leave both unset for manual registration. These settings never reset an existing account. Restrict access until you verify the intended admin. See [first-boot access](docs/AUTHENTICATION.md#users-and-targets).

Use `:latest` for the newest release, a minor tag like `:2.8` for patch updates, or a specific patch like `:2.8.2` to pin a release. Only the newest release receives security fixes. See [image channels](deploy/docker/README.md#image-channels). Images are Alpine-based by default; [choose an image variant](deploy/docker/README.md#choosing-an-image-variant) if you need the Debian/glibc one.

For Compose, backend selection, and updates, follow the [Docker guide](deploy/docker/README.md). Keep one app instance per database, verify its backend at `/health`, and [back up before upgrading](deploy/docker/README.md#back-up-and-update).

## Your first recommendations

1. Sign in, then pick the apps you run in the setup wizard (Lidarr, Plex, Jellyfin, Emby, Navidrome or another Subsonic server, slskd), or choose Just discover if you use none of them. Test each connection as you go. Configure an AI provider, or skip it and rely on the listening sources you connect later. With no AI and no listening history, run [Artist Relationships](docs/guides/discovery-recipes.md) with an artist you like. Requested settings, connections, and targets save together; a failed save leaves setup retryable.
2. Open Settings > Connections > Add connection, then search for a listening or library service. Saved connections appear under Your connections; add export targets under Targets when needed.
3. Run a scan from Dashboard or Discover.
4. Preview, approve, or reject suggestions. Adjust genre priorities in **Settings > Recommendations** if needed. Personal saves work for non-admins. Image-source keys and switches live under Settings > Connections > Artist images; server rows are read-only for non-admins. Use Release Radar or Library Gap-Fill for albums. The net-new album toggle defaults to off and persists when saved.

Open Discovery Modes > Run a mode > Presets and imports for CSV, M3U, XSPF, and connected-service imports. File and playlist imports process the listed artists into recommendations through separate subscription runs. Spotify's `Import Liked Songs` does the same for saved tracks. After Spotify is connected, Digarr lists the playlists on that account so you can import one without pasting a URL. Imports do not become inputs to a normal scan. Spotify playlist imports honor the saved artist cap across pages; see [limits and playlist access](docs/API.md#subscriptions) and [Spotify app setup](docs/AUTHENTICATION.md#spotify-app-setup).

A scan can complete with a failed source. Admins can check Job History for partial results; other users can refresh Discover. Services without similar-artist lookup still contribute their supported listening and library data. See the [pipeline guide](docs/ARCHITECTURE.md#pipeline) for the details.

## Configuration

<a id="connecting-plex-listeners"></a><a id="importing-slskd-downloads-into-lidarr"></a><a id="data-hygiene"></a>
Use Customize on the Dashboard to show or hide any card, drag or use the keyboard to reorder cards, and choose small, medium, or large sizes. Layouts follow your account across devices. Empty cards hide by default; enable Show empty cards to keep them visible. Reset to default restores Today's Pick, Your decisions, Listening, Genres, and Subscriptions. Genres, Subscriptions, Discover's pending and decision views, and Settings > Connections have a Show on dashboard switch for their card.

Use Settings for connections, scoring, schedules, preferences, and language. If something does not connect, [Settings > Check my setup](docs/OPERATIONS.md#check-my-setup) finds the cause and tells you the fix. For scripts, create a named, revocable credential in Settings > Account > API tokens with read, write, or admin scope and an optional expiry; [personal token setup](docs/AUTHENTICATION.md#personal-api-tokens) explains the one-time reveal and permissions. [Authentication](docs/AUTHENTICATION.md) covers origins, cookies, SSO, and proxies. [Operations](docs/OPERATIONS.md) covers Plex listeners, slskd imports, Data Hygiene, playlists, notifications, and local AI.

### Service apps

Connections lists saved services, including incomplete setups. Add connection opens a searchable picker grouped by listening history, streaming accounts, media servers, and collections. Missing admin services are also available there. Disconnecting a service returns it to the picker. The admin-only Show experimental integrations switch at the bottom reveals AudioMuse-AI, TIDAL and Bandcamp in settings, search-source choices, and discovery-mode choices. New setups default to off; completed older setups retain their previously enabled Bandcamp search. Hiding a service does not disable stored connections or scheduled jobs.

<a id="connecting-spotify"></a>**Spotify** needs your own OAuth app, a Premium app owner, and up to five allowlisted Development Mode users. Search needs a connected account. Local HTTP uses `127.0.0.1`, with the same `ALLOWED_ORIGIN` and browser address. Follow [Spotify setup](docs/AUTHENTICATION.md#spotify-app-setup) before changing the quick-start origin.

<a id="connecting-tidal"></a>**TIDAL is experimental:** authorization, refresh, and favorite-artist retrieval have not been tested with a live account. Catalog search needs admin-registered credentials; each user connects their own account for Favorite Artists. Follow [TIDAL setup](docs/AUTHENTICATION.md#tidal-app-setup). <a id="tidal-feedback"></a>The [feedback checklist](docs/AUTHENTICATION.md#tidal-feedback) explains what to report safely.

## Backup and restore

Application JSON exports preserve persistent application state and reject unsafe partial restores before writes. Required automatic-backup failures stop migrations. Retain the matching encryption key separately, and use a native consistent database backup for exact schema rollback. Read [backup boundaries and recovery](docs/guides/switching-backends.md#backup-boundaries-and-recovery) before upgrading or restoring, including the explicit native-backup procedure for older schemas. [Operations](docs/OPERATIONS.md#backup--restore) covers application exports and version-specific upgrade notes.

Selecting a backup in Settings > Administration opens a replacement confirmation before any upload. An encryption-key mismatch requires a separate **Restore Anyway** confirmation; retain the original key whenever possible.

## Deployment

| Method | Path | Notes |
|--------|------|-------|
| Docker Compose | [`deploy/docker/`](deploy/docker/) | Recommended. Choose single-container PGlite or the bundled PostgreSQL stack, and add [your music apps or HTTPS](deploy/docker/README.md#add-your-music-apps-or-https). Also on [Docker Hub](https://hub.docker.com/r/iuliandita/digarr). |
| Helm chart | [`deploy/helm/digarr/`](deploy/helm/digarr/) | Kubernetes. Embedded PGlite, bundled PostgreSQL, or your own database. Keep one app replica. |
| Raw k8s manifests | [`deploy/k8s/`](deploy/k8s/) | Reference manifests for advanced setups. |
| Unraid | [`docs/guides/unraid.md`](docs/guides/unraid.md) | In the Community Applications store (search "Digarr"); bundled template ([`deploy/unraid/digarr.xml`](deploy/unraid/digarr.xml)) as manual fallback. Embedded PGlite by default; external PostgreSQL optional. |
| Home Assistant | [`deploy/home-assistant/`](deploy/home-assistant/DOCS.md) | Experimental. App (add-on) for Home Assistant OS with the database included. Can offer Digarr's tools to your voice assistant. |
| Synology NAS | [`docs/guides/synology.md`](docs/guides/synology.md) | DSM 7.1+ (Docker/Container Manager). SSH or GUI. |
| Docker Desktop | [`docs/guides/docker-desktop.md`](docs/guides/docker-desktop.md) | macOS and Windows (WSL 2; PowerShell for the bundled PostgreSQL stack only). |

Any PostgreSQL you supply yourself must be version 15 or newer: migrations create `NULLS NOT DISTINCT` unique indexes. The bundled stacks use PostgreSQL 17.

Check [image signatures and SBOM coverage](deploy/docker/README.md#verifying-image-signatures) before running a release.

## Documentation

- [Configuration and operations](docs/OPERATIONS.md)
- [Authentication, SSO, and user management](docs/AUTHENTICATION.md)
- [API reference](docs/API.md) (also browsable at `/api/v1/docs` on your instance), [architecture](docs/ARCHITECTURE.md), and [name normalization](docs/NORMALIZATION.md)
- [Connect an MCP client](docs/MCP.md) for recommendations, approvals, and scans
- [Recommendation quality evaluation](docs/RECOMMENDATION-QUALITY.md)
- [Home Assistant and dashboards](docs/guides/home-assistant-and-dashboards.md) for sensors, phone approvals, Homepage and Glance
- [Discovery recipes](docs/guides/discovery-recipes.md) for discovery-only and existing-library setups, seasonal and decade tags, and familiar versus adventurous tuning
- [Switching database backends](docs/guides/switching-backends.md) and [encryption-key rotation](docs/runbooks/encryption-key-rotation.md)
- [Changelog](CHANGELOG.md), [roadmap](docs/ROADMAP.md), and [screenshots](docs/SCREENSHOTS.md)
- [Other self-hosted music projects](docs/COMPARISON.md)

## Contributing

Bug reports, translations, documentation fixes, and code contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for development setup and checks. Report security problems through the [private reporting process](SECURITY.md).

Most code and tests are AI-generated, with a human setting direction and reviewing changes.

## License

MIT. See [LICENSE](LICENSE).

Made by [Iulian Dita](https://iuliandita.com). [Other projects](https://iuliandita.com/projects/).

## Star History

<a href="https://www.star-history.com/?repos=iuliandita%2Fdigarr&type=timeline&logscale=&legend=top-left">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/image?repos=iuliandita/digarr&type=timeline&theme=dark&legend=top-left" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/image?repos=iuliandita/digarr&type=timeline&legend=top-left" />
   <img alt="Star History Chart" src="https://api.star-history.com/image?repos=iuliandita/digarr&type=timeline&legend=top-left" />
 </picture>
</a>
