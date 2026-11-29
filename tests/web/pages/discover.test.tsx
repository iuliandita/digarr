// @vitest-environment jsdom

import type { QueryClient } from '@tanstack/react-query'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { ReactElement, ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AuditionQueue } from '@/web/hooks/use-audition-queue'
import type { PreviewSource } from '@/web/hooks/use-preview'
import { I18nProvider } from '@/web/lib/i18n'
import { PreviewContext } from '@/web/lib/preview-context'

const noopPreview = {
  play: vi.fn(),
  stop: vi.fn(),
  applePreviews: 'off' as const,
  startLocalPlayback: vi.fn(() => 0),
  isCurrentPlayback: vi.fn(() => true),
  hasPreview: () => false,
  currentMbid: null as string | null,
  currentTrack: undefined as PreviewSource['track'],
  playing: false,
  globalPlayId: 0,
  volume: 1,
  setVolume: vi.fn(),
  audition: {
    unavailable: [] as AuditionQueue['unavailable'],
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

function renderPage(ui: ReactElement, initialEntries: string[] = ['/']) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <I18nProvider>
      <MemoryRouter initialEntries={initialEntries}>
        <PreviewContext.Provider value={noopPreview}>{children}</PreviewContext.Provider>
      </MemoryRouter>
    </I18nProvider>
  )
  return renderWithQuery(ui, { wrapper })
}

async function openMoreMenu() {
  fireEvent.click(await screen.findByRole('button', { name: 'More actions' }))
}

// ---------------------------------------------------------------------------
// Mock API
// ---------------------------------------------------------------------------

vi.mock('@/web/lib/api', () => ({
  getRecommendations: vi.fn(),
  getRecommendationCounts: vi.fn(),
  listOwnApprovalRequests: vi.fn().mockResolvedValue([]),
  resolveApprovalRequest: vi.fn(),
  listApprovalRequests: vi.fn().mockResolvedValue([]),
  updateRecommendation: vi.fn(),
  approveRecommendation: vi.fn(),
  approveToTarget: vi.fn(),
  bulkAction: vi.fn(),
  deleteAlbumBlock: vi.fn(),
  deleteArtistBlock: vi.fn(),
  getWarmStatuses: vi.fn(),
  getPopularAlbums: vi.fn(),
  getPendingPlayability: vi.fn().mockResolvedValue({
    pendingArtists: 0,
    withTrack: 0,
    withoutTrack: 0,
    reasons: { missingSource: 0, noMatch: 0, upstreamFailure: 0, titleOnly: 0 },
    unknown: 0,
    checkedAt: null,
  }),
  getPopularAlbumsAvailability: vi
    .fn()
    .mockResolvedValue({ available: true, spotify: true, lastfm: false }),
  ApiError: class ApiError extends Error {
    constructor(
      public status: number,
      public data: unknown,
    ) {
      super('ApiError')
    }
  },
  rescanArtists: vi.fn(),
  triggerPipeline: vi.fn(),
  listTargets: vi.fn().mockResolvedValue([]),
  exportRecommendations: vi.fn(),
  getUserPreferences: vi.fn().mockResolvedValue({}),
  getAuthStatus: vi.fn().mockResolvedValue({ authenticated: true, isAdmin: true }),
  getCurrentUser: vi.fn().mockResolvedValue({ id: 1, username: 'admin', isAdmin: true }),
}))

import {
  approveRecommendation,
  approveToTarget,
  bulkAction,
  deleteAlbumBlock,
  deleteArtistBlock,
  getAuthStatus,
  getCurrentUser,
  getPendingPlayability,
  getRecommendationCounts,
  getRecommendations,
  getUserPreferences,
  getWarmStatuses,
  listTargets,
  rescanArtists,
  updateRecommendation,
} from '@/web/lib/api'

const mockApproveToTarget = approveToTarget as ReturnType<typeof vi.fn>
const mockGetRecommendations = getRecommendations as ReturnType<typeof vi.fn>
const mockGetCounts = getRecommendationCounts as ReturnType<typeof vi.fn>
const mockUpdateRecommendation = updateRecommendation as ReturnType<typeof vi.fn>
const mockApproveRecommendation = approveRecommendation as ReturnType<typeof vi.fn>
const mockBulkAction = bulkAction as ReturnType<typeof vi.fn>
const mockGetAuthStatus = getAuthStatus as ReturnType<typeof vi.fn>
const mockGetCurrentUser = getCurrentUser as ReturnType<typeof vi.fn>
const mockListTargets = listTargets as ReturnType<typeof vi.fn>
const mockRescanArtists = rescanArtists as ReturnType<typeof vi.fn>

// ---------------------------------------------------------------------------
// Mock data
// ---------------------------------------------------------------------------

