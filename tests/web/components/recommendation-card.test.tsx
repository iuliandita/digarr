// @vitest-environment jsdom

import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { usePreview } from '@/web/hooks/use-preview'
import { I18nProvider } from '@/web/lib/i18n'

vi.mock('@/web/lib/locale-storage', async () =>
  (await import('../helpers/locale')).localeStorageMock(),
)

vi.mock('@/web/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/web/lib/api')>()
  return {
    ...actual,
    getArtistTopTracks: vi.fn().mockResolvedValue([]),
    getLibraryAlbumCoverageBatch: vi.fn(),
  }
})

import { type Recommendation, RecommendationCard } from '@/web/components/recommendation-card'
import { getArtistTopTracks, getLibraryAlbumCoverageBatch } from '@/web/lib/api'
import { PreviewContext } from '@/web/lib/preview-context'
import { createTestQueryClient } from '../helpers/query'

// ---------------------------------------------------------------------------
// Preview context stub
// ---------------------------------------------------------------------------

const noopPreview = {
  play: vi.fn(),
  stop: vi.fn(),
  applePreviews: 'off' as const,
  startLocalPlayback: vi.fn(() => 0),
  isCurrentPlayback: vi.fn(() => true),
  hasPreview: () => false,
  currentMbid: null,
  playing: false,
  globalPlayId: 0,
  volume: 1,
  setVolume: vi.fn(),
  audition: {
    unavailable: [],
    selectedCount: 0,
    dismissSummary: vi.fn(),
    active: false,
    index: 0,
    count: 0,
    current: null,
    start: vi.fn(),
    next: vi.fn(),
    previous: vi.fn(),
    stop: vi.fn(),
  },
}

function withPreview(ui: ReactElement) {
  const queryClient = createTestQueryClient()
  return render(
    <I18nProvider>
      <QueryClientProvider client={queryClient}>
        <PreviewContext.Provider value={noopPreview}>{ui}</PreviewContext.Provider>
      </QueryClientProvider>
    </I18nProvider>,
  )
}

// ---------------------------------------------------------------------------
// Mock data
// ---------------------------------------------------------------------------

