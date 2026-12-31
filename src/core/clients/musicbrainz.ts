import { debuglog } from 'node:util'
import PQueue from 'p-queue'
import { z } from 'zod'
import { envConfig } from '@/config/env'
import { sleep } from '@/core/sleep'
import { errMsg } from '@/core/validation'
import { VERSION } from '@/version'
import {
  getMusicBrainzCacheStore,
  type MusicBrainzCacheEntry,
  type MusicBrainzCacheHit,
  type MusicBrainzCacheKind,
  type MusicBrainzCacheStore,
} from './musicbrainz-cache'
import { isSpecialPurposeArtist } from './musicbrainz-special-purpose'
import {
  CATALOG_REFRESH_PRIORITY,
  type CatalogRequestPriority,
  type ReleaseGroupCache,
  releaseGroupCache,
} from './release-group-cache'

const BASE_URL = envConfig.musicbrainzUrl
const USER_AGENT = `Digarr/${VERSION} (https://github.com/iuliandita/digarr)`

export class MusicBrainzHttpError extends Error {
  constructor(
    public status: number,
    path: string,
  ) {
    super(`MusicBrainz HTTP ${status} for ${path}`)
    this.name = 'MusicBrainzHttpError'
  }
}

export type MBArtist = {
  id: string
  name: string
  aliases?: Array<{ name: string }>
  disambiguation?: string
  'life-span'?: {
    begin?: string
    end?: string
    ended?: boolean
  }
  tags?: Array<{ name: string; count: number }>
  relations?: MBRelation[]
}

/** Extract year from MB date string ("1985", "1985-03", "1985-03-15") */
export function parseYear(dateStr?: string): number | undefined {
  if (!dateStr) return undefined
  const year = Number.parseInt(dateStr.substring(0, 4), 10)
  return Number.isNaN(year) ? undefined : year
}

export type MBRelation = {
  type: string
  direction?: 'forward' | 'backward'
  url?: { resource: string }
  // Present on artist-artist relations (inc=artist-rels): the related artist.
  artist?: { id: string; name: string; disambiguation?: string }
}

export type MBSearchResult = {
  artists: Array<{
    id: string
    name: string
    'sort-name'?: string
    aliases?: Array<{
      name?: string
      'sort-name'?: string
      locale?: string | null
      type?: string | null
      primary?: boolean | null
    }>
    disambiguation?: string
    tags?: Array<{ name: string; count: number }>
    score: number
  }>
}

export type MBReleaseGroup = {
  id: string
  title: string
  type: string
  secondaryTypes?: string[]
  firstReleaseDate?: string
  aliases?: string[]
}

function releaseGroupAliasNames(aliases: unknown): string[] {
  if (!Array.isArray(aliases)) return []
  const names = new Set<string>()
  for (const alias of aliases) {
    if (!alias || typeof alias !== 'object') continue
    for (const name of [alias.name, alias['sort-name']]) {
      if (typeof name === 'string' && name.trim() !== '') names.add(name)
    }
  }
  return [...names]
}

export type MBRecording = {
  id: string
  title: string
  isrcs?: string[]
}

export type RecordingArtistCredit = {
  recordingMbid: string
  artistMbid: string
  artistName: string
  title?: string
}

type MBRecordingLookup = {
  id: string
  title: string
  'artist-credit'?: Array<{
    artist: { id: string; name: string }
  }>
}

export type StreamingUrls = {
  spotify?: string
  youtube?: string
  appleMusic?: string
  deezer?: string
  tidal?: string
  soundcloud?: string
  bandcamp?: string
}

const STREAMING_PATTERNS: Array<[RegExp, keyof StreamingUrls]> = [
  [/spotify\.com/i, 'spotify'],
  [/music\.youtube\.com/i, 'youtube'],
  [/youtube\.com/i, 'youtube'],
  [/music\.apple\.com/i, 'appleMusic'],
  [/deezer\.com/i, 'deezer'],
  [/tidal\.com/i, 'tidal'],
  [/soundcloud\.com/i, 'soundcloud'],
  [/bandcamp\.com/i, 'bandcamp'],
]

// MusicBrainz names the paid-streaming relationship 'streaming' (Apple Music,
// Tidal); 'streaming music' is its former name.
const STREAMING_TYPES = new Set(['streaming', 'streaming music', 'free streaming'])

