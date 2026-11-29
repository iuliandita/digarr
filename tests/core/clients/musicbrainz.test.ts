// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createMusicBrainzClient as createClient,
  type MBArtist,
  type MBRelation,
  type MBSearchResult,
  parseYear,
} from '@/core/clients/musicbrainz'
import {
  MUSICBRAINZ_CACHE_TTL_MS,
  type MusicBrainzCacheEntry,
  type MusicBrainzCacheHit,
  type MusicBrainzCacheKind,
  type MusicBrainzCacheStore,
} from '@/core/clients/musicbrainz-cache'
import { createReleaseGroupCache } from '@/core/clients/release-group-cache'
import { coverageToReleaseCandidates } from '@/core/discovery-modes/modes/gap-fill'
import { createAlbumCoverageService } from '@/core/library/album-coverage'
import { VERSION } from '@/version'

let cache = createReleaseGroupCache()
const createMusicBrainzClient = () => createClient({ releaseGroupCache: cache })
const mockFetch = vi.fn()
vi.stubGlobal('fetch', mockFetch)

vi.mock('p-queue', () => {
  const mockAdd = vi.fn((fn: () => unknown) => fn())
  const MockPQueue = vi.fn().mockImplementation(function (this: { add: typeof mockAdd }) {
    this.add = mockAdd
  })
  ;(MockPQueue as unknown as { mockAdd: typeof mockAdd }).mockAdd = mockAdd
  return { default: MockPQueue }
})

const { default: PQueue } = await import('p-queue')
const sharedAdd = (PQueue as unknown as { mockAdd: ReturnType<typeof vi.fn> }).mockAdd

function makeJsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

const MB_BASE = 'https://musicbrainz.org/ws/2'
const USER_AGENT = `Digarr/${VERSION} (https://github.com/iuliandita/digarr)`

const MOCK_ARTIST_MBID = 'a74b1b7f-71a5-4011-9441-d0b5e4122711'

const MOCK_ARTIST_RESPONSE: MBArtist = {
  id: MOCK_ARTIST_MBID,
  name: 'Radiohead',
  aliases: [{ name: 'Radiohead alias' }],
  disambiguation: 'UK rock band',
  tags: [
    { name: 'alternative rock', count: 10 },
    { name: 'art rock', count: 7 },
  ],
  relations: [
    {
      type: 'streaming music',
      url: { resource: 'https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb' },
    },
    {
      type: 'free streaming',
      url: { resource: 'https://www.youtube.com/channel/UCq19-LqvG35A-30oyAiPiqA' },
    },
    {
      type: 'streaming music',
      url: { resource: 'https://music.apple.com/gb/artist/radiohead/657515' },
    },
    { type: 'streaming music', url: { resource: 'https://www.deezer.com/en/artist/394' } },
    { type: 'streaming music', url: { resource: 'https://tidal.com/browse/artist/13858' } },
    { type: 'blog', url: { resource: 'https://radiohead.com' } },
  ],
}

const MOCK_SEARCH_RESPONSE: MBSearchResult = {
  artists: [
    {
      id: MOCK_ARTIST_MBID,
      name: 'Radiohead',
      disambiguation: 'UK rock band',
      score: 100,
      tags: [{ name: 'rock', count: 5 }],
    },
    { id: 'other-mbid', name: 'Radio Head', disambiguation: 'other artist', score: 72, tags: [] },
  ],
}

const MOCK_RG_RESPONSE = {
  'release-groups': [
    {
      id: 'rg-1',
      title: 'OK Computer',
      'primary-type': 'Album',
      'first-release-date': '1997-05-21',
    },
    { id: 'rg-2', title: 'Kid A', 'primary-type': 'Album', 'first-release-date': '2000-10-02' },
    { id: 'rg-3', title: 'Creep', 'primary-type': 'Single', 'first-release-date': '1992-09-21' },
    {
      id: 'rg-4',
      title: 'My Iron Lung EP',
      'primary-type': 'EP',
      'first-release-date': '1994-10-03',
    },
    { id: 'rg-5', title: 'No Primary Type Release', 'first-release-date': '2020-01-01' },
    { id: 'rg-6', title: 'No Date Single', 'primary-type': 'Single' },
  ],
}

function groups(start: number, length: number) {
  return Array.from({ length }, (_, index) => ({
    id: `rg-${start + index}`,
    title: `Album ${start + index}`,
    'primary-type': 'Album',
    'first-release-date': '2001-02-03',
  }))
}

beforeEach(() => {
  cache = createReleaseGroupCache()
  vi.clearAllMocks()
})

describe('parseYear', () => {
  it.each([
    ['1985-03-15', 1985],
    ['1985-03', 1985],
    ['1985', 1985],
    ['', undefined],
    [undefined, undefined],
    ['not-a-date', undefined],
  ])('parseYear(%j) is %s', (input, expected) => {
    expect(parseYear(input)).toBe(expected)
  })
})