const makeRec = (
  overrides: Partial<{
    id: number
    score: number
    status: string
    aiReasoning: string | null
    sources: Record<string, number> | null
    lidarrError: string | null
    kind: 'artist' | 'album'
    recommendedReleaseGroupId: string | null
    recommendedReleaseGroupTitle: string | null
  }> = {},
) => ({
  id: 1,
  score: 0.78,
  status: 'pending',
  aiReasoning: 'Sounds like something you would enjoy.',
  sources: { listenbrainz: 0.8, lastfm: 0.7 },
  lidarrError: null,
  artist: {
    id: 10,
    name: 'Test Artist',
    mbid: 'mbid-test-001',
    genres: ['rock', 'indie', 'alternative'],
    tags: null,
    imageUrl: null,
    streamingUrls: { spotify: 'https://open.spotify.com/artist/example' },
  },
  ...overrides,
})

const makeRes = (recs: ReturnType<typeof makeRec>[]) => ({
  items: recs,
  total: recs.length,
})

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// useQuery calls the queryFn on mount; we need all variants to resolve
function setupMockApi(recs: ReturnType<typeof makeRec>[] = [makeRec()]) {
  mockGetRecommendations.mockResolvedValue(
    makeRes(recs) as unknown as { items: unknown[]; total: number },
  )
  ;(getWarmStatuses as ReturnType<typeof vi.fn>).mockResolvedValue({ statuses: {} })
  mockListTargets.mockResolvedValue([])
}

const named = (id: number, name: string, status = 'pending') => ({
  ...makeRec({ id, status }),
  artist: { ...makeRec().artist, id: id + 100, name, mbid: `mbid-${id}` },
})

type CachedList = { items: Array<{ id: number; status: string }>; total: number }

function cachedLists(client: QueryClient) {
  return client
    .getQueriesData<CachedList | { pages: CachedList[] }>({ queryKey: ['recommendations'] })
    .filter(([key, data]) => data && key[1] !== 'counts' && key[1] !== 'playability')
    .map(([, data]) => {
      const pages = data && 'pages' in data ? data.pages : data ? [data] : []
      return {
        ids: pages.flatMap((page) => page.items.map((r) => r.id)),
        statuses: pages.flatMap((page) => page.items.map((r) => r.status)),
        total: pages.at(-1)?.total,
      }
    })
}

/** Serves the list like the API (status filter, offset, limit) and applies mutations to it. */
function mockServer(recs: ReturnType<typeof named>[]) {
  const rows = recs.map((r) => ({ ...r }))
  const setStatus = (id: number, status: string) => {
    const row = rows.find((r) => r.id === id)
    if (row) row.status = status
  }
  mockGetRecommendations.mockImplementation((params?: Record<string, string>) => {
    const statuses = params?.status?.split(',')
    const matching = rows.filter((r) => !statuses || statuses.includes(r.status))
    const offset = Number(params?.offset ?? 0)
    return Promise.resolve({
      items: matching.slice(offset, offset + Number(params?.limit ?? 50)),
      total: matching.length,
    })
  })
  ;(getWarmStatuses as ReturnType<typeof vi.fn>).mockResolvedValue({ statuses: {} })
  mockListTargets.mockResolvedValue([])
  mockUpdateRecommendation.mockImplementation(async (id: number, body: { status: string }) => {
    setStatus(id, body.status)
    return { status: body.status }
  })
  return setStatus
}

async function settledCallCounts() {
  await waitFor(() => expect(mockGetCounts).toHaveBeenCalled())
  await new Promise((resolve) => setTimeout(resolve, 20))
  return {
    lists: mockGetRecommendations.mock.calls.length,
    counts: mockGetCounts.mock.calls.length,
  }
}

/** One counts GET, plus the active page GET in grid/list (never in the stack). */
async function expectRefetches(before: { lists: number; counts: number }, pageRefetch: boolean) {
  await waitFor(() => expect(mockGetCounts).toHaveBeenCalledTimes(before.counts + 1))
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(mockGetCounts).toHaveBeenCalledTimes(before.counts + 1)
  expect(mockGetRecommendations).toHaveBeenCalledTimes(before.lists + (pageRefetch ? 1 : 0))
  if (pageRefetch)
    expect(mockGetRecommendations).toHaveBeenLastCalledWith(
      expect.objectContaining({ limit: '50', offset: '0' }),
    )
}

// ---------------------------------------------------------------------------
// Import component after mocks are registered
// ---------------------------------------------------------------------------

