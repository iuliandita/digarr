# Roadmap

> Updated: 2027-01-01 | Current: v2.8.1
>
> Priorities change with feedback. This is current intent, not a promise.

## Current release

v2.8.1 makes **scans with ListenBrainz** faster by skipping MusicBrainz lookups they do not need, sends the web app compressed, explains Last.fm's new Pro requirement, and repairs TIDAL search. There are no database migrations; see the [upgrade notes](../CHANGELOG.md#v281---2027-01-01). Coming from v2.7.x, read the [v2.8.0 upgrade notes](../CHANGELOG.md#v280---2026-12-31) too. Coming from v2.6.x or older, apply the [v2.7.0 upgrade notes](../CHANGELOG.md#v270---2026-12-23) too. Coming from v2.5.x, apply the [v2.6.0 upgrade notes](../CHANGELOG.md#v260---2026-12-23) too, from v2.4.x the [v2.5.0 upgrade notes](../CHANGELOG.md#v250---2026-12-17), from v2.3.x the [v2.4.0 upgrade notes](../CHANGELOG.md#v240---2026-11-29), and from v2.2.x the [v2.3.0 upgrade notes](../CHANGELOG.md#v230---2026-11-14). From v1.19.0, follow the [upgrade procedure](OPERATIONS.md#upgrading-from-v1190-to-v200) first. Changes on `develop` that are not released yet are listed in the [CHANGELOG](../CHANGELOG.md#unreleased) and ship in the `:nightly` image.

Known gaps and integration limitations are tracked in [OPERATIONS.md](OPERATIONS.md#known-limitations).

## Current focus

Do one job well: find music worth hearing, let you review it, and pass it on to the apps you already use. Security and reliability remain release requirements.

1. **Good discovery without Last.fm.** Last.fm now only accepts API keys from Last.fm Pro accounts. Find similar artists without a paid key, and keep working when ListenBrainz is down.
2. **Koito as a listening source.** Build your taste profile from a scrobbler you host yourself.
3. **Measure recommendation quality.** Collect human ratings of real suggestions before changing how they are ranked.
4. **One more place to send approvals.** Try a single request target beyond Lidarr and slskd, for people who no longer run Lidarr.

Ranking changes are compared against the [recommendation-quality baseline](RECOMMENDATION-QUALITY.md); more tracks do not prove better recommendations.

## Not planned

These keep coming up. They are out of scope unless something fundamental changes.

- A built-in music player. Digarr is the discovery layer in front of your player and media server; previews cover auditioning.
- Its own downloader, tagger or audio analyzer. Acquisition stays with other apps such as Lidarr and slskd, and audio similarity comes from optional external services such as AudioMuse-AI.
- Download targets such as Prowlarr, yt-dlp, Qobuz or TIDAL downloaders. Digarr asks another app to get the music.
- Apple Music or Qobuz as sources: no usable official API access for this project.
- Spotify browser-cookie authentication as a way around Spotify's app limits.
- Sending rejects or blocks to scrobblers as dislikes. They stay local.