describe('createMusicBrainzClient', () => {
  describe('p-queue rate limiter configuration', () => {
    it('uses the configured mirror base and handles redirects itself', async () => {
      vi.stubEnv('DIGARR_MUSICBRAINZ_URL', 'http://mirror.example:5000/custom/ws/2/')
      vi.stubEnv('DIGARR_MUSICBRAINZ_INTERVAL_MS', '50')
      vi.resetModules()
      try {
        const { createMusicBrainzClient: createMirrorClient } = await import(
          '@/core/clients/musicbrainz'
        )
        mockFetch.mockResolvedValueOnce(makeJsonResponse({ artists: [] }))
        await createMirrorClient().searchArtist('AC/DC')
        expect(mockFetch).toHaveBeenCalledWith(
          'http://mirror.example:5000/custom/ws/2/artist/?query=AC%2FDC&fmt=json',
          expect.objectContaining({
            redirect: 'manual',
            headers: { 'User-Agent': USER_AGENT },
            signal: expect.any(AbortSignal),
          }),
        )
        expect(PQueue).toHaveBeenCalledWith({
          concurrency: 1,
          interval: 50,
          intervalCap: 1,
          strict: true,
        })
      } finally {
        vi.unstubAllEnvs()
        vi.resetModules()
      }
    })

    it('creates a shared strict PQueue with concurrency:1, interval:1100, intervalCap:1', async () => {
      vi.resetModules()
      const { default: FreshPQueue } = await import('p-queue')
      await import('@/core/clients/musicbrainz')
      expect(FreshPQueue).toHaveBeenCalledWith({
        concurrency: 1,
        interval: 1100,
        intervalCap: 1,
        strict: true,
      })
    })

    it('shares one queue across all clients instead of one per client', () => {
      // Queue is constructed once at module load; creating clients must not
      // construct new queues (else concurrent runs exceed MB's 1 req/s ceiling).
      createMusicBrainzClient()
      createMusicBrainzClient()
      expect(PQueue).not.toHaveBeenCalled()
    })
  })

  describe('artist request contracts', () => {
    it.each([
      {
        name: 'lookup with tags, aliases and relations',
        lookup: true,
        input: MOCK_ARTIST_MBID,
        path: `/artist/${MOCK_ARTIST_MBID}?inc=tags%2Burl-rels%2Baliases&fmt=json`,
        response: MOCK_ARTIST_RESPONSE,
      },
      {
        name: 'lookup without optional metadata',
        lookup: true,
        input: 'some-id',
        path: '/artist/some-id?inc=tags%2Burl-rels%2Baliases&fmt=json',
        response: { id: 'some-id', name: 'Minimal Band' },
      },
      {
        name: 'search candidates with scores',
        lookup: false,
        input: 'Radiohead',
        path: '/artist/?query=Radiohead&fmt=json',
        response: MOCK_SEARCH_RESPONSE,
      },
      {
        name: 'search with encoded special characters',
        lookup: false,
        input: 'AC/DC',
        path: '/artist/?query=AC%2FDC&fmt=json',
        response: { artists: [] },
      },
      {
        name: 'search without matches',
        lookup: false,
        input: 'xyzzy-no-match',
        path: '/artist/?query=xyzzy-no-match&fmt=json',
        response: { artists: [] },
      },
    ])('queues a $name request with the User-Agent', async ({ lookup, input, path, response }) => {
      mockFetch.mockResolvedValueOnce(makeJsonResponse(response))
      const client = createMusicBrainzClient()
      const result = await (lookup ? client.lookupArtist(input) : client.searchArtist(input))

      expect(result).toEqual(response)
      expect(mockFetch).toHaveBeenCalledExactlyOnceWith(`${MB_BASE}${path}`, {
        headers: { 'User-Agent': USER_AGENT },
        signal: expect.any(AbortSignal),
        redirect: 'manual',
      })
      expect(sharedAdd).toHaveBeenCalledOnce()
    })
  })

  describe('extractStreamingUrls(relations)', () => {
    it.each([
      ['spotify', 'streaming music', 'https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb'],
      ['youtube', 'free streaming', 'https://www.youtube.com/channel/UCq19-LqvG35A-30oyAiPiqA'],
      ['appleMusic', 'streaming music', 'https://music.apple.com/gb/artist/radiohead/657515'],
      ['deezer', 'streaming music', 'https://www.deezer.com/en/artist/394'],
      ['tidal', 'streaming music', 'https://tidal.com/browse/artist/13858'],
      ['soundcloud', 'free streaming', 'https://soundcloud.com/radiohead'],
      ['bandcamp', 'free streaming', 'https://radiohead.bandcamp.com'],
      ['youtube', 'streaming music', 'https://music.youtube.com/channel/UC123'],
      ['appleMusic', 'streaming', 'https://music.apple.com/de/artist/1705431963'],
      ['tidal', 'streaming', 'https://tidal.com/artist/13858'],
    ])('extracts the %s URL from a %s relation (%s)', (key, type, resource) => {
      const client = createMusicBrainzClient()
      const urls = client.extractStreamingUrls([{ type, url: { resource } }] as MBRelation[])
      expect(urls[key as keyof typeof urls]).toBe(resource)
    })

    it.each([
      'https://itunes.apple.com/us/artist/id925697353',
      'https://itunes.apple.com/artist/id925697353',
      'https://itunes.apple.com/gb/artist/some-band/id925697353?uo=4',
    ])('builds an Apple Music link from the iTunes artist link %s', (resource) => {
      const client = createMusicBrainzClient()
      const urls = client.extractStreamingUrls([
        { type: 'purchase for download', url: { resource } },
      ] as MBRelation[])
      expect(urls).toEqual({ appleMusic: 'https://music.apple.com/artist/925697353' })
    })

    it('keeps the Apple Music streaming link over an iTunes artist link', () => {
      const client = createMusicBrainzClient()
      const urls = client.extractStreamingUrls([
        {
          type: 'purchase for download',
          url: { resource: 'https://itunes.apple.com/us/artist/id111' },
        },
        { type: 'streaming', url: { resource: 'https://music.apple.com/us/artist/222' } },
      ] as MBRelation[])
      expect(urls.appleMusic).toBe('https://music.apple.com/us/artist/222')
    })

    it('ignores purchase links that are not iTunes artist pages', () => {
      const client = createMusicBrainzClient()
      const urls = client.extractStreamingUrls([
        {
          type: 'purchase for download',
          url: { resource: 'https://itunes.apple.com/us/album/id123' },
        },
        { type: 'purchase for download', url: { resource: 'https://radiohead.bandcamp.com' } },
      ] as MBRelation[])
      expect(urls).toEqual({})
    })

    it('ignores non-streaming relations', () => {
      const client = createMusicBrainzClient()
      const relations: MBRelation[] = [
        { type: 'blog', url: { resource: 'https://radiohead.com' } },
        { type: 'official homepage', url: { resource: 'https://radiohead.com' } },
      ]
      const urls = client.extractStreamingUrls(relations)
      expect(Object.keys(urls)).toHaveLength(0)
    })

    it('returns empty object for empty relations array', () => {
      const client = createMusicBrainzClient()
      const urls = client.extractStreamingUrls([])
      expect(urls).toEqual({})
    })

    it('extracts multiple streaming platforms from full relations list', () => {
      const client = createMusicBrainzClient()
      const urls = client.extractStreamingUrls(MOCK_ARTIST_RESPONSE.relations ?? [])
      expect(urls.spotify).toContain('spotify.com')
      expect(urls.youtube).toContain('youtube.com')
      expect(urls.appleMusic).toContain('apple.com')
      expect(urls.deezer).toContain('deezer.com')
      expect(urls.tidal).toContain('tidal.com')
    })
  })

  describe('getReleaseGroups(artistMbid)', () => {
    it.each([
      { types: undefined, expected: 'album|ep|single' },
      { types: ['album'], expected: 'album|ep|single' },
    ])('queues release-group requests with type $expected', async ({ types, expected }) => {
      mockFetch.mockResolvedValueOnce(makeJsonResponse({ 'release-groups': [] }))
      await createMusicBrainzClient().getReleaseGroups(MOCK_ARTIST_MBID, types)

      const [url] = mockFetch.mock.calls[0] as [string]
      expect(url).toContain(`${MB_BASE}/release-group?`)
      expect(Object.fromEntries(new URL(url).searchParams)).toEqual({
        artist: MOCK_ARTIST_MBID,
        type: expected,
        inc: 'aliases',
        fmt: 'json',
        limit: '100',
        offset: '0',
      })
      expect(sharedAdd).toHaveBeenCalledOnce()
    })

    it('maps release-group fields and defaults absent type and date', async () => {
      mockFetch.mockResolvedValueOnce(makeJsonResponse(MOCK_RG_RESPONSE))
      const result = await createMusicBrainzClient().getReleaseGroups(MOCK_ARTIST_MBID)
      expect(result).toHaveLength(6)
      expect(result[0]).toMatchObject({
        id: 'rg-1',
        title: 'OK Computer',
        type: 'Album',
        firstReleaseDate: '1997-05-21',
      })
      expect(result.find((rg) => rg.id === 'rg-5')?.type).toBe('Other')
      expect(result.find((rg) => rg.id === 'rg-6')?.firstReleaseDate).toBeUndefined()
    })

    it('requests release-group aliases and keeps only usable alias names', async () => {
      mockFetch.mockResolvedValueOnce(
        makeJsonResponse({
          'release-groups': [
            {
              id: 'rg-1',
              title: '꽃갈피',
              'primary-type': 'EP',
              aliases: [
                { name: 'A Flower Bookmark', 'sort-name': 'A Flower Bookmark' },
                { name: '', 'sort-name': 'Flower Bookmark, A' },
                null,
                { name: 7 },
              ],
            },
            { id: 'rg-2', title: 'Palette', 'primary-type': 'Album', aliases: 'nope' },
          ],
        }),
      )
      const result = await createMusicBrainzClient().getReleaseGroups(MOCK_ARTIST_MBID)

      const [url] = mockFetch.mock.calls[0] as [string]
      expect(new URL(url).searchParams.get('inc')).toBe('aliases')
      expect(result[0]?.aliases).toEqual(['A Flower Bookmark', 'Flower Bookmark, A'])
      expect(result[1]).not.toHaveProperty('aliases')
    })

    it.each([{}, { 'release-groups': [] }])('returns no groups for %j', async (response) => {
      mockFetch.mockResolvedValueOnce(makeJsonResponse(response))
      await expect(createMusicBrainzClient().getReleaseGroups(MOCK_ARTIST_MBID)).resolves.toEqual(
        [],
      )
    })

    it('throws on non-ok HTTP response', async () => {
      mockFetch.mockResolvedValueOnce(
        new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } }),
      )
      const client = createMusicBrainzClient()
      await expect(client.getReleaseGroups(MOCK_ARTIST_MBID)).rejects.toThrow(/404/)
    })

    it('sends User-Agent header', async () => {
      mockFetch.mockResolvedValueOnce(makeJsonResponse({ 'release-groups': [] }))
      const client = createMusicBrainzClient()
      await client.getReleaseGroups(MOCK_ARTIST_MBID)

      const [, options] = mockFetch.mock.calls[0] as [string, RequestInit]
      expect((options.headers as Record<string, string>)['User-Agent']).toBe(USER_AGENT)
    })

    it('maps all standard release types correctly', async () => {
      mockFetch.mockResolvedValueOnce(makeJsonResponse(MOCK_RG_RESPONSE))
      const client = createMusicBrainzClient()
      const result = await client.getReleaseGroups(MOCK_ARTIST_MBID)

      const types = result.map((rg) => rg.type)
      expect(types).toContain('Album')
      expect(types).toContain('Single')
      expect(types).toContain('EP')
    })
  })

  describe('release-group pagination', () => {
    it('preserves secondary types across pages without narrowing the shared catalog', async () => {
      const firstPage = groups(0, 100).map((group) => ({ ...group, 'secondary-types': [] }))
      const laterPage = [
        { ...groups(100, 1)[0], 'secondary-types': ['Live'] },
        { ...groups(101, 1)[0], 'secondary-types': ['Compilation', 'Live'] },
        { ...groups(102, 1)[0], 'primary-type': 'EP', 'secondary-types': [] },
        ...groups(103, 1),
      ]
      for (const [offset, page] of [
        [0, firstPage],
        [100, laterPage],
      ] as const) {
        mockFetch.mockResolvedValueOnce(
          makeJsonResponse({
            'release-groups': page,
            'release-group-count': 104,
            'release-group-offset': offset,
          }),
        )
      }

      const result = await createMusicBrainzClient().getReleaseGroups(MOCK_ARTIST_MBID)

      expect(result).toHaveLength(104)
      expect(result[0]).toMatchObject({ secondaryTypes: [] })
      expect(result.slice(100)).toEqual([
        expect.objectContaining({ id: 'rg-100', type: 'Album', secondaryTypes: ['Live'] }),
        expect.objectContaining({
          id: 'rg-101',
          type: 'Album',
          secondaryTypes: ['Compilation', 'Live'],
        }),
        expect.objectContaining({ id: 'rg-102', type: 'EP', secondaryTypes: [] }),
        expect.objectContaining({ id: 'rg-103', type: 'Album' }),
      ])
      expect(result[103]?.secondaryTypes).toBeUndefined()
    })

    it.each([0, 99, 100, 101, 200, 10_000])(
      'retrieves all %i advertised groups through the shared request queue',
      async (count) => {
        const pages = Math.max(1, Math.ceil(count / 100))
        for (let page = 0; page < pages; page += 1) {
          mockFetch.mockResolvedValueOnce(
            makeJsonResponse({
              'release-groups': groups(page * 100, Math.min(100, count - page * 100)),
              'release-group-count': count,
              'release-group-offset': page * 100,
            }),
          )
        }

        const result = await createMusicBrainzClient().getReleaseGroups(MOCK_ARTIST_MBID, ['album'])
        expect(result.map((group) => group.id)).toEqual(groups(0, count).map((group) => group.id))
        expect(mockFetch).toHaveBeenCalledTimes(pages)
        expect(sharedAdd).toHaveBeenCalledTimes(pages)
        for (const [index, [url, options]] of mockFetch.mock.calls.entries()) {
          expect(Object.fromEntries(new URL(url).searchParams)).toEqual({
            artist: MOCK_ARTIST_MBID,
            type: 'album|ep|single',
            inc: 'aliases',
            fmt: 'json',
            limit: '100',
            offset: String(index * 100),
          })
          expect(options.headers['User-Agent']).toBe(USER_AGENT)
        }
      },
    )

    it.each([
      {
        name: 'short final page',
        pages: [groups(0, 100), groups(100, 1)],
        offsets: [0, 100],
        count: 101,
      },
      { name: 'empty final page', pages: [groups(0, 100), []], offsets: [0, 100], count: 100 },
      {
        name: 'overlapping IDs with raw offsets',
        pages: [
          groups(0, 100),
          [{ ...groups(99, 1)[0], title: 'Changed title' }, ...groups(100, 1)],
        ],
        offsets: [0, 100],
        count: 101,
      },
      {
        name: 'duplicates within a full page',
        pages: [[...groups(0, 99), ...groups(98, 1)], groups(99, 1)],
        offsets: [0, 100],
        count: 100,
      },
    ])('collects metadata-free pages with $name', async ({ pages, offsets, count }) => {
      for (const page of pages) {
        mockFetch.mockResolvedValueOnce(makeJsonResponse({ 'release-groups': page }))
      }
      const result = await createMusicBrainzClient().getReleaseGroups(MOCK_ARTIST_MBID)
      expect(result).toEqual(
        groups(0, count).map((group) => ({
          id: group.id,
          title: group.title,
          type: 'Album',
          firstReleaseDate: '2001-02-03',
        })),
      )
      expect(
        mockFetch.mock.calls.map(([url]) => Number(new URL(url).searchParams.get('offset'))),
      ).toEqual(offsets)
      for (const [url] of mockFetch.mock.calls) {
        expect(new URL(url).searchParams.get('type')).toBe('album|ep|single')
      }
    })

    it.each([
      ...(['release-group-count', 'release-group-offset'] as const).flatMap((key) =>
        [-1, 0.5, Number.MAX_SAFE_INTEGER + 1, '100', null].map((value) => ({
          name: `invalid ${key}: ${String(value)}`,
          pages: [{ 'release-groups': groups(0, 1), [key]: value }],
        })),
      ),
      {
        name: 'mismatched offset',
        pages: [{ 'release-groups': groups(0, 1), 'release-group-offset': 1 }],
      },
      { name: 'oversized page', pages: [{ 'release-groups': groups(0, 101) }] },
      ...[undefined, null, {}].map((value) => ({
        name: `malformed later release-groups: ${String(value)}`,
        pages: [{ 'release-groups': groups(0, 100) }, { 'release-groups': value }],
      })),
      {
        name: 'count smaller than page',
        pages: [{ 'release-groups': groups(0, 1), 'release-group-count': 0 }],
      },
      { name: 'empty first page with outstanding count', pages: [{ 'release-group-count': 1 }] },
      {
        name: 'premature empty page retaining the first count',
        pages: [{ 'release-groups': groups(0, 100), 'release-group-count': 101 }, {}],
      },
      {
        name: 'repeated full page',
        pages: [{ 'release-groups': groups(0, 100) }, { 'release-groups': groups(0, 100) }],
      },
      {
        name: 'short page with no new IDs',
        pages: [{ 'release-groups': groups(0, 100) }, { 'release-groups': groups(0, 1) }],
      },
      {
        name: 'changing count',
        pages: [
          { 'release-groups': groups(0, 100), 'release-group-count': 101 },
          { 'release-groups': groups(100, 1), 'release-group-count': 100 },
        ],
      },
      {
        name: 'later HTTP failure',
        pages: [{ 'release-groups': groups(0, 100) }, new Response('', { status: 404 })],
      },
      ...[undefined, 10_001].map((count) => ({
        name: `unproven completion at cap with count ${String(count)}`,
        pages: Array.from({ length: 100 }, (_, page) => ({
          'release-groups': groups(page * 100, 100),
          'release-group-count': count,
        })),
      })),
    ])('rejects incomplete results for $name', async ({ pages }) => {
      for (const page of pages) {
        mockFetch.mockResolvedValueOnce(page instanceof Response ? page : makeJsonResponse(page))
      }
      await expect(createMusicBrainzClient().getReleaseGroups(MOCK_ARTIST_MBID)).rejects.toThrow(
        /MusicBrainz/,
      )
      expect(mockFetch).toHaveBeenCalledTimes(pages.length)
    })

    it('retries a transient later page through the shared queue', async () => {
      vi.useFakeTimers()
      try {
        mockFetch.mockResolvedValueOnce(makeJsonResponse({ 'release-groups': groups(0, 100) }))
        mockFetch.mockResolvedValueOnce(
          new Response('', { status: 503, headers: { 'Retry-After': '1' } }),
        )
        mockFetch.mockResolvedValueOnce(makeJsonResponse({ 'release-groups': groups(100, 1) }))
        const pending = createMusicBrainzClient().getReleaseGroups(MOCK_ARTIST_MBID)
        await vi.runAllTimersAsync()
        expect(await pending).toHaveLength(101)
        expect(
          mockFetch.mock.calls.map(([url]) => new URL(url).searchParams.get('offset')),
        ).toEqual(['0', '100', '100'])
        expect(sharedAdd).toHaveBeenCalledTimes(3)
      } finally {
        vi.useRealTimers()
      }
    })

    it('includes only the missing studio album after 100 owned studio albums in coverage and gap-fill', async () => {
      const firstPage = groups(0, 100).map((group) => ({ ...group, 'secondary-types': [] }))
      mockFetch.mockResolvedValueOnce(
        makeJsonResponse({
          'release-groups': firstPage,
          'release-group-count': 103,
          'release-group-offset': 0,
        }),
      )
      mockFetch.mockResolvedValueOnce(
        makeJsonResponse({
          'release-groups': [
            { ...groups(100, 1)[0], 'secondary-types': [] },
            { ...groups(101, 1)[0], 'secondary-types': ['Live'] },
            { ...groups(102, 1)[0], 'secondary-types': ['Compilation'] },
          ],
          'release-group-count': 103,
          'release-group-offset': 100,
        }),
      )
      const service = createAlbumCoverageService({
        mbClient: createMusicBrainzClient(),
        store: {
          listOwnedAlbumsForArtist: async () =>
            firstPage.map((group) => ({
              source: 'plex',
              sourceAlbumId: group.id,
              albumMbid: group.id,
              title: group.title,
              releaseYear: 2001,
              primaryType: 'Album',
            })),
        },
      })

      const coverage = await service.getCoverageForArtist(7, MOCK_ARTIST_MBID)
      expect(coverage).toMatchObject({ ownedCount: 100, totalCount: 101 })
      expect(coverageToReleaseCandidates(coverage, 'Artist')).toEqual([
        expect.objectContaining({
          candidateType: 'release',
          releaseGroupMbid: 'rg-100',
          artistMbid: MOCK_ARTIST_MBID,
          name: 'Album 100',
        }),
      ])
    })
  })

  describe('retry behavior on transient errors', () => {
    // Fake timers so the exponential backoff sleeps resolve instantly instead
    // of burning seconds of real wall clock per test.
    beforeEach(() => {
      vi.useFakeTimers()
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    it.each([
      { name: '503 twice', failures: [503, 503] },
      { name: 'network error', failures: [new TypeError('fetch failed')] },
      { name: '429 with Retry-After', failures: [429] },
    ])('retries $name and returns the recovered response', async ({ failures }) => {
      for (const failure of failures) {
        if (failure instanceof Error) mockFetch.mockRejectedValueOnce(failure)
        else
          mockFetch.mockResolvedValueOnce(
            new Response('', {
              status: failure,
              headers: failure === 429 ? { 'retry-after': '0' } : {},
            }),
          )
      }
      mockFetch.mockResolvedValueOnce(makeJsonResponse({ artists: [] }))
      const pending = createMusicBrainzClient().searchArtist('flaky-artist')
      await vi.runAllTimersAsync()
      expect(await pending).toEqual({ artists: [] })
      expect(mockFetch).toHaveBeenCalledTimes(failures.length + 1)
    })

    it('keeps the exponential retry floor for Retry-After: 0', async () => {
      const started = Date.now()
      const attempts: number[] = []
      mockFetch
        .mockImplementationOnce(async () => {
          attempts.push(Date.now())
          return new Response('', { status: 503, headers: { 'Retry-After': '0' } })
        })
        .mockImplementationOnce(async () => {
          attempts.push(Date.now())
          return makeJsonResponse({ artists: [] })
        })
      const pending = createMusicBrainzClient().searchArtist('retry-floor')
      await vi.runAllTimersAsync()
      await pending
      expect(attempts[0]).toBe(started)
      expect((attempts[1] ?? 0) - (attempts[0] ?? 0)).toBeGreaterThanOrEqual(1000)
    })

    it('gives up after max retries and throws the final error', async () => {
      mockFetch.mockResolvedValue(new Response('', { status: 503 }))

      const client = createMusicBrainzClient()
      // Attach the rejection expectation before advancing timers so the
      // rejection is never unhandled.
      const assertion = expect(client.searchArtist('always-down')).rejects.toThrow(
        /MusicBrainz HTTP 503/,
      )
      await vi.runAllTimersAsync()
      await assertion
      expect(mockFetch).toHaveBeenCalledTimes(4)
    })

    it('does not retry on non-transient 4xx', async () => {
      mockFetch.mockResolvedValueOnce(new Response('', { status: 400 }))

      const client = createMusicBrainzClient()
      await expect(client.searchArtist('bad-query')).rejects.toThrow(/MusicBrainz HTTP 400/)
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })
  })
})

