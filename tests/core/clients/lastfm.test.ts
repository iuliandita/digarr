// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { HttpError } from '@/core/clients/http'
import { createLastFmClient } from '@/core/clients/lastfm'

// Mock the HTTP client module so we never hit a real server.
const mockGet = vi.fn()

vi.mock('@/core/clients/http', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/core/clients/http')>()
  return {
    ...actual,
    createHttpClient: vi.fn(() => ({
      get: mockGet,
      post: vi.fn(),
      put: vi.fn(),
      delete: vi.fn(),
    })),
  }
})

const { createHttpClient } = await import('@/core/clients/http')

const TEST_USERNAME = 'testuser'
const TEST_API_KEY = 'deadbeef1234'

beforeEach(() => {
  vi.clearAllMocks()
})

describe('createLastFmClient', () => {
  describe('constructor', () => {
    it('creates an HTTP client with the Last.fm base URL', () => {
      createLastFmClient(TEST_USERNAME, TEST_API_KEY)
      expect(createHttpClient).toHaveBeenCalledOnce()
      const config = vi.mocked(createHttpClient).mock.calls[0]?.[0]
      expect(config?.baseUrl).toBe('https://ws.audioscrobbler.com/2.0/')
    })
  })

  describe('error bodies', () => {
    it('throws the Last.fm message when the response carries an error', async () => {
      mockGet.mockResolvedValueOnce({
        error: 6,
        message: 'The artist you supplied could not be found',
      })
      const client = createLastFmClient(TEST_USERNAME, TEST_API_KEY)
      await expect(client.getSimilarArtists('Nobody')).rejects.toThrow(
        'The artist you supplied could not be found',
      )
    })

    it('throws on an HTTP 200 error body with a non-numeric code', async () => {
      mockGet.mockResolvedValueOnce({ error: 'oops', message: 'odd' })
      const client = createLastFmClient(TEST_USERNAME, TEST_API_KEY)
      await expect(client.getSimilarArtists('Nobody')).rejects.toThrow('Last.fm error oops')
    })

    it.each([
      {
        name: 'a non-numeric error body on 403 rethrows the HttpError',
        status: 403,
        body: { error: 'forbidden', message: 'nope' },
        expected: { name: 'HttpError', message: 'HTTP 403' },
      },
      {
        name: 'error 29 on 429 carries the HTTP status',
        status: 429,
        body: { error: 29, message: 'Rate limit exceeded' },
        expected: {
          name: 'LastFmApiError',
          message: 'Last.fm error 29 (HTTP 429): Rate limit exceeded',
        },
      },
    ])('$name', async ({ status, body, expected }) => {
      mockGet.mockRejectedValueOnce(
        new HttpError(status, JSON.stringify(body), 'https://ws.audioscrobbler.com/'),
      )
      const client = createLastFmClient(TEST_USERNAME, TEST_API_KEY)
      const err = await client.getSimilarArtists('Nobody').catch((e: unknown) => e)
      expect(err).toBeInstanceOf(Error)
      expect((err as Error).name).toBe(expected.name)
      expect((err as Error).message).toContain(expected.message)
    })
  })

  describe('getSimilarArtists(artist)', () => {
    it('GETs artist.getSimilar with api_key in query params', async () => {
      mockGet.mockResolvedValueOnce({
        similarartists: {
          artist: [
            { name: 'Portishead', match: '0.82', mbid: 'some-mbid' },
            { name: 'Massive Attack', match: '0.75', mbid: '' },
          ],
        },
      })
      const client = createLastFmClient(TEST_USERNAME, TEST_API_KEY)
      const result = await client.getSimilarArtists('Radiohead')
      expect(mockGet).toHaveBeenCalledWith(expect.stringContaining('method=artist.getSimilar'))
      expect(mockGet).toHaveBeenCalledWith(expect.stringContaining(`api_key=${TEST_API_KEY}`))
      expect(mockGet).toHaveBeenCalledWith(expect.stringContaining('artist=Radiohead'))
      expect(result).toHaveLength(2)
      expect(result[0]).toMatchObject({
        name: 'Portishead',
        mbid: 'some-mbid',
        similarityScore: 0.82,
        source: 'lastfm',
      })
      expect(result[1]).toMatchObject({
        name: 'Massive Attack',
        similarityScore: 0.75,
        source: 'lastfm',
      })
    })

    it('accepts an optional mbid parameter', async () => {
      mockGet.mockResolvedValueOnce({ similarartists: { artist: [] } })
      const client = createLastFmClient(TEST_USERNAME, TEST_API_KEY)
      await client.getSimilarArtists('Radiohead', 'a74b1b7f-71a5-4011-9441-d0b5e4122711')
      expect(mockGet).toHaveBeenCalledWith(
        expect.stringContaining('mbid=a74b1b7f-71a5-4011-9441-d0b5e4122711'),
      )
    })

    const MBID = 'a74b1b7f-71a5-4011-9441-d0b5e4122711'
    const notFound = { error: 6, message: 'The artist you supplied could not be found' }

    it.each([
      {
        name: 'mbid + error 6 retries by name',
        mbid: MBID,
        firstError: notFound,
        info: { artist: { mbid: MBID.toUpperCase() } },
        calls: 3,
        outcome: 'resolves',
      },
      {
        name: 'mbid + error 6 on HTTP 404 retries by name',
        mbid: MBID,
        firstError: notFound,
        firstStatus: 404,
        info: { artist: {} },
        calls: 3,
        outcome: 'resolves',
      },
      {
        name: 'name retry drops results when getInfo reports another mbid',
        mbid: MBID,
        firstError: notFound,
        info: { artist: { mbid: '5b11f4ce-a62d-471e-81fc-a69a8278c7da' } },
        calls: 3,
        outcome: 'empty',
      },
      {
        name: 'name retry keeps results when getInfo fails',
        mbid: MBID,
        firstError: notFound,
        info: notFound,
        calls: 3,
        outcome: 'resolves',
      },
      {
        name: 'mbid + other error does not retry',
        mbid: MBID,
        firstError: { error: 29, message: 'Rate limit exceeded' },
        calls: 1,
        outcome: 'Rate limit exceeded',
      },
      {
        name: 'no mbid + error 6 does not retry',
        mbid: undefined,
        firstError: notFound,
        calls: 1,
        outcome: 'could not be found',
      },
    ])('$name', async ({ mbid, firstError, firstStatus, info, calls, outcome }) => {
      if (firstStatus) {
        mockGet.mockRejectedValueOnce(
          new HttpError(firstStatus, JSON.stringify(firstError), 'https://ws.audioscrobbler.com/'),
        )
      } else {
        mockGet.mockResolvedValueOnce(firstError)
      }
      if (calls === 3) {
        mockGet.mockResolvedValueOnce({
          similarartists: { artist: [{ name: 'Portishead', match: '0.8', mbid: '' }] },
        })
        mockGet.mockResolvedValueOnce(info)
      }
      const client = createLastFmClient(TEST_USERNAME, TEST_API_KEY)
      const call = client.getSimilarArtists('Radiohead', mbid)
      if (outcome === 'resolves' || outcome === 'empty') {
        await expect(call).resolves.toEqual(
          outcome === 'empty' ? [] : [expect.objectContaining({ name: 'Portishead' })],
        )
        expect(mockGet.mock.calls[1]?.[0]).toContain('artist=Radiohead')
        expect(mockGet.mock.calls[1]?.[0]).not.toContain('mbid=')
        expect(mockGet.mock.calls[2]?.[0]).toContain('method=artist.getInfo')
        expect(mockGet.mock.calls[2]?.[0]).toContain('artist=Radiohead')
      } else {
        await expect(call).rejects.toThrow(outcome)
      }
      expect(mockGet).toHaveBeenCalledTimes(calls)
    })

    it('returns empty array when no similar artists found', async () => {
      mockGet.mockResolvedValueOnce({ similarartists: { artist: [] } })
      const client = createLastFmClient(TEST_USERNAME, TEST_API_KEY)
      const result = await client.getSimilarArtists('UnknownBand')
      expect(result).toEqual([])
    })
  })

  describe('getTopArtists(period)', () => {
    it('GETs user.getTopArtists with correct period and api_key', async () => {
      mockGet.mockResolvedValueOnce({
        topartists: {
          artist: [
            { name: 'Radiohead', mbid: 'mbid-rh', playcount: '123' },
            { name: 'Portishead', mbid: '', playcount: '77' },
          ],
        },
      })
      const client = createLastFmClient(TEST_USERNAME, TEST_API_KEY)
      const result = await client.getTopArtists('7day')
      expect(mockGet).toHaveBeenCalledWith(expect.stringContaining('method=user.getTopArtists'))
      expect(mockGet).toHaveBeenCalledWith(expect.stringContaining(`user=${TEST_USERNAME}`))
      expect(mockGet).toHaveBeenCalledWith(expect.stringContaining('period=7day'))
      expect(mockGet).toHaveBeenCalledWith(expect.stringContaining(`api_key=${TEST_API_KEY}`))
      expect(result).toHaveLength(2)
      expect(result[0]).toMatchObject({
        name: 'Radiohead',
        mbid: 'mbid-rh',
        playCount: 123,
        source: 'lastfm',
      })
    })

    it('handles all valid period values', async () => {
      const periods = ['7day', '1month', '3month', '6month', '12month', 'overall'] as const
      for (const period of periods) {
        mockGet.mockResolvedValueOnce({ topartists: { artist: [] } })
        const client = createLastFmClient(TEST_USERNAME, TEST_API_KEY)
        await client.getTopArtists(period)
        expect(mockGet).toHaveBeenCalledWith(expect.stringContaining(`period=${period}`))
        vi.clearAllMocks()
      }
    })
  })

  describe('getRecentTracks()', () => {
    it('GETs user.getRecentTracks with api_key and limit=50', async () => {
      mockGet.mockResolvedValueOnce({
        recenttracks: {
          track: [
            { artist: { '#text': 'Radiohead' }, name: 'Creep' },
            { artist: { '#text': 'Portishead' }, name: 'Sour Times' },
          ],
        },
      })
      const client = createLastFmClient(TEST_USERNAME, TEST_API_KEY)
      const result = await client.getRecentTracks()
      expect(mockGet).toHaveBeenCalledWith(expect.stringContaining('method=user.getRecentTracks'))
      expect(mockGet).toHaveBeenCalledWith(expect.stringContaining(`user=${TEST_USERNAME}`))
      expect(mockGet).toHaveBeenCalledWith(expect.stringContaining(`api_key=${TEST_API_KEY}`))
      expect(mockGet).toHaveBeenCalledWith(expect.stringContaining('limit=50'))
      expect(result).toHaveLength(2)
      expect(result[0]).toMatchObject({ artist: { '#text': 'Radiohead' }, name: 'Creep' })
    })
  })

  describe('getTopArtistsByTag(tag, limit)', () => {
    it('fetches tag.gettopartists with correct params', async () => {
      mockGet.mockResolvedValueOnce({
        topartists: {
          artist: [
            { name: 'Portishead', mbid: 'mbid-pt', listeners: '1200000' },
            { name: 'Massive Attack', mbid: 'mbid-ma', listeners: '980000' },
          ],
        },
      })
      const client = createLastFmClient(TEST_USERNAME, TEST_API_KEY)
      const result = await client.getTopArtistsByTag('trip-hop')

      expect(mockGet).toHaveBeenCalledWith(expect.stringContaining('method=tag.gettopartists'))
      expect(mockGet).toHaveBeenCalledWith(expect.stringContaining('tag=trip-hop'))
      expect(mockGet).toHaveBeenCalledWith(expect.stringContaining(`api_key=${TEST_API_KEY}`))
      expect(mockGet).toHaveBeenCalledWith(expect.stringContaining('format=json'))
      expect(result).toHaveLength(2)
      expect(result[0]).toEqual({ name: 'Portishead', mbid: 'mbid-pt', listeners: 1200000 })
    })

    it('uses default limit of 20', async () => {
      mockGet.mockResolvedValueOnce({ topartists: { artist: [] } })
      const client = createLastFmClient(TEST_USERNAME, TEST_API_KEY)
      await client.getTopArtistsByTag('electronic')

      expect(mockGet).toHaveBeenCalledWith(expect.stringContaining('limit=20'))
    })

    it('passes custom limit', async () => {
      mockGet.mockResolvedValueOnce({ topartists: { artist: [] } })
      const client = createLastFmClient(TEST_USERNAME, TEST_API_KEY)
      await client.getTopArtistsByTag('ambient', 10)

      expect(mockGet).toHaveBeenCalledWith(expect.stringContaining('limit=10'))
    })

    it('returns empty array when topartists is missing', async () => {
      mockGet.mockResolvedValueOnce({})
      const client = createLastFmClient(TEST_USERNAME, TEST_API_KEY)
      const result = await client.getTopArtistsByTag('unknowntag')
      expect(result).toEqual([])
    })

    it('converts listeners to number and omits empty mbid', async () => {
      mockGet.mockResolvedValueOnce({
        topartists: {
          artist: [{ name: 'Boards of Canada', mbid: '', listeners: '450000' }],
        },
      })
      const client = createLastFmClient(TEST_USERNAME, TEST_API_KEY)
      const result = await client.getTopArtistsByTag('idm')
      expect(result[0]).toEqual({ name: 'Boards of Canada', mbid: undefined, listeners: 450000 })
    })
  })

  describe('getArtistTopTags(artist, mbid, limit)', () => {
    it('maps positive artist.getTopTags results and prefers an MBID', async () => {
      mockGet.mockResolvedValueOnce({
        toptags: {
          tag: [
            { name: 'trip hop', count: '100' },
            { name: 'electronic', count: 42 },
            { name: 'downtempo', count: '30' },
            { name: 'seen live', count: '0' },
          ],
        },
      })
      const client = createLastFmClient(TEST_USERNAME, TEST_API_KEY)

      await expect(client.getArtistTopTags('Portishead', 'mbid-pt', 2)).resolves.toEqual([
        'trip hop',
        'electronic',
      ])
      expect(mockGet).toHaveBeenCalledWith(expect.stringContaining('method=artist.getTopTags'))
      expect(mockGet).toHaveBeenCalledWith(expect.stringContaining('artist=Portishead'))
      expect(mockGet).toHaveBeenCalledWith(expect.stringContaining('mbid=mbid-pt'))
      expect(mockGet).toHaveBeenCalledWith(expect.stringContaining('limit=2'))
    })
  })

  describe('testConnection()', () => {
    it('returns success:true when getTopArtists resolves', async () => {
      mockGet.mockResolvedValueOnce({
        topartists: {
          artist: [
            { name: 'Radiohead', mbid: '', playcount: '10' },
            { name: 'Portishead', mbid: '', playcount: '5' },
          ],
        },
      })
      const client = createLastFmClient(TEST_USERNAME, TEST_API_KEY)
      const result = await client.testConnection()
      expect(result.success).toBe(true)
      expect(typeof result.message).toBe('string')
      expect(result.details).toMatchObject({ artistCount: 2 })
    })

    it('returns success:false with error message when getTopArtists rejects', async () => {
      mockGet.mockRejectedValueOnce(new Error('API key invalid'))
      const client = createLastFmClient(TEST_USERNAME, TEST_API_KEY)
      const result = await client.testConnection()
      expect(result.success).toBe(false)
      expect(result.message).toMatch(/API key invalid/)
    })

    it('explains that a rejected free-account key needs Last.fm Pro', async () => {
      mockGet.mockRejectedValueOnce(
        new HttpError(
          403,
          '{"error":33,"message":"Pro Required"}',
          'https://ws.audioscrobbler.com',
        ),
      )
      const result = await createLastFmClient(TEST_USERNAME, TEST_API_KEY).testConnection()
      expect(result).toEqual({
        success: false,
        message: expect.stringMatching(/does not have Last\.fm Pro.*ListenBrainz/),
      })
    })
  })

  describe('getTopAlbumsForArtist(artist, mbid, limit)', () => {
    it('GETs artist.getTopAlbums with api_key and maps playcount to popularity', async () => {
      mockGet.mockResolvedValueOnce({
        topalbums: {
          album: [
            { name: 'OK Computer', playcount: 12345, mbid: 'okc-mbid' },
            { name: 'Kid A', playcount: 9876, mbid: '' },
          ],
        },
      })
      const client = createLastFmClient(TEST_USERNAME, TEST_API_KEY)
      const result = await client.getTopAlbumsForArtist('Radiohead')

      expect(mockGet).toHaveBeenCalledWith(expect.stringContaining('method=artist.getTopAlbums'))
      expect(mockGet).toHaveBeenCalledWith(expect.stringContaining('artist=Radiohead'))
      expect(mockGet).toHaveBeenCalledWith(expect.stringContaining(`api_key=${TEST_API_KEY}`))
      expect(result).toHaveLength(2)
      expect(result[0]).toEqual({ title: 'OK Computer', popularity: 12345, mbid: 'okc-mbid' })
      expect(result[1]).toEqual({ title: 'Kid A', popularity: 9876, mbid: undefined })
    })

    it('passes mbid when provided (prefers it over name)', async () => {
      mockGet.mockResolvedValueOnce({ topalbums: { album: [] } })
      const client = createLastFmClient(TEST_USERNAME, TEST_API_KEY)
      await client.getTopAlbumsForArtist('Radiohead', 'a74b1b7f-71a5-4011-9441-d0b5e4122711')
      expect(mockGet).toHaveBeenCalledWith(
        expect.stringContaining('mbid=a74b1b7f-71a5-4011-9441-d0b5e4122711'),
      )
    })

    it('uses a default limit and accepts a custom one', async () => {
      mockGet.mockResolvedValueOnce({ topalbums: { album: [] } })
      const client = createLastFmClient(TEST_USERNAME, TEST_API_KEY)
      await client.getTopAlbumsForArtist('Radiohead', undefined, 10)
      expect(mockGet).toHaveBeenCalledWith(expect.stringContaining('limit=10'))
    })

    it('parses string playcounts and tolerates missing values', async () => {
      mockGet.mockResolvedValueOnce({
        topalbums: {
          album: [{ name: 'Amnesiac', playcount: '4567', mbid: 'amn-mbid' }, { name: 'The Bends' }],
        },
      })
      const client = createLastFmClient(TEST_USERNAME, TEST_API_KEY)
      const result = await client.getTopAlbumsForArtist('Radiohead')
      expect(result[0]).toEqual({ title: 'Amnesiac', popularity: 4567, mbid: 'amn-mbid' })
      expect(result[1]).toEqual({ title: 'The Bends', popularity: 0, mbid: undefined })
    })

    it('returns empty array when topalbums is missing', async () => {
      mockGet.mockResolvedValueOnce({})
      const client = createLastFmClient(TEST_USERNAME, TEST_API_KEY)
      const result = await client.getTopAlbumsForArtist('UnknownBand')
      expect(result).toEqual([])
    })
  })
})
