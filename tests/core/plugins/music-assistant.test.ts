// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createMusicAssistantSource } from '@/core/plugins/music-assistant'

const getFavorites = vi.fn()
const getSimilarArtists = vi.fn()

vi.mock('@/core/clients/music-assistant', () => ({
  createMusicAssistantClient: () => ({
    getFavorites,
    getSimilarArtists,
    testConnection: vi.fn(),
  }),
}))

describe('music-assistant DiscoverySource', () => {
  it('weights favorite artists over albums over tracks', async () => {
    getFavorites.mockResolvedValue({
      artists: [{ name: 'Sade', mbid: 'mbid-sade' }],
      albumArtists: [{ name: 'Bill Withers' }, { name: 'Various Artists' }],
      trackArtists: ['Supermax', 'Supermax', 'Birdy', 'sade'].map((name) => ({ name })),
    })
    const artists = await createMusicAssistantSource('http://ma:8095', 't').getTopArtists()
    expect(artists.map((a) => [a.name, a.preferenceScore, a.playCount])).toEqual([
      ['Sade', 1, 2],
      ['Bill Withers', 0.6, 1],
      ['Supermax', 0.4, 2],
      ['Birdy', 0.3, 1],
    ])
    expect(artists[0]?.mbid).toBe('mbid-sade')
  })

  it('caps track-only artists below an album and honours the limit', async () => {
    getFavorites.mockResolvedValue({
      artists: [],
      albumArtists: [],
      trackArtists: [...Array(20).fill({ name: 'Many' }), { name: 'One' }],
    })
    const artists = await createMusicAssistantSource('http://ma:8095', 't').getTopArtists(1)
    expect(artists).toHaveLength(1)
    expect(artists[0]).toMatchObject({ name: 'Many', preferenceScore: 0.5 })
  })

  it('scores similar artists by position', async () => {
    getSimilarArtists.mockResolvedValue([{ name: 'First', mbid: 'mbid-1' }, { name: 'Second' }])
    const similar = await createMusicAssistantSource('http://ma:8095', 't').getSimilarArtists(
      'Sade',
    )
    expect(similar).toEqual([
      { name: 'First', mbid: 'mbid-1', similarityScore: 0.9, source: 'music-assistant' },
      { name: 'Second', similarityScore: 0.875, source: 'music-assistant' },
    ])
  })

  it('drops the capabilities that are switched off', () => {
    const make = (options: { favoriteSeeds?: boolean; similarArtists?: boolean }) =>
      createMusicAssistantSource('http://ma:8095', 't', options).capabilities
    expect(make({})).toEqual(['topArtists', 'similarArtists'])
    expect(make({ favoriteSeeds: false })).toEqual(['similarArtists'])
    expect(make({ similarArtists: false })).toEqual(['topArtists'])
  })
})