// iTunes Store artist pages carry the same artist ID as Apple Music, and many
// artists have only this older 'purchase for download' link.
const ITUNES_ARTIST_PATTERN =
  /^https?:\/\/itunes\.apple\.com\/(?:[a-z]{2}\/)?artist\/(?:[^/]+\/)?id(\d+)/i

const TRANSIENT_STATUSES = new Set([429, 500, 502, 503, 504])
const MAX_RETRIES = 3
const BASE_BACKOFF_MS = 1000
const MAX_RETRY_AFTER_MS = 30_000
const MAX_GLOBAL_RESET_MS = 10_000
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

export function isTransientMusicBrainzError(error: unknown): boolean {
  if (error instanceof MusicBrainzHttpError) return TRANSIENT_STATUSES.has(error.status)
  return isNetworkError(error)
}

function isNetworkError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === 'AbortError' ||
      error instanceof TypeError ||
      /fetch failed|network|ECONN|ENOTFOUND|ETIMEDOUT|ECONNRESET/i.test(error.message))
  )
}

const releaseGroupSearchSchema = z.object({
  count: z.number().int().nonnegative().optional(),
  'release-groups': z.array(
    z.object({
      title: z.string(),
      'artist-credit': z
        .array(
          z.object({
            name: z.string().optional(),
            artist: z.object({ id: z.string(), name: z.string() }),
          }),
        )
        .default([]),
    }),
  ),
})

// A merged MBID 301s to the surviving one; follow it only under the configured base.
function sameServiceRedirectPath(res: Response, path: string): string | null {
  if (!REDIRECT_STATUSES.has(res.status)) return null
  const location = res.headers.get('location')
  if (!location) return null
  let target: URL
  try {
    target = new URL(location, `${BASE_URL}${path}`)
  } catch {
    return null
  }
  return target.href.startsWith(`${BASE_URL}/`) ? target.href.slice(BASE_URL.length) : null
}

function parseRetryAfterMs(header: string | null): number | null {
  if (!header) return null
  const seconds = Number(header)
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS)
  }
  // HTTP-date form
  const when = Date.parse(header)
  if (Number.isFinite(when)) {
    return Math.min(Math.max(when - Date.now(), 0), MAX_RETRY_AFTER_MS)
  }
  return null
}

function globalResetDelayMs(headers: Headers): number {
  const reset = headers.get('x-ratelimit-reset')
  if (!reset || !/^\d+$/.test(reset)) return 0
  const delay = Number(reset) * 1000 - Date.now()
  return Math.min(Math.max(0, delay), MAX_GLOBAL_RESET_MS)
}

// Single shared rate gate. MusicBrainz enforces ~1 req/s per consumer; every
// subsystem (pipeline, library sync, discovery modes, routes) funnels through
// this one queue so concurrent runs can't sum past the ceiling and trigger 503s.
// The window slides (strict), so two calls never start less than one interval
// apart. With a fixed window, a call that started late in its window (after a
// slow response) could be followed as soon as the next window opened.
const sharedQueue = new PQueue({
  concurrency: 1,
  interval: envConfig.musicbrainzIntervalMs,
  intervalCap: 1,
  strict: envConfig.musicbrainzIntervalMs > 0,
})

const GLOBAL_WINDOW_MS = 30_000
const MAX_EXTRA_INTERVAL_MS = 4000
let lastGlobalLimit = -Infinity
let extraIntervalMs = 0

export function isMusicBrainzThrottled(): boolean {
  return extraIntervalMs > 0 && Date.now() - lastGlobalLimit < GLOBAL_WINDOW_MS
}

function paceQueue(startedAt: number, response?: Response) {
  if (!isMusicBrainzThrottled()) extraIntervalMs = 0
  if (response?.status === 503 && response.headers.get('x-ratelimit-zone') === 'global') {
    if (Date.now() - lastGlobalLimit < GLOBAL_WINDOW_MS) {
      extraIntervalMs = Math.min(MAX_EXTRA_INTERVAL_MS, extraIntervalMs + 1000)
    }
    lastGlobalLimit = Date.now()
  } else if (response?.ok) {
    extraIntervalMs = Math.max(0, extraIntervalMs - 500)
  }
  if (!extraIntervalMs) return

  // Pause before p-queue picks the next task so priority changes still take effect.
  const remaining = startedAt + envConfig.musicbrainzIntervalMs + extraIntervalMs - Date.now()
  if (remaining > 0) {
    sharedQueue.pause()
    setTimeout(() => sharedQueue.start(), Math.min(remaining, 2_147_483_647))
  }
}

