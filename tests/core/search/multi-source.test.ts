// @vitest-environment node

import { describe, expect, it, vi } from 'vitest'
import type { MergedSearchResult, SearchResult, SearchSource } from '@/core/search/multi-source'
import { multiSourceSearch } from '@/core/search/multi-source'
import { createMusicBrainzSearchSource } from '@/core/search/sources/musicbrainz'

function makeSource(id: string, results: SearchResult[], available = true): SearchSource {
  return {
    id,
    name: id,
    available,
    search: vi.fn(async (_query: string, limit: number) => results.slice(0, limit)),
  }
}

const mbid1 = '11111111-1111-1111-1111-111111111111'
const mbid2 = '22222222-2222-2222-2222-222222222222'

describe('multiSourceSearch', () => {
  it('fans out to multiple sources and merges by MBID', async () => {
    const r1: SearchResult = {
      name: 'Portishead',
      mbid: mbid1,
      images: [{ url: 'https://img.a/p.jpg', source: 'a' }],
      genres: ['trip-hop'],
      popularity: 80,
      sourceId: 'a',
      sourceUrl: 'https://a.com/portishead',
    }
    const r2: SearchResult = {
      name: 'Portishead',
      mbid: mbid1,
      images: [{ url: 'https://img.b/p.jpg', source: 'b' }],
      genres: ['downtempo'],
      sourceId: 'b',
      sourceUrl: 'https://b.com/portishead',
    }
    const src1 = makeSource('a', [r1])
    const src2 = makeSource('b', [r2])

    const results = await multiSourceSearch('portishead', [src1, src2])

    expect(results).toHaveLength(1)
    expect(results[0]?.name).toBe('Portishead')
    expect(results[0]?.mbid).toBe(mbid1)
    expect(results[0]?.sources).toHaveLength(2)
    // Images from both sources should be merged
    expect(results[0]?.images).toHaveLength(2)
    // Genres should be merged (deduped)
    expect(results[0]?.genres).toContain('trip-hop')
    expect(results[0]?.genres).toContain('downtempo')
    expect(src1.search).toHaveBeenCalledWith(
      'portishead',
      expect.any(Number),
      expect.any(AbortSignal),
    )
    expect(src2.search).toHaveBeenCalledWith(
      'portishead',
      expect.any(Number),
      expect.any(AbortSignal),
    )
  })

  it('deduplicates by lowercase name when MBID missing', async () => {
    const r1: SearchResult = {
      name: 'Massive Attack',
      images: [],
      genres: ['trip-hop'],
      sourceId: 'a',
    }
    const r2: SearchResult = {
      name: 'massive attack',
      images: [],
      genres: ['electronic'],
      sourceId: 'b',
    }
    const results = await multiSourceSearch('massive attack', [
      makeSource('a', [r1]),
      makeSource('b', [r2]),
    ])
    expect(results).toHaveLength(1)
    expect(results[0]?.sources).toHaveLength(2)
  })

  it('skips unavailable sources', async () => {
    const available = makeSource('a', [
      { name: 'Burial', images: [], genres: ['dubstep'], sourceId: 'a' },
    ])
    const unavailable = makeSource('b', [], false)

    const results = await multiSourceSearch('burial', [available, unavailable])
    expect(unavailable.search).not.toHaveBeenCalled()
    expect(results).toHaveLength(1)
  })

  it('marks inLibrary and inRecommendations from provided sets', async () => {
    const r1: SearchResult = {
      name: 'Grouper',
      mbid: mbid1,
      images: [],
      genres: ['ambient'],
      sourceId: 'a',
    }
    const r2: SearchResult = {
      name: 'Burial',
      mbid: mbid2,
      images: [],
      genres: ['dubstep'],
      sourceId: 'a',
    }
    const r3: SearchResult = {
      name: 'Unknown Artist',
      images: [],
      genres: [],
      sourceId: 'a',
    }

    const results = await multiSourceSearch('test', [makeSource('a', [r1, r2, r3])], {
      libraryMbids: new Set([mbid1]),
      recMbids: new Set([mbid2]),
    })

    const grouper = results.find((r) => r.name === 'Grouper')
    const burial = results.find((r) => r.name === 'Burial')
    const unknown = results.find((r) => r.name === 'Unknown Artist')

    expect(grouper?.inLibrary).toBe(true)
    expect(grouper?.inRecommendations).toBe(false)
    expect(burial?.inLibrary).toBe(false)
    expect(burial?.inRecommendations).toBe(true)
    expect(unknown?.inLibrary).toBe(false)
    expect(unknown?.inRecommendations).toBe(false)
  })

  it('handles source errors gracefully - one fails, others succeed', async () => {
    const good = makeSource('a', [
      { name: 'Portishead', mbid: mbid1, images: [], genres: [], sourceId: 'a' },
    ])
    const bad: SearchSource = {
      id: 'bad',
      name: 'bad',
      available: true,
      search: vi.fn().mockRejectedValue(new Error('network error')),
    }

    const results = await multiSourceSearch('portishead', [good, bad])
    expect(results).toHaveLength(1)
    expect(results[0]?.name).toBe('Portishead')
  })

  it('sorts by source count descending', async () => {
    const r1: SearchResult = {
      name: 'Artist A',
      mbid: mbid1,
      images: [],
      genres: [],
      sourceId: 'a',
    }
    const r2: SearchResult = {
      name: 'Artist B',
      mbid: mbid2,
      images: [],
      genres: [],
      sourceId: 'a',
    }
    const r3: SearchResult = {
      name: 'Artist A',
      mbid: mbid1,
      images: [],
      genres: [],
      sourceId: 'b',
    }

    const results = await multiSourceSearch('test', [
      makeSource('a', [r1, r2]),
      makeSource('b', [r3]),
    ])
    // Artist A appears in 2 sources, Artist B in 1 - A should come first
    expect(results[0]?.name).toBe('Artist A')
    expect(results[1]?.name).toBe('Artist B')
  })

  it('keeps the most probable exact match ahead of noisier multi-source matches', async () => {
    const exact: SearchResult = {
      name: 'Scorpions',
      mbid: mbid1,
      images: [],
      genres: ['rock'],
      sourceId: 'musicbrainz',
    }
    const noisyA: SearchResult = {
      name: 'Scorpions Tribute Band',
      mbid: mbid2,
      images: [{ url: 'https://img.example/noisy.jpg', source: 'deezer' }],
      genres: ['rock'],
      listeners: 500_000,
      sourceId: 'deezer',
    }
    const noisyB: SearchResult = {
      name: 'Scorpions Tribute Band',
      mbid: mbid2,
      images: [],
      genres: ['hard rock'],
      sourceId: 'bandcamp',
    }

    const results = await multiSourceSearch('scorpions', [
      makeSource('musicbrainz', [exact]),
      makeSource('deezer', [noisyA]),
      makeSource('bandcamp', [noisyB]),
    ])

    expect(results[0]?.name).toBe('Scorpions')
    expect(results[1]?.name).toBe('Scorpions Tribute Band')
    expect(results[1]?.sources).toHaveLength(2)
  })

  it('respects limit', async () => {
    const manyResults: SearchResult[] = Array.from({ length: 30 }, (_, i) => ({
      name: `Artist ${i}`,
      images: [],
      genres: [],
      sourceId: 'a',
    }))
    const results = await multiSourceSearch('test', [makeSource('a', manyResults)], { limit: 10 })
    expect(results.length).toBeLessThanOrEqual(10)
  })

  it('returns empty array when no sources are available', async () => {
    const results = await multiSourceSearch('test', [makeSource('a', [], false)])
    expect(results).toEqual([])
  })

  it('returns empty when every source fails', async () => {
    const failing = (id: string): SearchSource => ({
      id,
      name: id,
      available: true,
      search: vi.fn().mockRejectedValue(new Error(`${id} is down`)),
    })
    const results = await multiSourceSearch('anything', [failing('spotify'), failing('deezer')])
    expect(results).toEqual([])
  })

  it('returns empty array when sources return no results', async () => {
    const results = await multiSourceSearch('zzznomatch', [makeSource('a', [])])
    expect(results).toEqual([])
  })

  it('folds a name-only row into the MBID row and combines library flags', async () => {
    const withMbid = makeSource('a', [
      { name: 'Portishead', mbid: mbid1, images: [], genres: [], sourceId: 'a' },
    ])
    const nameOnly = makeSource('b', [
      { name: ' portishead ', images: [], genres: [], sourceId: 'b' },
    ])
    const results = await multiSourceSearch('portishead', [withMbid, nameOnly], {
      libraryMbids: new Set([mbid1]),
    })
    expect(results).toHaveLength(1)
    expect(results[0]).toMatchObject({ mbid: mbid1, inLibrary: true })
    expect(results[0]?.sources.map((s) => s.id).sort()).toEqual(['a', 'b'])
  })

  it.each([
    ['first', true],
    ['second', false],
  ])('keeps the MusicBrainz disambiguation when it merges %s', async (_label, mbFirst) => {
    const mb = makeSource('musicbrainz', [
      {
        name: 'Nirvana',
        mbid: mbid1,
        disambiguation: '1960s band from the UK',
        images: [],
        genres: [],
        sourceId: 'musicbrainz',
      },
    ])
    const deezer = makeSource('deezer', [
      { name: 'Nirvana', mbid: mbid1, images: [], genres: [], sourceId: 'deezer' },
    ])
    const results = await multiSourceSearch('nirvana', mbFirst ? [mb, deezer] : [deezer, mb])
    expect(results).toHaveLength(1)
    expect(results[0]?.disambiguation).toBe('1960s band from the UK')
  })

  it.each<[string, Partial<SearchResult>, Partial<SearchResult>, Partial<MergedSearchResult>]>([
    ['popularity only on the second row', {}, { popularity: 5 }, { popularity: 5 }],
    ['popularity only on the first row', { popularity: 5 }, {}, { popularity: 5 }],
    ['the higher popularity', { popularity: 3 }, { popularity: 7 }, { popularity: 7 }],
    ['a lone negative popularity', {}, { popularity: -1 }, { popularity: -1 }],
    ['listeners only on the second row', {}, { listeners: 9 }, { listeners: 9 }],
    ['the higher listeners', { listeners: 9 }, { listeners: 4 }, { listeners: 9 }],
    [
      'the later disambiguation over an empty one',
      { disambiguation: '' },
      { disambiguation: 'b' },
      { disambiguation: 'b' },
    ],
    [
      'the first non-empty disambiguation',
      { disambiguation: 'a' },
      { disambiguation: 'b' },
      { disambiguation: 'a' },
    ],
    [
      'deduplicated images in order',
      { images: [{ url: 'u1', source: 'a' }] },
      {
        images: [
          { url: 'u2', source: 'b' },
          { url: 'u1', source: 'b' },
          { url: 'u2', source: 'b' },
        ],
      },
      {
        images: [
          { url: 'u1', source: 'a' },
          { url: 'u2', source: 'b' },
        ],
      },
    ],
    [
      'deduplicated genres in order',
      { genres: ['x'] },
      { genres: ['y', 'x', 'y'] },
      { genres: ['x', 'y'] },
    ],
  ])('merges same-MBID rows keeping %s', async (_label, first, second, expected) => {
    const base = { name: 'Nirvana', mbid: mbid1, images: [], genres: [] }
    const src = makeSource('a', [
      { ...base, sourceId: 'a', ...first },
      { ...base, sourceId: 'b', ...second },
    ])
    const results = await multiSourceSearch('nirvana', [src])
    expect(results).toHaveLength(1)
    expect(results[0]).toMatchObject(expected)
    expect(results[0]?.sources.map((s) => s.id)).toEqual(['a', 'b'])
  })

  const nirvana = (mbid: string, mbTagVotes?: number): SearchResult => ({
    name: 'Nirvana',
    mbid,
    images: [],
    genres: [],
    sourceId: 'mb',
    mbTagVotes,
  })
  // Nine same-name MusicBrainz artists; the source returns eight, cutting the 10-vote ninth.
  const nineMbid = (i: number) => `00000000-0000-0000-0000-00000000000${i}`
  const nineNirvanas = createMusicBrainzSearchSource({
    searchArtist: async () => ({
      artists: Array.from({ length: 9 }, (_, i) => ({
        id: nineMbid(i),
        name: 'Nirvana',
        score: 100 - i,
        tags: [{ name: 'rock', count: i === 0 ? 40 : i === 8 ? 10 : 0 }],
      })),
    }),
  })
  const rowKey = (r: MergedSearchResult) =>
    `${r.name}|${r.mbid ?? '-'}|${r.sources.map((s) => s.id).join('+')}`

  it.each<[string, string, SearchResult[] | SearchSource, string, number | undefined, string[]]>([
    [
      'keeps it separate and last without tag votes',
      'nirvana',
      [nirvana(mbid1), nirvana(mbid2)],
      'nirvana',
      undefined,
      [`Nirvana|${mbid1}|mb`, `Nirvana|${mbid2}|mb`, 'nirvana|-|deezer'],
    ],
    [
      'keeps it separate and last when no row dominates',
      'nirvana',
      [nirvana(mbid1, 40), nirvana(mbid2, 10)],
      'nirvana',
      undefined,
      [`Nirvana|${mbid1}|mb`, `Nirvana|${mbid2}|mb`, 'nirvana|-|deezer'],
    ],
    [
      'folds it into the row with dominant tag votes',
      'nirvana',
      [nirvana(mbid1, 126), nirvana(mbid2, 2)],
      'nirvana',
      undefined,
      [`Nirvana|${mbid1}|mb+deezer`, `Nirvana|${mbid2}|mb`],
    ],
    [
      'judges folding over every candidate under limit 1',
      'nirvana',
      [nirvana(mbid1, 40), nirvana(mbid2, 10)],
      'nirvana',
      1,
      [`Nirvana|${mbid1}|mb`],
    ],
    [
      'counts a same-name MusicBrainz artist the source cut from its rows',
      'nirvana',
      nineNirvanas,
      'nirvana',
      undefined,
      [
        ...Array.from({ length: 8 }, (_, i) => `Nirvana|${nineMbid(i)}|musicbrainz`),
        'nirvana|-|deezer',
      ],
    ],
    [
      'does not demote an unrelated name-only row on a prefix query',
      'star',
      [
        { ...nirvana(mbid1), name: 'Stargazer' },
        { ...nirvana(mbid2), name: 'Starlight' },
      ],
      'Starfall',
      2,
      ['Starfall|-|deezer', `Stargazer|${mbid1}|mb`],
    ],
  ])(
    'name-only row beside MBID rows: %s',
    async (_label, query, mbRows, deezerName, limit, expected) => {
      const nameOnly = makeSource('deezer', [
        { name: deezerName, images: [], genres: [], popularity: 99, sourceId: 'deezer' },
      ])
      const results = await multiSourceSearch(
        query,
        [nameOnly, Array.isArray(mbRows) ? makeSource('musicbrainz', mbRows) : mbRows],
        {
          limit,
        },
      )
      expect(results.map(rowKey)).toEqual(expected)
      expect(results.every((r) => !('mbTagVotes' in r) && !('mbRivalVotes' in r))).toBe(true)
    },
  )

  it.each([
    ['東京事変', '東京事変'],
    ['Кино', 'кино'],
  ])('keeps the exact non-Latin match under a tight limit: %s', async (query, name) => {
    const src = makeSource('a', [
      { name: `${name} extra words`, mbid: mbid2, images: [], genres: [], sourceId: 'a' },
      { name, mbid: mbid1, images: [], genres: [], sourceId: 'a' },
    ])
    const results = await multiSourceSearch(query, [src], { limit: 1 })
    expect(results.map((r) => r.mbid)).toEqual([mbid1])
  })
})

