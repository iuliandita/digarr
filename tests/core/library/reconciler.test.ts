// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { type ReconcilerContext, reconcileArtist } from '@/core/library/reconciler'
import type { LibraryArtist } from '@/core/library/sources/types'

function makeCtx(overrides: Partial<ReconcilerContext> = {}): ReconcilerContext {
  return {
    userId: 1,
    overrides: new Map(),
    knownMbids: new Set(),
    mbClient: {
      searchArtist: vi.fn().mockResolvedValue({ artists: [] }),
      searchReleaseGroups: vi.fn().mockResolvedValue({ 'release-groups': [] }),
      getReleaseGroups: vi.fn().mockResolvedValue([]),
    },
    cacheLookup: vi.fn().mockResolvedValue([]),
    counts: {
      total: 0,
      matchedMbid: 0,
      matchedNameExact: 0,
      matchedNameAnchored: 0,
      matchedDisambiguated: 0,
      unreconciledAmbiguous: 0,
      unreconciledNoCandidate: 0,
      cacheHits: 0,
      mbApiCalls: 0,
      mbApiCallsFailed: 0,
    },
    ...overrides,
  }
}

const VALID_MBID = 'a74b1b7f-71a5-4011-9441-d0b5e4122711'
const OTHER_MBID = '8f6bd1e4-fbe1-4f50-aa9b-94c450ec0a11'

describe('reconcileArtist - Step 0 (override)', () => {
  it('returns matched row when override has correctMbid', async () => {
    const overrides = new Map([['plex:rk-1', { correctMbid: OTHER_MBID }]])
    const artist: LibraryArtist = { sourceArtistId: 'rk-1', name: 'Bush' }
    const result = await reconcileArtist(artist, 'plex', makeCtx({ overrides }))
    expect(result.mbid).toBe(OTHER_MBID)
    expect(result.matchMethod).toBe('mbid')
    expect(result.matchConfidence).toBe(1.0)
  })

  it('returns unreconciled with reason "override_skip" when override has null mbid', async () => {
    const overrides = new Map([['plex:rk-1', { correctMbid: null }]])
    const artist: LibraryArtist = { sourceArtistId: 'rk-1', name: 'Bush' }
    const result = await reconcileArtist(artist, 'plex', makeCtx({ overrides }))
    expect(result.mbid).toBeNull()
    expect(result.unreconciledReason).toBe('override_skip')
  })

  it('override beats source-provided MBID', async () => {
    const overrides = new Map([['plex:rk-1', { correctMbid: OTHER_MBID }]])
    const artist: LibraryArtist = { sourceArtistId: 'rk-1', name: 'Bush', mbid: VALID_MBID }
    const result = await reconcileArtist(artist, 'plex', makeCtx({ overrides }))
    expect(result.mbid).toBe(OTHER_MBID)
  })
})

describe('reconcileArtist - Step 1 (source-provided MBID)', () => {
  it('trusts source MBID when present and valid', async () => {
    const artist: LibraryArtist = { sourceArtistId: 'lid-1', name: 'Radiohead', mbid: VALID_MBID }
    const result = await reconcileArtist(artist, 'lidarr', makeCtx())
    expect(result.mbid).toBe(VALID_MBID)
    expect(result.matchMethod).toBe('mbid')
    expect(result.matchConfidence).toBe(1.0)
  })

  it('ignores invalid MBIDs and falls through to MB lookup', async () => {
    const ctx = makeCtx({
      mbClient: {
        searchArtist: vi.fn().mockResolvedValue({ artists: [] }),
        searchReleaseGroups: vi.fn().mockResolvedValue({ 'release-groups': [] }),
        getReleaseGroups: vi.fn().mockResolvedValue([]),
      },
    })
    const artist: LibraryArtist = { sourceArtistId: 'lid-1', name: 'Bogus', mbid: 'not-a-uuid' }
    const result = await reconcileArtist(artist, 'lidarr', ctx)
    expect(result.matchMethod).toBeNull() // unreconciled, fell through
    expect(ctx.mbClient.searchArtist).toHaveBeenCalled()
  })
})

