// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { moodMixStrategy } from '@/core/playlists/strategies/mood-mix'

const artists = [
  { name: 'Jazz Act', mbid: '1', score: 0.9, genres: ['cool jazz'] },
  { name: 'Soul Act', mbid: '2', score: 0.8, genres: ['neo-soul'] },
  { name: 'Rock Act', mbid: '3', score: 0.7, genres: ['rock'] },
]

async function select(mood: string) {
  const getApprovedArtists = vi.fn().mockResolvedValue(artists)
  const picked = await moodMixStrategy.selectArtists({ getApprovedArtists } as never, {
    size: 25,
    mood,
  })
  return { names: picked.map((a) => a.name), query: getApprovedArtists.mock.calls[0]?.[0] }
}

describe('mood mix keywords', () => {
  it('matches artists for any comma-separated keyword', async () => {
    const { names, query } = await select('Jazz, soul; , jazz')
    expect(names).toEqual(['Jazz Act', 'Soul Act'])
    expect(query.genreKeywords).toEqual(['jazz', 'soul'])
  })

  it('keeps a mood without commas as one phrase', async () => {
    expect((await select('jazz soul')).names).toEqual([])
  })
})
