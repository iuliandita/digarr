// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// This suite uses the REAL p-queue (no mock) plus fake timers to prove the
// rate-gate's timing contract: the backoff sleep of a retrying request lives
// OUTSIDE the single concurrency slot, so it cannot stall other MB traffic.

const mockFetch = vi.fn()
vi.stubGlobal('fetch', mockFetch)

function jsonOk(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

function global503(): Response {
  return new Response('', { status: 503, headers: { 'X-RateLimit-Zone': 'global' } })
}

beforeEach(() => {
  vi.stubEnv('DIGARR_MUSICBRAINZ_URL', undefined)
  vi.stubEnv('DIGARR_MUSICBRAINZ_INTERVAL_MS', undefined)
  vi.useFakeTimers()
  vi.setSystemTime(0) // anchor Date.now() so fetch timestamps are relative to t=0
  mockFetch.mockReset()
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('MusicBrainz shared queue timing (real p-queue)', () => {
  it.each([
    [undefined, undefined, 1100],
    ['http://mirror.example/ws/2', '25', 25],
  ])('shares the configured interval across clients (%s, %s)', async (url, interval, expected) => {
    vi.setSystemTime(1)
    vi.stubEnv('DIGARR_MUSICBRAINZ_URL', url)
    vi.stubEnv('DIGARR_MUSICBRAINZ_INTERVAL_MS', interval)
    vi.resetModules()
    const { createMusicBrainzClient } = await import('@/core/clients/musicbrainz')
    const times: number[] = []
    mockFetch.mockImplementation(async () => {
      times.push(Date.now())
      return jsonOk({ artists: [] })
    })
    const requests = [
      createMusicBrainzClient().searchArtist('A'),
      createMusicBrainzClient().searchArtist('B'),
    ]
    await vi.advanceTimersByTimeAsync(expected * 2)
    await Promise.all(requests)
    expect(times).toEqual([1, expected + 1])
  })

  it('never starts a call less than one interval after a late-starting one', async () => {
    vi.resetModules()
    const { createMusicBrainzClient } = await import('@/core/clients/musicbrainz')
    const times: number[] = []
    mockFetch.mockImplementation(async (url: string) => {
      times.push(Date.now())
      const query = new URL(url).searchParams.get('query')
      // A is slow, so B starts late in the second 1100 ms window.
      if (query === 'A') await new Promise((resolve) => setTimeout(resolve, 1900))
      return jsonOk({ artists: [] })
    })
    const client = createMusicBrainzClient()
    const requests = ['A', 'B', 'C'].map((query) => client.searchArtist(query))
    await vi.advanceTimersByTimeAsync(10_000)
    await Promise.all(requests)
    // A fixed window started C at 2200, 300 ms after B.
    expect(times).toEqual([0, 1900, 3000])
  })

  it('keeps one in-flight request across clients when the mirror interval is zero', async () => {
    vi.stubEnv('DIGARR_MUSICBRAINZ_URL', 'http://mirror.example/ws/2')
    vi.stubEnv('DIGARR_MUSICBRAINZ_INTERVAL_MS', '0')
    vi.resetModules()
    const { createMusicBrainzClient } = await import('@/core/clients/musicbrainz')
    let releaseFirst: (response: Response) => void = () => {
      throw new Error('First fetch did not start')
    }
    mockFetch.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          releaseFirst = resolve
        }),
    )
    mockFetch.mockResolvedValue(jsonOk({ artists: [] }))
    const requests = [
      createMusicBrainzClient().searchArtist('A'),
      createMusicBrainzClient().searchArtist('B'),
    ]
    await vi.advanceTimersByTimeAsync(0)
    expect(mockFetch).toHaveBeenCalledTimes(1)
    releaseFirst(jsonOk({ artists: [] }))
    await vi.advanceTimersByTimeAsync(0)
    await Promise.all(requests)
    expect(mockFetch).toHaveBeenCalledTimes(2)
    expect(Date.now()).toBe(0)
  })

  it('runs queued interactive requests before background ones, retries included', async () => {
    vi.resetModules()
    const { createMusicBrainzClient } = await import('@/core/clients/musicbrainz')
    const order: string[] = []
    let failedOnce = false
    mockFetch.mockImplementation(async (url: string) => {
      const query = new URL(url).searchParams.get('query') ?? ''
      order.push(query)
      if (query === 'scan-1' && !failedOnce) {
        failedOnce = true
        return new Response('', { status: 503 })
      }
      return jsonOk({ artists: [] })
    })
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    const background = createMusicBrainzClient({ priority: 'background' })
    const scan = createMusicBrainzClient()
    const requests = [
      background.searchArtist('bg-1'),
      background.searchArtist('bg-2'),
      background.searchArtist('bg-3'),
      scan.searchArtist('scan-1'),
      scan.searchArtist('scan-2'),
    ]
    await vi.advanceTimersByTimeAsync(10_000)
    await Promise.all(requests)
    // The retry re-enters at interactive priority and goes ahead of every older
    // background request (p-queue 10 no longer lets bg-2 take the slot first).
    expect(order).toEqual(['bg-1', 'scan-1', 'scan-2', 'scan-1', 'bg-2', 'bg-3'])
  })

  it.each(['cold', 'already queued'])(
    'admits a %s badge catalog ahead of a full library refresh backlog',
    async (scenario) => {
      vi.resetModules()
      const { createMusicBrainzClient } = await import('@/core/clients/musicbrainz')
      const { createReleaseGroupCache } = await import('@/core/clients/release-group-cache')
      const cache = createReleaseGroupCache()
      const library = createMusicBrainzClient({ releaseGroupCache: cache, priority: 'background' })
      const foreground = createMusicBrainzClient({ releaseGroupCache: cache })
      const order: string[] = []
      mockFetch.mockImplementation(async (url: string) => {
        const params = new URL(url).searchParams
        order.push(params.get('artist') ?? params.get('query') ?? '')
        return jsonOk({ 'release-groups': [], artists: [] })
      })

      await foreground.searchArtist('prime')
      const stale = { fetchedAt: -86_400_000, expiresAt: 86_400_000 }
      const backlog = Array.from({ length: 100 }, (_, i) => `library-${i}`)
      for (const mbid of backlog) cache.set(mbid, [], stale)
      await Promise.all(backlog.map((mbid) => library.getReleaseGroups(mbid)))
      await vi.advanceTimersByTimeAsync(0)

      const waiting = scenario === 'cold' ? 'badge' : 'library-99'
      expect(await foreground.getReleaseGroupsIfCached(waiting)).toEqual(
        scenario === 'cold' ? null : [],
      )
      const interactive = foreground.searchArtist('interactive')
      await vi.advanceTimersByTimeAsync(3300)
      await interactive
      expect(order).toEqual(['prime', 'interactive', waiting, 'library-0'])
      await vi.advanceTimersByTimeAsync(120_000)
      expect(order.filter((artist) => artist === waiting)).toHaveLength(1)
    },
  )

  it.each(['queued', 'retrying', 'cancelled'])(
    'adjusts a %s coalesced catalog to the highest waiting priority',
    async (scenario) => {
      vi.resetModules()
      const { createMusicBrainzClient } = await import('@/core/clients/musicbrainz')
      vi.spyOn(Math, 'random').mockReturnValue(0.5)
      const order: string[] = []
      mockFetch.mockImplementation(async (url: string) => {
        const params = new URL(url).searchParams
        const artist = params.get('artist') ?? params.get('query') ?? ''
        const shouldRetry =
          scenario === 'retrying' && artist === 'target' && !order.includes(artist)
        order.push(artist)
        return shouldRetry
          ? new Response('', { status: 503 })
          : jsonOk({ 'release-groups': [], artists: [] })
      })
      const library = createMusicBrainzClient({ priority: 'background' })
      const foreground = createMusicBrainzClient()
      await foreground.searchArtist('prime')
      library.warmReleaseGroupCatalogs(
        scenario === 'retrying' ? ['target', 'older', 'later'] : ['older', 'target', 'later'],
      )
      await vi.advanceTimersByTimeAsync(scenario === 'retrying' ? 1100 : 0)

      const controller = new AbortController()
      const shared = foreground.getReleaseGroups('target', undefined, {
        requireFresh: scenario !== 'queued',
        signal: controller.signal,
      })
      if (scenario === 'cancelled') {
        const rejected = expect(shared).rejects.toMatchObject({ name: 'AbortError' })
        await vi.advanceTimersByTimeAsync(0)
        controller.abort()
        await rejected
      }
      await vi.advanceTimersByTimeAsync(6000)
      if (scenario !== 'cancelled') await expect(shared).resolves.toEqual([])
      expect(order).toEqual(
        {
          queued: ['prime', 'target', 'older', 'later'],
          retrying: ['prime', 'target', 'older', 'target', 'later'],
          cancelled: ['prime', 'older', 'later', 'target'],
        }[scenario],
      )
    },
  )

  it('a retrying request does not block other queued traffic for its full backoff', async () => {
    // Fresh module load so the shared queue is constructed under fake timers.
    vi.resetModules()
    const { createMusicBrainzClient } = await import('@/core/clients/musicbrainz')

    const fetches: Array<{ query: string; t: number }> = []
    mockFetch.mockImplementation(async (url: string) => {
      const query = new URL(url).searchParams.get('query') ?? ''
      const seenForQuery = fetches.filter((f) => f.query === query).length
      fetches.push({ query, t: Date.now() })
      // Caller A's first attempt fails transiently (forces a backoff + retry);
      // every other fetch (A's retry, all of B) succeeds.
      if (query === 'AAA' && seenForQuery === 0) {
        return new Response('', { status: 503 })
      }
      return jsonOk({ artists: [] })
    })

    const client = createMusicBrainzClient()
    const pA = client.searchArtist('AAA') // 503 then retry
    const pB = client.searchArtist('BBB') // succeeds

    await vi.advanceTimersByTimeAsync(5000)
    await Promise.all([pA, pB])

    const aFirst = fetches.find((f) => f.query === 'AAA')
    const aRetry = fetches.filter((f) => f.query === 'AAA')[1]
    const b = fetches.find((f) => f.query === 'BBB')

    expect(aFirst?.t).toBe(0)
    expect(b).toBeDefined()
    expect(aRetry).toBeDefined()
    // B runs one queue interval after A's first attempt (~1s), NOT after A's
    // whole retry/backoff cycle. Pre-fix it was stuck behind A at ~2s+.
    expect(b?.t).toBeLessThan(1500)
    // And B is served before A's retry fetch (A's ~1s backoff is spent outside
    // the slot). Pre-fix, A held the slot through its in-slot sleep, so B's
    // fetch could not run until A's whole retry cycle finished -> b.t >= aRetry.t.
    expect(b?.t).toBeLessThan(aRetry?.t ?? Number.POSITIVE_INFINITY)
  })

  it('slows all clients after repeated global limits and gradually restores normal spacing', async () => {
    vi.resetModules()
    const { createMusicBrainzClient, isMusicBrainzThrottled } = await import(
      '@/core/clients/musicbrainz'
    )
    const times: number[] = []
    const order: string[] = []
    mockFetch.mockImplementation(async (url: string) => {
      times.push(Date.now())
      order.push(new URL(url).searchParams.get('query') ?? '')
      return times.length <= 6 ? global503() : jsonOk({ artists: [] })
    })
    const background = createMusicBrainzClient({ priority: 'background' })
    const requests = Array.from({ length: 12 }, (_, i) => background.searchArtist(String(i)))
    await vi.advanceTimersByTimeAsync(1099)
    expect(isMusicBrainzThrottled()).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(isMusicBrainzThrottled()).toBe(true)
    const interactive = createMusicBrainzClient()
    requests.push(interactive.searchArtist('interactive'))
    for (let i = 0; i < 4; i++) requests.push(interactive.searchArtist(`scan-${i}`))
    await vi.advanceTimersByTimeAsync(60_000)
    await Promise.all(requests)
    expect(order.slice(0, 3)).toEqual(['0', '1', 'interactive'])
    expect(times.slice(1, 16).map((time, i) => time - (times[i] ?? 0))).toEqual([
      1100, 2100, 3100, 4100, 5100, 5100, 4600, 4100, 3600, 3100, 2600, 2100, 1600, 1100, 1100,
    ])
    expect(isMusicBrainzThrottled()).toBe(false)
  })

  it('groups global warnings and counts each recovered or failed lookup once', async () => {
    vi.resetModules()
    const { createMusicBrainzClient } = await import('@/core/clients/musicbrainz')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    let first = true
    mockFetch.mockImplementation(async (url: string) => {
      if (new URL(url).searchParams.get('query') === 'down') return global503()
      if (!first) return jsonOk({ artists: [] })
      first = false
      return global503()
    })
    const client = createMusicBrainzClient()
    const recovered = client.searchArtist('recovered')
    const failed = expect(client.searchArtist('down')).rejects.toMatchObject({ status: 503 })
    await vi.advanceTimersByTimeAsync(30_000)
    await Promise.all([recovered, failed])
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('x-ratelimit-zone=global'))
    expect(info).toHaveBeenCalledWith(
      expect.stringContaining('5 HTTP 503 responses, 1 recovered, 1 failed, 0 pending'),
    )
  })

  it.each([
    { zone: 'global', reset: '5', retryAt: 5000 },
    { zone: 'global', reset: '600', retryAt: 10_000 },
    { zone: 'global', reset: 'malformed', retryAt: 1125 },
    { zone: 'global', reset: undefined, retryAt: 1125 },
    { zone: 'per-ip', reset: '5', retryAt: 1125 },
  ])('uses bounded reset timestamps for 503s ($zone, $reset)', async ({ zone, reset, retryAt }) => {
    vi.resetModules()
    const { createMusicBrainzClient } = await import('@/core/clients/musicbrainz')
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const times: number[] = []
    const headers = new Headers({ 'X-RateLimit-Zone': zone, 'Retry-After': '1' })
    if (reset) headers.set('X-RateLimit-Reset', reset)
    mockFetch
      .mockImplementationOnce(async () => {
        times.push(Date.now())
        return new Response('', { status: 503, headers })
      })
      .mockImplementationOnce(async () => {
        times.push(Date.now())
        return jsonOk({ artists: [] })
      })

    const request = createMusicBrainzClient().searchArtist('A')
    await vi.advanceTimersByTimeAsync(10_000)
    await request

    expect(times).toEqual([0, retryAt])
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(`x-ratelimit-zone=${zone}`))
  })
})