import { DiscoverPage } from '@/web/pages/discover'
import { renderWithQuery } from '../helpers/query'
import { installMemoryLocalStorage } from '../helpers/storage'

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('DiscoverPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    noopPreview.currentMbid = null
    noopPreview.currentTrack = undefined
    noopPreview.audition.unavailable = []
    noopPreview.audition.selectedCount = 0
    mockGetAuthStatus.mockResolvedValue({ authenticated: true, isAdmin: true })
    mockGetCurrentUser.mockResolvedValue({ id: 1, username: 'admin', isAdmin: true })
    mockGetCounts.mockResolvedValue({ all: 0, pending: 0, approved: 0, rejected: 0 })
    installMemoryLocalStorage()
    Object.defineProperty(globalThis, 'ResizeObserver', {
      configurable: true,
      value: class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    })
  })

  it('defaults to score ordering and allows optional genre priority and secondary browsing', async () => {
    setupMockApi([makeRec()])
    vi.mocked(getUserPreferences).mockResolvedValueOnce({
      primaryGenres: ['metal', 'jazz', 'trip hop'],
      secondaryGenres: ['ambient'],
    })
    renderPage(<DiscoverPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'Filters' }))
    const select = await screen.findByRole('combobox', { name: 'Discovery order' })
    expect(select).toHaveValue('score')
    await waitFor(() =>
      expect(within(select).getByRole('option', { name: 'Genre priorities' })).toBeEnabled(),
    )
    fireEvent.change(select, { target: { value: 'priority' } })
    await waitFor(() =>
      expect(mockGetRecommendations).toHaveBeenLastCalledWith(
        expect.objectContaining({ sort: 'taste', offset: '0' }),
      ),
    )
    fireEvent.change(select, { target: { value: 'secondary' } })
    await waitFor(() =>
      expect(mockGetRecommendations).toHaveBeenLastCalledWith(
        expect.objectContaining({ sort: 'taste', tasteTier: 'secondary', offset: '0' }),
      ),
    )
    expect(mockApproveRecommendation).not.toHaveBeenCalled()
  })

  it('includes pending artists without preview links in Audition without approving them', async () => {
    const rec = makeRec()
    rec.artist.streamingUrls = { spotify: '' }
    setupMockApi([rec, makeRec({ id: 2, status: 'approved' })])
    renderPage(<DiscoverPage />)
    await waitFor(() => expect(screen.getAllByText('Test Artist').length).toBeGreaterThan(0))
    await openMoreMenu()
    const item = await screen.findByRole('menuitem', { name: /Audition/ })
    expect(item).not.toHaveAttribute('aria-disabled')
    fireEvent.click(item)
    expect(noopPreview.audition.start).toHaveBeenCalledWith([
      {
        mbid: rec.artist.mbid,
        artistName: rec.artist.name,
        streamingUrls: rec.artist.streamingUrls,
      },
    ])
    expect(mockApproveRecommendation).not.toHaveBeenCalled()
    expect(mockBulkAction).not.toHaveBeenCalled()
  })

  it('shows a localized unavailable summary after the queue has ended', async () => {
    setupMockApi([])
    noopPreview.audition.selectedCount = 2
    noopPreview.audition.unavailable = [
      {
        item: { mbid: 'a', artistName: 'No-link artist', streamingUrls: null },
        reason: 'missing-links',
      },
    ]
    renderPage(<DiscoverPage />)
    expect(await screen.findByText('1 of 2 selected previews unavailable')).toBeInTheDocument()
    expect(screen.getByText('No-link artist: No preview links')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(noopPreview.audition.dismissSummary).toHaveBeenCalled()
  })

  it('summarizes pending artists without a playable track by reason', async () => {
    setupMockApi()
    vi.mocked(getPendingPlayability).mockResolvedValueOnce({
      pendingArtists: 5,
      withTrack: 1,
      withoutTrack: 3,
      reasons: { missingSource: 1, noMatch: 1, upstreamFailure: 0, titleOnly: 1 },
      unknown: 1,
      checkedAt: '2026-10-02T00:00:00.000Z',
    })
    renderPage(<DiscoverPage />)

    expect(
      await screen.findByText(
        '3 of 5 pending artists had no playable track in your latest Audition playlist runs',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('No track source set up: 1')).toBeInTheDocument()
    expect(screen.getByText('No matching track: 1')).toBeInTheDocument()
    expect(screen.getByText('Title only, nothing to play: 1')).toBeInTheDocument()
    expect(screen.getByText('Not checked yet: 1')).toBeInTheDocument()
    expect(screen.queryByText(/Lookup failed/)).not.toBeInTheDocument()
  })

  it('shows empty state when no recommendations match filter', async () => {
    mockGetRecommendations.mockResolvedValue({ items: [], total: 0 })
    renderPage(<DiscoverPage />)

    await waitFor(() => {
      expect(screen.getByText(/No pending recommendations/i)).toBeInTheDocument()
    })
    expect(screen.queryByRole('link', { name: 'Library Gap-Fill' })).not.toBeInTheDocument()
  })

  it('shows a load error with retry instead of an empty queue', async () => {
    mockGetRecommendations.mockRejectedValue(new Error('boom'))
    renderPage(<DiscoverPage />)

    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load recommendations.")
    expect(screen.queryByText(/No pending recommendations/i)).toBeNull()
    mockGetRecommendations.mockResolvedValue({ items: [], total: 0 })
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText(/No pending recommendations/i)).toBeInTheDocument()
  })

  it('tells a decade-filtered empty result apart and clears the filter', async () => {
    mockGetRecommendations.mockResolvedValue({ items: [], total: 0 })
    renderPage(<DiscoverPage />)

    fireEvent.click(await screen.findByRole('button', { name: 'Filters' }))
    fireEvent.click(screen.getByRole('button', { name: '70s' }))
    expect(
      await screen.findByText('No recommendations match the selected decades.'),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(await screen.findByText(/No pending recommendations/i)).toBeInTheDocument()
  })

  it.each([
    ['list', undefined],
    ['stack', 'stack'],
  ])(
    'explains album producers and links to each action when the Albums view is empty (%s view)',
    async (_view, saved) => {
      if (saved) localStorage.setItem('digarr:discover-view', saved)
      mockGetRecommendations.mockResolvedValue({ items: [], total: 0 })
      renderPage(<DiscoverPage />, ['/discover?kind=album'])

      expect(await screen.findByText('No album recommendations in this view.')).toBeInTheDocument()
      expect(
        screen.getByText(
          'A normal scan finds artists. Use one of the options below to generate album recommendations.',
        ),
      ).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Library Gap-Fill' })).toHaveAttribute(
        'href',
        '/discovery-modes?mode=gap-fill',
      )
      expect(screen.getByRole('link', { name: 'Release Radar' })).toHaveAttribute(
        'href',
        '/discovery-modes?mode=release-radar',
      )
      expect(screen.getByRole('link', { name: 'Net-new album discovery' })).toHaveAttribute(
        'href',
        '/settings?tab=recommendations#net-new-album-discovery',
      )
      expect(screen.queryByText('No more recommendations')).not.toBeInTheDocument()

      if (!saved) {
        fireEvent.click(screen.getByRole('button', { name: 'Approved' }))
        expect(
          await screen.findByText('No album recommendations in this view.'),
        ).toBeInTheDocument()
      }
    },
  )

  it('filter tabs update the displayed list', async () => {
    // Default filter is "pending", show one rec. Switch to "approved" -> empty.
    mockGetRecommendations.mockImplementation((params) => {
      const p = params as Record<string, string> | undefined
      if (!p?.status || p.status === 'pending') {
        return Promise.resolve(
          makeRes([makeRec()]) as unknown as { items: unknown[]; total: number },
        )
      }
      return Promise.resolve({ items: [], total: 0 })
    })

    renderPage(<DiscoverPage />)

    await screen.findByText('Test Artist')

    fireEvent.click(screen.getByRole('button', { name: /Approved/i }))

    await waitFor(() => {
      expect(screen.queryByText('Test Artist')).not.toBeInTheDocument()
    })
  })

  it('suspends approve and reject shortcuts while the More menu is open', async () => {
    setupMockApi([makeRec()])
    renderPage(<DiscoverPage />)
    await screen.findByText('Test Artist')

    fireEvent.keyDown(window, { key: 'j' })
    await openMoreMenu()
    await screen.findByRole('menu')
    fireEvent.keyDown(window, { key: 'a' })
    fireEvent.keyDown(window, { key: 'r' })

    expect(mockUpdateRecommendation).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog', { name: 'Why are you rejecting?' })).toBeNull()
  })

  it('shows genre tags and expands a card on click', async () => {
    setupMockApi()
    renderPage(<DiscoverPage />)

    await screen.findByText('Test Artist')
    expect(screen.getByText('rock')).toBeInTheDocument()
    expect(screen.getByText('indie')).toBeInTheDocument()

    // Click the card - AI reasoning should appear in expanded view
    fireEvent.click(screen.getByText('Test Artist'))

    await waitFor(() => {
      expect(screen.getByText('Sounds like something you would enjoy.')).toBeInTheDocument()
    })
  })

  it.each([
    { previewMbid: 'mbid-test-001', hasTrack: true, expected: true },
    { previewMbid: 'another-artist', hasTrack: true, expected: false },
    { previewMbid: 'mbid-test-001', hasTrack: false, expected: false },
  ])(
    'approves directly without a dialog and sends exact preview context only for the approved artist: $expected',
    async ({ previewMbid, hasTrack, expected }) => {
      setupMockApi()
      noopPreview.currentMbid = previewMbid
      noopPreview.currentTrack = hasTrack
        ? { artistName: 'Test Artist', trackName: 'The song' }
        : undefined
      mockApproveRecommendation.mockResolvedValue({ status: 'approved' })
      renderPage(<DiscoverPage />)
      await screen.findByText('Test Artist')
      fireEvent.click(screen.getAllByText('Approve')[0] as HTMLElement)
      await waitFor(() => expect(mockApproveRecommendation).toHaveBeenCalled())
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(mockApproveRecommendation.mock.calls[0]?.[0]).toBe(1)
      expect(mockApproveRecommendation.mock.calls[0]?.[1]?.monitorOption).toBe('none')
      expect(mockApproveRecommendation.mock.calls[0]?.[1]?.feedbackTrack).toEqual(
        expected ? noopPreview.currentTrack : undefined,
      )
    },
  )

  it('offers popular albums from the approve dropdown', async () => {
    setupMockApi()
    renderPage(<DiscoverPage />)

    await screen.findByText('Test Artist')

    fireEvent.click(screen.getByLabelText('Monitoring options'))

    expect(screen.getByText('Popular albums')).toBeInTheDocument()
  })

  it('bulk approve above threshold calls bulkAction', async () => {
    mockBulkAction.mockResolvedValue(undefined as unknown as never)
    // Two recs: one above 70%, one below
    setupMockApi([makeRec({ id: 1, score: 0.85 }), makeRec({ id: 2, score: 0.5 })])

    renderPage(<DiscoverPage />)

    await waitFor(() => {
      expect(screen.getAllByText('Test Artist')).toHaveLength(2)
    })

    await openMoreMenu()
    fireEvent.click(await screen.findByRole('menuitem', { name: /approve all above/i }))

    expect(mockBulkAction).not.toHaveBeenCalled()
    const dialog = await screen.findByRole('dialog', { name: 'Approve all above 70%?' })
    expect(dialog).toHaveTextContent('Approve 1 pending recommendations at 70% or higher?')
    expect(dialog).toHaveTextContent('Lidarr')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve 1' }))

    await waitFor(() => {
      // Only rec id=1 qualifies (85% >= 70%)
      expect(mockBulkAction).toHaveBeenCalledWith([1], 'approve')
    })
  })

  it('cancelling the approve-above confirmation does nothing', async () => {
    setupMockApi([makeRec({ id: 1, score: 0.85 })])
    renderPage(<DiscoverPage />)
    await waitFor(() => {
      expect(screen.getAllByText('Test Artist')).toHaveLength(1)
    })

    await openMoreMenu()
    fireEvent.click(await screen.findByRole('menuitem', { name: /approve all above/i }))
    const dialog = await screen.findByRole('dialog', { name: 'Approve all above 70%?' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Approve all above 70%?' })).toBeNull()
    })
    expect(mockBulkAction).not.toHaveBeenCalled()
  })

  it('bulk reject below threshold opens the picker and rejects only pending below-threshold items', async () => {
    mockBulkAction.mockResolvedValue(undefined as unknown as never)
    setupMockApi([
      makeRec({ id: 1, score: 0.85, status: 'pending' }),
      makeRec({ id: 2, score: 0.5, status: 'pending' }),
      makeRec({ id: 3, score: 0.69, status: 'approved' }),
      makeRec({ id: 4, score: 0.7, status: 'pending' }),
      makeRec({ id: 5, score: 0.2, status: 'rejected' }),
    ])

    renderPage(<DiscoverPage />)

    await waitFor(() => {
      expect(screen.getAllByText('Test Artist')).toHaveLength(5)
    })

    await openMoreMenu()
    fireEvent.click(await screen.findByRole('menuitem', { name: /reject all below/i }))

    expect(mockBulkAction).not.toHaveBeenCalled()
    const dialog = await screen.findByRole('dialog', { name: 'Why are you rejecting?' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Wrong genre or style for me' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reject' }))

    await waitFor(() => {
      expect(mockBulkAction).toHaveBeenCalledWith([2], 'reject', {
        reason: 'wrong_style',
        permanent: false,
      })
    })
  })

  it('clears all pending recommendations in bounded batches', async () => {
    mockBulkAction.mockResolvedValue(undefined as unknown as never)
    const firstBatch = Array.from({ length: 200 }, (_, idx) => makeRec({ id: idx + 1 }))
    const secondBatch = Array.from({ length: 50 }, (_, idx) => makeRec({ id: idx + 201 }))
    const pendingBatches = [firstBatch, secondBatch, []]

    mockGetRecommendations.mockImplementation((params) => {
      const p = params as Record<string, string> | undefined
      if (p?.status === 'pending' && p.limit === '200') {
        return Promise.resolve(makeRes(pendingBatches.shift() ?? []))
      }
      if (p?.status === 'pending' && p.limit === '10000') {
        return Promise.resolve(makeRes([...firstBatch, ...secondBatch]))
      }
      return Promise.resolve(makeRes([makeRec()]))
    })
    ;(getWarmStatuses as ReturnType<typeof vi.fn>).mockResolvedValue({ statuses: {} })
    mockListTargets.mockResolvedValue([])

    renderPage(<DiscoverPage />)

    await openMoreMenu()
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Clear All' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Reject All' }))

    await waitFor(() => {
      expect(mockBulkAction).toHaveBeenCalledTimes(2)
    })
    expect(mockBulkAction).toHaveBeenNthCalledWith(
      1,
      firstBatch.map((r) => r.id),
      'reject',
    )
    expect(mockBulkAction).toHaveBeenNthCalledWith(
      2,
      secondBatch.map((r) => r.id),
      'reject',
    )
    expect(
      mockGetRecommendations.mock.calls.some(([params]) => {
        const p = params as Record<string, string> | undefined
        return p?.status === 'pending' && Number(p.limit) > 200
      }),
    ).toBe(false)
  })

  it('reports attempted, updated, and failed artist counts after a rescan', async () => {
    setupMockApi()
    mockRescanArtists.mockResolvedValue({ attempted: 3, updated: 2, failed: 1, total: 3 })
    const toastPromise = vi
      .spyOn(toast, 'promise')
      .mockImplementation(() => ({ unwrap: async () => undefined }))
    renderPage(<DiscoverPage />)

    await openMoreMenu()
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Refresh Data' }))

    expect(mockRescanArtists).toHaveBeenCalledTimes(1)
    const options = toastPromise.mock.calls[0]?.[1] as {
      success: (result: { attempted: number; updated: number; failed: number }) => string
    }
    expect(options.success({ attempted: 3, updated: 2, failed: 1 })).toBe(
      'Rescan complete: 2/3 updated; 1 failed.',
    )
  })

  it.each([
    ['hides', { id: 2, username: 'user', isAdmin: false }, false],
    ['shows to cookie-authenticated admins', null, true],
  ])('%s shared metadata refresh', async (_label, user, visible) => {
    setupMockApi()
    mockGetCurrentUser.mockResolvedValue(user)
    mockGetAuthStatus.mockResolvedValue({ authenticated: true, isAdmin: visible })
    renderPage(<DiscoverPage />)

    await waitFor(() => expect(mockGetAuthStatus).toHaveBeenCalled())
    await openMoreMenu()

    if (visible) {
      expect(await screen.findByRole('menuitem', { name: 'Refresh Data' })).toBeInTheDocument()
    } else {
      expect(screen.queryByRole('menuitem', { name: 'Refresh Data' })).not.toBeInTheDocument()
    }
  })

  it('reject opens the reason picker, and rejecting without a reason sends no reason', async () => {
    mockUpdateRecommendation.mockResolvedValue(undefined as unknown as never)
    setupMockApi()

    renderPage(<DiscoverPage />)

    await screen.findByText('Test Artist')

    // "Reject" exact text (not "Rejected" tab)
    fireEvent.click(screen.getByText('Reject'))
    expect(mockUpdateRecommendation).not.toHaveBeenCalled()

    const dialog = await screen.findByRole('dialog', { name: /Why are you rejecting/ })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reject without a reason' }))

    await waitFor(() => {
      expect(mockUpdateRecommendation).toHaveBeenCalledWith(1, { status: 'rejected' })
    })
  })

  it('the r shortcut opens the same picker and sends the chosen reason', async () => {
    mockUpdateRecommendation.mockResolvedValue(undefined as unknown as never)
    setupMockApi()

    renderPage(<DiscoverPage />)
    await screen.findByText('Test Artist')

    fireEvent.keyDown(window, { key: 'j' })
    fireEvent.keyDown(window, { key: 'r' })

    const dialog = await screen.findByRole('dialog', { name: /Why are you rejecting/ })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Wrong genre or style for me' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reject' }))

    await waitFor(() => {
      expect(mockUpdateRecommendation).toHaveBeenCalledWith(1, {
        status: 'rejected',
        reason: 'wrong_style',
      })
    })
  })

  it('cancelling the picker leaves the recommendation untouched', async () => {
    setupMockApi()

    renderPage(<DiscoverPage />)
    await screen.findByText('Test Artist')

    fireEvent.click(screen.getByText('Reject'))
    const dialog = await screen.findByRole('dialog', { name: /Why are you rejecting/ })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /Why are you rejecting/ })).toBeNull()
    })
    expect(mockUpdateRecommendation).not.toHaveBeenCalled()
  })

  it('keyboard approve sends a selected recommendation to a standalone slskd target', async () => {
    mockApproveToTarget.mockResolvedValue(undefined as unknown as never)
    setupMockApi()
    mockListTargets.mockResolvedValue([
      { id: 7, type: 'slskd', name: 'slskd', config: {}, enabled: true, owned: true },
    ])

    renderPage(<DiscoverPage />)

    const artist = await screen.findByText('Test Artist')
    fireEvent.click(artist)
    fireEvent.keyDown(window, { key: 'a' })

    await waitFor(() => {
      expect(mockApproveToTarget).toHaveBeenCalledWith(1, 'slskd-7', {
        approvalMode: 'single_target',
      })
    })
    expect(mockUpdateRecommendation).not.toHaveBeenCalled()
  })

  it('keyboard approve keeps using the generic approve path when no standalone slskd target exists', async () => {
    mockUpdateRecommendation.mockResolvedValue(undefined as unknown as never)
    setupMockApi()

    renderPage(<DiscoverPage />)

    const artist = await screen.findByText('Test Artist')
    fireEvent.click(artist)
    fireEvent.keyDown(window, { key: 'a' })

    await waitFor(() => {
      expect(mockUpdateRecommendation).toHaveBeenCalledWith(1, { status: 'approved' })
    })
    expect(mockApproveToTarget).not.toHaveBeenCalled()
  })

  it('keeps streaming links in the expanded card, off the decision face', async () => {
    setupMockApi()
    renderPage(<DiscoverPage />)

    const card = await screen.findByTestId('rec-card-button')
    expect(screen.queryByTitle('Spotify')).toBeNull()
    fireEvent.click(card)
    expect(await screen.findByTitle('Spotify')).toBeInTheDocument()
  })

  it('requests combined approval mode when sending a discovery result to slskd with Lidarr present', async () => {
    setupMockApi()
    mockListTargets.mockResolvedValue([
      { id: 1, type: 'lidarr', name: 'Main Lidarr', config: {}, enabled: true, owned: true },
      { id: 7, type: 'slskd', name: 'slskd', config: {}, enabled: true, owned: true },
    ])

    renderPage(<DiscoverPage />)

    await screen.findByText('Test Artist')

    fireEvent.click(screen.getByRole('button', { name: '' }))
    fireEvent.click(screen.getByText('Add to slskd'))

    await waitFor(() => {
      expect(mockApproveToTarget).toHaveBeenCalledWith(1, 'slskd-7', {
        approvalMode: 'combined_lidarr_slskd',
        lidarrTargetId: 'lidarr-1',
      })
    })
  })

  it('sends a discovery result directly to a standalone slskd target', async () => {
    setupMockApi()
    mockListTargets.mockResolvedValue([
      { id: 7, type: 'slskd', name: 'slskd', config: {}, enabled: true, owned: true },
    ])

    renderPage(<DiscoverPage />)

    await screen.findByText('Test Artist')

    const approveButtons = screen.getAllByText('Approve')
    expect(approveButtons.length).toBeGreaterThanOrEqual(1)
    const approveButton = approveButtons[0]
    if (!approveButton) {
      throw new Error('Missing approve button')
    }
    fireEvent.click(approveButton)

    await waitFor(() => {
      expect(mockApproveToTarget).toHaveBeenCalledWith(1, 'slskd-7', {
        approvalMode: 'single_target',
      })
    })
  })

  it.each([
    ['removes the artist block it created', makeRec(), 'Test Artist', 'artist', true],
    [
      'removes the album block it created',
      makeRec({
        kind: 'album',
        recommendedReleaseGroupId: 'rg-1',
        recommendedReleaseGroupTitle: 'Souvlaki',
      }),
      'Souvlaki by Test Artist',
      'album',
      true,
    ],
    ['keeps an artist block that already existed', makeRec(), 'Test Artist', 'artist', false],
  ])(
    'undo %s and names it in the toast',
    async (_label, rec, name, blockKind, blockCreated) => {
      localStorage.setItem('digarr:discover-view', 'stack')
      setupMockApi([rec])
      mockUpdateRecommendation.mockResolvedValue({ status: 'rejected', blockCreated })
      ;(deleteArtistBlock as ReturnType<typeof vi.fn>).mockResolvedValue(undefined)
      ;(deleteAlbumBlock as ReturnType<typeof vi.fn>).mockResolvedValue(undefined)

      renderPage(<DiscoverPage />)

      await screen.findAllByText('Test Artist')
      fireEvent.click(screen.getByRole('button', { name: 'Reject' }))
      const dialog = await screen.findByRole('dialog', { name: /Why are you rejecting/ })
      fireEvent.click(within(dialog).getByRole('button', { name: 'Wrong genre or style for me' }))
      fireEvent.click(within(dialog).getByLabelText(/show this artist again/i))
      fireEvent.click(within(dialog).getByRole('button', { name: 'Block forever' }))

      expect(await screen.findByText(`Rejected and blocked ${name}`)).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Undo' }))

      await waitFor(() => {
        expect(mockUpdateRecommendation).toHaveBeenLastCalledWith(1, { status: 'pending' })
      })
      if (!blockCreated) {
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(deleteArtistBlock).not.toHaveBeenCalled()
        expect(deleteAlbumBlock).not.toHaveBeenCalled()
      } else if (blockKind === 'album') {
        await waitFor(() => expect(deleteAlbumBlock).toHaveBeenCalledWith('rg-1'))
      } else {
        await waitFor(() => expect(deleteArtistBlock).toHaveBeenCalledWith(10))
      }
    },
    15_000,
  )

  describe('cache updates after an action', () => {
    async function rejectFirst() {
      fireEvent.click(screen.getAllByRole('button', { name: 'Reject' })[0] as HTMLElement)
      const dialog = await screen.findByRole('dialog', { name: /Why are you rejecting/ })
      fireEvent.click(within(dialog).getByRole('button', { name: 'Reject without a reason' }))
    }

    it.each([
      ['grid', 'reject', rejectFirst],
      [
        'list',
        'approve',
        async () => fireEvent.click(screen.getAllByText('Approve')[0] as HTMLElement),
      ],
      [
        'stack',
        'approve',
        async () => fireEvent.click(screen.getByRole('button', { name: 'Approve' })),
      ],
      [
        'grid',
        'bulk approve',
        async () => {
          await openMoreMenu()
          fireEvent.click(await screen.findByRole('menuitem', { name: /approve all above/i }))
          const dialog = await screen.findByRole('dialog', { name: 'Approve all above 70%?' })
          fireEvent.click(within(dialog).getByRole('button', { name: 'Approve 1' }))
        },
      ],
    ])(
      '%s %s drops the row from Pending and refetches only counts and the active page',
      async (view, _action, act) => {
        localStorage.setItem('digarr:discover-view', view)
        const setStatus = mockServer([
          { ...named(1, 'First Artist'), score: 0.9 },
          { ...named(2, 'Second Artist'), score: 0.5 },
        ])
        mockApproveRecommendation.mockImplementation(async (id: number) => {
          setStatus(id, 'approved')
          return { status: 'approved' }
        })
        mockBulkAction.mockImplementation(async () => {
          setStatus(1, 'approved')
          return { results: [{ id: 1, status: 'approved' }] }
        })
        const { client } = renderPage(<DiscoverPage />)
        await screen.findAllByText('First Artist')
        const before = await settledCallCounts()

        await act()

        await waitFor(() => expect(cachedLists(client)[0]?.ids).toEqual([2]))
        expect(cachedLists(client)[0]?.total).toBe(1)
        await expectRefetches(before, view !== 'stack')
      },
      15_000,
    )

    it('refills the grid page so the next row is not skipped after a reject', async () => {
      mockServer(Array.from({ length: 51 }, (_, i) => named(i + 1, `Artist ${i + 1}`)))
      const { client } = renderPage(<DiscoverPage />)
      await screen.findByText('Artist 1')
      expect(cachedLists(client)[0]?.ids).not.toContain(51)

      await rejectFirst()

      await waitFor(() => expect(cachedLists(client)[0]?.ids).toContain(51))
      expect(cachedLists(client)[0]).toMatchObject({ total: 50 })
      expect(cachedLists(client)[0]?.ids).toHaveLength(50)
      expect(cachedLists(client)[0]?.ids).not.toContain(1)
    }, 15_000)

    it('keeps an acted row in the All view with its new status', async () => {
      const setStatus = mockServer([named(1, 'First Artist'), named(2, 'Second Artist')])
      mockApproveRecommendation.mockImplementation(async (id: number) => {
        setStatus(id, 'added_to_lidarr')
        return { status: 'added_to_lidarr' }
      })
      const { client } = renderPage(<DiscoverPage />, ['/discover?status=all'])
      await screen.findByText('First Artist')
      const before = await settledCallCounts()

      fireEvent.click(screen.getAllByText('Approve')[0] as HTMLElement)

      await waitFor(() =>
        expect(cachedLists(client)[0]?.statuses).toEqual(['added_to_lidarr', 'pending']),
      )
      expect(cachedLists(client)[0]).toMatchObject({ ids: [1, 2], total: 2 })
      await expectRefetches(before, true)
    })

    it('undo puts the row back where it was', async () => {
      mockServer([named(1, 'First Artist'), named(2, 'Second Artist')])
      const { client } = renderPage(<DiscoverPage />)
      await screen.findByText('First Artist')
      await rejectFirst()
      await waitFor(() => expect(cachedLists(client)[0]?.ids).toEqual([2]))
      const before = await settledCallCounts()

      fireEvent.click(await screen.findByRole('button', { name: 'Undo' }))

      await waitFor(() => expect(cachedLists(client)[0]).toMatchObject({ ids: [1, 2], total: 2 }))
      expect(mockUpdateRecommendation).toHaveBeenLastCalledWith(1, { status: 'pending' })
      await expectRefetches(before, true)
    })

    it('rolls the restored row back out when undo fails', async () => {
      mockServer([named(1, 'First Artist'), named(2, 'Second Artist')])
      const { client } = renderPage(<DiscoverPage />)
      await screen.findByText('First Artist')
      await rejectFirst()
      await waitFor(() => expect(cachedLists(client)[0]?.ids).toEqual([2]))
      const before = await settledCallCounts()
      const toastError = vi.spyOn(toast, 'error')

      mockUpdateRecommendation.mockRejectedValue(new Error('offline'))
      fireEvent.click(await screen.findByRole('button', { name: 'Undo' }))

      await waitFor(() => expect(toastError).toHaveBeenCalledWith('Undo failed'))
      expect(cachedLists(client)[0]).toMatchObject({ ids: [2], total: 1 })
      expect(mockGetRecommendations).toHaveBeenCalledTimes(before.lists)
    })

    it.each([
      [true, 1],
      [false, 0],
    ])('requests warm status only for admins (admin: %s)', async (isAdmin, calls) => {
      setupMockApi()
      mockGetAuthStatus.mockResolvedValue({ authenticated: true, isAdmin })
      renderPage(<DiscoverPage />)
      await screen.findByText('Test Artist')
      await waitFor(() => expect(mockGetAuthStatus).toHaveBeenCalled())
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(getWarmStatuses).toHaveBeenCalledTimes(calls)
    })

    it('keeps stack paging offsets aligned after a reject', async () => {
      localStorage.setItem('digarr:discover-view', 'stack')
      const server = Array.from({ length: 20 }, (_, i) => i + 1)
      mockGetRecommendations.mockImplementation((params: Record<string, string>) => {
        const offset = Number(params.offset ?? 0)
        return Promise.resolve({
          items: server.slice(offset, offset + 3).map((id) => named(id, `Artist ${id}`)),
          total: server.length,
        })
      })
      ;(getWarmStatuses as ReturnType<typeof vi.fn>).mockResolvedValue({ statuses: {} })
      mockUpdateRecommendation.mockImplementation(async (id: number) => {
        server.splice(server.indexOf(id), 1)
        return { status: 'rejected' }
      })
      const { client } = renderPage(<DiscoverPage />)
      await waitFor(() => expect(cachedLists(client)[0]?.ids).toEqual([1, 2, 3, 4, 5, 6]))

      await rejectFirst()

      await waitFor(() => expect(cachedLists(client)[0]?.ids).toEqual([2, 3, 4, 5, 6, 7, 8, 9]))
      expect(cachedLists(client)[0]?.total).toBe(19)
      expect(mockGetRecommendations).toHaveBeenLastCalledWith(
        expect.objectContaining({ offset: '5' }),
      )
    }, 15_000)
  })
})