describe('reconcileArtist - Step 2 (cache short-circuit)', () => {
  it('uses cache hit when exactly one match in library_artists by normalized name', async () => {
    const ctx = makeCtx({
      cacheLookup: vi
        .fn()
        .mockResolvedValue([{ mbid: VALID_MBID, name: 'Bush', source: 'lidarr' }]),
    })
    const artist: LibraryArtist = { sourceArtistId: 'rk-1', name: 'Bush' }
    const result = await reconcileArtist(artist, 'plex', ctx)
    expect(result.mbid).toBe(VALID_MBID)
    expect(result.matchMethod).toBe('name_anchored')
    expect(result.matchConfidence).toBe(0.85)
    expect(ctx.counts.cacheHits).toBe(1)
    expect(ctx.mbClient.searchArtist).not.toHaveBeenCalled()
  })

  it('falls through to MB API when cache returns multiple matches (ambiguous)', async () => {
    const ctx = makeCtx({
      cacheLookup: vi.fn().mockResolvedValue([
        { mbid: VALID_MBID, name: 'Bush', source: 'lidarr' },
        { mbid: OTHER_MBID, name: 'Bush', source: 'jellyfin' },
      ]),
    })
    const artist: LibraryArtist = { sourceArtistId: 'rk-1', name: 'Bush' }
    await reconcileArtist(artist, 'plex', ctx)
    expect(ctx.mbClient.searchArtist).toHaveBeenCalled()
  })

  it('returns unreconciled "no_candidate" when MB returns no normalized matches', async () => {
    const ctx = makeCtx({
      mbClient: {
        searchArtist: vi.fn().mockResolvedValue({ artists: [] }),
        searchReleaseGroups: vi.fn().mockResolvedValue({ 'release-groups': [] }),
        getReleaseGroups: vi.fn(),
      },
    })
    const artist: LibraryArtist = { sourceArtistId: 'rk-1', name: 'NonexistentBand' }
    const result = await reconcileArtist(artist, 'plex', ctx)
    expect(result.mbid).toBeNull()
    expect(result.unreconciledReason).toBe('no_candidate')
    expect(ctx.counts.unreconciledNoCandidate).toBe(1)
  })

  it('drops MB candidates whose normalized name does not equal the query', async () => {
    const ctx = makeCtx({
      mbClient: {
        // MB returns "Bush III" which normalizes differently from "Bush"
        searchArtist: vi.fn().mockResolvedValue({
          artists: [{ id: VALID_MBID, name: 'Bush III', score: 100 }],
        }),
        searchReleaseGroups: vi.fn().mockResolvedValue({ 'release-groups': [] }),
        getReleaseGroups: vi.fn(),
      },
    })
    const artist: LibraryArtist = { sourceArtistId: 'rk-1', name: 'Bush' }
    const result = await reconcileArtist(artist, 'plex', ctx)
    expect(result.mbid).toBeNull()
    expect(result.unreconciledReason).toBe('no_candidate')
  })
})

describe('reconcileArtist - Step 2 (alias and sort-name candidates)', () => {
  function ctxWith(artists: unknown[]) {
    return makeCtx({
      mbClient: {
        searchArtist: vi.fn().mockResolvedValue({ artists }),
        searchReleaseGroups: vi.fn().mockResolvedValue({ 'release-groups': [] }),
        getReleaseGroups: vi.fn().mockResolvedValue([]),
      },
    })
  }

  it('accepts a candidate whose alias equals the library name', async () => {
    const ctx = ctxWith([
      {
        id: VALID_MBID,
        name: 'IU',
        'sort-name': 'IU',
        score: 100,
        aliases: [
          { name: 'Lee Ji-eun', 'sort-name': 'Lee, Ji-eun', locale: 'en', primary: null },
          {
            name: '아이유',
            'sort-name': '아이유',
            locale: 'ko',
            type: 'Artist name',
            primary: true,
          },
        ],
      },
    ])
    const result = await reconcileArtist({ sourceArtistId: 'rk-1', name: '아이유' }, 'plex', ctx)
    expect(result.mbid).toBe(VALID_MBID)
    expect(result.matchMethod).toBe('name_exact')
    expect(ctx.counts.matchedNameExact).toBe(1)
  })

  it('accepts a candidate whose sort name equals the library name', async () => {
    const ctx = ctxWith([
      { id: VALID_MBID, name: 'Nick Cave', 'sort-name': 'Cave, Nick', score: 90 },
    ])
    const result = await reconcileArtist(
      { sourceArtistId: 'rk-1', name: 'Cave, Nick' },
      'plex',
      ctx,
    )
    expect(result.mbid).toBe(VALID_MBID)
  })

  it('rejects a candidate with no matching name, alias or sort name', async () => {
    const ctx = ctxWith([
      {
        id: VALID_MBID,
        name: 'BTS',
        'sort-name': 'BTS',
        score: 80,
        aliases: [{ name: 'Bangtan Boys' }, { 'sort-name': null }, null, { name: 42 }],
      },
    ])
    const result = await reconcileArtist({ sourceArtistId: 'rk-1', name: '블랙핑크' }, 'plex', ctx)
    expect(result.mbid).toBeNull()
    expect(result.unreconciledReason).toBe('no_candidate')
  })

  it('prefers a primary-name match over an alias match', async () => {
    const ctx = ctxWith([
      { id: OTHER_MBID, name: 'Someone Else', score: 100, aliases: [{ name: 'Bush' }] },
      { id: VALID_MBID, name: 'Bush', score: 90 },
    ])
    const result = await reconcileArtist({ sourceArtistId: 'rk-1', name: 'Bush' }, 'plex', ctx)
    expect(result.mbid).toBe(VALID_MBID)
    expect(result.matchMethod).toBe('name_exact')
  })

  it('returns ambiguous when several candidates match only by alias', async () => {
    const ctx = ctxWith([
      { id: VALID_MBID, name: 'Artist A', score: 100, aliases: [{ name: 'Shared' }] },
      { id: OTHER_MBID, name: 'Artist B', score: 95, 'sort-name': 'Shared' },
    ])
    const result = await reconcileArtist({ sourceArtistId: 'rk-1', name: 'Shared' }, 'plex', ctx)
    expect(result.mbid).toBeNull()
    expect(result.unreconciledReason).toBe('ambiguous')
  })
})