describe('redirects', () => {
  // MusicBrainz answers a merged artist's old MBID with a 301 to the surviving one.
  const OLD_MBID = '2ac199a1-a971-4158-b025-b8808d0b56e7'
  const NEW_MBID = '932df08c-fe75-45e7-9d09-2f5949972981'
  const OLD_PATH = `/artist/${OLD_MBID}?inc=tags%2Burl-rels%2Baliases&fmt=json`
  const NEW_PATH = `/artist/${NEW_MBID}?fmt=json&inc=tags%2Burl-rels%2Baliases`
  const MERGED_ARTIST = { id: NEW_MBID, name: 'Merged Artist' }
  const redirectTo = (location?: string) =>
    new Response(null, { status: 301, headers: location ? { location } : {} })

  afterEach(() => {
    mockFetch.mockReset()
  })

  it.each([
    { name: 'absolute URL', location: `${MB_BASE}${NEW_PATH}` },
    { name: 'relative path', location: `/ws/2${NEW_PATH}` },
  ])('follows a same-service redirect ($name) through the shared queue', async ({ location }) => {
    mockFetch
      .mockResolvedValueOnce(redirectTo(location))
      .mockResolvedValueOnce(makeJsonResponse(MERGED_ARTIST))

    expect(await createMusicBrainzClient().lookupArtist(OLD_MBID)).toEqual(MERGED_ARTIST)
    expect(mockFetch.mock.calls.map(([url]) => url)).toEqual([
      `${MB_BASE}${OLD_PATH}`,
      `${MB_BASE}${NEW_PATH}`,
    ])
    expect(sharedAdd).toHaveBeenCalledTimes(2)
  })

  it('caches the surviving artist under the MBID that was asked for', async () => {
    const entries = new Map<string, MusicBrainzCacheHit>()
    const cacheStore: MusicBrainzCacheStore = {
      get: vi.fn(async (key) => entries.get(key) ?? null),
      set: vi.fn(async (key: string, kind: MusicBrainzCacheKind, entry: MusicBrainzCacheEntry) => {
        entries.set(key, {
          ...entry,
          fetchedAt: Date.now(),
          expiresAt: Date.now() + MUSICBRAINZ_CACHE_TTL_MS[kind],
        })
      }),
    }
    mockFetch
      .mockResolvedValueOnce(redirectTo(`${MB_BASE}${NEW_PATH}`))
      .mockResolvedValueOnce(makeJsonResponse(MERGED_ARTIST))
    const client = createClient({ cacheStore })

    await client.lookupArtist(OLD_MBID)
    expect(await client.lookupArtist(OLD_MBID)).toEqual(MERGED_ARTIST)
    expect(mockFetch).toHaveBeenCalledTimes(2)
    expect(cacheStore.set).toHaveBeenCalledExactlyOnceWith(OLD_PATH, 'artist', {
      status: 200,
      body: MERGED_ARTIST,
    })
  })

  it.each([
    { name: 'another host', location: `https://mirror.example/ws/2${NEW_PATH}` },
    { name: 'plain HTTP', location: `http://musicbrainz.org/ws/2${NEW_PATH}` },
    { name: 'a path outside the API base', location: `https://musicbrainz.org/artist/${NEW_MBID}` },
    { name: 'nowhere (no Location)', location: undefined },
  ])('does not follow a redirect to $name or retry it', async ({ location }) => {
    mockFetch.mockResolvedValueOnce(redirectTo(location))

    await expect(createMusicBrainzClient().lookupArtist(OLD_MBID)).rejects.toThrow(
      /MusicBrainz HTTP 301/,
    )
    expect(mockFetch).toHaveBeenCalledOnce()
  })

  it('does not follow a mirror redirect onto public MusicBrainz', async () => {
    vi.stubEnv('DIGARR_MUSICBRAINZ_URL', 'http://mirror.example:5000/ws/2')
    vi.resetModules()
    try {
      const { createMusicBrainzClient: createMirrorClient } = await import(
        '@/core/clients/musicbrainz'
      )
      mockFetch.mockResolvedValueOnce(redirectTo(`${MB_BASE}${NEW_PATH}`))

      await expect(createMirrorClient().lookupArtist(OLD_MBID)).rejects.toThrow(
        /MusicBrainz HTTP 301/,
      )
      expect(mockFetch).toHaveBeenCalledExactlyOnceWith(
        `http://mirror.example:5000/ws/2${OLD_PATH}`,
        expect.objectContaining({ redirect: 'manual' }),
      )
    } finally {
      vi.unstubAllEnvs()
      vi.resetModules()
    }
  })

  it('gives up on a redirect loop after the usual attempts', async () => {
    mockFetch.mockImplementation(async () => redirectTo(`${MB_BASE}${OLD_PATH}`))

    await expect(createMusicBrainzClient().lookupArtist(OLD_MBID)).rejects.toThrow(
      /MusicBrainz HTTP 301/,
    )
    expect(mockFetch).toHaveBeenCalledTimes(4)
  })
})