describe('MusicBrainz caller cancellation', () => {
  it.each([0, 1])('drops an aborted catalog queue entry after %i pages', async (pages) => {
    vi.resetModules()
    const { createMusicBrainzClient } = await import('@/core/clients/musicbrainz')
    const client = createMusicBrainzClient()
    const fetches: Array<{ path: string; t: number }> = []
    mockFetch.mockImplementation(async (url: string) => {
      const path = new URL(url).pathname
      fetches.push({ path, t: Date.now() })
      return jsonOk(
        path.endsWith('/release-group')
          ? {
              'release-group-count': 2,
              'release-groups': [
                { id: 'first', title: 'First', 'primary-type': 'Album', 'secondary-types': [] },
              ],
            }
          : { artists: [] },
      )
    })
    await client.searchArtist('prime')
    const controller = new AbortController()
    const catalog = client.getReleaseGroups('cancelled', undefined, { signal: controller.signal })
    const rejected = expect(catalog).rejects.toMatchObject({ name: 'AbortError' })
    await vi.advanceTimersByTimeAsync(pages * 1100)
    controller.abort()
    await rejected
    const victim = client.searchArtist('victim')
    await vi.advanceTimersByTimeAsync(5000)
    await victim
    expect(fetches.filter(({ path }) => path.endsWith('/release-group'))).toHaveLength(pages)
    expect(fetches.at(-1)).toEqual({ path: '/ws/2/artist/', t: (pages + 1) * 1100 })
  })

  it('aborts an active fetch without retrying or fetching subsequent pages', async () => {
    vi.resetModules()
    const { createMusicBrainzClient } = await import('@/core/clients/musicbrainz')
    let fetchSignal: AbortSignal | undefined
    mockFetch.mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          fetchSignal = init.signal ?? undefined
          fetchSignal?.addEventListener('abort', () => reject(fetchSignal?.reason), { once: true })
        }),
    )
    const controller = new AbortController()
    const catalog = createMusicBrainzClient().getReleaseGroups('active', undefined, {
      signal: controller.signal,
    })
    const rejected = expect(catalog).rejects.toMatchObject({ name: 'AbortError' })
    await vi.advanceTimersByTimeAsync(0)
    expect(mockFetch).toHaveBeenCalledTimes(1)
    controller.abort()
    await rejected
    expect(fetchSignal?.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })
})
