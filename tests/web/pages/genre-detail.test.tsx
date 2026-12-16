// @vitest-environment jsdom

import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '@/web/lib/i18n'

vi.mock('@/web/lib/api', () => ({
  getGenre: vi.fn(),
  getGenreArtists: vi.fn(),
  getUserPreferences: vi.fn().mockResolvedValue({ dismissedHints: [] }),
  quickDiscover: vi.fn().mockResolvedValue({ message: 'ok' }),
  updateUserPreferences: vi.fn(),
  warmArtists: vi.fn().mockResolvedValue(undefined),
}))

import { getGenre, getGenreArtists, quickDiscover } from '@/web/lib/api'
import { PreviewContext } from '@/web/lib/preview-context'
import { GenreDetailPage } from '@/web/pages/genre-detail'
import { createTestQueryClient } from '../helpers/query'
import { installMemoryLocalStorage } from '../helpers/storage'

const preview = {
  play: vi.fn(),
  stop: vi.fn(),
  startLocalPlayback: vi.fn(() => 0),
  isCurrentPlayback: vi.fn(() => true),
  hasPreview: () => false,
  currentMbid: null,
  playing: false,
  globalPlayId: 0,
  volume: 1,
  setVolume: vi.fn(),
  applePreviews: 'off',
} as unknown as NonNullable<React.ContextType<typeof PreviewContext>>

describe('GenreDetailPage quick discover', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    installMemoryLocalStorage({ 'digarr-locale': 'en' })
  })

  it.each([
    [
      'with its MBID',
      'a74b1b7f-71a5-4011-9441-d0b5e4122711',
      'a74b1b7f-71a5-4011-9441-d0b5e4122711',
    ],
    ['without an MBID', '', undefined],
  ])('queues a recommended artist %s', async (_label, mbid, expectedMbid) => {
    vi.mocked(getGenre).mockResolvedValue({
      id: 1,
      name: 'Shoegaze',
      slug: 'shoegaze',
      artistCount: 0,
      subGenres: [],
      libraryArtists: [],
    } as never)
    vi.mocked(getGenreArtists).mockResolvedValue({
      artists: [
        {
          name: 'Slowdive',
          mbid,
          imageUrl: null,
          score: 0.9,
          genres: null,
          aiReasoning: null,
          streamingUrls: null,
        },
      ],
    })

    render(
      <I18nProvider>
        <QueryClientProvider client={createTestQueryClient()}>
          <PreviewContext.Provider value={preview}>
            <MemoryRouter initialEntries={['/genres/shoegaze']}>
              <Routes>
                <Route path="/genres/:slug" element={<GenreDetailPage />} />
              </Routes>
            </MemoryRouter>
          </PreviewContext.Provider>
        </QueryClientProvider>
      </I18nProvider>,
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Recommended' }))
    fireEvent.click(await screen.findByRole('button', { name: '+ Queue' }))

    await waitFor(() => expect(quickDiscover).toHaveBeenCalledWith('Slowdive', expectedMbid))
  })
})
