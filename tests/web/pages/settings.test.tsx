// @vitest-environment jsdom

import { act, configure, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { ReactElement, ReactNode } from 'react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { toast } from 'sonner'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '@/web/lib/i18n'

vi.mock('@/web/lib/locale-storage', async () =>
  (await import('../helpers/locale')).localeStorageMock(),
)

configure({ asyncUtilTimeout: 10_000 })

// Settings tabs are lazy chunks; load them once so tests don't race the first dynamic import
beforeAll(async () => {
  await Promise.all([
    import('@/web/components/admin/administration-tab'),
    import('@/web/pages/user-management'),
    import('@/web/pages/settings/account-tab'),
    import('@/web/pages/settings/auth-tab'),
    import('@/web/pages/settings/connections-tab'),
    import('@/web/pages/settings/recommendations-tab'),
    import('@/web/pages/settings/schedule-tab'),
    import('@/web/pages/settings/system-tab'),
    import('@/web/pages/settings/targets-tab'),
  ])
}, 120_000)

async function expandService(name: string) {
  await screen.findByRole('button', { name: 'Add connection' })
  let card = screen.queryByRole('group', { name: new RegExp(name) })
  if (!card) {
    fireEvent.click(screen.getByRole('button', { name: 'Add connection' }))
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${name}`) }))
    card = await screen.findByRole('group', { name: new RegExp(name) })
  }
  const button = card.querySelector<HTMLButtonElement>('h3 > button[aria-expanded="false"]')
  if (button) fireEvent.click(button)
}

function renderPage(ui: ReactElement, initialEntries: string[] = ['/']) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <I18nProvider>
      <MemoryRouter initialEntries={initialEntries}>{children}</MemoryRouter>
    </I18nProvider>
  )
  return renderWithQuery(ui, { wrapper })
}

// ---------------------------------------------------------------------------
// Mock API
// ---------------------------------------------------------------------------

vi.mock('@/web/lib/api', async () => ({
  ApiError: (await vi.importActual<typeof import('@/web/lib/api')>('@/web/lib/api')).ApiError,
  getPersonalNotificationChannels: vi.fn().mockResolvedValue({ channels: [] }),
  updatePersonalNotificationChannels: vi.fn(),
  getSettings: vi.fn(),
  getScrobblerWriteBackStatus: vi.fn().mockResolvedValue({
    listenbrainz: { configured: false, lastError: null },
    lastfm: { configured: false, connected: false, lastError: null },
  }),
  getPlexSections: vi.fn().mockResolvedValue({ sections: [] }),
  getAuthMeta: vi.fn().mockResolvedValue({ oidcEnabled: false, proxyAuthEnabled: false }),
  linkOidcAccount: vi.fn().mockResolvedValue({ url: '#oidc-link-test' }),
  listApiTokens: vi.fn().mockResolvedValue([]),
  createApiToken: vi.fn(),
  revokeApiToken: vi.fn().mockResolvedValue(undefined),
  listArtistBlocks: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
  listAlbumBlocks: vi.fn().mockResolvedValue({ items: [] }),
  updateSettings: vi.fn(),
  testNotificationChannel: vi.fn(),
  getPopularAlbumsAvailability: vi
    .fn()
    .mockResolvedValue({ available: true, spotify: true, lastfm: false }),
  testService: vi.fn(),
  getAuthStatus: vi.fn().mockResolvedValue({
    required: true,
    hasUsers: true,
    oidcEnabled: false,
    isAdmin: true,
  }),
  getLidarrApproveOptions: vi.fn(),
  getPipelineStatus: vi.fn().mockResolvedValue({ running: false }),
  getDashboardGenreCoverage: vi.fn().mockResolvedValue({
    coveredArtists: 18,
    pendingArtists: 4,
    totalArtists: 25,
  }),
  triggerPipeline: vi.fn(),
  getSetupStatus: vi.fn().mockResolvedValue({ setupComplete: true }),
  listTargets: vi.fn().mockResolvedValue([]),
  listApprovalRequests: vi.fn().mockResolvedValue([]),
  resolveApprovalRequest: vi.fn(),
  updateUserApprovalSettings: vi.fn(),
  listUsers: vi.fn().mockResolvedValue([
    { id: 1, username: 'admin', isAdmin: true },
    { id: 2, username: 'listener', isAdmin: false },
  ]),
  updateTargetApi: vi.fn().mockResolvedValue(undefined),
  deleteTargetApi: vi.fn().mockResolvedValue(undefined),
  testTargetApi: vi.fn().mockResolvedValue({ success: true, message: 'ok' }),
  exportRecommendations: vi.fn().mockResolvedValue(undefined),
  getCurrentUser: vi.fn().mockResolvedValue({
    id: 1,
    username: 'admin',
    isAdmin: true,
    preferredLocale: 'en',
  }),
  getOAuthStatus: vi.fn().mockResolvedValue({ connected: false, scopes: null }),
  importSpotifyLikedSongs: vi.fn().mockResolvedValue({
    message: 'started',
    subscriptionId: 1,
    created: true,
  }),
  importSpotifyPlaylist: vi.fn().mockResolvedValue({
    message: 'started',
    subscriptionId: 1,
    created: true,
  }),
  listSpotifyPlaylists: vi.fn().mockResolvedValue({
    playlists: [
      {
        id: 'owned',
        name: 'Road trip',
        trackCount: 9,
        ownerId: 'user-1',
        ownerName: 'Listener',
        collaborative: false,
        canImport: true,
      },
    ],
  }),
  initiateOAuth: vi.fn().mockResolvedValue({ authUrl: '' }),
  disconnectOAuth: vi.fn().mockResolvedValue(undefined),
  changePassword: vi.fn().mockResolvedValue(undefined),
  clearStoredToken: vi.fn(),
  logoutUser: vi.fn().mockResolvedValue({ ok: true }),
  loginUser: vi.fn(),
  registerUser: vi.fn(),
  createTargetApi: vi.fn().mockResolvedValue({ id: 99 }),
  updatePreferredLocale: vi.fn().mockResolvedValue({ success: true, preferredLocale: 'en' }),
  AUTH_EXPIRED_EVENT: 'digarr:auth-expired',
  getUserPreferences: vi.fn(),
  getRecommendations: vi.fn().mockResolvedValue({ items: [], total: 0 }),
  approveRecommendation: vi.fn().mockResolvedValue({}),
  approveToTarget: vi.fn().mockResolvedValue({}),
  updateRecommendation: vi.fn().mockResolvedValue({}),
  getRecentListens: vi.fn().mockResolvedValue({ tracks: [] }),
  getSubscriptions: vi.fn().mockResolvedValue([]),
  getPlaylists: vi.fn().mockResolvedValue([]),
  getPlaylistScheduler: vi.fn().mockResolvedValue({ enabled: false, nextRun: null }),
  getSchedulerInfo: vi.fn().mockResolvedValue({ jobs: [] }),
  getDashboardTaste: vi.fn().mockResolvedValue([]),
  getJobHealth: vi.fn().mockResolvedValue({
    pipeline: { status: 'ok', lastRun: null, nextRun: null },
    subscriptions: { status: 'ok', healthy: 0, total: 0 },
    playlists: { status: 'ok', lastRun: null },
    librarySync: { status: 'ok', lastRun: null },
    sources: {},
    integrations: [],
  }),
  listJobs: vi.fn().mockResolvedValue({ items: [], total: 0 }),
  updateUserPreferences: vi.fn().mockResolvedValue({ success: true }),
}))

vi.mock('sonner', async () => (await import('../helpers/sonner')).sonnerMock())

vi.mock('@/web/components/bottom-nav', () => ({
  BottomNav: () => null,
}))

vi.mock('@/web/components/auth-gate', () => ({
  AuthGate: ({ children }: { children: React.ReactNode }) => children,
}))

vi.mock('@/web/components/error-boundary', () => ({
  ErrorBoundary: ({ children }: { children: React.ReactNode }) => children,
}))

vi.mock('@/web/components/keyboard-shortcuts', () => ({
  KeyboardShortcuts: () => null,
}))

vi.mock('@/web/components/preview-player', () => ({
  PreviewPlayer: () => null,
}))

vi.mock('@/web/hooks/use-keyboard-shortcuts', () => ({
  useKeyboardShortcuts: vi.fn(),
}))

vi.mock('@/web/hooks/use-preview', () => ({
  usePreview: () => ({
    play: vi.fn(),
    stop: vi.fn(),
    hasPreview: false,
    state: {
      artistMbid: null,
      playing: false,
      artistName: '',
      source: '',
      loading: false,
    },
    globalPlayId: null,
  }),
}))

vi.mock('@/web/lib/hooks', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/web/lib/hooks')>()
  return {
    ...original,
    useSSE: vi.fn(() => ({ data: null, connected: false })),
  }
})

import {
  changePassword,
  createTargetApi,
  getAuthMeta,
  getCurrentUser,
  getJobHealth,
  getLidarrApproveOptions,
  getOAuthStatus,
  getPipelineStatus,
  getPlexSections,
  getSettings,
  getUserPreferences,
  importSpotifyLikedSongs,
  linkOidcAccount,
  listAlbumBlocks,
  listArtistBlocks,
  listJobs,
  listTargets,
  listUsers,
  testNotificationChannel,
  testService,
  testTargetApi,
  updatePreferredLocale,
  updateSettings,
  updateTargetApi,
  updateUserPreferences,
} from '@/web/lib/api'
import { getStoredLocale } from '@/web/lib/locale-storage'
import { SettingsPage } from '@/web/pages/settings'
import { renderWithQuery } from '../helpers/query'
import { installMemoryLocalStorage } from '../helpers/storage'

const mockGetSettings = getSettings as ReturnType<typeof vi.fn>
const mockGetPipelineStatus = getPipelineStatus as ReturnType<typeof vi.fn>
const mockUpdateSettings = updateSettings as ReturnType<typeof vi.fn>
const mockTestService = testService as ReturnType<typeof vi.fn>
const mockTestNotificationChannel = testNotificationChannel as ReturnType<typeof vi.fn>
const mockGetLidarrApproveOptions = getLidarrApproveOptions as ReturnType<typeof vi.fn>
const mockGetOAuthStatus = getOAuthStatus as ReturnType<typeof vi.fn>
const mockImportSpotifyLikedSongs = importSpotifyLikedSongs as ReturnType<typeof vi.fn>
const mockGetCurrentUser = getCurrentUser as ReturnType<typeof vi.fn>
const mockGetStoredLocale = getStoredLocale as ReturnType<typeof vi.fn>
const mockUpdatePreferredLocale = updatePreferredLocale as ReturnType<typeof vi.fn>
const mockCreateTargetApi = createTargetApi as ReturnType<typeof vi.fn>
const mockListTargets = listTargets as ReturnType<typeof vi.fn>
const mockUpdateTargetApi = updateTargetApi as ReturnType<typeof vi.fn>
const mockUpdateUserPreferences = updateUserPreferences as ReturnType<typeof vi.fn>
const mockGetUserPreferences = getUserPreferences as ReturnType<typeof vi.fn>
const mockListJobs = listJobs as ReturnType<typeof vi.fn>
const mockGetJobHealth = getJobHealth as ReturnType<typeof vi.fn>
const mockChangePassword = changePassword as ReturnType<typeof vi.fn>

// ---------------------------------------------------------------------------
// Mock data
// ---------------------------------------------------------------------------

const mockSettings = {
  lidarrUrl: 'http://localhost:8686',
  lidarrApiKey: '***',
  listenbrainzUsername: 'testuser',
  listenbrainzToken: '***',
  lastfmUsername: '',
  lastfmApiKey: '',
  aiProvider: 'anthropic',
  aiModel: 'claude-3-5-haiku-20241022',
  aiApiKey: '***',
  preferences: {
    qualityProfileId: 1,
    metadataProfileId: 1,
    rootFolderId: 1,
    scheduleCron: '0 0 * * *',
    scoreThreshold: 0.5,
  },
  librarySyncIntervalHours: 6,
  setupComplete: true,
}

function setupMocks(settings: Record<string, unknown> = mockSettings) {
  mockGetSettings.mockResolvedValue(settings)
  mockGetLidarrApproveOptions.mockResolvedValue({
    qualityProfiles: [{ id: 1, name: 'Any' }],
    metadataProfiles: [{ id: 1, name: 'Standard' }],
    rootFolders: [{ id: 1, path: '/data/music' }],
  })
}

const ADMIN = { id: 1, username: 'admin', isAdmin: true, preferredLocale: 'en' }
const MEMBER = { id: 2, username: 'listener', isAdmin: false, preferredLocale: 'en' }

function authMeta(oidcEnabled: boolean) {
  vi.mocked(getAuthMeta).mockResolvedValue({
    version: '1.16.0',
    oidcEnabled,
    proxyAuthEnabled: false,
  })
}

async function openTargetsTab() {
  fireEvent.click(await screen.findByRole('button', { name: 'Targets' }))
}

async function openAddTarget(type: string) {
  await openTargetsTab()
  fireEvent.click(await screen.findByText('Add Target'))
  fireEvent.change(screen.getByLabelText('Type'), { target: { value: type } })
}

function LocationProbe() {
  const location = useLocation()
  return (
    <output data-testid="location">
      {location.search}
      {location.hash}
    </output>
  )
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('SettingsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getPlexSections).mockResolvedValue({ sections: [] })
    authMeta(false)
    vi.mocked(linkOidcAccount).mockResolvedValue({ url: '#oidc-link-test' })
    Object.defineProperty(globalThis, 'ResizeObserver', {
      configurable: true,
      value: class {
        observe = vi.fn()
        disconnect = vi.fn()
      },
    })
    installMemoryLocalStorage()
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn().mockReturnValue({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    })
    mockGetStoredLocale.mockReturnValue('en')
    mockGetCurrentUser.mockResolvedValue(ADMIN)
    mockGetPipelineStatus.mockResolvedValue({ running: false })
    mockUpdatePreferredLocale.mockResolvedValue({ success: true, preferredLocale: 'en' })
    mockChangePassword.mockResolvedValue(undefined)
    mockUpdateUserPreferences.mockReset().mockResolvedValue({ success: true })
    mockUpdateSettings.mockReset().mockResolvedValue(undefined)
    mockGetUserPreferences.mockReset().mockResolvedValue({
      scoreThreshold: 0.5,
      scoringWeights: {
        consensus: 0.3,
        similarity: 0.25,
        genreOverlap: 0.2,
        aiConfidence: 0.15,
        feedbackBoost: 0.1,
        popularity: 0.0,
      },
      rejectionCooldownDays: 90,
      topArtistsLimit: 30,
      librarySeedRatio: 0.3,
    })
  })

  it('shows listening genre coverage in Connections', async () => {
    setupMocks()
    renderPage(<SettingsPage />)

    expect(await screen.findByText('Genre data available: 18/25')).toBeInTheDocument()
    expect(screen.getByText('Pending genre data updates: 4')).toBeInTheDocument()
  })

  it('replaces an admin-only tab in the URL when a non-admin opens it', async () => {
    mockGetCurrentUser.mockResolvedValue(MEMBER)
    setupMocks()
    renderPage(
      <>
        <SettingsPage />
        <LocationProbe />
      </>,
      ['/settings?tab=jobs'],
    )

    expect(await screen.findByText('Genre data available: 18/25')).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('?tab=connections'),
    )
  })

  it.each([
    ['jobs', '#jobs'],
    ['system-health', '#health'],
  ])('resolves legacy %s to the matching System section', async (legacy, hash) => {
    setupMocks()
    mockListJobs.mockResolvedValue({ items: [], total: 0 })
    renderPage(
      <>
        <SettingsPage />
        <LocationProbe />
      </>,
      [`/settings?tab=${legacy}`],
    )
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(`?tab=system${hash}`),
    )
    expect(screen.getByRole('button', { name: 'System' })).toHaveAttribute('aria-current', 'page')
    await waitFor(() =>
      expect(
        screen.getByRole('region', { name: hash === '#jobs' ? 'Job History' : 'System Health' }),
      ).toHaveFocus(),
    )
  })

  it('shows loading skeleton while fetching settings', () => {
    mockGetSettings.mockReturnValue(new Promise(() => {}))
    renderPage(<SettingsPage />)
    const pulsingEls = document.querySelectorAll('.animate-pulse')
    expect(pulsingEls.length).toBeGreaterThan(0)
  })

  it('groups settings sections in the side menu and the small-screen select', async () => {
    setupMocks()
    renderPage(<SettingsPage />)

    const nav = await screen.findByRole('navigation', { name: 'Settings' })
    expect(within(nav).getByText('Personal')).toBeInTheDocument()
    expect(within(nav).getByText('Library & services')).toBeInTheDocument()
    expect(within(nav).getByText('Admin')).toBeInTheDocument()
    for (const name of ['Account', 'Connections', 'Schedule', 'System']) {
      expect(within(nav).getByRole('button', { name })).toBeInTheDocument()
    }

    const select = screen.getByTestId('settings-section-select')
    expect(select).toHaveValue('connections')
    fireEvent.change(select, { target: { value: 'account' } })
    await waitFor(() =>
      expect(within(nav).getByRole('button', { name: 'Account' })).toHaveAttribute(
        'aria-current',
        'page',
      ),
    )
  })

  it('only reports a passing test for the saved values', async () => {
    setupMocks()
    mockTestService.mockResolvedValue({ success: true, message: 'OK' })
    renderPage(<SettingsPage />)

    const card = await screen.findByRole('group', { name: /Lidarr/ })
    expect(within(card).getByText('Saved')).toBeInTheDocument()
    await expandService('Lidarr')
    fireEvent.click(within(card).getByRole('button', { name: 'Test Connection' }))
    expect(await within(card).findByText('Test passed')).toBeInTheDocument()

    fireEvent.change(within(card).getByLabelText('URL'), {
      target: { value: 'http://other:8686' },
    })
    expect(within(card).getByText('Saved')).toBeInTheDocument()
    fireEvent.click(within(card).getByRole('button', { name: 'Test Connection' }))
    expect(await within(card).findByText('Test passed - not saved yet')).toBeInTheDocument()
  })

  it.each([
    ['http://localhost:11434', 'Fully local', 'Discovery prompts stay on your server.'],
    [
      'http://ollama.example.com:11434',
      'Data leaves your server',
      /Discovery prompts are sent to your chosen provider/,
    ],
  ])('labels Ollama at %s', async (aiBaseUrl, heading, detail) => {
    setupMocks({ ...mockSettings, aiProvider: 'ollama', aiBaseUrl })
    renderPage(<SettingsPage />)

    expect(await screen.findByText(heading)).toBeInTheDocument()
    expect(screen.getByText(detail)).toBeInTheDocument()
  })

  it('saves optional genre lists without replacing scoring weights', async () => {
    setupMocks()
    renderPage(<SettingsPage />, ['/settings?tab=recommendations'])
    const primary = await screen.findByLabelText('Priority genres (optional)')
    fireEvent.change(primary, { target: { value: 'metal, jazz, trip hop' } })
    fireEvent.change(screen.getByLabelText('Other preferred genres (optional)'), {
      target: { value: 'ambient,  ' },
    })
    const panel = primary.closest('section')?.parentElement
    if (!panel) throw new Error('recommendations panel missing')
    fireEvent.click(within(panel).getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(mockUpdateUserPreferences).toHaveBeenCalledWith(
        expect.objectContaining({
          primaryGenres: ['metal', 'jazz', 'trip hop'],
          secondaryGenres: ['ambient'],
          scoringWeights: expect.any(Object),
        }),
      ),
    )
  })

  it.each(['users', 'administration', 'jobs', 'system-health', 'nonsense'])(
    'falls back to Connections when a member opens ?tab=%s',
    async (tab) => {
      setupMocks()
      mockGetCurrentUser.mockResolvedValue(MEMBER)
      renderPage(<SettingsPage />, [`/settings?tab=${tab}`])
      expect(await screen.findByRole('button', { name: 'Connections' })).toHaveAttribute(
        'aria-current',
        'page',
      )
      expect(listUsers).not.toHaveBeenCalled()
    },
  )

  it('saves member recommendation preferences without global controls or writes', async () => {
    setupMocks()
    mockGetCurrentUser.mockResolvedValue(MEMBER)
    mockUpdateSettings.mockRejectedValue(new Error('Forbidden'))
    const { client } = renderPage(<SettingsPage />, ['/settings?tab=recommendations'])
    const primary = await screen.findByLabelText('Priority genres (optional)')
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    fireEvent.click(screen.getByRole('button', { name: 'Advanced' }))

    expect(screen.queryByLabelText('TheAudioDB premium API key (optional)')).toBeNull()
    expect(screen.queryByLabelText(/Proxy images through Digarr/)).toBeNull()
    expect(
      screen.queryByLabelText('Show artist bio and external links on recommendation cards'),
    ).toBeNull()
    fireEvent.change(primary, { target: { value: 'metal' } })
    expect(screen.queryByLabelText('Fanart.tv API key (optional)')).toBeNull()
    expect(screen.queryByLabelText('Metadata fallback URL (optional)')).toBeNull()
    const saved = {
      ...client.getQueryData<Record<string, unknown>>(['user-preferences']),
      primaryGenres: ['metal'],
    }
    mockGetUserPreferences.mockResolvedValueOnce(saved)
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Recommendation settings saved'))
    expect(mockUpdateUserPreferences).toHaveBeenCalledWith(
      expect.objectContaining({
        primaryGenres: ['metal'],
      }),
    )
    expect(mockUpdateSettings).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['user-preferences'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['recommendations'] })
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: ['settings'] })
    await waitFor(() => expect(client.getQueryData(['user-preferences'])).toEqual(saved))
  })

  it('reports a personal preference save failure without writing global settings', async () => {
    setupMocks()
    mockUpdateUserPreferences.mockRejectedValueOnce(new Error('Preferences unavailable'))
    const { client } = renderPage(<SettingsPage />, ['/settings?tab=recommendations'])
    await screen.findByLabelText('Priority genres (optional)')
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to save settings'))
    expect(mockUpdateSettings).not.toHaveBeenCalled()
    expect(invalidate).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
  })

  it('opens and focuses net-new album discovery from its deep link', async () => {
    setupMocks()
    Element.prototype.scrollIntoView = vi.fn()

    renderPage(<SettingsPage />, ['/settings?tab=recommendations#net-new-album-discovery'])

    const setting = await screen.findByText('Net-new album discovery')
    const settingLabel = setting.closest('label')
    expect(settingLabel).not.toBeNull()
    expect(settingLabel).toHaveAttribute('id', 'net-new-album-discovery')
    expect(screen.getByRole('button', { name: 'Advanced' })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await waitFor(() => expect(settingLabel).toHaveFocus())
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled()
  })

  it.each([
    ['Recommendations', ['Score threshold', 'Scoring Weights']],
    ['Schedule', ['Presets', 'Daily', 'Weekly', 'Custom Cron']],
  ])('tab switching shows %s content', async (tab, texts) => {
    setupMocks()
    renderPage(<SettingsPage />)
    await screen.findByRole('button', { name: 'Connections' })

    fireEvent.click(screen.getByRole('button', { name: tab }))

    for (const text of texts) expect(await screen.findByText(text)).toBeInTheDocument()
  })

  it('shows Job History and System Health inside the System tab', async () => {
    setupMocks()
    mockListJobs.mockResolvedValue({ items: [], total: 0 })
    mockGetJobHealth.mockResolvedValue({
      pipeline: { status: 'ok', lastRun: null, nextRun: null },
      subscriptions: { status: 'ok', healthy: 3, total: 4 },
      playlists: { status: 'degraded', lastRun: null },
      librarySync: { status: 'ok', lastRun: null },
      sources: { spotify: 'ok', lastfm: 'degraded' },
      integrations: [
        {
          id: 'target:1',
          kind: 'target',
          name: 'lidarr',
          label: 'Home Lidarr',
          owner: { id: 2, username: 'alice' },
          status: 'failing',
          lastSuccess: null,
          lastError: { at: new Date().toISOString(), message: 'Lidarr unreachable' },
          itemFailures: 2,
        },
      ],
    })
    renderPage(<SettingsPage />)
    await screen.findByRole('button', { name: 'Connections' })

    fireEvent.click(screen.getByRole('button', { name: 'System' }))

    expect(await screen.findByText('No jobs found.')).toBeInTheDocument()
    expect(screen.getAllByText('System Health').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Library Sync').length).toBeGreaterThan(0)
    expect(screen.getByText('Integrations')).toBeInTheDocument()
    expect(await screen.findByText(/Lidarr unreachable/)).toBeInTheDocument()
    expect(screen.getByText('Failing')).toBeInTheDocument()
    expect(screen.getByText('alice')).toBeInTheDocument()
    expect(screen.getByText(/Home Lidarr \(lidarr\)/)).toBeInTheDocument()
    expect(screen.getByText(/2 per-item failures/)).toBeInTheDocument()
  })

  it('Test Connection button calls testService for Lidarr', async () => {
    setupMocks()
    mockTestService.mockResolvedValue({ success: true, message: 'OK' })
    renderPage(<SettingsPage />)

    await waitFor(() => {
      expect(screen.getAllByText('Lidarr').length).toBeGreaterThan(0)
    })

    // Find the Lidarr section's Test Connection button (first one)
    const testButtons = screen.getAllByText('Test Connection')
    // biome-ignore lint/style/noNonNullAssertion: checked above
    fireEvent.click(testButtons[0]!)

    await waitFor(() => {
      expect(mockTestService).toHaveBeenCalledWith(
        'lidarr',
        expect.objectContaining({
          url: 'http://localhost:8686',
        }),
      )
    })
  })

  it('Save button calls updateSettings for Lidarr', async () => {
    setupMocks()
    mockUpdateSettings.mockResolvedValue(undefined as unknown as Record<string, unknown>)
    renderPage(<SettingsPage />)

    await waitFor(() => {
      expect(screen.getAllByText('Lidarr').length).toBeGreaterThan(0)
    })

    // Find the Lidarr section's Save button (first one)
    const saveButtons = screen.getAllByText('Save')
    // biome-ignore lint/style/noNonNullAssertion: checked above
    fireEvent.click(saveButtons[0]!)

    await waitFor(() => {
      expect(mockUpdateSettings).toHaveBeenCalledWith(
        expect.objectContaining({ lidarrUrl: 'http://localhost:8686' }),
      )
    })
  })

  it('adds a notification channel, then tests and saves it', async () => {
    setupMocks()
    mockUpdateSettings.mockResolvedValue(undefined as unknown as Record<string, unknown>)
    mockTestNotificationChannel.mockResolvedValue(undefined)
    renderPage(<SettingsPage />)

    await expandService('Notifications')
    const addButton = await screen.findByText('Add channel')
    const card = screen.getByRole('group', { name: /^Notifications/ })
    expect(card).toBeTruthy()

    // No type-specific fields until a channel is added.
    expect(within(card).queryByLabelText('Webhook URL')).toBeNull()

    fireEvent.click(addButton)
    fireEvent.click(within(card).getByText('Add'))

    // Default type is webhook, so its URL field appears.
    const urlInput = await within(card).findByLabelText('Webhook URL')
    fireEvent.change(urlInput, { target: { value: 'https://example.com/hook' } })

    // Enabled toggle round-trips.
    const enabledToggle = within(card).getByLabelText('Enabled') as HTMLInputElement
    expect(enabledToggle.checked).toBe(true)
    fireEvent.click(enabledToggle)
    expect(enabledToggle.checked).toBe(false)
    fireEvent.click(enabledToggle)

    // Test button hits the per-channel test endpoint with the edited channel.
    fireEvent.click(within(card).getByText('Test'))
    await waitFor(() => {
      expect(mockTestNotificationChannel).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'webhook', url: 'https://example.com/hook' }),
      )
    })

    // Save posts a channels array inside preferences.
    fireEvent.click(within(card).getByText('Save'))
    await waitFor(() => {
      expect(mockUpdateSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          preferences: expect.objectContaining({
            channels: expect.arrayContaining([
              expect.objectContaining({ type: 'webhook', url: 'https://example.com/hook' }),
            ]),
          }),
        }),
      )
    })
  })

  it('round-trips an untouched channel secret as masked, sends plaintext when changed', async () => {
    setupMocks({
      ...mockSettings,
      preferences: {
        ...mockSettings.preferences,
        channels: [
          {
            id: 'tg1',
            type: 'telegram',
            enabled: true,
            events: ['batch_complete'],
            botToken: '***',
            chatId: '123',
          },
        ],
      },
    })
    mockUpdateSettings.mockResolvedValue(undefined as unknown as Record<string, unknown>)
    renderPage(<SettingsPage />)

    await screen.findByText('Add channel')
    const card = screen.getByRole('group', { name: /^Notifications/ })

    // The masked secret shows an empty input with a keep placeholder.
    const botInput = within(card).getByLabelText('Bot token') as HTMLInputElement
    expect(botInput.value).toBe('')
    expect(botInput.placeholder).toBe('Leave blank to keep the saved value')

    // Saving without touching it keeps the stored value ('***', restored server-side).
    fireEvent.click(within(card).getByText('Save'))
    await waitFor(() => {
      expect(mockUpdateSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          preferences: expect.objectContaining({
            channels: expect.arrayContaining([
              expect.objectContaining({ id: 'tg1', botToken: '***' }),
            ]),
          }),
        }),
      )
    })

    // Typing a new secret sends the plaintext, never appended to '***'.
    mockUpdateSettings.mockClear()
    fireEvent.change(botInput, { target: { value: 'new-token' } })
    fireEvent.click(within(card).getByText('Save'))
    await waitFor(() => {
      expect(mockUpdateSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          preferences: expect.objectContaining({
            channels: expect.arrayContaining([
              expect.objectContaining({ id: 'tg1', botToken: 'new-token' }),
            ]),
          }),
        }),
      )
    })
  })

  it('hides the notification channels card from non-admins even when channels are configured', async () => {
    setupMocks({
      ...mockSettings,
      preferences: {
        ...mockSettings.preferences,
        channels: [{ id: 'tg1', type: 'telegram', enabled: true, events: [], chatId: '1' }],
      },
    })
    mockGetCurrentUser.mockResolvedValue(MEMBER)
    renderPage(<SettingsPage />)

    await screen.findByRole('button', { name: 'Connections' })
    expect(screen.queryByText('Add channel')).toBeNull()
    expect(screen.queryByRole('group', { name: /^Notifications/ })).toBeNull()
  })

  it('snaps stale per-user Lidarr preference ids before saving', async () => {
    setupMocks()
    mockGetLidarrApproveOptions.mockResolvedValue({
      qualityProfiles: [{ id: 3, name: 'Stefan' }],
      metadataProfiles: [{ id: 4, name: 'Standard' }],
      rootFolders: [{ id: 10, path: '/music' }],
    })

    renderPage(<SettingsPage />)

    await waitFor(() => {
      expect(screen.getByDisplayValue('Stefan')).toBeInTheDocument()
      expect(screen.getByDisplayValue('/music')).toBeInTheDocument()
    })

    // The defaults live inside the Lidarr connection card now.
    fireEvent.click(screen.getByRole('button', { name: /^Lidarr/ }))
    const preferencesToggle = screen.getByRole('button', { name: 'Your Lidarr preferences' })
    fireEvent.click(preferencesToggle)
    const preferences = preferencesToggle.parentElement
    if (!preferences) throw new Error('preferences disclosure not found')
    fireEvent.click(within(preferences).getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(mockUpdateUserPreferences).toHaveBeenCalledWith({
        qualityProfileId: 3,
        metadataProfileId: 4,
        rootFolderId: 10,
      })
    })
  })

  it('allows non-admin Plex testing while keeping other connection probes hidden', async () => {
    setupMocks()
    mockGetCurrentUser.mockResolvedValue(MEMBER)
    mockUpdateSettings.mockResolvedValue(undefined as unknown as Record<string, unknown>)

    renderPage(<SettingsPage />)

    await waitFor(() => {
      expect(screen.getByRole('group', { name: /^ListenBrainz/ })).toBeInTheDocument()
    })
    await expandService('ListenBrainz')
    await expandService('Plex')

    expect(screen.getAllByRole('button', { name: 'Test Connection' })).toHaveLength(1)

    const saveButtons = screen.getAllByRole('button', { name: 'Save' })
    const firstSaveButton = saveButtons[0]
    expect(firstSaveButton).toBeDefined()
    if (!firstSaveButton) return
    fireEvent.click(firstSaveButton)

    await waitFor(() => {
      expect(mockUpdateSettings).toHaveBeenCalled()
    })
  })

  it('restores the saved Plex library title without testing the connection', async () => {
    setupMocks({
      ...mockSettings,
      plexUrl: 'http://localhost:32400',
      plexToken: '***',
      plexSectionId: '2',
    })
    mockGetCurrentUser.mockResolvedValue(MEMBER)
    vi.mocked(getPlexSections).mockResolvedValue({ sections: [{ key: '2', title: 'Music' }] })
    renderPage(<SettingsPage />)
    await expandService('Plex')
    expect(await screen.findByRole('option', { name: 'Music' })).toBeInTheDocument()
    expect(document.getElementById('plex-section')).toHaveValue('2')
    expect(mockTestService).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
  })

  it.each(['plex-url', 'plex-token'])(
    'ignores saved Plex labels after editing %s while loading',
    async (field) => {
      setupMocks({
        ...mockSettings,
        plexUrl: 'http://localhost:32400',
        plexToken: '***',
        plexSectionId: '2',
      })
      let resolveSections!: (value: { sections: Array<{ key: string; title: string }> }) => void
      vi.mocked(getPlexSections).mockReturnValue(
        new Promise((resolve) => {
          resolveSections = resolve
        }),
      )
      renderPage(<SettingsPage />)
      await waitFor(() => expect(getPlexSections).toHaveBeenCalled())
      const input = document.getElementById(field)
      if (!input) throw new Error('Plex input missing')
      fireEvent.change(input, {
        target: { value: field === 'plex-url' ? 'http://draft-plex:32400' : 'draft-token' },
      })
      await act(async () => {
        resolveSections({ sections: [{ key: '2', title: 'Music' }] })
      })
      await waitFor(() =>
        expect(screen.queryByRole('option', { name: 'Music' })).not.toBeInTheDocument(),
      )
      expect(document.getElementById('plex-section')).toHaveValue('2')
    },
  )

  it('loads Plex listeners and saves the selected account for a non-admin', async () => {
    setupMocks({ ...mockSettings, plexUrl: 'http://localhost:32400', plexToken: '***' })
    mockGetCurrentUser.mockResolvedValue(MEMBER)
    mockTestService.mockResolvedValue({
      message: 'Connected',
      sections: [{ key: '2', title: 'Music' }],
      sectionId: '2',
      accounts: [{ id: 7, name: 'Listener' }],
      machineIdentifier: 'server',
    })
    mockUpdateSettings.mockResolvedValue(undefined)
    renderPage(<SettingsPage />)
    await expandService('Plex')
    fireEvent.click(await screen.findByRole('button', { name: 'Test Connection' }))
    await screen.findByRole('option', { name: 'Listener' })
    expect(mockTestService).toHaveBeenCalledWith(
      'plex',
      expect.objectContaining({ url: 'http://localhost:32400', accountId: null }),
    )
    const selector = screen.getByLabelText('Plex listener')
    fireEvent.change(selector, { target: { value: '7' } })
    fireEvent.click(screen.getByRole('button', { name: 'Test Connection' }))
    await waitFor(() =>
      expect(mockTestService).toHaveBeenLastCalledWith(
        'plex',
        expect.objectContaining({ accountId: 7 }),
      ),
    )
    const content = selector.parentElement?.parentElement
    if (!content) throw new Error('Plex card content missing')
    fireEvent.click(within(content).getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(mockUpdateSettings).toHaveBeenCalledWith(
        expect.objectContaining({ plexAccountId: 7, plexSectionId: '2' }),
      ),
    )
  })

  it('shows error state when settings fail to load', async () => {
    mockGetSettings.mockRejectedValue(new Error('Network error'))
    renderPage(<SettingsPage />)

    await waitFor(() => {
      expect(screen.getByText(/Something went wrong/i)).toBeInTheDocument()
    })
    expect(screen.getByText(/Network error/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Try again/i })).toBeInTheDocument()
  })

  it('shows Spotify import action when Spotify is connected', async () => {
    setupMocks()
    mockGetOAuthStatus.mockResolvedValue({ connected: true, scopes: 'user-library-read' })
    renderPage(<SettingsPage />)

    await waitFor(() => {
      expect(screen.getByText('Import Liked Songs')).toBeInTheDocument()
    })
    await expandService('Spotify')
    expect(await screen.findByRole('button', { name: 'Select playlists' })).toBeInTheDocument()

    fireEvent.click(screen.getByText('Import Liked Songs'))

    await waitFor(() => {
      expect(mockImportSpotifyLikedSongs).toHaveBeenCalled()
    })
  })

  it('links a local account only after entering its current password', async () => {
    setupMocks()
    mockGetCurrentUser.mockResolvedValue({ ...ADMIN, authProvider: 'local', oidcSubject: null })
    authMeta(true)
    renderPage(<SettingsPage />, ['/settings?tab=account'])

    const button = await screen.findByRole('button', { name: 'Link SSO account' })
    expect(button).toBeDisabled()
    const form = button.closest('form')
    expect(form).not.toBeNull()
    fireEvent.change(within(form as HTMLFormElement).getByLabelText('Current password'), {
      target: { value: 'current-password' },
    })
    fireEvent.click(button)

    await waitFor(() => {
      expect(linkOidcAccount).toHaveBeenCalledWith('current-password')
      expect(window.location.hash).toBe('#oidc-link-test')
    })
    expect(localStorage.setItem).not.toHaveBeenCalled()
    window.history.replaceState(null, '', window.location.pathname)
  })

  it('refreshes link availability immediately after saving OIDC settings', async () => {
    setupMocks()
    mockGetCurrentUser.mockResolvedValue({ ...ADMIN, authProvider: 'local', oidcSubject: null })
    const { client } = renderPage(<SettingsPage />, ['/settings?tab=auth'])
    client.setQueryDefaults(['authMeta'], { staleTime: 30_000 })
    await screen.findByRole('button', { name: 'Save' })
    await waitFor(() => expect(getAuthMeta).toHaveBeenCalledTimes(1))
    authMeta(true)

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(getAuthMeta).toHaveBeenCalledTimes(2))
    fireEvent.click(screen.getByRole('button', { name: 'Account' }))

    expect(await screen.findByRole('button', { name: 'Link SSO account' })).toBeInTheDocument()
  })

  it.each([
    [
      'the server detail',
      'en',
      { detail: 'OIDC issuer resolves to a private/internal IP. Set DIGARR_OIDC_ALLOW_LOCAL=true' },
      'OIDC connection failed: OIDC issuer resolves to a private/internal IP. Set DIGARR_OIDC_ALLOW_LOCAL=true',
    ],
    ['the plain message without a detail', 'en', {}, 'OIDC connection failed'],
    [
      'the translated detail message',
      'ja',
      { detail: 'issuer blocked $&' },
      'OIDC の接続に失敗しました：issuer blocked $&',
    ],
  ])('shows %s when the OIDC test fails (%s)', async (_label, locale, data, message) => {
    const { loadMessages } = await import('@/web/lib/locale-catalogs')
    const messages = await loadMessages(locale as 'en' | 'ja')
    mockGetStoredLocale.mockReturnValue(locale)
    setupMocks()
    mockGetCurrentUser.mockResolvedValue({ ...ADMIN, preferredLocale: locale })
    const { ApiError } = await vi.importActual<typeof import('@/web/lib/api')>('@/web/lib/api')
    mockTestService.mockRejectedValue(new ApiError(502, data))
    renderPage(<SettingsPage />, ['/settings?tab=auth'])

    fireEvent.change(await screen.findByLabelText(messages['settings.fieldIssuerUrl']), {
      target: { value: 'https://auth.internal.test' },
    })
    fireEvent.change(screen.getByLabelText(messages['settings.fieldClientId']), {
      target: { value: 'digarr' },
    })
    fireEvent.click(screen.getByRole('button', { name: messages['settings.testConnection'] }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message))
  })

  it('keeps email and password under one Security section and hides SSO when it is off', async () => {
    setupMocks()
    mockGetCurrentUser.mockResolvedValue({ ...ADMIN, authProvider: 'local', oidcSubject: null })
    renderPage(<SettingsPage />, ['/settings?tab=account'])

    expect(await screen.findByRole('heading', { name: 'Security' })).toBeInTheDocument()
    expect(screen.getByLabelText('Email address')).toBeInTheDocument()
    expect(screen.getByLabelText('New password')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /SSO/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Link SSO account' })).not.toBeInTheDocument()
  })

  it.each([['/settings?tab=blocked'], ['/settings?tab=recommendations']])(
    'shows Blocked as a count section of Recommendations (%s)',
    async (url) => {
      setupMocks()
      vi.mocked(listArtistBlocks).mockResolvedValue({
        items: [],
        nextCursor: null,
      })
      vi.mocked(listAlbumBlocks).mockResolvedValue({ items: [] })
      renderPage(<SettingsPage />, [url])

      expect(await screen.findByText('Score threshold')).toBeInTheDocument()
      const toggle = await screen.findByRole('button', { name: 'Blocked - 0' })
      await waitFor(() =>
        expect(toggle).toHaveAttribute('aria-expanded', String(url.includes('blocked'))),
      )
    },
  )

  it('shows linked status without offering another link', async () => {
    setupMocks()
    mockGetCurrentUser.mockResolvedValue({
      ...ADMIN,
      authProvider: 'local',
      oidcSubject: 'subject-1',
    })
    authMeta(true)
    renderPage(<SettingsPage />, ['/settings?tab=account'])

    expect(await screen.findByText('SSO is linked to this account.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Link SSO account' })).not.toBeInTheDocument()
  })

  it.each([
    ['success', 'SSO account linked.'],
    ['identity_in_use', 'This SSO identity is already linked to another account.'],
    [
      'untrusted-value',
      'Could not link the SSO account. Sign in with your password and try again.',
    ],
  ])('shows a fixed notice for OIDC link outcome %s', async (outcome, message) => {
    setupMocks()
    renderPage(<SettingsPage />, [`/settings?tab=account&oidc_link=${outcome}`])

    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(screen.queryByText('untrusted-value')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByText(message)).not.toBeInTheDocument()
  })

  it('changes the password without persisting a response token', async () => {
    setupMocks()
    renderPage(<SettingsPage />)

    fireEvent.click(await screen.findByRole('button', { name: 'Account' }))
    fireEvent.change(await screen.findByLabelText(/Current password/i), {
      target: { value: 'current-password' },
    })
    fireEvent.change(screen.getByLabelText(/^New password$/i), {
      target: { value: 'new-password-123' },
    })
    fireEvent.change(screen.getByLabelText(/^Confirm new password$/i), {
      target: { value: 'new-password-123' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Change password' }))

    await waitFor(() => {
      expect(mockChangePassword).toHaveBeenCalledWith('current-password', 'new-password-123')
    })
    expect(localStorage.setItem).not.toHaveBeenCalled()
  })

  it('keeps account locale changes local when rendered without the app shell owner', async () => {
    setupMocks()
    const { client } = renderPage(<SettingsPage />)

    await screen.findByRole('button', { name: 'Connections' })

    fireEvent.click(screen.getByRole('button', { name: 'Account' }))

    const switcher = await screen.findByLabelText('Language')
    fireEvent.change(switcher, { target: { value: 'de' } })

    await waitFor(() => {
      expect(switcher).toHaveValue('de')
    })
    expect(mockUpdatePreferredLocale).not.toHaveBeenCalled()
    expect(client.getQueryData(['currentUser'])).toEqual({
      id: 1,
      username: 'admin',
      isAdmin: true,
      preferredLocale: 'en',
    })
  })

  it('creates an slskd target with an optional linked Lidarr target', async () => {
    setupMocks()
    mockListTargets.mockResolvedValue([
      {
        id: 11,
        userId: 1,
        type: 'lidarr',
        name: 'Primary Lidarr',
        enabled: true,
        owned: true,
        config: { url: 'http://lidarr:8686' },
      },
      {
        id: 12,
        userId: 1,
        type: 'lidarr',
        name: 'Disabled Lidarr',
        enabled: false,
        owned: true,
        config: { url: 'http://lidarr-disabled:8686' },
      },
    ])

    renderPage(<SettingsPage />)

    await screen.findByRole('button', { name: 'Connections' })

    await openAddTarget('slskd')
    expect(
      screen.getByText(
        'slskd can queue releases, but full automation requires a linked Lidarr target.',
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Release policy: standalone slskd queues releases directly.'),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Quality policy: linked Lidarr handles quality and imports.'),
    ).toBeInTheDocument()
    expect(screen.getByText('Approval action: queue in slskd only.')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Soulseek' } })
    fireEvent.change(screen.getByLabelText('URL'), { target: { value: 'http://slskd:5030' } })
    fireEvent.change(screen.getByLabelText('API Key'), { target: { value: 'slskd-key' } })
    const downloadPath = screen.getByLabelText('Download root as seen by Lidarr')
    expect(downloadPath).not.toBeRequired()
    await screen.findByRole('option', { name: 'Primary Lidarr' })
    fireEvent.change(screen.getByLabelText('Lidarr Target'), { target: { value: '11' } })
    await waitFor(() => expect(downloadPath).toBeRequired())
    expect(screen.getByRole('button', { name: 'Add Target' })).toBeDisabled()
    fireEvent.change(downloadPath, { target: { value: '/downloads' } })

    fireEvent.click(screen.getByRole('button', { name: 'Add Target' }))

    await waitFor(() => {
      expect(mockCreateTargetApi).toHaveBeenCalledWith({
        type: 'slskd',
        userId: 1,
        name: 'Soulseek',
        config: {
          url: 'http://slskd:5030',
          apiKey: 'slskd-key',
          lidarrTargetId: 11,
          lidarrDownloadPath: '/downloads',
        },
      })
    })
  })

  it('posts only the slskd release types left ticked', async () => {
    setupMocks()
    renderPage(<SettingsPage />)
    await screen.findByRole('button', { name: 'Connections' })

    await openAddTarget('slskd')
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Soulseek' } })
    fireEvent.change(screen.getByLabelText('URL'), { target: { value: 'http://slskd:5030' } })
    fireEvent.change(screen.getByLabelText('API Key'), { target: { value: 'slskd-key' } })
    expect(screen.getByRole('checkbox', { name: 'Albums' })).toBeChecked()
    fireEvent.click(screen.getByRole('checkbox', { name: 'EPs' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add Target' }))

    await waitFor(() =>
      expect(mockCreateTargetApi).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'slskd',
          config: expect.objectContaining({ releaseTypes: ['album'] }),
        }),
      ),
    )
  })

  it('leaves every slskd release type unticked and blocks saving once all are cleared', async () => {
    setupMocks()
    renderPage(<SettingsPage />)
    await screen.findByRole('button', { name: 'Connections' })

    await openAddTarget('slskd')
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Soulseek' } })
    fireEvent.change(screen.getByLabelText('URL'), { target: { value: 'http://slskd:5030' } })
    fireEvent.click(screen.getByRole('checkbox', { name: 'Albums' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'EPs' }))

    for (const name of ['Albums', 'EPs', 'Singles', 'Compilations', 'Live']) {
      expect(screen.getByRole('checkbox', { name })).not.toBeChecked()
    }
    expect(screen.getByText('Pick at least one release type.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add Target' })).toBeDisabled()
  })

  it('round-trips stored slskd release types through the edit form', async () => {
    setupMocks()
    mockListTargets.mockResolvedValue([
      {
        id: 7,
        userId: 1,
        type: 'slskd',
        name: 'Soulseek',
        enabled: true,
        owned: true,
        config: { url: 'http://slskd:5030', releaseTypes: ['album', 'live'] },
      },
    ])
    renderPage(<SettingsPage />)
    await openTargetsTab()
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }))

    const live = await screen.findByRole('checkbox', { name: 'Live' })
    expect(live).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'EPs' })).not.toBeChecked()
    fireEvent.click(live)
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))

    await waitFor(() =>
      expect(mockUpdateTargetApi).toHaveBeenCalledWith(
        7,
        expect.objectContaining({
          config: expect.objectContaining({ releaseTypes: ['album'] }),
        }),
      ),
    )
  })

  it('creates a Navidrome playlist target', async () => {
    setupMocks()

    renderPage(<SettingsPage />)

    await screen.findByRole('button', { name: 'Connections' })

    await openAddTarget('navidrome-playlist')
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Navidrome' } })
    fireEvent.change(screen.getByLabelText('URL'), { target: { value: 'http://navidrome:4533' } })
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'admin' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret' } })

    fireEvent.click(screen.getByRole('button', { name: 'Add Target' }))

    await waitFor(() => {
      expect(mockCreateTargetApi).toHaveBeenCalledWith({
        type: 'navidrome-playlist',
        userId: 1,
        name: 'Navidrome',
        config: {
          url: 'http://navidrome:4533',
          username: 'admin',
          password: 'secret',
        },
      })
    })
  })

  it('uses the locale-specific slskd api key placeholder', async () => {
    mockGetStoredLocale.mockReturnValue('fr')
    mockGetCurrentUser.mockResolvedValue({
      id: 1,
      username: 'admin',
      isAdmin: true,
      preferredLocale: 'fr',
    })
    setupMocks()

    renderPage(<SettingsPage />)

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Connexions' })).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Destinations' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter une destination' }))
    fireEvent.change(screen.getByLabelText('Catégorie'), { target: { value: 'slskd' } })

    expect(screen.getByPlaceholderText('Clé API (optionnelle)')).toBeInTheDocument()
  })

  it.each([
    {
      key: 'settings.slskdPathTimeout',
      params: ['30'],
      message:
        "Lidarr n'a pas répondu à la demande de liste du dossier de téléchargement dans les 30 secondes. Vérifie la charge de Lidarr et la vitesse du partage.",
    },
    {
      key: 'settings.slskdPathHttpError',
      params: ['500'],
      message: 'Lidarr a renvoyé HTTP 500 lors de la lecture du dossier de téléchargement.',
    },
    {
      key: 'settings.slskdPathUnreachable',
      params: ['connect ECONNREFUSED apiKey=[redacted] $&'],
      message:
        'Impossible de vérifier le dossier de téléchargement via Lidarr : connect ECONNREFUSED apiKey=[redacted] $&',
    },
  ])('translates slskd path failures with parameters: $key', async ({ key, params, message }) => {
    setupMocks()
    mockGetStoredLocale.mockReturnValue('fr')
    mockGetCurrentUser.mockResolvedValue({ ...ADMIN, preferredLocale: 'fr' })
    mockListTargets.mockResolvedValue([
      { id: 7, userId: 1, type: 'slskd', name: 'Soulseek', enabled: true, owned: true, config: {} },
    ])
    vi.mocked(testTargetApi).mockResolvedValueOnce({
      success: false,
      message: 'English fallback',
      details: { messageKey: key, params },
    })

    renderPage(<SettingsPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'Destinations' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Tester' }))

    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(toast.error).toHaveBeenCalledWith(message)
    expect(screen.queryByText('English fallback')).not.toBeInTheDocument()
  })

  it('keeps the download path optional when editing an unlinked slskd target', async () => {
    setupMocks()
    mockListTargets.mockResolvedValue([
      {
        id: 7,
        userId: 1,
        type: 'slskd',
        name: 'Standalone Soulseek',
        enabled: true,
        owned: true,
        config: { url: 'http://slskd:5030', lidarrTargetId: null },
      },
    ])

    renderPage(<SettingsPage />)
    await openTargetsTab()
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }))

    expect(await screen.findByLabelText('Download root as seen by Lidarr')).not.toBeRequired()
    expect(screen.getByRole('button', { name: 'Save Changes' })).toBeEnabled()
  })

  it('allows editing an existing target from the targets tab', async () => {
    setupMocks()
    mockListTargets.mockResolvedValue([
      {
        id: 7,
        type: 'lidarr',
        name: 'Primary Lidarr',
        enabled: true,
        owned: true,
        config: { url: 'http://lidarr:8686', apiKey: '***' },
      },
    ])

    renderPage(<SettingsPage />)

    await screen.findByRole('button', { name: 'Connections' })

    await openTargetsTab()
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }))

    const nameInput = await screen.findByDisplayValue('Primary Lidarr')
    fireEvent.change(nameInput, { target: { value: 'Updated Lidarr' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))

    await waitFor(() => {
      expect(mockUpdateTargetApi).toHaveBeenCalledWith(7, {
        name: 'Updated Lidarr',
        userId: 1,
        enabled: true,
        config: {
          url: 'http://lidarr:8686',
          qualityProfileId: null,
          metadataProfileId: null,
          rootFolderId: null,
          tags: [],
          useServerConnection: false,
        },
      })
    })
  })

  it('hides instance pickers and sends no stale IDs after the target URL changes', async () => {
    setupMocks()
    mockListTargets.mockResolvedValue([
      {
        id: 7,
        userId: 1,
        type: 'lidarr',
        name: 'Other Lidarr',
        enabled: true,
        owned: true,
        config: { url: 'http://lidarr:8686', apiKey: '***', qualityProfileId: 1 },
      },
    ])
    renderPage(<SettingsPage />)
    await openTargetsTab()
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }))
    expect(await screen.findByLabelText('Quality Profile')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('URL'), { target: { value: 'http://new:8686' } })
    expect(screen.queryByLabelText('Quality Profile')).toBeNull()
    expect(screen.getByText(/The URL or API key changed/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() =>
      expect(mockUpdateTargetApi).toHaveBeenCalledWith(7, {
        name: 'Other Lidarr',
        userId: 1,
        enabled: true,
        config: { url: 'http://new:8686', useServerConnection: false, tags: [] },
      }),
    )
  })

  it('lets an admin assign a Lidarr target to another user', async () => {
    setupMocks()
    mockListTargets.mockResolvedValue([])
    renderPage(<SettingsPage />)
    await openAddTarget('lidarr')
    await screen.findByRole('option', { name: 'listener' })
    fireEvent.change(screen.getByLabelText('Assigned user'), { target: { value: '2' } })
    // New Lidarr targets reference the server connection: no URL or key to fill in.
    expect(screen.queryByLabelText('URL')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Add Target' }))
    await waitFor(() =>
      expect(mockCreateTargetApi).toHaveBeenCalledWith({
        type: 'lidarr',
        userId: 2,
        name: 'Lidarr',
        config: { useServerConnection: true, tags: [] },
      }),
    )
  })

  it('creates a Lidarr target with its new-album monitoring choice', async () => {
    setupMocks()
    mockListTargets.mockResolvedValue([])
    renderPage(<SettingsPage />)
    await openAddTarget('lidarr')
    // Lidarr's own default when the target does not set one.
    expect(screen.getByLabelText('Monitor new albums')).toHaveValue('all')
    fireEvent.change(screen.getByLabelText('Monitor new albums'), { target: { value: 'new' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add Target' }))
    await waitFor(() =>
      expect(mockCreateTargetApi).toHaveBeenCalledWith({
        type: 'lidarr',
        userId: 1,
        name: 'Lidarr',
        config: { useServerConnection: true, tags: [], monitorNewItems: 'new' },
      }),
    )
  })

  it('creates a Lidarr target that monitors without searching (#1249)', async () => {
    setupMocks()
    mockListTargets.mockResolvedValue([])
    renderPage(<SettingsPage />)
    await openAddTarget('lidarr')
    const search = screen.getByLabelText('Search for albums when adding')
    expect(search).toBeChecked()
    fireEvent.click(search)
    fireEvent.click(screen.getByRole('button', { name: 'Add Target' }))
    await waitFor(() =>
      expect(mockCreateTargetApi).toHaveBeenCalledWith({
        type: 'lidarr',
        userId: 1,
        name: 'Lidarr',
        config: { useServerConnection: true, tags: [], searchOnAdd: false },
      }),
    )
  })

  it('keeps a stored new-album monitoring choice when editing a separate instance', async () => {
    setupMocks()
    mockListTargets.mockResolvedValue([
      {
        id: 7,
        userId: 1,
        type: 'lidarr',
        name: 'Other Lidarr',
        enabled: true,
        owned: true,
        config: { url: 'http://lidarr:8686', apiKey: '***', monitorNewItems: 'none' },
      },
    ])
    renderPage(<SettingsPage />)
    await openTargetsTab()
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }))
    expect(await screen.findByLabelText('Monitor new albums')).toHaveValue('none')
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() =>
      expect(mockUpdateTargetApi).toHaveBeenCalledWith(7, {
        name: 'Other Lidarr',
        userId: 1,
        enabled: true,
        config: {
          url: 'http://lidarr:8686',
          qualityProfileId: null,
          metadataProfileId: null,
          rootFolderId: null,
          tags: [],
          monitorNewItems: 'none',
          useServerConnection: false,
        },
      }),
    )
  })

  it('creates a Lidarr target for a different instance with its own URL and key', async () => {
    setupMocks()
    mockListTargets.mockResolvedValue([])
    renderPage(<SettingsPage />)
    await openAddTarget('lidarr')
    fireEvent.click(screen.getByLabelText('Use a different Lidarr instance'))
    fireEvent.change(screen.getByLabelText('URL'), { target: { value: 'http://other:8686' } })
    fireEvent.change(screen.getByLabelText('API Key'), { target: { value: 'key' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add Target' }))
    await waitFor(() =>
      expect(mockCreateTargetApi).toHaveBeenCalledWith({
        type: 'lidarr',
        userId: 1,
        name: 'Lidarr',
        config: { url: 'http://other:8686', apiKey: 'key', useServerConnection: false, tags: [] },
      }),
    )
  })

  it('labels a server-connection Lidarr target and hides its connection fields', async () => {
    setupMocks()
    mockListTargets.mockResolvedValue([
      {
        id: 7,
        userId: 1,
        type: 'lidarr',
        name: 'Lidarr',
        enabled: true,
        owned: true,
        config: { useServerConnection: true },
      },
    ])
    renderPage(<SettingsPage />)
    await openTargetsTab()
    expect(await screen.findByText('(Lidarr (server connection))')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    expect(await screen.findByLabelText('Use a different Lidarr instance')).not.toBeChecked()
    expect(screen.queryByLabelText('API Key')).toBeNull()
  })

  it('lets an admin edit an assigned target without exposing its saved key', async () => {
    setupMocks()
    mockListTargets.mockResolvedValue([
      {
        id: 7,
        userId: 2,
        type: 'lidarr',
        name: 'Listener Lidarr',
        enabled: true,
        owned: false,
        config: { url: 'http://lidarr:8686', apiKey: '***' },
      },
    ])
    renderPage(<SettingsPage />)
    await openTargetsTab()
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }))
    await screen.findByRole('option', { name: 'listener' })
    expect(screen.getByLabelText('Assigned user')).toHaveValue('2')
    expect(screen.getByLabelText('API Key')).toHaveValue('')
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() =>
      expect(mockUpdateTargetApi).toHaveBeenCalledWith(7, {
        name: 'Listener Lidarr',
        userId: 2,
        enabled: true,
        config: {
          url: 'http://lidarr:8686',
          qualityProfileId: null,
          metadataProfileId: null,
          rootFolderId: null,
          tags: [],
          useServerConnection: false,
        },
      }),
    )
  })

  it('shows ordinary users a test action without target management controls', async () => {
    setupMocks()
    mockGetCurrentUser.mockResolvedValue(MEMBER)
    mockListTargets.mockResolvedValue([
      {
        id: 7,
        userId: 2,
        type: 'lidarr',
        name: 'Listener Lidarr',
        enabled: true,
        owned: true,
        config: { url: 'http://lidarr:8686', apiKey: '***' },
      },
    ])
    renderPage(<SettingsPage />)
    await openTargetsTab()
    expect(await screen.findByRole('button', { name: 'Test' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add Target' })).not.toBeInTheDocument()
  })
})