describe('reconcileArtist - Step 3 (anchoring)', () => {
  it('anchors when MB returns multiple candidates and one matches knownMbids', async () => {
    const ctx = makeCtx({
      knownMbids: new Set([VALID_MBID]),
      mbClient: {
        searchArtist: vi.fn().mockResolvedValue({
          artists: [
            { id: VALID_MBID, name: 'Bush', score: 100 },
            { id: OTHER_MBID, name: 'Bush', score: 90 },
          ],
        }),
        searchReleaseGroups: vi.fn().mockResolvedValue({ 'release-groups': [] }),
        getReleaseGroups: vi.fn(),
      },
    })
    const artist: LibraryArtist = { sourceArtistId: 'rk-1', name: 'Bush' }
    const result = await reconcileArtist(artist, 'plex', ctx)
    expect(result.mbid).toBe(VALID_MBID)
    expect(result.matchMethod).toBe('name_anchored')
    expect(result.matchConfidence).toBe(0.85)
    expect(ctx.counts.matchedNameAnchored).toBe(1)
  })

  it('does not anchor when zero candidates match knownMbids', async () => {
    const ctx = makeCtx({
      knownMbids: new Set(['other-mbid-not-matching']),
      mbClient: {
        searchArtist: vi.fn().mockResolvedValue({
          artists: [
            { id: VALID_MBID, name: 'Bush', score: 100 },
            { id: OTHER_MBID, name: 'Bush', score: 90 },
          ],
        }),
        searchReleaseGroups: vi.fn().mockResolvedValue({ 'release-groups': [] }),
        getReleaseGroups: vi.fn().mockResolvedValue([]),
      },
    })
    const artist: LibraryArtist = { sourceArtistId: 'rk-1', name: 'Bush' }
    const result = await reconcileArtist(artist, 'plex', ctx)
    // Will fall through to Step 5 disambiguation in Task 10. For now (Task 9),
    // since there's no album data, expect "ambiguous" - Task 10 may rewrite this.
    expect(result.matchMethod).toBeNull()
    expect(result.unreconciledReason).toBe('ambiguous')
  })

  it('falls through to ambiguous when 2+ candidates match knownMbids', async () => {
    const ctx = makeCtx({
      knownMbids: new Set([VALID_MBID, OTHER_MBID]),
      mbClient: {
        searchArtist: vi.fn().mockResolvedValue({
          artists: [
            { id: VALID_MBID, name: 'Bush', score: 100 },
            { id: OTHER_MBID, name: 'Bush', score: 90 },
          ],
        }),
        searchReleaseGroups: vi.fn().mockResolvedValue({ 'release-groups': [] }),
        getReleaseGroups: vi.fn().mockResolvedValue([]),
      },
    })
    const artist: LibraryArtist = { sourceArtistId: 'rk-1', name: 'Bush' }
    const result = await reconcileArtist(artist, 'plex', ctx)
    expect(result.matchMethod).toBeNull()
    expect(result.unreconciledReason).toBe('ambiguous')
  })
})