const debug = debuglog('musicbrainz')
let pending = 0
let recovered = 0
let failed = 0
let globalResponses = 0
let summaryTimer: ReturnType<typeof setTimeout> | undefined

function scheduleSummary() {
  if (summaryTimer) return
  summaryTimer = setTimeout(() => {
    console.info(
      `[musicbrainz] Global throttling: ${globalResponses} HTTP 503 responses, ${recovered} recovered, ${failed} failed, ${pending} pending`,
    )
    recovered = 0
    failed = 0
    globalResponses = 0
    summaryTimer = undefined
  }, GLOBAL_WINDOW_MS)
  summaryTimer.unref()
}

const DEFAULT_RELEASE_TYPES = ['album', 'ep', 'single'] as const

// p-queue runs higher numbers first, with badge refreshes between interactive and background work.
export type MusicBrainzPriority = 'interactive' | 'background'
const QUEUE_PRIORITY = { ...CATALOG_REFRESH_PRIORITY, interactive: 2 }
let nextCatalogRequestId = 0

export function createMusicBrainzClient(
  options: {
    releaseGroupCache?: ReleaseGroupCache
    cacheStore?: MusicBrainzCacheStore
    priority?: MusicBrainzPriority
  } = {},
) {
  const cache = options.releaseGroupCache ?? releaseGroupCache
  const queue = sharedQueue
  const priority = QUEUE_PRIORITY[options.priority ?? 'interactive']
  // Resolved per call: module-level clients are built before startup installs the DB store.
  const store = () => options.cacheStore ?? getMusicBrainzCacheStore()

  // The persistent cache is an optimisation; a DB hiccup must not fail a lookup.
  async function readCache(key: string): Promise<MusicBrainzCacheHit | null> {
    try {
      return await store().get(key)
    } catch (err) {
      console.warn(`[musicbrainz] cache read failed for ${key}: ${errMsg(err)}`)
      return null
    }
  }

  async function writeCache(
    key: string,
    kind: MusicBrainzCacheKind,
    entry: MusicBrainzCacheEntry,
  ): Promise<void> {
    try {
      await store().set(key, kind, entry)
    } catch (err) {
      console.warn(`[musicbrainz] cache write failed for ${key}: ${errMsg(err)}`)
    }
  }

  async function cachedRequest<T>(
    kind: MusicBrainzCacheKind,
    path: string,
    {
      bypassCache = false,
      signal,
      shouldCache = () => true,
    }: {
      bypassCache?: boolean
      signal?: AbortSignal
      shouldCache?: (body: T) => boolean
    } = {},
  ): Promise<T> {
    signal?.throwIfAborted()
    const hit = bypassCache ? null : await readCache(path)
    signal?.throwIfAborted()
    if (hit?.status === 404) throw new MusicBrainzHttpError(404, path)
    if (hit) return hit.body as T
    try {
      const body = await request<T>(path, signal)
      if (shouldCache(body)) await writeCache(path, kind, { status: 200, body })
      return body
    } catch (err) {
      if (err instanceof MusicBrainzHttpError && err.status === 404) {
        await writeCache(path, kind, { status: 404, body: null })
      }
      throw err
    }
  }

  async function fetchOnce(path: string, signal?: AbortSignal): Promise<Response> {
    const startedAt = Date.now()
    let response: Response | undefined
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 10_000)
    try {
      response = await fetch(`${BASE_URL}${path}`, {
        headers: { 'User-Agent': USER_AGENT },
        signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
        // request() follows only redirects that stay on the configured service.
        redirect: 'manual',
      })
      return response
    } finally {
      clearTimeout(timer)
      paceQueue(startedAt, response)
    }
  }

  async function queueFetch(
    path: string,
    signal: AbortSignal | undefined,
    requestPriority: number | CatalogRequestPriority,
  ): Promise<Response> {
    if (typeof requestPriority === 'number') {
      return queue.add(() => fetchOnce(path, signal), { priority: requestPriority, signal })
    }
    const id = `catalog-${++nextCatalogRequestId}`
    requestPriority.onChange = (value) => {
      if (!signal?.aborted) queue.setPriority(id, value)
    }
    try {
      return await queue.add(
        () => {
          requestPriority.onChange = undefined
          return fetchOnce(path, signal)
        },
        { id, priority: requestPriority.value, signal },
      )
    } finally {
      requestPriority.onChange = undefined
    }
  }

  // Only the network round-trip is queued; the backoff sleep happens between
  // attempts OUTSIDE the rate-limited slot, and each attempt re-enqueues. This
  // stops one retrying request (e.g. during a 503 storm) from holding the single
  // concurrency slot and stalling all other MB traffic for its whole backoff.
  async function request<T>(
    path: string,
    signal?: AbortSignal,
    requestPriority: number | CatalogRequestPriority = priority,
  ): Promise<T> {
    let limited = false
    try {
      const result = await requestWithRetries<T>(path, signal, requestPriority, () => {
        if (!limited) pending++
        limited = true
        if (++globalResponses === 1) {
          console.warn(
            '[musicbrainz] HTTP 503 (x-ratelimit-zone=global). MusicBrainz is limiting requests. Repeated limits slow the shared queue.',
          )
        }
        scheduleSummary()
      })
      if (limited) recovered++
      return result
    } catch (error) {
      if (limited && !signal?.aborted) {
        failed++
        debug(`Lookup failed for ${path}: ${errMsg(error)}`)
      }
      throw error
    } finally {
      if (limited) {
        pending--
        scheduleSummary()
      }
    }
  }

  async function requestWithRetries<T>(
    path: string,
    signal: AbortSignal | undefined,
    requestPriority: number | CatalogRequestPriority,
    onGlobalLimit: () => void,
  ): Promise<T> {
    let lastErr: unknown
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
      signal?.throwIfAborted()
      try {
        const res = await queueFetch(path, signal, requestPriority)
        signal?.throwIfAborted()

        if (res.ok) {
          return (await res.json()) as T
        }

        // The next hop takes its own queue slot and counts as an attempt, so a
        // redirect loop ends like any other failure.
        const redirectPath = sameServiceRedirectPath(res, path)
        if (redirectPath !== null && attempt < MAX_RETRIES) {
          await res.body?.cancel()
          path = redirectPath
          continue
        }

        // Non-retryable HTTP status: surface immediately.
        if (!TRANSIENT_STATUSES.has(res.status)) {
          throw new MusicBrainzHttpError(res.status, path)
        }

        const zone = res.headers.get('x-ratelimit-zone')
        const globalLimit = res.status === 503 && zone === 'global'
        if (globalLimit) onGlobalLimit()
        // Honor Retry-After without shortening exponential backoff.
        if (attempt === MAX_RETRIES) {
          throw new MusicBrainzHttpError(res.status, path)
        }
        const retryAfter = parseRetryAfterMs(res.headers.get('retry-after'))
        const backoff = Math.max(
          retryAfter ?? 0,
          globalLimit ? globalResetDelayMs(res.headers) : 0,
          BASE_BACKOFF_MS * 2 ** attempt + Math.random() * 250,
        )
        const zoneLabel = zone ? `, x-ratelimit-zone=${zone}` : ''
        const log = globalLimit ? debug : console.warn
        log(
          `[musicbrainz] HTTP ${res.status} for ${path} (attempt ${attempt + 1}/${MAX_RETRIES + 1}${zoneLabel}); retrying in ${Math.round(backoff)}ms`,
        )
        await sleep(backoff)
        lastErr = new Error(`MusicBrainz HTTP ${res.status} for ${path}`)
      } catch (err) {
        signal?.throwIfAborted()
        // Network/timeout errors are retryable. The final attempt rethrows.
        if (!isNetworkError(err) || attempt === MAX_RETRIES) {
          throw err
        }
        const backoff = BASE_BACKOFF_MS * 2 ** attempt + Math.random() * 250
        console.warn(
          `[musicbrainz] ${errMsg(err)} for ${path} (attempt ${attempt + 1}/${MAX_RETRIES + 1}); retrying in ${Math.round(backoff)}ms`,
        )
        await sleep(backoff)
        lastErr = err
      }
    }
    // Unreachable under normal flow - loop either returns or throws above.
    throw lastErr instanceof Error ? lastErr : new Error(`MusicBrainz request failed for ${path}`)
  }

  function lookupArtist(mbid: string): Promise<MBArtist> {
    const params = new URLSearchParams({ inc: 'tags+url-rels+aliases', fmt: 'json' })
    return cachedRequest<MBArtist>('artist', `/artist/${mbid}?${params}`)
  }

  // Artist-artist relations (member-of-band, collaboration, aliases, etc.) for
  // the artist-relationships discovery mode. One request per artist.
  function lookupArtistRelations(mbid: string): Promise<MBArtist> {
    const params = new URLSearchParams({ inc: 'artist-rels', fmt: 'json' })
    return cachedRequest<MBArtist>('artist-relations', `/artist/${mbid}?${params}`)
  }

  // bypassCache (forced library sync) skips the read but still stores the fresh result.
  function searchArtist(
    query: string,
    options: { bypassCache?: boolean; signal?: AbortSignal } = {},
  ): Promise<MBSearchResult> {
    const params = new URLSearchParams({ query, fmt: 'json' })
    return cachedRequest<MBSearchResult>('artist-search', `/artist/?${params}`, options)
  }

  async function searchReleaseGroups(
    albumTitle: string,
    artistNames: readonly string[],
    options: { bypassCache?: boolean } = {},
  ) {
    const quote = (value: string) => `"${value.replace(/([+\-!(){}[\]^"~*?:\\/&|])/g, '\\$1')}"`
    const artists = artistNames.map((name) => `artist:${quote(name)}`).join(' OR ')
    const params = new URLSearchParams({
      query: `releasegroup:${quote(albumTitle)} AND (${artists})`,
      fmt: 'json',
      limit: '100',
    })
    return releaseGroupSearchSchema.parse(
      await cachedRequest<unknown>('artist-search', `/release-group/?${params}`, {
        bypassCache: options.bypassCache,
        shouldCache: (body) => {
          const result = releaseGroupSearchSchema.parse(body)
          const length = result['release-groups'].length
          return result.count !== undefined ? result.count <= length : length < 100
        },
      }),
    )
  }

  async function getReleaseGroups(
    artistMbid: string,
    types: readonly string[] = DEFAULT_RELEASE_TYPES,
    options: { bypassCache?: boolean; requireFresh?: boolean; signal?: AbortSignal } = {},
  ): Promise<MBReleaseGroup[]> {
    options.signal?.throwIfAborted()
    if (
      types.some(
        (type) => !DEFAULT_RELEASE_TYPES.includes(type as (typeof DEFAULT_RELEASE_TYPES)[number]),
      )
    ) {
      return (await fetchReleaseGroups(artistMbid, types, options.signal)).groups
    }
    const catalog = options.bypassCache ? null : await readReleaseGroupCatalog(artistMbid)
    options.signal?.throwIfAborted()
    const fresh = catalog !== null && cache.isFresh(catalog.fetchedAt)
    let groups: MBReleaseGroup[]
    if (catalog && (fresh || !options.requireFresh)) {
      if (catalog.groups === null)
        throw new MusicBrainzHttpError(404, `release-groups:${artistMbid}`)
      if (!fresh) enqueueReleaseGroupCatalog(artistMbid, true)
      groups = catalog.groups
    } else {
      groups = await cache.fetch(
        artistMbid,
        priority,
        (signal, requestPriority) => fetchReleaseGroupCatalog(artistMbid, signal, requestPriority),
        options.signal,
      )
    }
    return types === DEFAULT_RELEASE_TYPES ||
      DEFAULT_RELEASE_TYPES.every((type) => types.includes(type))
      ? groups
      : groups.filter(
          (group) => typeof group.type === 'string' && types.includes(group.type.toLowerCase()),
        )
  }

  async function readReleaseGroupCatalog(artistMbid: string) {
    const memory = cache.peek(artistMbid)
    if (memory) return memory

    const hit = await readCache(`release-groups:${artistMbid}`)
    const latest = cache.peek(artistMbid)
    if (latest) return latest
    if (!hit || (hit.status === 200 && !Array.isArray(hit.body))) return null

    const groups = hit.body as MBReleaseGroup[] | null
    cache.set(artistMbid, groups, hit)
    return { groups, fetchedAt: hit.fetchedAt }
  }

  async function fetchReleaseGroupCatalog(
    artistMbid: string,
    signal: AbortSignal,
    requestPriority: CatalogRequestPriority,
  ) {
    const key = `release-groups:${artistMbid}`
    try {
      const catalog = await fetchReleaseGroups(
        artistMbid,
        DEFAULT_RELEASE_TYPES,
        signal,
        requestPriority,
      )
      signal.throwIfAborted()
      if (catalog.cacheable) {
        await writeCache(key, 'release-groups', { status: 200, body: catalog.groups })
      }
      return catalog
    } catch (err) {
      if (err instanceof MusicBrainzHttpError && err.status === 404) {
        signal.throwIfAborted()
        await writeCache(key, 'release-groups', { status: 404, body: null })
        signal.throwIfAborted()
        cache.set(artistMbid, null)
      }
      throw err
    }
  }

  function enqueueReleaseGroupCatalog(
    artistMbid: string,
    refreshStale: boolean,
    lane: keyof typeof CATALOG_REFRESH_PRIORITY = 'background',
  ): void {
    cache.enqueue(artistMbid, lane, refreshStale, async (pending) => {
      try {
        const catalog = await readReleaseGroupCatalog(artistMbid)
        if (catalog && (!pending.refreshStale || cache.isFresh(catalog.fetchedAt))) return
        if (cache.refreshDeferred(artistMbid)) return
        await cache.fetch(artistMbid, QUEUE_PRIORITY[lane], (signal, requestPriority) =>
          fetchReleaseGroupCatalog(artistMbid, signal, requestPriority),
        )
      } catch (err) {
        if (err instanceof MusicBrainzHttpError && err.status === 404) return
        console.warn(
          `[musicbrainz] background release groups failed for ${artistMbid}: ${errMsg(err)}`,
        )
      }
    })
  }

  async function getReleaseGroupsIfCached(artistMbid: string): Promise<MBReleaseGroup[] | null> {
    const catalog = await readReleaseGroupCatalog(artistMbid)
    if (!catalog || !cache.isFresh(catalog.fetchedAt)) {
      enqueueReleaseGroupCatalog(artistMbid, true, 'coverage')
    }
    return catalog ? (catalog.groups ?? []) : null
  }

  function warmReleaseGroupCatalogs(artistMbids: readonly string[]): void {
    for (const mbid of artistMbids) {
      if (!isSpecialPurposeArtist(mbid)) enqueueReleaseGroupCatalog(mbid, false)
    }
  }

  async function fetchReleaseGroups(
    artistMbid: string,
    types: readonly string[],
    signal?: AbortSignal,
    requestPriority: number | CatalogRequestPriority = priority,
  ): Promise<{ groups: MBReleaseGroup[]; cacheable: boolean }> {
    const limit = 100
    const maxPages = 100
    const releaseGroups: MBReleaseGroup[] = []
    const seenIds = new Set<string>()
    let offset = 0
    let totalCount: number | undefined
    let cacheable = true

    for (let page = 0; page < maxPages; page += 1) {
      signal?.throwIfAborted()
      const params = new URLSearchParams({
        artist: artistMbid,
        type: types.join('|'),
        inc: 'aliases',
        fmt: 'json',
        limit: String(limit),
        offset: String(offset),
      })
      const data = await request<{
        'release-group-count'?: unknown
        'release-group-offset'?: unknown
        'release-groups'?: Array<{
          id: string
          title: string
          'primary-type'?: string
          'secondary-types'?: unknown
          'first-release-date'?: string
          aliases?: unknown
        }>
      }>(`/release-group?${params}`, signal, requestPriority)

      for (const key of ['release-group-count', 'release-group-offset'] as const) {
        const value = data[key]
        if (value !== undefined && (!Number.isSafeInteger(value) || (value as number) < 0)) {
          throw new Error(`MusicBrainz invalid ${key} for artist ${artistMbid}`)
        }
      }
      const pageOffset = data['release-group-offset']
      if (pageOffset !== undefined && pageOffset !== offset) {
        throw new Error(`MusicBrainz release-group offset mismatch for artist ${artistMbid}`)
      }
      const pageCount = data['release-group-count'] as number | undefined
      if (pageCount !== undefined) {
        if (totalCount !== undefined && pageCount !== totalCount) {
          throw new Error(`MusicBrainz release-group count changed for artist ${artistMbid}`)
        }
        totalCount = pageCount
      }

      if (page > 0 && !Array.isArray(data['release-groups'])) {
        throw new Error(`MusicBrainz invalid release-group page for artist ${artistMbid}`)
      }
      if (!Array.isArray(data['release-groups'])) cacheable = false
      const groups = data['release-groups'] ?? []
      if (
        groups.length > limit ||
        (totalCount !== undefined && offset + groups.length > totalCount)
      ) {
        throw new Error(`MusicBrainz inconsistent release-group page for artist ${artistMbid}`)
      }
      if (groups.length === 0) {
        if (totalCount !== undefined && offset < totalCount) {
          throw new Error(`MusicBrainz incomplete release groups for artist ${artistMbid}`)
        }
        return { groups: releaseGroups, cacheable }
      }

      const previousSize = seenIds.size
      for (const group of groups) {
        if (
          typeof group.id !== 'string' ||
          !group.id ||
          typeof group.title !== 'string' ||
          typeof group['primary-type'] !== 'string' ||
          (group['first-release-date'] !== undefined &&
            typeof group['first-release-date'] !== 'string') ||
          !Array.isArray(group['secondary-types']) ||
          !group['secondary-types'].every((type) => typeof type === 'string')
        )
          cacheable = false
        if (seenIds.has(group.id)) {
          cacheable = false
          continue
        }
        seenIds.add(group.id)
        const aliases = releaseGroupAliasNames(group.aliases)
        releaseGroups.push({
          id: group.id,
          title: group.title,
          type: group['primary-type'] ?? 'Other',
          secondaryTypes:
            Array.isArray(group['secondary-types']) &&
            group['secondary-types'].every((type) => typeof type === 'string')
              ? group['secondary-types']
              : undefined,
          firstReleaseDate: group['first-release-date'],
          ...(aliases.length > 0 ? { aliases } : {}),
        })
      }
      if (seenIds.size === previousSize) {
        throw new Error(
          `MusicBrainz release-group pagination made no progress for artist ${artistMbid}`,
        )
      }
      offset += groups.length
      if (totalCount !== undefined ? offset === totalCount : groups.length < limit) {
        return { groups: releaseGroups, cacheable }
      }
    }
    throw new Error(
      `MusicBrainz incomplete release groups after ${maxPages} pages for artist ${artistMbid}`,
    )
  }

  async function getRecordings(
    artistMbid: string,
    limit = 25,
    signal?: AbortSignal,
  ): Promise<MBRecording[]> {
    const params = new URLSearchParams({
      artist: artistMbid,
      fmt: 'json',
      limit: String(limit),
    })
    const data = await cachedRequest<{
      recordings?: Array<{
        id: string
        title: string
        isrcs?: string[]
      }>
    }>('recordings', `/recording?${params}`, { signal })

    return (data.recordings ?? []).map((recording) => ({
      id: recording.id,
      title: recording.title,
      isrcs: recording.isrcs,
    }))
  }

  async function lookupRecording(mbid: string): Promise<RecordingArtistCredit | null> {
    const params = new URLSearchParams({ inc: 'artist-credits', fmt: 'json' })
    let data: MBRecordingLookup
    try {
      data = await request<MBRecordingLookup>(`/recording/${mbid}?${params}`)
    } catch (err) {
      if (err instanceof MusicBrainzHttpError && err.status === 404) return null
      throw err
    }
    const credit = data['artist-credit']?.[0]
    if (!credit) return null
    return {
      recordingMbid: mbid,
      artistMbid: credit.artist.id,
      artistName: credit.artist.name,
      title: data.title || undefined,
    }
  }

  function extractStreamingUrls(relations: MBRelation[]): StreamingUrls {
    const result: StreamingUrls = {}

    let itunesArtistId: string | undefined

    for (const rel of relations) {
      if (!rel.url?.resource) continue
      if (rel.type === 'purchase for download') {
        itunesArtistId ??= rel.url.resource.match(ITUNES_ARTIST_PATTERN)?.[1]
        continue
      }
      if (!STREAMING_TYPES.has(rel.type)) continue

      const resource = rel.url.resource

      for (const [pattern, key] of STREAMING_PATTERNS) {
        if (pattern.test(resource) && result[key] === undefined) {
          result[key] = resource
          break
        }
      }
    }

    // A streaming link wins; the store link only fills the gap.
    if (result.appleMusic === undefined && itunesArtistId) {
      result.appleMusic = `https://music.apple.com/artist/${itunesArtistId}`
    }

    return result
  }

  return {
    lookupArtist,
    lookupArtistRelations,
    searchArtist,
    searchReleaseGroups,
    getReleaseGroups,
    getReleaseGroupsIfCached,
    warmReleaseGroupCatalogs,
    getRecordings,
    lookupRecording,
    extractStreamingUrls,
  }
}