describe('multiSourceSearch cancellation', () => {
  function stalledSource() {
    const signals: AbortSignal[] = []
    const source: SearchSource = {
      ...makeSource('stalled', []),
      search: (_query, _limit, signal) => {
        if (signal) signals.push(signal)
        return new Promise(() => {})
      },
    }
    return { source, signals }
  }

  it('aborts a source that passes the timeout', async () => {
    vi.useFakeTimers()
    try {
      const { source, signals } = stalledSource()
      const pending = multiSourceSearch('slow', [source])
      await vi.advanceTimersByTimeAsync(5000)
      await expect(pending).resolves.toEqual([])
      expect(signals[0]?.aborted).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('aborts running sources and skips waiting ones when the caller disconnects', async () => {
    const running = [stalledSource(), stalledSource(), stalledSource()]
    const waiting = makeSource('waiting', [])
    const caller = new AbortController()
    const pending = multiSourceSearch('gone', [...running.map((r) => r.source), waiting], {
      signal: caller.signal,
    })
    await vi.waitFor(() => expect(running.every((r) => r.signals.length === 1)).toBe(true))
    caller.abort()
    await expect(pending).rejects.toThrow()
    expect(running.every((r) => r.signals[0]?.aborted)).toBe(true)
    expect(waiting.search).not.toHaveBeenCalled()
  })

  it('hands the signal to the MusicBrainz client', async () => {
    const searchArtist = vi.fn(async () => ({ artists: [] }))
    await multiSourceSearch('burial', [createMusicBrainzSearchSource({ searchArtist })])
    expect(searchArtist).toHaveBeenCalledWith('burial', { signal: expect.any(AbortSignal) })
  })
})