describe('reconcileArtist - Step 5 (album-overlap disambiguation)', () => {
  it('picks winner when album overlap is clear', async () => {
    const ctx = makeCtx({
      mbClient: {
        searchArtist: vi.fn().mockResolvedValue({
          artists: [
            { id: VALID_MBID, name: 'Bush', score: 100 },
            { id: OTHER_MBID, name: 'Bush', score: 90 },
          ],
        }),
        searchReleaseGroups: vi.fn().mockResolvedValue({ 'release-groups': [] }),
        getReleaseGroups: vi.fn().mockImplementation((mbid: string) => {
          if (mbid === VALID_MBID) {
            return Promise.resolve([
              { id: 'rg1', title: 'Sixteen Stone', type: 'Album' },
              { id: 'rg2', title: 'Razorblade Suitcase', type: 'Album' },
              { id: 'rg3', title: 'The Science of Things', type: 'Album' },
            ])
          }
          return Promise.resolve([{ id: 'rg9', title: 'Korean Album', type: 'Album' }])
        }),
      },
    })
    const artist: LibraryArtist = {
      sourceArtistId: 'rk-1',
      name: 'Bush',
      knownAlbumTitles: ['Sixteen Stone', 'Razorblade Suitcase'],
    }
    const result = await reconcileArtist(artist, 'plex', ctx)
    expect(result.mbid).toBe(VALID_MBID)
    expect(result.matchMethod).toBe('name_disambiguated')
    expect(result.matchConfidence).toBe(0.5)
    expect(ctx.counts.matchedDisambiguated).toBe(1)
  })

  it('returns ambiguous when no album data is available', async () => {
    const ctx = makeCtx({
      mbClient: {
        searchArtist: vi.fn().mockResolvedValue({
          artists: [
            { id: VALID_MBID, name: 'Bush', score: 100 },
            { id: OTHER_MBID, name: 'Bush', score: 90 },
          ],
        }),
        searchReleaseGroups: vi.fn().mockResolvedValue({ 'release-groups': [] }),
        getReleaseGroups: vi.fn(),
      },
    })
    const artist: LibraryArtist = {
      sourceArtistId: 'rk-1',
      name: 'Bush',
      knownAlbumTitles: [],
    }
    const result = await reconcileArtist(artist, 'plex', ctx)
    expect(result.matchMethod).toBeNull()
    expect(result.unreconciledReason).toBe('ambiguous')
    expect(ctx.mbClient.getReleaseGroups).not.toHaveBeenCalled()
  })

  it('returns ambiguous when overlap is not 2x runner-up', async () => {
    const ctx = makeCtx({
      mbClient: {
        searchArtist: vi.fn().mockResolvedValue({
          artists: [
            { id: VALID_MBID, name: 'Bush', score: 100 },
            { id: OTHER_MBID, name: 'Bush', score: 90 },
          ],
        }),
        searchReleaseGroups: vi.fn().mockResolvedValue({ 'release-groups': [] }),
        getReleaseGroups: vi.fn().mockImplementation((mbid: string) => {
          if (mbid === VALID_MBID) {
            return Promise.resolve([
              { id: 'rg1', title: 'Album One', type: 'Album' },
              { id: 'rg2', title: 'Album Two', type: 'Album' },
            ])
          }
          return Promise.resolve([
            { id: 'rg3', title: 'Album One', type: 'Album' },
            { id: 'rg4', title: 'Album Two', type: 'Album' },
          ])
        }),
      },
    })
    const artist: LibraryArtist = {
      sourceArtistId: 'rk-1',
      name: 'Bush',
      knownAlbumTitles: ['Album One', 'Album Two'],
    }
    const result = await reconcileArtist(artist, 'plex', ctx)
    expect(result.matchMethod).toBeNull()
    expect(result.unreconciledReason).toBe('ambiguous')
  })

  it('returns ambiguous for 1 vs 1 overlap', async () => {
    const ctx = makeCtx({
      mbClient: {
        searchArtist: vi.fn().mockResolvedValue({
          artists: [
            { id: VALID_MBID, name: 'Bush', score: 100 },
            { id: OTHER_MBID, name: 'Bush', score: 90 },
          ],
        }),
        searchReleaseGroups: vi.fn().mockResolvedValue({ 'release-groups': [] }),
        getReleaseGroups: vi
          .fn()
          .mockResolvedValue([{ id: 'rg1', title: 'Only One', type: 'Album' }]),
      },
    })
    const artist: LibraryArtist = {
      sourceArtistId: 'rk-1',
      name: 'Bush',
      knownAlbumTitles: ['Only One'],
    }
    const result = await reconcileArtist(artist, 'plex', ctx)
    expect(result.unreconciledReason).toBe('ambiguous')
  })
})

describe('reconcileArtist - MusicBrainz degradation', () => {
  it('returns unreconciled "lookup_failed" when searchArtist throws 503', async () => {
    const ctx = makeCtx({
      mbClient: {
        searchArtist: vi
          .fn()
          .mockRejectedValue(new Error('MusicBrainz HTTP 503 for /artist/?query=bush&fmt=json')),
        searchReleaseGroups: vi.fn().mockResolvedValue({ 'release-groups': [] }),
        getReleaseGroups: vi.fn(),
      },
    })
    const artist: LibraryArtist = { sourceArtistId: 'rk-1', name: 'Bush' }
    const result = await reconcileArtist(artist, 'plex', ctx)
    expect(result.mbid).toBeNull()
    expect(result.unreconciledReason).toBe('lookup_failed')
    expect(ctx.counts.mbApiCallsFailed).toBe(1)
    expect(ctx.counts.unreconciledLookupFailed).toBe(1)
    expect(ctx.counts.unreconciledNoCandidate).toBe(0)
    expect(ctx.mbClient.getReleaseGroups).not.toHaveBeenCalled()
  })

  it('does not promote a candidate when required disambiguation data fails', async () => {
    const ctx = makeCtx({
      mbClient: {
        searchArtist: vi.fn().mockResolvedValue({
          artists: [
            { id: VALID_MBID, name: 'Bush', score: 100 },
            { id: OTHER_MBID, name: 'Bush', score: 90 },
          ],
        }),
        searchReleaseGroups: vi.fn().mockResolvedValue({ 'release-groups': [] }),
        getReleaseGroups: vi.fn().mockImplementation((mbid: string) => {
          if (mbid === VALID_MBID) {
            return Promise.resolve([
              { id: 'rg1', title: 'Sixteen Stone', type: 'Album' },
              { id: 'rg2', title: 'Razorblade Suitcase', type: 'Album' },
            ])
          }
          return Promise.reject(new Error('MusicBrainz HTTP 503'))
        }),
      },
    })
    const artist: LibraryArtist = {
      sourceArtistId: 'rk-1',
      name: 'Bush',
      knownAlbumTitles: ['Sixteen Stone', 'Razorblade Suitcase'],
    }
    const result = await reconcileArtist(artist, 'plex', ctx)
    expect(result.mbid).toBeNull()
    expect(result.unreconciledReason).toBe('lookup_failed')
    expect(ctx.counts.mbApiCallsFailed).toBe(1)
    expect(ctx.counts.unreconciledLookupFailed).toBe(1)
    expect(ctx.counts.matchedDisambiguated).toBe(0)
    expect(ctx.counts.unreconciledNoCandidate).toBe(0)
    expect(ctx.counts.unreconciledAmbiguous).toBe(0)
  })

  it('classifies release-group lookup failures once per artist', async () => {
    const ctx = makeCtx({
      mbClient: {
        searchArtist: vi.fn().mockResolvedValue({
          artists: [
            { id: VALID_MBID, name: 'Bush', score: 100 },
            { id: OTHER_MBID, name: 'Bush', score: 90 },
          ],
        }),
        searchReleaseGroups: vi.fn().mockResolvedValue({ 'release-groups': [] }),
        getReleaseGroups: vi
          .fn()
          .mockRejectedValue(new Error('MusicBrainz HTTP 503 for /release-group?artist=...')),
      },
    })
    const artist: LibraryArtist = {
      sourceArtistId: 'rk-1',
      name: 'Bush',
      knownAlbumTitles: ['Album One', 'Album Two'],
    }
    const result = await reconcileArtist(artist, 'plex', ctx)
    expect(result.mbid).toBeNull()
    expect(result.unreconciledReason).toBe('lookup_failed')
    expect(ctx.counts.mbApiCallsFailed).toBe(2)
    expect(ctx.counts.unreconciledLookupFailed).toBe(1)
    expect(ctx.counts.unreconciledNoCandidate).toBe(0)
    expect(ctx.counts.unreconciledAmbiguous).toBe(0)
  })
})

