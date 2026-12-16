import { eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { APPLE_PREVIEW_HOST } from '@/core/clients/apple-preview'
import { createDeezerClient, type DeezerPreviewLookup } from '@/core/clients/deezer'
import { createItunesClient } from '@/core/clients/itunes'
import { createMusicBrainzClient } from '@/core/clients/musicbrainz'
import { createWikidataClient } from '@/core/clients/wikidata'
import { normalizeExactName } from '@/core/text/exact-name'
import { isValidMbid, parseDeezerArtistId } from '@/core/validation'
import type { TopTrack, TopTracksCache } from '@/db/schema'
import { artists } from '@/db/schema'
import type { AppDependencies } from '@/server'
import { parsePositiveIntParam } from '@/server/helpers/parse-int-clamp'
import { rateLimiter } from '@/server/middleware/rate-limit'
import { applePreviewQuerySchema, deezerPreviewQuerySchema } from '@/server/schemas/preview'
import { zQuery } from '@/server/schemas/validator'

const ENRICHMENT_TTL_MS = 30 * 24 * 60 * 60 * 1000
const ENRICHMENT_NEG_TTL_MS = 24 * 60 * 60 * 1000
const MAX_PREVIEW_REDIRECTS = 3
const DEEZER_PREVIEW_URL = /^https:\/\/cdn[st]-?preview[a-z0-9-]*\.dzcdn\.net\//
const isPreviewUrl = (url: string) =>
  DEEZER_PREVIEW_URL.test(url) || url.startsWith(APPLE_PREVIEW_HOST)

export function artistRoutes(deps: AppDependencies) {
  const router = new Hono()
  const deezer = createDeezerClient()
  const mb = createMusicBrainzClient()
  const wikidata = createWikidataClient()
  const itunes = createItunesClient()

  async function findDeezerArtistId(name: string) {
    const normalized = normalizeExactName(name)
    const results = await deezer.searchArtists(name, 25)
    const exact = results.filter((result) => normalizeExactName(result.name) === normalized)
    return exact.length === 1 ? exact[0]?.id : undefined
  }

  router.get('/api/v1/artists/:id', async (c) => {
    const id = parsePositiveIntParam(c.req.param('id'))
    if (id == null) return c.json({ error: 'Invalid artist ID' }, 400)
    const artist = await deps.getArtistById(id)
    if (!artist) {
      return c.json({ error: 'Artist not found' }, 404)
    }
    return c.json(artist)
  })

  router.get('/api/v1/artists/:id/top-tracks', async (c) => {
    const id = parsePositiveIntParam(c.req.param('id'))
    if (id == null) return c.json({ error: 'Invalid artist ID' }, 400)
    const artist = await deps.getArtistById(id)
    if (!artist) {
      return c.json({ error: 'Artist not found' }, 404)
    }

    const deezerUrl = (artist.streamingUrls as Record<string, string> | null)?.deezer
    const linkedId = parseDeezerArtistId(deezerUrl)
    let tracks: TopTrack[] = []
    try {
      const deezerId = linkedId ? Number(linkedId) : await findDeezerArtistId(artist.name)
      if (deezerId) tracks = await deezer.getArtistTopTracks(deezerId, 5)
    } catch {
      // Deezer failed; fall through to cached names / MusicBrainz.
    }

    // Fallback: use cached track names if Deezer fails but we have prior data
    if (tracks.length === 0) {
      const cached = artist.topTracks as TopTracksCache | null
      if (cached?.tracks?.length) {
        // Strip expired preview URLs from cached data
        tracks = cached.tracks.map((t) => ({ name: t.name, durationMs: t.durationMs }))
      }
    }

    // Fallback: MusicBrainz recordings (titles only, no preview)
    if (tracks.length === 0) {
      try {
        const recordings = await mb.getRecordings(artist.mbid, 5, c.req.raw.signal)
        tracks = recordings.map((r) => ({ name: r.title }))
      } catch {
        // MB fallback failed, return empty
      }
    }

    // Cache track names/durations (preview URLs are not cached - fetched fresh each time)
    const toCache = tracks.map((t) => ({ name: t.name, durationMs: t.durationMs }))
    const topTracksCache: TopTracksCache = { tracks: toCache, cachedAt: new Date().toISOString() }
    await deps.db.update(artists).set({ topTracks: topTracksCache }).where(eq(artists.id, id))

    return c.json({ tracks }, 200, { 'Cache-Control': 'no-store' })
  })

  router.get(
    '/api/v1/preview/deezer',
    rateLimiter({ windowMs: 60_000, max: 30, keyPrefix: 'preview-deezer' }),
    zQuery(deezerPreviewQuerySchema),
    async (c) => {
      const { name, id: linkedId } = c.req.valid('query')
      c.header('Cache-Control', 'no-store')
      try {
        const id = linkedId ? Number(linkedId) : await findDeezerArtistId(name)
        if (!id) return c.json<DeezerPreviewLookup>({ track: null, reason: 'no-match' })
        const tracks = await deezer.getArtistTopTracks(id, 5)
        const track = tracks.find(
          ({ previewUrl }) => previewUrl && DEEZER_PREVIEW_URL.test(previewUrl),
        )
        if (!track?.previewUrl)
          return c.json<DeezerPreviewLookup>({ track: null, reason: 'no-audio' })
        return c.json<DeezerPreviewLookup>({
          track: { name: track.name, previewUrl: track.previewUrl },
        })
      } catch {
        return c.json<DeezerPreviewLookup>({ track: null, reason: 'lookup-failed' })
      }
    },
  )

  // Apple songs for the play button and the inline Apple Music player. The
  // lookup runs here, so the browser never contacts Apple for it; only the
  // fields the client needs are returned, never Apple's response itself.
  router.get(
    '/api/v1/preview/apple',
    rateLimiter({ windowMs: 60_000, max: 30, keyPrefix: 'preview-apple' }),
    zQuery(applePreviewQuerySchema),
    async (c) => {
      const { name, id } = c.req.valid('query')
      return c.json(await itunes.lookupSongs({ artistName: name, artistId: id }))
    },
  )

  // Proxy Deezer and Apple preview audio: the CSP allows media from this origin only
  router.get(
    '/api/v1/preview/audio',
    rateLimiter({ windowMs: 60_000, max: 30, keyPrefix: 'preview' }),
    async (c) => {
      const url = c.req.query('url')
      if (!url || !isPreviewUrl(url)) {
        return c.json({ error: 'Invalid preview URL' }, 400)
      }
      try {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), 10_000)
        let res: Response
        let appleClip = url.startsWith(APPLE_PREVIEW_HOST)
        try {
          let target = url
          let hops = 0
          for (;;) {
            res = await fetch(target, { signal: controller.signal, redirect: 'manual' })
            if (res.status < 300 || res.status >= 400) break
            const location = res.headers.get('Location')
            const next = location ? new URL(location, target).href : null
            if (!next || !isPreviewUrl(next) || ++hops > MAX_PREVIEW_REDIRECTS) {
              return c.json({ error: 'Preview not available' }, 502)
            }
            appleClip ||= next.startsWith(APPLE_PREVIEW_HOST)
            target = next
          }
        } finally {
          clearTimeout(timer)
        }
        const contentType = res.headers.get('Content-Type') ?? ''
        if (!res.ok || !contentType.startsWith('audio/')) {
          return c.json(
            { error: 'Preview not available', upstreamStatus: res.status, contentType },
            502,
          )
        }
        const MAX_PREVIEW_BYTES = 2 * 1024 * 1024
        const cl = res.headers.get('Content-Length')
        if (cl && Number(cl) > MAX_PREVIEW_BYTES) {
          return c.json({ error: 'Preview too large' }, 502)
        }
        const audioBuffer = await res.arrayBuffer()
        if (audioBuffer.byteLength > MAX_PREVIEW_BYTES) {
          return c.json({ error: 'Preview too large' }, 502)
        }
        return new Response(audioBuffer, {
          headers: {
            'Content-Type': contentType,
            'Content-Length': String(audioBuffer.byteLength),
            'Cache-Control': appleClip ? 'no-store' : 'public, max-age=300',
          },
        })
      } catch {
        return c.json({ error: 'Preview fetch failed' }, 502)
      }
    },
  )

  router.get('/api/v1/artists/:id/enrichment', async (c) => {
    const id = parsePositiveIntParam(c.req.param('id'))
    if (id == null) return c.json({ error: 'Invalid artist ID' }, 400)
    const localeRaw = c.req.query('locale') ?? 'en'
    const locale = /^[a-zA-Z-]{2,10}$/.test(localeRaw) ? localeRaw : 'en'

    const row = await deps.db.query.artists.findFirst({ where: eq(artists.id, id) })
    if (!row) return c.json({ error: 'Artist not found' }, 404)

    const emptyPayload = { description: null, externalLinks: {}, wikidataId: null }

    const settings = await deps.getSettings()
    if (!settings?.wikidataEnabled) return c.json(emptyPayload)

    const now = Date.now()
    const failedAt = row.wikidataFailedAt?.getTime() ?? 0
    if (failedAt && now - failedAt < ENRICHMENT_NEG_TTL_MS) {
      return c.json(emptyPayload)
    }

    const fetchedAt = row.wikidataFetchedAt?.getTime() ?? 0
    const cached = row.description as Record<string, string> | null
    if (fetchedAt && now - fetchedAt < ENRICHMENT_TTL_MS && cached?.[locale]) {
      return c.json({
        description: cached[locale],
        externalLinks: row.externalLinks ?? {},
        wikidataId: row.wikidataId,
      })
    }

    let result: Awaited<ReturnType<typeof wikidata.getArtistEnrichment>>
    try {
      result = await wikidata.getArtistEnrichment(row.mbid, locale)
    } catch {
      // Outage or bad response: skip the negative cache so the next view retries.
      return c.json(emptyPayload)
    }
    if (!result.wikidataId && !result.description) {
      await deps.db.update(artists).set({ wikidataFailedAt: new Date() }).where(eq(artists.id, id))
      return c.json(emptyPayload)
    }

    const mergedDescription: Record<string, string> = {
      ...(cached ?? {}),
      ...(result.description ? { [locale]: result.description } : {}),
    }
    await deps.db
      .update(artists)
      .set({
        description: mergedDescription,
        externalLinks: {
          ...((row.externalLinks as Record<string, string> | null) ?? {}),
          ...result.externalLinks,
        },
        wikidataId: result.wikidataId,
        wikidataFetchedAt: new Date(),
        wikidataFailedAt: null,
      })
      .where(eq(artists.id, id))

    return c.json({
      description: result.description,
      externalLinks: result.externalLinks,
      wikidataId: result.wikidataId,
    })
  })

  router.get('/api/v1/albums/:mbid', async (c) => {
    const mbid = c.req.param('mbid')
    if (!isValidMbid(mbid)) {
      return c.json({ error: 'Invalid MBID format' }, 400)
    }
    const releaseGroups = await mb.getReleaseGroups(mbid, undefined, { signal: c.req.raw.signal })
    return c.json(releaseGroups)
  })

  return router
}
