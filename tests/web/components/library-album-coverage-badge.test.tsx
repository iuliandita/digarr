// @vitest-environment jsdom

import { focusManager, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '@/web/lib/i18n'

vi.mock('@/web/lib/locale-storage', async () =>
  (await import('../helpers/locale')).localeStorageMock(),
)

vi.mock('@/web/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/web/lib/api')>()
  return {
    ...actual,
    getLibraryAlbumCoverageBatch: vi.fn(),
  }
})

import { LibraryAlbumCoverageBadge } from '@/web/components/library-album-coverage-badge'
import { getLibraryAlbumCoverageBatch } from '@/web/lib/api'
import { createTestQueryClient } from '../helpers/query'

const mockGetLibraryAlbumCoverageBatch = vi.mocked(getLibraryAlbumCoverageBatch)
const originalIntersectionObserver = globalThis.IntersectionObserver

const coverage = {
  artistMbid: 'artist-1',
  ownedCount: 3,
  totalCount: 8,
  owned: [{ albumMbid: 'owned-a', title: 'Owned A', releaseYear: 2001 }],
  missing: [{ albumMbid: 'missing-b', title: 'Missing B', releaseYear: 2004 }],
}

function withQuery(ui: ReactElement, client = createTestQueryClient()) {
  return (
    <I18nProvider>
      <QueryClientProvider client={client}>{ui}</QueryClientProvider>
    </I18nProvider>
  )
}

function renderWithQuery(ui: ReactElement) {
  return render(withQuery(ui))
}

describe('LibraryAlbumCoverageBadge', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetLibraryAlbumCoverageBatch.mockReset().mockResolvedValue({
      coverage: { 'artist-1': coverage },
      pending: [],
    })
  })

  afterEach(() => {
    globalThis.IntersectionObserver = originalIntersectionObserver
  })

  it('renders compact coverage text when counts are available', async () => {
    renderWithQuery(<LibraryAlbumCoverageBadge artistMbid="artist-1" />)

    expect(
      await screen.findByRole('button', { name: 'You own 3/8 studio albums' }),
    ).toBeInTheDocument()
  })

  it('opens a popover with owned and missing albums', async () => {
    renderWithQuery(<LibraryAlbumCoverageBadge artistMbid="artist-1" />)

    fireEvent.click(await screen.findByRole('button', { name: 'You own 3/8 studio albums' }))

    expect(screen.getByText('Owned')).toBeInTheDocument()
    expect(screen.getByText('Missing')).toBeInTheDocument()
    expect(screen.getByText('Owned A (2001)')).toBeInTheDocument()
    expect(screen.getByText('Missing B (2004)')).toBeInTheDocument()
  })

  it('waits to fetch until the badge is near the viewport when IntersectionObserver is available', async () => {
    let observerCallback: IntersectionObserverCallback | undefined

    class MockIntersectionObserver {
      constructor(callback: IntersectionObserverCallback) {
        observerCallback = callback
      }

      observe() {}
      disconnect() {}
      unobserve() {}
      takeRecords() {
        return []
      }
      root = null
      rootMargin = '0px'
      scrollMargin = '0px'
      thresholds = []
    }

    globalThis.IntersectionObserver =
      MockIntersectionObserver as unknown as typeof IntersectionObserver

    renderWithQuery(<LibraryAlbumCoverageBadge artistMbid="artist-1" />)

    expect(mockGetLibraryAlbumCoverageBatch).not.toHaveBeenCalled()
    expect(observerCallback).toBeDefined()
    if (!observerCallback) {
      throw new Error('Expected IntersectionObserver callback to be registered')
    }

    observerCallback(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      new MockIntersectionObserver(() => {}) as unknown as IntersectionObserver,
    )

    await waitFor(() => {
      expect(mockGetLibraryAlbumCoverageBatch).toHaveBeenCalledWith(['artist-1'])
    })
  })

  it.each([true, false])(
    'batches visible badges and polls only pending artists (becomes ready=%s)',
    async (settles) => {
      vi.useFakeTimers()
      focusManager.setFocused(true)
      try {
        mockGetLibraryAlbumCoverageBatch
          .mockResolvedValue({ coverage: {}, pending: ['artist-2'] })
          .mockResolvedValueOnce({ coverage: { 'artist-1': coverage }, pending: ['artist-2'] })
        if (settles) {
          mockGetLibraryAlbumCoverageBatch.mockResolvedValueOnce({
            coverage: { 'artist-2': { ...coverage, artistMbid: 'artist-2', ownedCount: 4 } },
            pending: [],
          })
        }
        renderWithQuery(
          <>
            <LibraryAlbumCoverageBadge artistMbid="artist-1" />
            <LibraryAlbumCoverageBadge artistMbid="artist-2" />
          </>,
        )

        await act(() => vi.advanceTimersByTimeAsync(50))
        expect(mockGetLibraryAlbumCoverageBatch).toHaveBeenCalledExactlyOnceWith([
          'artist-1',
          'artist-2',
        ])
        expect(screen.getByRole('button', { name: 'You own 3/8 studio albums' })).toBeVisible()
        expect(screen.queryByRole('button', { name: 'You own 4/8 studio albums' })).toBeNull()

        await act(() => vi.advanceTimersByTimeAsync(100_000))
        expect(mockGetLibraryAlbumCoverageBatch).toHaveBeenCalledTimes(settles ? 2 : 16)
        expect(mockGetLibraryAlbumCoverageBatch.mock.calls.slice(1)).toEqual(
          Array.from({ length: settles ? 1 : 15 }, () => [['artist-2']]),
        )
        expect(Boolean(screen.queryByRole('button', { name: 'You own 4/8 studio albums' }))).toBe(
          settles,
        )
      } finally {
        focusManager.setFocused(undefined)
        vi.useRealTimers()
      }
    },
  )

  it.each(['remount', 'artist change'])('starts a new polling run after %s', async (scenario) => {
    vi.useFakeTimers()
    focusManager.setFocused(true)
    try {
      const client = createTestQueryClient()
      const pending = { coverage: {}, pending: ['artist-1', 'artist-2'] }
      mockGetLibraryAlbumCoverageBatch.mockResolvedValue(pending)
      const badge = (artistMbid: string) =>
        withQuery(<LibraryAlbumCoverageBadge artistMbid={artistMbid} />, client)
      const view = render(badge('artist-1'))
      await act(() => vi.advanceTimersByTimeAsync(100_000))
      expect(mockGetLibraryAlbumCoverageBatch).toHaveBeenCalledTimes(16)
      if (scenario === 'artist change') {
        view.rerender(badge('artist-2'))
        await act(() => vi.advanceTimersByTimeAsync(100_000))
        expect(mockGetLibraryAlbumCoverageBatch).toHaveBeenCalledTimes(32)
      }

      mockGetLibraryAlbumCoverageBatch.mockClear().mockResolvedValueOnce(pending)
      mockGetLibraryAlbumCoverageBatch.mockResolvedValue({
        coverage: { 'artist-1': coverage },
        pending: [],
      })
      if (scenario === 'remount') {
        view.unmount()
        render(badge('artist-1'))
      } else {
        view.rerender(badge('artist-1'))
      }
      await act(() => vi.advanceTimersByTimeAsync(5_200))
      expect(mockGetLibraryAlbumCoverageBatch.mock.calls).toEqual([[['artist-1']], [['artist-1']]])
      expect(screen.getByRole('button', { name: 'You own 3/8 studio albums' })).toBeVisible()
    } finally {
      focusManager.setFocused(undefined)
      vi.useRealTimers()
    }
  })
})