describe('reconcileArtist - continuity', () => {
  it('treats one artist cached from several sources as a cache hit', async () => {
    const ctx = makeCtx({
      cacheLookup: vi.fn().mockResolvedValue([
        { mbid: VALID_MBID, name: 'Bush', source: 'lidarr' },
        { mbid: VALID_MBID, name: 'Bush', source: 'jellyfin' },
      ]),
    })
    const result = await reconcileArtist({ sourceArtistId: 'rk-1', name: 'Bush' }, 'plex', ctx)
    expect(result).toMatchObject({ mbid: VALID_MBID, matchMethod: 'name_anchored' })
    expect(ctx.counts.cacheHits).toBe(1)
    expect(ctx.mbClient.searchArtist).not.toHaveBeenCalled()
  })

  it.each([
    ['the same name', 'bush', { mbid: VALID_MBID, matchMethod: 'name_exact' }],
    ['a renamed artist', 'someone else', { mbid: null, unreconciledReason: 'lookup_failed' }],
  ])(
    'on MusicBrainz failure keeps the previous match only for %s',
    async (_label, previousName, expected) => {
      const ctx = makeCtx({
        cacheLookup: vi.fn().mockResolvedValue([
          { mbid: VALID_MBID, name: 'Bush', source: 'plex' },
          { mbid: OTHER_MBID, name: 'Bush', source: 'lidarr' },
        ]),
        previousMatches: new Map([
          [
            'rk-1',
            {
              nameNormalized: previousName,
              mbid: VALID_MBID,
              matchMethod: 'name_exact' as const,
              matchConfidence: 0.7,
            },
          ],
        ]),
        mbClient: {
          searchArtist: vi.fn().mockRejectedValue(new Error('MusicBrainz HTTP 503')),
          searchReleaseGroups: vi.fn().mockResolvedValue({ 'release-groups': [] }),
          getReleaseGroups: vi.fn(),
        },
      })
      const result = await reconcileArtist({ sourceArtistId: 'rk-1', name: 'Bush' }, 'plex', ctx)
      expect(result).toMatchObject(expected)
      expect(ctx.counts.mbApiCallsFailed).toBe(1)
    },
  )
})

describe('reconcileArtist - special-purpose album disambiguation', () => {
  it.each(['89ad4ac3-39f7-470e-963a-56509c546377', '125ec42a-7229-4250-afc5-e057484327fe'])(
    'does not fetch release groups for special-purpose candidate %s',
    async (mbid) => {
      const ctx = makeCtx({
        mbClient: {
          searchArtist: vi.fn().mockResolvedValue({
            artists: [
              { id: mbid, name: 'Shared Name' },
              { id: VALID_MBID, name: 'Shared Name' },
            ],
          }),
          searchReleaseGroups: vi.fn().mockResolvedValue({ 'release-groups': [] }),
          getReleaseGroups: vi.fn().mockResolvedValue([
            { id: 'album-1', title: 'One' },
            { id: 'album-2', title: 'Two' },
          ]),
        },
      })
      const result = await reconcileArtist(
        { sourceArtistId: 'src-1', name: 'Shared Name', knownAlbumTitles: ['One', 'Two'] },
        'plex',
        ctx,
      )
      expect(result.mbid).toBe(VALID_MBID)
      expect(ctx.mbClient.getReleaseGroups).toHaveBeenCalledExactlyOnceWith(VALID_MBID)
      expect(ctx.counts.mbApiCallsFailed).toBe(0)
    },
  )
})