describe('lookupRecording not-found detection', () => {
  const MBID_WITH_404 = '404aaaaa-0000-4000-8000-000000000404'

  it.each([
    { status: 404, result: null },
    { status: 400, result: 'throws' },
  ])('HTTP $status for an MBID containing 404', async ({ status, result }) => {
    mockFetch.mockResolvedValueOnce(new Response('', { status }))
    const client = createMusicBrainzClient()
    const call = client.lookupRecording(MBID_WITH_404)
    if (result === null) await expect(call).resolves.toBeNull()
    else await expect(call).rejects.toThrow(/HTTP 400/)
  })
})

describe('release-group artist fallback search', () => {
  it.each([
    { count: 1, length: 1, cached: true },
    { count: 0, length: 0, cached: true },
    { count: undefined, length: 1, cached: true },
    { count: 101, length: 1, cached: false },
    { count: undefined, length: 100, cached: false },
  ])(
    'caches only complete fallback searches: $count / $length',
    async ({ count, length, cached }) => {
      const entries = new Map<string, MusicBrainzCacheHit>()
      const cacheStore: MusicBrainzCacheStore = {
        get: vi.fn(async (key) => entries.get(key) ?? null),
        set: vi.fn(
          async (key: string, kind: MusicBrainzCacheKind, entry: MusicBrainzCacheEntry) => {
            entries.set(key, {
              ...entry,
              fetchedAt: Date.now(),
              expiresAt: Date.now() + MUSICBRAINZ_CACHE_TTL_MS[kind],
            })
          },
        ),
      }
      const body = {
        count,
        'release-groups': Array.from({ length }, () => ({
          title: 'One',
          'artist-credit': [{ artist: { id: MOCK_ARTIST_MBID, name: 'Bush' } }],
        })),
      }
      mockFetch.mockImplementation(async () => makeJsonResponse(body))
      const a = createClient({ cacheStore })
      const b = createClient({ cacheStore })
      expect(await a.searchReleaseGroups('One', ['Bush'])).toEqual(
        await b.searchReleaseGroups('One', ['Bush']),
      )
      expect(mockFetch).toHaveBeenCalledTimes(cached ? 1 : 2)
      expect(cacheStore.set).toHaveBeenCalledTimes(cached ? 1 : 0)
      if (cached) {
        expect(cacheStore.set).toHaveBeenCalledWith(
          expect.stringContaining('/release-group/?'),
          'artist-search',
          { status: 200, body: expect.any(Object) },
        )
        expect(MUSICBRAINZ_CACHE_TTL_MS['artist-search']).toBe(3 * 24 * 60 * 60 * 1000)
      }
    },
  )

  it('re-fetches a cached fallback search when bypassCache is set', async () => {
    const entries = new Map<string, MusicBrainzCacheHit>()
    const cacheStore: MusicBrainzCacheStore = {
      get: vi.fn(async (key) => entries.get(key) ?? null),
      set: vi.fn(async (key: string, kind: MusicBrainzCacheKind, entry: MusicBrainzCacheEntry) => {
        entries.set(key, {
          ...entry,
          fetchedAt: Date.now(),
          expiresAt: Date.now() + MUSICBRAINZ_CACHE_TTL_MS[kind],
        })
      }),
    }
    mockFetch.mockImplementation(async () => makeJsonResponse({ count: 0, 'release-groups': [] }))
    await createClient({ cacheStore }).searchReleaseGroups('One', ['Bush'])
    await createClient({ cacheStore }).searchReleaseGroups('One', ['Bush'], { bypassCache: true })
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })

  it('escapes query literals and uses the shared background queue', async () => {
    mockFetch.mockResolvedValueOnce(
      makeJsonResponse({
        count: 1,
        'release-groups': [
          { title: 'One', 'artist-credit': [{ artist: { id: MOCK_ARTIST_MBID, name: 'Bush' } }] },
        ],
      }),
    )
    const client = createClient({ priority: 'background' })
    const result = await client.searchReleaseGroups('One" OR *', ['A & Bush', 'A', 'Bush'])
    const url = new URL(mockFetch.mock.calls[0]?.[0])
    expect(url.pathname).toBe('/ws/2/release-group/')
    expect(url.searchParams.get('query')).toBe(
      'releasegroup:"One\\" OR \\*" AND (artist:"A \\& Bush" OR artist:"A" OR artist:"Bush")',
    )
    expect(url.searchParams.get('limit')).toBe('100')
    expect(result['release-groups'][0]?.['artist-credit'][0]?.artist.id).toBe(MOCK_ARTIST_MBID)
    expect(sharedAdd).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({ priority: 0 }),
    )
  })
})