const makeRec = (overrides: Partial<Recommendation> = {}): Recommendation => ({
  id: 1,
  kind: 'artist',
  score: 0.82,
  status: 'pending',
  aiReasoning: 'Great match for your indie taste.',
  sources: { listenbrainz: 0.9, lastfm: 0.7 },
  lidarrError: null,
  recommendedReleaseGroupId: null,
  recommendedReleaseGroupTitle: null,
  artist: {
    id: 10,
    name: 'Radiohead',
    mbid: 'mbid-001',
    disambiguation: null,
    genres: ['rock', 'alternative', 'art rock', 'electronic', 'experimental'],
    tags: null,
    imageUrl: null,
    streamingUrls: { spotify: 'https://open.spotify.com/artist/abc123' },
  },
  ...overrides,
})

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('RecommendationCard', () => {
  const onApprove = vi.fn()
  const onReject = vi.fn()
  const onClick = vi.fn()
  const mockGetLibraryAlbumCoverageBatch = vi.mocked(getLibraryAlbumCoverageBatch)
  const mockGetArtistTopTracks = vi.mocked(getArtistTopTracks)

  beforeEach(() => {
    vi.clearAllMocks()
    mockGetLibraryAlbumCoverageBatch.mockResolvedValue({
      coverage: {
        'mbid-001': {
          artistMbid: 'mbid-001',
          ownedCount: 3,
          totalCount: 8,
          owned: [{ albumMbid: 'owned-a', title: 'Owned A', releaseYear: 2001 }],
          missing: [{ albumMbid: 'missing-b', title: 'Missing B', releaseYear: 2004 }],
        },
      },
      pending: [],
    })
    mockGetArtistTopTracks.mockResolvedValue({ tracks: [] })
  })

  it('renders the album as the primary unit for kind=album', () => {
    const { container } = withPreview(
      <RecommendationCard
        recommendation={makeRec({ kind: 'album', recommendedReleaseGroupTitle: 'Kid A' })}
        onApprove={onApprove}
        onReject={onReject}
      />,
    )
    expect(container.querySelector('[data-testid="rec-kind-album"]')).toBeInTheDocument()
    expect(screen.getByText('Kid A')).toBeInTheDocument()
  })

  it.each([
    [false, ['rock', 'alternative'], 'art rock', '+3'],
    [true, ['rock', 'alternative', 'art rock', 'electronic', 'experimental'], null, null],
  ])('limits genre pills (expanded=%s)', (expanded, shown, hidden, overflow) => {
    withPreview(
      <RecommendationCard
        recommendation={makeRec()}
        onApprove={onApprove}
        onReject={onReject}
        expanded={expanded}
      />,
    )
    for (const genre of shown) expect(screen.getByText(genre)).toBeInTheDocument()
    if (hidden) expect(screen.queryByText(hidden)).toBeNull()
    if (overflow) expect(screen.getByText(overflow)).toBeInTheDocument()
    else expect(screen.queryByText(/^\+\d+$/)).toBeNull()
  })

  it.each([
    ['Approve', 42, onApprove],
    ['Reject', 7, onReject],
  ])('%s button passes the recommendation id', (label, id, handler) => {
    withPreview(
      <RecommendationCard
        recommendation={makeRec({ id })}
        onApprove={onApprove}
        onReject={onReject}
      />,
    )
    fireEvent.click(screen.getByText(label))
    expect(handler).toHaveBeenCalledWith(id)
  })

  it('clicking the card calls onClick with the id', () => {
    withPreview(
      <RecommendationCard
        recommendation={makeRec({ id: 5 })}
        onApprove={onApprove}
        onReject={onReject}
        onClick={onClick}
      />,
    )
    fireEvent.click(screen.getByText('Radiohead'))
    expect(onClick).toHaveBeenCalledWith(5)
  })

  it('clicking a link inside the expanded card does not toggle it', () => {
    withPreview(
      <RecommendationCard
        recommendation={makeRec({ id: 5 })}
        onApprove={onApprove}
        onReject={onReject}
        onClick={onClick}
        expanded
      />,
    )
    fireEvent.click(screen.getByTitle('YT Music'))
    expect(onClick).not.toHaveBeenCalled()
  })

  it('expanded state shows AI reasoning and source scores', () => {
    withPreview(
      <RecommendationCard
        recommendation={makeRec()}
        onApprove={onApprove}
        onReject={onReject}
        expanded
      />,
    )
    expect(screen.getByText('Why this artist')).toBeInTheDocument()
    expect(screen.getByText('Great match for your indie taste.')).toBeInTheDocument()
    expect(screen.getByText('Source Scores')).toBeInTheDocument()
    expect(screen.getByText('LB')).toBeInTheDocument()
    expect(screen.getByText('90%')).toBeInTheDocument()
  })

  it('handles missing optional fields gracefully', () => {
    const rec = makeRec({
      aiReasoning: null,
      sources: null,
      artist: {
        id: 10,
        name: 'Unknown Artist',
        mbid: 'mbid-002',
        disambiguation: null,
        genres: null,
        tags: null,
        imageUrl: null,
        streamingUrls: null,
      },
    })
    withPreview(
      <RecommendationCard
        recommendation={rec}
        onApprove={onApprove}
        onReject={onReject}
        expanded
      />,
    )
    expect(screen.getAllByText('Unknown Artist').length).toBeGreaterThan(0)
    // No AI reasoning section
    expect(screen.queryByText('Why this artist')).not.toBeInTheDocument()
    // No source scores section
    expect(screen.queryByText('Source Scores')).not.toBeInTheDocument()
  })

  it('shows Restore button for rejected recs instead of Approve/Reject', () => {
    withPreview(
      <RecommendationCard
        recommendation={makeRec({ status: 'rejected' })}
        onApprove={onApprove}
        onReject={onReject}
      />,
    )
    expect(screen.getByText('Rejected')).toBeInTheDocument()
    expect(screen.getByText('Restore')).toBeInTheDocument()
    expect(screen.queryByText('Approve')).not.toBeInTheDocument()
  })

  it('shows Add Failed status with error message', () => {
    withPreview(
      <RecommendationCard
        recommendation={makeRec({ status: 'add_failed', lidarrError: 'Artist not found in MB' })}
        onApprove={onApprove}
        onReject={onReject}
      />,
    )
    expect(screen.getByText('Add Failed')).toBeInTheDocument()
    expect(screen.getByText('Artist not found in MB')).toBeInTheDocument()
  })

  it('shows failed target action errors when Lidarr succeeded but another target failed', () => {
    withPreview(
      <RecommendationCard
        recommendation={makeRec({
          status: 'added_to_lidarr',
          targetActions: {
            'lidarr-1': { status: 'added' },
            'slskd-7': { status: 'failed', error: 'slskd queue failed' },
          },
        })}
        onApprove={onApprove}
        onReject={onReject}
      />,
    )

    expect(screen.getByText('Added to Lidarr')).toBeInTheDocument()
    expect(screen.getByText('slskd queue failed')).toBeInTheDocument()
  })

  it.each([
    ['queued', 'Queued in slskd'],
    ['downloading', 'Downloading in slskd'],
    ['import_pending', 'Waiting for Lidarr import'],
    ['needs_review', 'Needs review'],
  ])('renders the slskd %s state from target actions', (actionStatus, expectedLabel) => {
    withPreview(
      <RecommendationCard
        recommendation={makeRec({
          status: 'approved',
          targetActions: {
            'slskd-7': { status: actionStatus },
          },
        })}
        onApprove={onApprove}
        onReject={onReject}
      />,
    )

    expect(screen.getByText(expectedLabel)).toBeInTheDocument()
  })

  it('renders the slskd queue state alongside Lidarr success', () => {
    withPreview(
      <RecommendationCard
        recommendation={makeRec({
          status: 'added_to_lidarr',
          targetActions: {
            'lidarr-1': { status: 'added' },
            'slskd-7': { status: 'queued' },
          },
        })}
        onApprove={onApprove}
        onReject={onReject}
      />,
    )

    expect(screen.getByText('Added to Lidarr')).toBeInTheDocument()
    expect(screen.getByText('Queued in slskd')).toBeInTheDocument()
  })

  it('hides playlist-only targets from the approve dropdown', () => {
    withPreview(
      <RecommendationCard
        recommendation={makeRec()}
        onApprove={onApprove}
        onReject={onReject}
        targets={[
          { id: 1, type: 'lidarr', name: 'Main Lidarr' },
          { id: 2, type: 'spotify-playlist', name: 'Spotify Mixes' },
        ]}
        onApproveToTarget={vi.fn()}
      />,
    )

    expect(screen.queryByRole('button', { name: '' })).not.toBeInTheDocument()
    expect(screen.getByText('Approve')).toBeInTheDocument()
    expect(screen.queryByText('Add to Spotify playlist')).not.toBeInTheDocument()
  })

  it('shows slskd as an approvable target in the dropdown', () => {
    withPreview(
      <RecommendationCard
        recommendation={makeRec()}
        onApprove={onApprove}
        onReject={onReject}
        targets={[
          { id: 1, type: 'lidarr', name: 'Main Lidarr' },
          { id: 7, type: 'slskd', name: 'slskd' },
        ]}
        onApproveToTarget={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: '' }))

    expect(screen.getByText('Add to Main Lidarr')).toBeInTheDocument()
    expect(screen.getByText('Add to slskd')).toBeInTheDocument()
  })

  it('routes the primary approve button to slskd when it is the only target', () => {
    const onApproveToTarget = vi.fn()

    withPreview(
      <RecommendationCard
        recommendation={makeRec()}
        onApprove={onApprove}
        onReject={onReject}
        targets={[{ id: 7, type: 'slskd', name: 'slskd' }]}
        onApproveToTarget={onApproveToTarget}
      />,
    )

    fireEvent.click(screen.getByText('Approve'))

    expect(onApproveToTarget).toHaveBeenCalledWith(1, 'slskd-7')
    expect(onApprove).not.toHaveBeenCalled()
  })

  it('renders album coverage when the artist has library data', async () => {
    withPreview(
      <RecommendationCard recommendation={makeRec()} onApprove={onApprove} onReject={onReject} />,
    )

    expect(
      await screen.findByRole('button', { name: 'You own 3/8 studio albums' }),
    ).toBeInTheDocument()
  })

  it('clicking the album coverage badge does not fire the parent card onClick', async () => {
    withPreview(
      <RecommendationCard
        recommendation={makeRec()}
        onApprove={onApprove}
        onReject={onReject}
        onClick={onClick}
      />,
    )

    fireEvent.click(await screen.findByRole('button', { name: 'You own 3/8 studio albums' }))

    expect(onClick).not.toHaveBeenCalled()
    expect(screen.getByText('Owned')).toBeInTheDocument()
  })

  it('marks only the clicked row as playing when two top tracks share a name and length', async () => {
    const dup = {
      name: 'Creep',
      previewUrl: 'https://cdns-preview-a.dzcdn.net/a.mp3',
      durationMs: 238_000,
    }
    mockGetArtistTopTracks.mockResolvedValue({ tracks: [dup, { ...dup }] })
    withPreview(
      <RecommendationCard
        recommendation={makeRec()}
        onApprove={onApprove}
        onReject={onReject}
        expanded
      />,
    )
    const playButtons = await screen.findAllByRole('button', { name: 'Play preview' })
    expect(playButtons).toHaveLength(2)
    fireEvent.click(playButtons[1] as HTMLElement)
    expect(screen.getAllByRole('button', { name: 'Stop preview' })).toHaveLength(1)
  })

  it('switches exclusively between the inline Apple player, top tracks, and global preview', async () => {
    const previewUrl = 'https://cdns-preview-a.dzcdn.net/preview.mp3?signature=fresh'
    const clip = 'https://audio-ssl.itunes.apple.com/preview.m4a'
    mockGetArtistTopTracks.mockResolvedValue({
      tracks: [
        {
          name: 'Everything in Its Right Place',
          previewUrl: 'https://cdns-preview-a.dzcdn.net/other-version.mp3',
          durationMs: 220_000,
        },
        { name: 'Everything in Its Right Place', previewUrl, durationMs: 251_000 },
      ],
    })
    mockGetArtistTopTracks.mockResolvedValueOnce({
      tracks: [
        {
          name: 'Everything in Its Right Place',
          previewUrl: 'https://cdns-preview-a.dzcdn.net/old.mp3',
          durationMs: 251_000,
        },
      ],
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (!url.startsWith('/api/v1/preview/apple?')) throw new Error(`unexpected request: ${url}`)
        return Response.json({ artistId: '1', songs: [{ trackId: 5, previewUrl: clip }] })
      }),
    )
    const play = vi.fn().mockResolvedValue(undefined)
    const pause = vi.fn()
    const MockAudio = vi.fn(function (this: HTMLAudioElement, _src?: string) {
      this.play = play
      this.pause = pause
      this.volume = 1
    })
    vi.stubGlobal('Audio', MockAudio)

    function Harness() {
      const preview = usePreview({ applePreviews: 'on' })
      return (
        <PreviewContext.Provider value={{ ...noopPreview, ...preview, applePreviews: 'on' }}>
          <button type="button" onClick={() => void preview.play('global', 'Radiohead', null)}>
            Start global preview
          </button>
          <RecommendationCard
            recommendation={makeRec()}
            onApprove={onApprove}
            onReject={onReject}
            expanded
          />
        </PreviewContext.Provider>
      )
    }

    render(
      <I18nProvider>
        <QueryClientProvider client={createTestQueryClient()}>
          <Harness />
        </QueryClientProvider>
      </I18nProvider>,
    )

    try {
      fireEvent.click(screen.getByRole('button', { name: 'Start global preview' }))
      await waitFor(() => expect(play).toHaveBeenCalledTimes(1))

      const loadApple = () =>
        fireEvent.click(screen.getByRole('button', { name: 'Load Apple Music player' }))
      loadApple()
      await screen.findByTitle('Apple Music preview')
      expect(pause).toHaveBeenCalledTimes(1)

      fireEvent.click(await screen.findByRole('button', { name: 'Play preview' }))
      expect(screen.queryByTitle('Apple Music preview')).not.toBeInTheDocument()
      await waitFor(() => expect(play).toHaveBeenCalledTimes(2))
      expect(MockAudio).toHaveBeenLastCalledWith(
        `/api/v1/preview/audio?url=${encodeURIComponent(previewUrl)}`,
      )

      loadApple()
      await screen.findByTitle('Apple Music preview')
      expect(pause).toHaveBeenCalledTimes(2)
      fireEvent.click(screen.getByRole('button', { name: 'Start global preview' }))
      expect(screen.queryByTitle('Apple Music preview')).not.toBeInTheDocument()
      await waitFor(() => expect(play).toHaveBeenCalledTimes(3))
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('RecommendationCard expand control', () => {
  it('exposes a named expand button with sibling actions', () => {
    const onClick = vi.fn()
    const onApprove = vi.fn()
    withPreview(
      <RecommendationCard
        recommendation={makeRec()}
        onApprove={onApprove}
        onReject={vi.fn()}
        onClick={onClick}
      />,
    )

    const card = screen.getByTestId('rec-card-button')
    expect(card).not.toHaveAttribute('role')
    expect(card).not.toHaveAttribute('tabindex')
    const expand = screen.getByTestId('rec-card-expand')
    expect(expand.tagName).toBe('BUTTON')
    expect(expand).toHaveAttribute('aria-expanded', 'false')
    expect(expand.querySelector('button')).toBeNull()

    fireEvent.click(expand)
    expect(onClick).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: /approve/i }))
    expect(onApprove).toHaveBeenCalledTimes(1)
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('gives two albums by one artist distinct accessible names', () => {
    const album = (id: number, title: string) =>
      makeRec({
        id,
        kind: 'album',
        recommendedReleaseGroupId: `rg-${id}`,
        recommendedReleaseGroupTitle: title,
      })
    withPreview(
      <>
        <RecommendationCard
          recommendation={album(1, 'Souvlaki')}
          onApprove={vi.fn()}
          onReject={vi.fn()}
        />
        <RecommendationCard
          recommendation={album(2, 'Pygmalion')}
          onApprove={vi.fn()}
          onReject={vi.fn()}
        />
      </>,
    )

    const names = screen.getAllByTestId('rec-card-expand').map((b) => b.getAttribute('aria-label'))
    expect(names[0]).toContain('Souvlaki')
    expect(names[1]).toContain('Pygmalion')
    expect(names[0]).not.toBe(names[1])
  })
})

it('shows waiting with its next retry time and keeps immediate Retry available', () => {
  const onRetry = vi.fn()
  const date = new Date('2026-10-18T12:05:00Z')
  withPreview(
    <RecommendationCard
      recommendation={makeRec({
        status: 'waiting',
        targetActions: {
          'lidarr-1': { status: 'waiting', retry: { nextAttemptAt: date.toISOString() } },
        },
      })}
      onApprove={vi.fn()}
      onReject={vi.fn()}
      onRetry={onRetry}
    />,
  )
  expect(screen.getByText('Waiting for Lidarr')).toBeTruthy()
  expect(screen.getByText(`Next retry: ${date.toLocaleString()}`)).toBeTruthy()
  fireEvent.click(screen.getByText('Retry'))
  expect(onRetry).toHaveBeenCalledWith(1)
  expect(screen.queryByText('Add failed')).toBeNull()
})

it('does not show a historical waiting action after rejection', () => {
  withPreview(
    <RecommendationCard
      recommendation={makeRec({
        status: 'rejected',
        targetActions: {
          'lidarr-1': { status: 'waiting', retry: { nextAttemptAt: '2026-10-18T12:05:00Z' } },
        },
      })}
      onApprove={vi.fn()}
      onReject={vi.fn()}
      onRetry={vi.fn()}
    />,
  )
  expect(screen.queryByText('Waiting for Lidarr')).toBeNull()
  expect(screen.getByText('Rejected')).toBeTruthy()
})