describe('reconcileArtist - single album and Subsonic fallback', () => {
  const artist = { sourceArtistId: '1', name: 'Bush', knownAlbumTitles: ['Only One'] }
  const group = (title = 'Only One', id = VALID_MBID, name = 'Bush') => ({
    title,
    'artist-credit': [{ artist: { id, name } }],
  })

  it('accepts 1 vs 0 album overlap without a fallback search', async () => {
    const ctx = makeCtx()
    vi.mocked(ctx.mbClient.searchArtist).mockResolvedValue({
      artists: [
        { id: VALID_MBID, name: 'Bush', score: 100 },
        { id: OTHER_MBID, name: 'Bush', score: 100 },
      ],
    })
    vi.mocked(ctx.mbClient.getReleaseGroups).mockImplementation(async (id) =>
      id === VALID_MBID ? [{ id: 'rg1', title: 'Only One', type: 'Album' }] : [],
    )
    const result = await reconcileArtist(artist, 'subsonic', ctx)
    expect(result).toMatchObject({ mbid: VALID_MBID, matchMethod: 'name_disambiguated' })
    expect(ctx.mbClient.searchReleaseGroups).not.toHaveBeenCalled()
  })

  it('runs the album search for Music Assistant artists, but not for Plex', async () => {
    for (const [source, calls] of [
      ['music-assistant', 1],
      ['plex', 0],
    ] as const) {
      const ctx = makeCtx()
      vi.mocked(ctx.mbClient.searchArtist).mockResolvedValue({ artists: [] })
      await reconcileArtist(artist, source, ctx)
      expect(ctx.mbClient.searchReleaseGroups).toHaveBeenCalledTimes(calls)
    }
  })

  it.each([
    { source: 'Only One', catalog: 'Only One', type: 'Album', expected: VALID_MBID },
    { source: 'Only One', catalog: 'Only One', type: 'EP', expected: VALID_MBID },
    {
      source: 'Only One (Deluxe Edition)',
      catalog: 'Only One',
      type: 'Album',
      expected: VALID_MBID,
    },
    { source: 'Only One', catalog: 'Only One', type: 'Single', expected: null },
    { source: 'Only One (Acoustic)', catalog: 'Only One', type: 'Album', expected: null },
    { source: 'The Only One', catalog: 'Only One', type: 'Album', expected: null },
    ...[
      'Greatest Hits',
      'Best Of',
      'Live',
      'Demo',
      'Demos',
      'The Singles',
      'Hits',
      'Unplugged',
      'Büsh',
    ].map((title) => ({ source: title, catalog: title, type: 'Album', expected: null })),
  ])(
    'requires specific Album/EP evidence for $source against $catalog ($type)',
    async ({ source, catalog, type, expected }) => {
      const ctx = makeCtx()
      vi.mocked(ctx.mbClient.searchArtist).mockResolvedValue({
        artists: [
          { id: VALID_MBID, name: 'Bush', score: 100 },
          { id: OTHER_MBID, name: 'Bush', score: 90 },
        ],
      })
      vi.mocked(ctx.mbClient.getReleaseGroups).mockImplementation(async (id) =>
        id === VALID_MBID ? [{ id: 'rg1', title: catalog, type }] : [],
      )
      const result = await reconcileArtist({ ...artist, knownAlbumTitles: [source] }, 'plex', ctx)
      expect(result.mbid).toBe(expected)
      expect(result.unreconciledReason).toBe(expected ? undefined : 'ambiguous')
    },
  )

  it.each([
    { competitorType: 'Single', expected: VALID_MBID },
    { competitorType: 'Album', expected: null },
    { competitorType: 'EP', expected: null },
  ])(
    'counts only Album/EP evidence for the single-overlap runner-up ($competitorType)',
    async ({ competitorType, expected }) => {
      const ctx = makeCtx()
      vi.mocked(ctx.mbClient.searchArtist).mockResolvedValue({
        artists: [
          { id: VALID_MBID, name: 'Bush', score: 100 },
          { id: OTHER_MBID, name: 'Bush', score: 90 },
        ],
      })
      vi.mocked(ctx.mbClient.getReleaseGroups).mockImplementation(async (id) => [
        { id: 'rg1', title: 'Only One', type: id === VALID_MBID ? 'Album' : competitorType },
      ])
      expect((await reconcileArtist(artist, 'plex', ctx)).mbid).toBe(expected)
    },
  )

  it('preserves the existing two-overlap rule for singles and broad normalization', async () => {
    const ctx = makeCtx()
    vi.mocked(ctx.mbClient.searchArtist).mockResolvedValue({
      artists: [
        { id: VALID_MBID, name: 'Bush', score: 100 },
        { id: OTHER_MBID, name: 'Bush', score: 90 },
      ],
    })
    vi.mocked(ctx.mbClient.getReleaseGroups).mockImplementation(async (id) =>
      id === VALID_MBID
        ? [
            { id: 'rg1', title: 'Live', type: 'Single' },
            { id: 'rg2', title: 'Only One', type: 'Single' },
          ]
        : [],
    )
    expect(
      (
        await reconcileArtist(
          { ...artist, knownAlbumTitles: ['Live', 'The Only One (Acoustic)'] },
          'plex',
          ctx,
        )
      ).mbid,
    ).toBe(VALID_MBID)
  })

  it.each([2, 3])('scores album overlap across all %i candidates', async (count) => {
    const ctx = makeCtx()
    const ids = [VALID_MBID, OTHER_MBID, '11111111-1111-4111-8111-111111111111'].slice(0, count)
    vi.mocked(ctx.mbClient.searchArtist).mockResolvedValue({
      artists: ids.map((id, i) => ({ id, name: 'Bush', score: 100 - i })),
    })
    vi.mocked(ctx.mbClient.getReleaseGroups).mockImplementation(async (id) =>
      id === ids[count - 1] ? [{ id: 'rg1', title: 'Only One', type: 'Album' }] : [],
    )
    expect((await reconcileArtist(artist, 'subsonic', ctx)).mbid).toBe(ids[count - 1])
    expect(vi.mocked(ctx.mbClient.getReleaseGroups).mock.calls.map(([id]) => id)).toEqual(ids)
    expect(ctx.mbClient.searchReleaseGroups).not.toHaveBeenCalled()
  })

  it('skips overlap scoring with more than three candidates and uses the fallback', async () => {
    const ctx = makeCtx()
    const ids = [
      VALID_MBID,
      OTHER_MBID,
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
    ]
    vi.mocked(ctx.mbClient.searchArtist).mockResolvedValue({
      artists: ids.map((id, i) => ({ id, name: 'Bush', score: 100 - i })),
    })
    vi.mocked(ctx.mbClient.getReleaseGroups).mockResolvedValue([
      { id: 'rg1', title: 'Only One', type: 'Album' },
    ])
    expect((await reconcileArtist(artist, 'subsonic', ctx)).unreconciledReason).toBe('ambiguous')
    expect(ctx.mbClient.getReleaseGroups).not.toHaveBeenCalled()
    expect(ctx.mbClient.searchReleaseGroups).toHaveBeenCalled()
  })

  it.each([
    { label: 'one exact album', results: [[group()]], expected: VALID_MBID },
    { label: 'two agreeing albums', results: [[group()], [group('Second')]], expected: VALID_MBID },
    {
      label: 'conflicting albums',
      results: [[group()], [group('Second', OTHER_MBID)]],
      expected: null,
    },
    { label: 'missing second album', results: [[group()], []], expected: null },
    { label: 'wrong album', results: [[group('Other')]], expected: null },
    { label: 'wrong artist', results: [[group('Only One', VALID_MBID, 'Other')]], expected: null },
    {
      label: 'ambiguous credits',
      results: [[group(), group('Only One', OTHER_MBID)]],
      expected: null,
    },
    { label: 'invalid MBID', results: [[group('Only One', 'bad-id')]], expected: null },
    {
      label: 'special artist',
      results: [[group('Only One', '89ad4ac3-39f7-470e-963a-56509c546377')]],
      expected: null,
    },
  ])('handles $label', async ({ results, expected }) => {
    const ctx = makeCtx()
    const search = vi.mocked(ctx.mbClient.searchReleaseGroups)
    for (const groups of results) search.mockResolvedValueOnce({ 'release-groups': groups })
    const input = {
      ...artist,
      knownAlbumTitles: results.length === 2 ? ['Only One', 'Second', 'Third'] : ['Only One'],
    }
    const result = await reconcileArtist(input, 'subsonic', ctx)
    expect(result.mbid).toBe(expected)
    expect(result.matchMethod).toBe(expected ? 'name_disambiguated' : null)
    expect(search).toHaveBeenCalledTimes(results.length)
    expect(ctx.counts.mbApiCalls).toBe(1 + results.length)
    expect(ctx.counts.matchedDisambiguated).toBe(expected ? 1 : 0)
  })

  it.each(['A & Bush', 'A, Bush'])(
    'matches a combined credit only in fallback: %s',
    async (name) => {
      const ctx = makeCtx()
      vi.mocked(ctx.mbClient.searchReleaseGroups)
        .mockResolvedValueOnce({ 'release-groups': [group()] })
        .mockResolvedValueOnce({ 'release-groups': [group('Second')] })
      expect(
        (
          await reconcileArtist(
            { ...artist, name, knownAlbumTitles: ['Only One', 'Second'] },
            'subsonic',
            ctx,
          )
        ).mbid,
      ).toBe(VALID_MBID)
      expect(ctx.mbClient.searchArtist).toHaveBeenCalledWith(
        name === 'A & Bush' ? 'a and bush' : 'a, bush',
      )
      expect(ctx.mbClient.searchReleaseGroups).toHaveBeenCalledWith('Only One', [name, 'A', 'Bush'])
    },
  )

  it.each([
    { titles: ['Only One'], credits: ['Bush'], expected: null },
    { titles: ['Only One', 'Second'], credits: ['Bush', 'Other'], expected: null },
    { titles: ['Only One', 'Second'], credits: ['Bush', 'Bush'], expected: VALID_MBID },
    { titles: ['Only One'], credits: ['A & Bush'], expected: VALID_MBID },
    { titles: ['Only One'], credits: ['Harry'], name: 'Tom, Dick & Harry', expected: null },
    {
      titles: ['Only One', 'Second'],
      credits: ['Harry', 'Harry'],
      name: 'Tom, Dick & Harry',
      expected: VALID_MBID,
    },
  ])(
    'requires two agreeing albums for part credits: $titles / $credits',
    async ({ titles, credits, name, expected }) => {
      const ctx = makeCtx()
      for (const [index, title] of titles.entries()) {
        vi.mocked(ctx.mbClient.searchReleaseGroups).mockResolvedValueOnce({
          'release-groups': [group(title, VALID_MBID, credits[index])],
        })
      }
      expect(
        (
          await reconcileArtist(
            { ...artist, name: name ?? 'A & Bush', knownAlbumTitles: titles },
            'subsonic',
            ctx,
          )
        ).mbid,
      ).toBe(expected)
      expect(ctx.mbClient.searchReleaseGroups).toHaveBeenCalledTimes(titles.length)
    },
  )

  it('rejects two separately credited parts instead of choosing the first', async () => {
    const ctx = makeCtx()
    vi.mocked(ctx.mbClient.searchReleaseGroups).mockResolvedValue({
      'release-groups': [
        {
          title: 'Only One',
          'artist-credit': [
            { artist: { id: VALID_MBID, name: 'Bush' } },
            { artist: { id: OTHER_MBID, name: 'A' } },
          ],
        },
      ],
    })
    expect(
      (await reconcileArtist({ ...artist, name: 'A & Bush' }, 'subsonic', ctx)).mbid,
    ).toBeNull()
  })

  it('normalizes album/credited names and queries at most two distinct albums', async () => {
    const ctx = makeCtx()
    vi.mocked(ctx.mbClient.searchReleaseGroups)
      .mockResolvedValueOnce({
        'release-groups': [
          {
            title: 'ONLY ONE',
            'artist-credit': [{ name: 'Büsh', artist: { id: VALID_MBID, name: 'Different' } }],
          },
        ],
      })
      .mockResolvedValueOnce({ 'release-groups': [group('Second')] })
    const result = await reconcileArtist(
      { ...artist, knownAlbumTitles: [' ', 'Only One', 'ONLY ONE', 'Second', 'Third'] },
      'subsonic',
      ctx,
    )
    expect(result.mbid).toBe(VALID_MBID)
    expect(ctx.mbClient.searchReleaseGroups).toHaveBeenCalledTimes(2)
  })

  it('uses the fallback after album overlap remains tied', async () => {
    const ctx = makeCtx()
    vi.mocked(ctx.mbClient.searchArtist).mockResolvedValue({
      artists: [
        { id: VALID_MBID, name: 'Bush', score: 100 },
        { id: OTHER_MBID, name: 'Bush', score: 100 },
      ],
    })
    vi.mocked(ctx.mbClient.getReleaseGroups).mockResolvedValue([
      { id: 'rg1', title: 'Only One', type: 'Album' },
    ])
    vi.mocked(ctx.mbClient.searchReleaseGroups).mockResolvedValue({ 'release-groups': [group()] })
    expect((await reconcileArtist(artist, 'subsonic', ctx)).mbid).toBe(VALID_MBID)
    expect(ctx.counts.unreconciledAmbiguous).toBe(0)
  })

  it.each([VALID_MBID, '11111111-1111-4111-8111-111111111111'])(
    'requires an ambiguous fallback identity to belong to the candidate set: %s',
    async (mbid) => {
      const ctx = makeCtx()
      vi.mocked(ctx.mbClient.searchArtist).mockResolvedValue({
        artists: [
          { id: VALID_MBID, name: 'Bush', score: 100 },
          { id: OTHER_MBID, name: 'Bush', score: 90 },
        ],
      })
      vi.mocked(ctx.mbClient.searchReleaseGroups).mockResolvedValue({
        'release-groups': [group('Only One', mbid)],
      })
      const result = await reconcileArtist(artist, 'subsonic', ctx)
      expect(result.mbid).toBe(mbid === VALID_MBID ? mbid : null)
      expect(result.unreconciledReason).toBe(mbid === VALID_MBID ? undefined : 'ambiguous')
      expect(ctx.counts.matchedDisambiguated).toBe(mbid === VALID_MBID ? 1 : 0)
    },
  )

  it('rejects a truncated later search despite an earlier match', async () => {
    const ctx = makeCtx()
    vi.mocked(ctx.mbClient.searchReleaseGroups)
      .mockResolvedValueOnce({ 'release-groups': [group()] })
      .mockResolvedValueOnce({ count: 101, 'release-groups': [group('Second')] })
    expect(
      (
        await reconcileArtist(
          { ...artist, knownAlbumTitles: ['Only One', 'Second'] },
          'subsonic',
          ctx,
        )
      ).mbid,
    ).toBeNull()
  })

  it('retains the previous match on a fallback lookup failure', async () => {
    const ctx = makeCtx({
      previousMatches: new Map([
        [
          '1',
          {
            nameNormalized: 'bush',
            mbid: VALID_MBID,
            matchMethod: 'name_disambiguated',
            matchConfidence: 0.5,
          },
        ],
      ]),
    })
    vi.mocked(ctx.mbClient.searchReleaseGroups).mockRejectedValue(new Error('MusicBrainz HTTP 503'))
    expect((await reconcileArtist(artist, 'subsonic', ctx)).mbid).toBe(VALID_MBID)
    expect(ctx.counts.mbApiCallsFailed).toBe(1)
  })

  it.each(['lidarr', 'plex'])('does not add fallback searches for %s', async (source) => {
    const ctx = makeCtx()
    expect((await reconcileArtist(artist, source, ctx)).unreconciledReason).toBe('no_candidate')
    expect(ctx.mbClient.searchReleaseGroups).not.toHaveBeenCalled()
  })
})
