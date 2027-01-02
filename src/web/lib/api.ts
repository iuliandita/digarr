import type { DeezerPreviewLookup } from '../../core/clients/deezer'
import type { AppleSongLookup } from '../../core/clients/itunes'
import type { DetectedApp } from '../../core/detect-apps'
import type { DiscoveryAvailabilityResult } from '../../core/discovery-modes/availability'
import type { DiscoveryConfigField } from '../../core/discovery-modes/types'
import type { GenreInfo } from '../../core/genre/types'
import { en } from '../../core/i18n/messages/en'
import type { MessageKey } from '../../core/i18n/messages/types'
import type { AlbumCoverage, AlbumCoverageBatch } from '../../core/library/album-coverage'
import type { NotificationChannel } from '../../core/notifications/types'
import type { PlaylistExportOutcome, PlaylistGenerationSummary } from '../../core/playlists/types'
import { getLoadedMessages } from './locale-catalogs'
import { getRequestLocale } from './locale-storage'

export type LibraryArtist = {
  id: number
  mbid: string
  name: string
  disambiguation: string | null
  genres: string[] | null
  imageUrl: string | null
}

export type DiscoveryModeResponse = {
  id: string
  label: string
  description: string
  availability: DiscoveryAvailabilityResult
  stability?: 'stable' | 'experimental'
  easyFields: DiscoveryConfigField[]
  advancedFields: DiscoveryConfigField[]
}

export type DiscoveryRunResponse = {
  message: string
  jobId?: number
}

const BASE = '/api/v1'

const AUTH_TOKEN_KEY = 'digarr-auth-token'
const COOKIE_AUTH_MODE = 'cookie'
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

export function getLegacyStoredToken(): string | null {
  try {
    return localStorage.getItem(AUTH_TOKEN_KEY)
  } catch {
    return null
  }
}

export function clearStoredToken(): void {
  try {
    localStorage.removeItem(AUTH_TOKEN_KEY)
  } catch {
    // Storage can be unavailable in privacy-restricted browser contexts.
  }
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public data: unknown,
    public retryAfter?: number,
  ) {
    super(extractApiErrorMessage(status, data))
  }
}

function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined
  const seconds = Number(value)
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined
}

function extractApiErrorMessage(status: number, data: unknown): string {
  if (data && typeof data === 'object') {
    const record = data as Record<string, unknown>
    // problem+json: translate `code` i18n key, fall back to `title`. Problems
    // converted from legacy bodies carry `error`, the text users saw before; their
    // `title` is only the generic HTTP reason phrase.
    if (typeof record.code === 'string' && record.code.trim()) {
      const translated = translateErrorCode(record.code)
      if (translated) return translated
    }
    if (typeof record.error === 'string' && record.error.trim()) {
      return record.error
    }
    if (typeof record.title === 'string' && record.title.trim()) {
      return record.title
    }
    if (typeof record.message === 'string' && record.message.trim()) {
      return record.message
    }
  }

  return `API Error ${status}`
}

function translateErrorCode(code: string): string | null {
  const messages = getLoadedMessages(getRequestLocale()) ?? en
  const value = messages[code as MessageKey]
  return typeof value === 'string' && value.length > 0 ? value : null
}

// Fired when any fetchApi call gets 401 - AuthGate listens and shows login
export const AUTH_EXPIRED_EVENT = 'digarr:auth-expired'

function getBrowserHeaders(options?: RequestInit): Headers {
  const headers = new Headers(options?.headers)
  headers.delete('Authorization')
  headers.set('X-Digarr-Locale', getRequestLocale())

  // Skip Content-Type for FormData - browser sets it with the correct boundary
  if (options?.body instanceof FormData) {
    headers.delete('Content-Type')
  } else if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  const method = (options?.method ?? 'GET').toUpperCase()
  if (SAFE_METHODS.has(method)) {
    headers.delete('X-Digarr-CSRF')
  } else {
    headers.set('X-Digarr-CSRF', '1')
  }

  return headers
}

function handleSessionExpired(): never {
  clearStoredToken()
  window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT))
  throw new ApiError(401, { error: 'Session expired' })
}

async function fetchApi<T>(path: string, options?: RequestInit): Promise<T> {
  const { headers: _extraHeaders, ...restOptions } = options ?? {}
  const res = await fetch(`${BASE}${path}`, {
    ...restOptions,
    credentials: 'same-origin',
    headers: getBrowserHeaders(options),
  })
  if (!res.ok) {
    if (res.status === 401) handleSessionExpired()
    const error = await res.json().catch(() => ({ error: res.statusText }))
    throw new ApiError(res.status, error, parseRetryAfter(res.headers.get('Retry-After')))
  }
  if (res.status === 204) {
    return undefined as T
  }
  return res.json() as Promise<T>
}

async function authedRawFetch(path: string, options?: RequestInit): Promise<Response> {
  const { headers: _extraHeaders, ...restOptions } = options ?? {}
  const res = await fetch(`${BASE}${path}`, {
    ...restOptions,
    credentials: 'same-origin',
    headers: getBrowserHeaders(options),
  })
  if (res.status === 401) handleSessionExpired()
  return res
}

// Auth
export type AuthStatus = {
  required: boolean
  hasUsers: boolean
  authenticated?: boolean
  userId?: number
  isAdmin?: boolean
  oidcEnabled?: boolean
  // version and proxyAuthEnabled are auth-gated on /auth/meta - do NOT re-add
  // them here without rechecking the fingerprint-hardening audit (1.5).
}
export const getAuthStatus = () => fetchApi<AuthStatus>('/auth/status')

// Deployment metadata that leaks fingerprint/topology info - kept behind auth.
export type AuthMeta = {
  version: string
  oidcEnabled: boolean
  proxyAuthEnabled: boolean
}
export const getAuthMeta = () => fetchApi<AuthMeta>('/auth/meta')

export type AuthResponse = {
  user: { id: number; username: string; isAdmin: boolean }
}
export const loginUser = (username: string, password: string) =>
  fetchApi<AuthResponse>('/auth/login', {
    method: 'POST',
    headers: { 'X-Digarr-Auth-Mode': COOKIE_AUTH_MODE },
    body: JSON.stringify({ username, password }),
  })
export const registerUser = (username: string, password: string) =>
  fetchApi<AuthResponse>('/auth/register', {
    method: 'POST',
    headers: { 'X-Digarr-Auth-Mode': COOKIE_AUTH_MODE },
    body: JSON.stringify({ username, password }),
  })
export type UserProfile = {
  id: number
  username: string
  isAdmin: boolean
  preferredLocale: string | null
  email: string | null
  authProvider: string
  oidcSubject: string | null
}
export async function getCurrentUser(): Promise<UserProfile | null> {
  try {
    const res = await fetch(`${BASE}/auth/me`, {
      credentials: 'same-origin',
      headers: {
        'X-Digarr-Locale': getRequestLocale(),
      },
    })
    if (!res.ok) return null
    return res.json() as Promise<UserProfile>
  } catch {
    return null
  }
}
export const changePassword = (currentPassword: string, newPassword: string) =>
  fetchApi<void>('/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword }),
  })

export const linkOidcAccount = (currentPassword: string) =>
  fetchApi<{ url: string }>('/auth/oidc/link', {
    method: 'POST',
    body: JSON.stringify({ currentPassword }),
  })

export type SessionMigrationResult = 'migrated' | 'legacy-rejected' | 'invalid'

export async function migrateLegacySession(token: string): Promise<SessionMigrationResult> {
  const res = await fetch(`${BASE}/auth/session/migrate`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Digarr-CSRF': '1',
      'X-Digarr-Auth-Mode': 'cookie',
      'X-Digarr-Locale': getRequestLocale(),
    },
  })
  if (res.status === 204) return 'migrated'
  if (res.status === 401) return 'invalid'

  const body = (await res.json().catch(() => ({ error: res.statusText }))) as {
    type?: string
    error?: string
  } | null
  if (res.status === 403 && body?.type === '/problems/auth-session-migration-legacy-token') {
    return 'legacy-rejected'
  }
  throw new ApiError(res.status, body)
}
export const updatePreferredLocale = (preferredLocale: string | null) =>
  fetchApi<{ preferredLocale: string | null }>('/auth/me/locale', {
    method: 'PATCH',
    body: JSON.stringify({ preferredLocale }),
  })
export const updateEmail = (email: string | null) =>
  fetchApi<{ email: string | null }>('/auth/me/email', {
    method: 'PATCH',
    body: JSON.stringify({ email }),
  })

export type PersonalApiToken = {
  id: number
  name: string
  prefix: string
  scope: 'read' | 'write' | 'admin'
  createdAt: string
  lastUsedAt: string | null
  expiresAt: string | null
}

export const listApiTokens = () => fetchApi<PersonalApiToken[]>('/auth/tokens')
export const createApiToken = (data: {
  name: string
  scope: PersonalApiToken['scope']
  expiresInDays: 30 | 90 | 365 | null
}) =>
  fetchApi<PersonalApiToken & { token: string }>('/auth/tokens', {
    method: 'POST',
    body: JSON.stringify(data),
  })
export const revokeApiToken = (id: number) =>
  fetchApi<void>(`/auth/tokens/${id}`, { method: 'DELETE' })

export const logoutUser = () => fetchApi<void>('/auth/logout', { method: 'POST' })

// Setup
export const getSetupStatus = () => fetchApi<{ setupComplete: boolean }>('/setup/status')
export const detectSetupApps = () => fetchApi<{ apps: DetectedApp[] }>('/setup/detect')
export const completeSetup = (config: Record<string, unknown>) =>
  fetchApi('/setup/complete', { method: 'POST', body: JSON.stringify(config) })

// Settings
export const getSettings = () => fetchApi<Record<string, unknown>>('/settings')
export const getPlexSections = () =>
  fetchApi<{ sections: Array<{ key: string; title: string }> }>('/settings/plex/sections')
export const updateSettings = (partial: Record<string, unknown>) =>
  fetchApi('/settings', { method: 'PATCH', body: JSON.stringify(partial) })
export const testService = (service: string, config: Record<string, unknown>) =>
  fetchApi<{
    message: string
    version?: string
    latencyMs?: number
    // Plex probe extras: selected library section + all music-type sections
    sectionId?: string
    sections?: Array<{ key: string; title: string }>
    accounts?: Array<{ id: number; name: string }>
    machineIdentifier?: string
    // Jellyfin/Emby probe extras: selected music library + all music libraries
    libraryId?: string
    libraries?: Array<{ id: string; name: string }>
  }>(`/settings/test/${service}`, {
    method: 'POST',
    body: JSON.stringify(config),
  })
export const testNotificationChannel = (channel: NotificationChannel) =>
  fetchApi<void>('/settings/test-webhook', { method: 'POST', body: JSON.stringify(channel) })

// Pipeline
export const triggerPipeline = () =>
  fetchApi<{
    message: string
    status?: 'started' | 'queued' | 'duplicate'
    queued?: boolean
    position?: number
  }>('/pipeline/run', {
    method: 'POST',
  })
export const cancelPipeline = () =>
  fetchApi<{ cancelled: boolean; message: string }>('/pipeline/cancel', {
    method: 'POST',
  })
export const getPipelineStatus = () =>
  fetchApi<{
    running: boolean
    stage?: string
    message?: string
    queueLength?: number
    queuePosition?: number
    musicBrainzThrottled?: boolean
    lastRun?: unknown
  }>('/pipeline/status')
export const rescanArtists = () =>
  fetchApi<{ attempted: number; updated: number; failed: number; total: number }>(
    '/pipeline/rescan',
    { method: 'POST' },
  )

// Recommendations
export const getRecommendations = (params?: Record<string, string>) => {
  const qs = params ? `?${new URLSearchParams(params).toString()}` : ''
  return fetchApi<{ items: unknown[]; total: number }>(`/recommendations${qs}`)
}
export type RecommendationTabCounts = {
  all: number
  pending: number
  approved: number
  rejected: number
}
export const getRecommendationCounts = () =>
  fetchApi<RecommendationTabCounts>('/recommendations/counts')
export type ApprovalTargetSummary = {
  total: number
  succeeded: number
  failed: number
  failures: Array<{ id: string; name: string; error?: string | null }>
  warnings?: string[]
}
export type ApprovalResponse = {
  status: string
  targetActions?: Record<string, unknown>
  targetSummary?: ApprovalTargetSummary
  lidarrError?: string | null
  /** Rejects only: true when a permanent reject created a new block. */
  blockCreated?: boolean
  requestId?: number
}
export const updateRecommendation = (id: number, body: Record<string, unknown>) =>
  fetchApi<ApprovalResponse>(`/recommendations/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
export const approveRecommendation = (
  id: number,
  options?: {
    tags?: number[]
    monitorOption?: string
    selectedAlbumIds?: string[]
    qualityProfileId?: number
    metadataProfileId?: number
    rootFolderId?: number
    lidarrTargetId?: string
    feedbackTrack?: { artistName: string; trackName: string; recordingMbid?: string }
    auditionTrackId?: number
  },
) => updateRecommendation(id, { status: 'approved', ...options })
export type MissingAlbumsApprovalResponse = {
  results: Array<{
    albumMbid: string
    success: boolean
    targetActions: Record<string, unknown>
    status?: string
    requestId?: number
  }>
  succeeded: number
  failed: number
  requested?: number
}
export const approveMissingAlbums = (artistId: number, albumMbids: string[]) =>
  fetchApi<MissingAlbumsApprovalResponse>('/recommendations/missing-albums', {
    method: 'POST',
    body: JSON.stringify({ artistId, albumMbids }),
  })

export const bulkAction = (
  ids: number[],
  action: string,
  options?: { reason?: string | null; permanent?: boolean },
) =>
  fetchApi<{ results: Array<{ id: number; status: string; requestId?: number; error?: string }> }>(
    '/recommendations/bulk',
    {
      method: 'POST',
      body: JSON.stringify({ ids, action, ...options }),
    },
  )

export const getFeedbackSummary = () =>
  fetchApi<{
    summary: Array<{
      genre: string
      approved: number
      rejected: number
      other: number
      total: number
      rate: number
    }>
  }>('/recommendations/feedback-summary')

// Albums
export type ReleaseGroup = {
  id: string
  title: string
  type: string
  firstReleaseDate?: string
}
export const getAlbums = (mbid: string) =>
  fetchApi<ReleaseGroup[]>(`/albums/${encodeURIComponent(mbid)}`)

export type ArtistEnrichment = {
  description: string | null
  externalLinks: Record<string, string>
  wikidataId: string | null
}
export const getArtistEnrichment = (id: number, locale: string) =>
  fetchApi<ArtistEnrichment>(`/artists/${id}/enrichment?locale=${encodeURIComponent(locale)}`)

// Listening
export type ListeningTopRange = 'this_week' | 'this_month' | 'this_year' | 'all_time'

export type TopArtistEntry = {
  artist: string
  track: string
  source: string
  imageUrl?: string
  mbid?: string
}

export type RecentTrackEntry = {
  artist: string
  track: string
  source: string
  imageUrl?: string
  playedAt?: string
  nowPlaying?: boolean
  mbid?: string
}

export type ListeningHistoryStatus = 'not_configured' | 'empty' | 'error' | 'ok'

export const getTopArtists = (range: ListeningTopRange, offset = 0, limit = 5) => {
  const qs = new URLSearchParams({ range, offset: String(offset), limit: String(limit) })
  return fetchApi<{
    tracks: TopArtistEntry[]
    status: ListeningHistoryStatus
    total: number
    offset: number
    limit: number
    source: 'listenbrainz' | 'lastfm' | 'plex' | null
  }>(`/listening/top-artists?${qs}`)
}

export const getRecentTracks = (limit = 5) => {
  const qs = new URLSearchParams({ limit: String(limit) })
  return fetchApi<{
    tracks: RecentTrackEntry[]
    status: ListeningHistoryStatus
    hasSource: boolean
    source: 'lastfm' | 'listenbrainz' | 'jellyfin' | 'emby' | 'plex' | null
  }>(`/listening/recent-tracks?${qs}`)
}

// Quick discover
export const quickDiscover = (artistName: string, mbid?: string) =>
  fetchApi<{ message: string }>('/pipeline/quick-discover', {
    method: 'POST',
    body: JSON.stringify({ artistName, ...(mbid ? { mbid } : {}) }),
  })

export const getDiscoveryModes = () =>
  fetchApi<{ modes: DiscoveryModeResponse[] }>('/discovery-modes')

export const runDiscoveryMode = (body: Record<string, unknown>) =>
  fetchApi<DiscoveryRunResponse>('/discovery-modes/run', {
    method: 'POST',
    body: JSON.stringify(body),
  })

// Analytics
export type AnalyticsOverview = {
  totalRecs: number
  approvalRate: number
  avgScore: number
  totalBatches: number
}
export type AnalyticsBatch = {
  id: number
  createdAt: string
  status: string
  stats: unknown
  total: number
  approved: number
  rejected: number
  pending: number
}
export type AnalyticsGenre = {
  genre: string
  count: number
  approved: number
  approvalRate: number
}
export type AnalyticsSource = {
  source: string
  count: number
  avgScore: number
  approved: number
  approvalRate: number
}
export const getAnalyticsOverview = () => fetchApi<AnalyticsOverview>('/analytics/overview')
export const getAnalyticsBatches = () => fetchApi<AnalyticsBatch[]>('/analytics/batches')
export const getAnalyticsGenres = () => fetchApi<AnalyticsGenre[]>('/analytics/genres')
export const getAnalyticsSources = () => fetchApi<AnalyticsSource[]>('/analytics/sources')
export type ScoreBucket = { bucket: string; count: number }
export type ApprovalTrend = { batchId: number; createdAt: string; approvalRate: number }
export type TimeToAct = { status: string; avgDays: number; count: number }
export const getScoreDistribution = () => fetchApi<ScoreBucket[]>('/analytics/scores')
export const getApprovalTrend = () => fetchApi<ApprovalTrend[]>('/analytics/trend')
export const getTimeToAct = () => fetchApi<TimeToAct[]>('/analytics/time-to-act')

// Lidarr
// Non-admin-safe picker data: profile names + root-folder paths only, no
// freeSpace/structure. Used by the approve dialog and per-user Lidarr defaults.
export type LidarrApproveOptions = {
  tags?: Array<{ id: number; label: string }>
  qualityProfiles: Array<{ id: number; name: string }>
  metadataProfiles: Array<{ id: number; name: string }>
  rootFolders: Array<{ id: number; path: string }>
  defaults?: {
    tags?: number[]
    qualityProfileId: number | null
    metadataProfileId: number | null
    rootFolderId: number | null
  }
}

// Without targetId: the server connection. With it: the instance that target uses.
export const getLidarrApproveOptions = (targetId?: number) =>
  fetchApi<LidarrApproveOptions>(
    targetId === undefined
      ? '/lidarr/approve-options'
      : `/lidarr/approve-options?targetId=${encodeURIComponent(String(targetId))}`,
  )

export const createLidarrTag = (label: string, targetId?: number) =>
  fetchApi<{ id: number; label: string }>(
    `/lidarr/tags${targetId === undefined ? '' : `?targetId=${targetId}`}`,
    { method: 'POST', body: JSON.stringify({ label }) },
  )

// Library Health
export type HealthCheckItem = {
  artistId: number
  artistName: string
  mbid: string
  detail: string
}
export type HealthCheckResult = {
  id: string
  name: string
  description: string
  severity: 'info' | 'warning' | 'error'
  count: number
  items: HealthCheckItem[]
  fixable: boolean
}
export type HealthCheckResponse = {
  checks: HealthCheckResult[]
  scanning: boolean
  lastStartedAt: string | null
  lastCompletedAt: string | null
  lastError: string | null
  syncIntervalHours: number
}
export type LibraryStats = {
  totalArtists: number
  totalAlbums: number
  monitoredArtists: number
  genreDistribution: Array<{ genre: string; count: number }>
  rootFolders: Array<{ path: string; freeSpace: number }>
}
export const getLibraryHealth = () => fetchApi<HealthCheckResponse>('/library/health')
export const scanLibraryHealth = () =>
  fetchApi<{ scanning: boolean }>('/library/health/scan', { method: 'POST' })
export type HealthFixResult = {
  checkId: string
  total: number
  completed: number
  failed: number
  status: 'completed' | 'failed'
  errors: string[]
}
export const fixHealthCheck = (checkId: string) =>
  fetchApi<HealthFixResult>(`/library/health/${encodeURIComponent(checkId)}/fix`, {
    method: 'POST',
  })
export const getLibraryStats = () => fetchApi<LibraryStats>('/library/stats')

// Genres
export const getGenres = () => fetchApi<GenreInfo[]>('/genres')
export const searchGenres = (q: string) =>
  fetchApi<GenreInfo[]>(`/genres/search?q=${encodeURIComponent(q)}`)
export const getGenre = (slug: string) =>
  fetchApi<GenreInfo & { subGenres: GenreInfo[]; libraryArtists: LibraryArtist[] }>(
    `/genres/${encodeURIComponent(slug)}`,
  )
export const seedGenres = () => fetchApi<{ message: string }>('/genres/seed', { method: 'POST' })

export type GenreArtist = {
  name: string
  mbid: string
  imageUrl: string | null
  score: number
  genres: string[] | null
  aiReasoning: string | null
  streamingUrls: Record<string, string> | null
}

export const getGenreArtists = (slug: string, view: string, limit = 20) =>
  fetchApi<{ artists: GenreArtist[] }>(
    `/genres/${encodeURIComponent(slug)}/artists?view=${encodeURIComponent(view)}&limit=${limit}`,
  )

// Library warm status
export const getWarmStatuses = (mbids: string) =>
  fetchApi<{ statuses: Record<string, string> }>(`/library/warm/status?mbids=${mbids}`)
export const warmArtists = (mbids: string[]) =>
  fetchApi('/library/warm', {
    method: 'POST',
    body: JSON.stringify({ mbids }),
  })

// Library sync
// LibrarySyncCounts mirrors src/db/schema.ts - redeclared here to avoid pulling drizzle into the web bundle
export type LibrarySyncCounts = {
  total: number
  matchedMbid: number
  matchedNameExact: number
  matchedNameAnchored: number
  matchedDisambiguated: number
  unreconciledAmbiguous: number
  unreconciledNoCandidate: number
  unreconciledLookupFailed?: number
  cacheHits: number
  mbApiCalls: number
  mbApiCallsFailed?: number
  estimatedSecondsRemaining?: number
  albumsSynced?: number
}
export type LibrarySyncSourceRow = {
  id: number
  userId: number | null
  source: string
  lastSyncStartedAt: string | null
  lastSyncCompletedAt: string | null
  lastSyncStatus: string | null
  lastSyncError: string | null
  lastSyncCounts: LibrarySyncCounts | null
}
export type LibraryUnreconciledReason = 'no_candidate' | 'ambiguous' | 'lookup_failed'
export type LibraryArtistIdentity = { source: string; sourceArtistId: string }
export type LibraryAlbumIdentity = { source: string; sourceAlbumId: string }
export type LibraryUnreconciledRow = {
  id: number
  source: string
  sourceArtistId: string
  name: string
  unreconciledReason: LibraryUnreconciledReason | null
}
export type LibraryOverrideInput = {
  source: string
  sourceArtistId: string
  correctMbid: string | null
  note?: string
}
export type LibraryAlbumCoverage = AlbumCoverage
export type LibraryUnreconciledAlbumRow = {
  id: number
  source: string
  sourceAlbumId: string
  title: string
  primaryType: string | null
  releaseYear: number | null
  unreconciledReason: LibraryUnreconciledReason | null
}
export type LibraryAlbumOverrideInput = {
  source: string
  sourceAlbumId: string
  correctAlbumMbid: string | null
  note?: string
}
export const getLibrarySources = () =>
  fetchApi<{ sources: LibrarySyncSourceRow[]; musicBrainzThrottled?: boolean }>('/library/sources')
// 202: the sync runs in the background; progress is read from getLibrarySources().
export const triggerLibrarySync = (source?: string) =>
  fetchApi<{ source?: string; status: 'started' }>('/library/sync', {
    method: 'POST',
    body: JSON.stringify(source ? { source } : {}),
  })
export const getLibraryUnreconciled = (limit = 20, offset = 0) =>
  fetchApi<{ items: LibraryUnreconciledRow[]; total: number }>(
    `/library/unreconciled?limit=${limit}&offset=${offset}`,
  )
export const getLibraryAlbumCoverage = (artistMbid: string) =>
  fetchApi<LibraryAlbumCoverage>(`/library/album-coverage/${encodeURIComponent(artistMbid)}`)
export const getLibraryAlbumCoverageBatch = (artistMbids: string[]) =>
  fetchApi<AlbumCoverageBatch>('/library/album-coverage', {
    method: 'POST',
    body: JSON.stringify({ artistMbids }),
  })
export const getLibraryUnreconciledAlbums = (limit = 20, offset = 0) =>
  fetchApi<{ items: LibraryUnreconciledAlbumRow[]; total: number }>(
    `/library/unreconciled-albums?limit=${limit}&offset=${offset}`,
  )
export const bulkIgnoreLibraryArtists = (items: LibraryArtistIdentity[]) =>
  fetchApi<void>('/library/overrides/bulk-ignore', {
    method: 'POST',
    body: JSON.stringify({ items }),
  })
export const bulkIgnoreLibraryAlbums = (items: LibraryAlbumIdentity[]) =>
  fetchApi<void>('/library/album-overrides/bulk-ignore', {
    method: 'POST',
    body: JSON.stringify({ items }),
  })
export const saveLibraryOverride = (payload: LibraryOverrideInput) =>
  fetchApi<void>('/library/overrides', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
export const saveLibraryAlbumOverride = (payload: LibraryAlbumOverrideInput) =>
  fetchApi<void>('/library/album-overrides', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
export const rerunLibraryReconciler = () => fetchApi<void>('/library/reconcile', { method: 'POST' })

export type ApprovalPolicy = 'direct' | 'request_only' | 'auto_approve'
export type UserApprovalSettings = {
  approvalPolicy: ApprovalPolicy
  maxOpenRequests: number | null
  approvalThreshold: number | null
}
export type ApprovalRequest = {
  id: number
  token: string
  recommendationId: number
  requester: { id: number; username: string }
  recommendation: {
    artistName: string
    albumTitle: string | null
    score: number
    reasons: string[]
  }
  status: 'pending' | 'approved' | 'declined'
  lastError: string | null
  note: string | null
  createdAt: string
}
export const listApprovalRequests = () => fetchApi<ApprovalRequest[]>('/approval-requests')
export const listOwnApprovalRequests = () => fetchApi<ApprovalRequest[]>('/approval-requests/mine')
export const resolveApprovalRequest = (
  id: number,
  decision: 'approve' | 'decline',
  note?: string,
) =>
  fetchApi<{ request: { status: ApprovalRequest['status'] }; approval?: ApprovalResponse }>(
    `/approval-requests/${id}/${decision}`,
    {
      method: 'POST',
      body: JSON.stringify({ note }),
    },
  )

export const getPersonalNotificationChannels = () =>
  fetchApi<{ channels: NotificationChannel[] }>('/auth/me/notification-channels')
export const updatePersonalNotificationChannels = (channels: NotificationChannel[]) =>
  fetchApi<void>('/auth/me/notification-channels', {
    method: 'PATCH',
    body: JSON.stringify({ channels }),
  })

// User management (admin)
export const listUsers = () =>
  fetchApi<
    Array<
      {
        id: number
        username: string
        isAdmin: boolean
        email: string | null
        oidcSubject: string | null
        authProvider: string
        createdAt: string
      } & UserApprovalSettings
    >
  >('/users')
export const createUserApi = (
  data: { username: string; password: string; isAdmin?: boolean } & Partial<UserApprovalSettings>,
) =>
  fetchApi<{ id: number; username: string; isAdmin: boolean }>('/users', {
    method: 'POST',
    body: JSON.stringify(data),
  })
export const updateUserAdmin = (id: number, isAdmin: boolean) =>
  fetchApi(`/users/${id}`, { method: 'PATCH', body: JSON.stringify({ isAdmin }) })
export const updateUserApprovalSettings = (id: number, data: UserApprovalSettings) =>
  fetchApi(`/users/${id}`, { method: 'PATCH', body: JSON.stringify(data) })
export const deleteUserApi = (id: number) => fetchApi(`/users/${id}`, { method: 'DELETE' })

// Targets
export type TargetInfo = {
  id: number
  userId: number | null
  type: string
  name: string
  config: Record<string, unknown>
  enabled: boolean
  owned: boolean
}
export const listTargets = () => fetchApi<TargetInfo[]>('/targets')
export const createTargetApi = (data: {
  type: string
  name: string
  config: Record<string, unknown>
  userId?: number
}) => fetchApi<{ id: number }>('/targets', { method: 'POST', body: JSON.stringify(data) })
export const updateTargetApi = (
  id: number,
  data: { name?: string; enabled?: boolean; config?: Record<string, unknown>; userId?: number },
) => fetchApi(`/targets/${id}`, { method: 'PATCH', body: JSON.stringify(data) })
export const deleteTargetApi = (id: number) => fetchApi(`/targets/${id}`, { method: 'DELETE' })
export const testTargetApi = (id: number) =>
  fetchApi<{
    success: boolean
    message: string
    details?: { messageKey?: string; params?: string[] }
  }>(`/targets/${id}/test`, { method: 'POST' })

// Target-aware approve
export async function approveToTarget(
  recId: number,
  targetId: string,
  options?: {
    approvalMode?: 'single_target' | 'combined_lidarr_slskd'
    lidarrTargetId?: string
    tags?: number[]
    monitorOption?: string
    selectedAlbumIds?: string[]
    qualityProfileId?: number
    metadataProfileId?: number
    rootFolderId?: number
    feedbackTrack?: { artistName: string; trackName: string; recordingMbid?: string }
    auditionTrackId?: number
  },
): Promise<ApprovalResponse> {
  return fetchApi(`/recommendations/${recId}`, {
    method: 'PATCH',
    body: JSON.stringify({
      status: 'approved',
      targetId,
      ...options,
      approvalMode: options?.approvalMode ?? 'single_target',
    }),
  })
}

export async function exportRecommendations(
  format: 'json' | 'csv' | 'm3u' | 'xspf',
  params?: { status?: string; batchId?: number },
) {
  const query = new URLSearchParams()
  if (params?.status) query.set('status', params.status)
  if (params?.batchId) query.set('batchId', String(params.batchId))
  const qs = query.toString() ? `?${query}` : ''
  const response = await authedRawFetch(`/exports/${format}${qs}`)
  if (!response.ok) throw new Error('Export failed')
  await downloadResponseBlob(
    response,
    `digarr-export-${new Date().toISOString().slice(0, 10)}.${format}`,
  )
}

async function downloadResponseBlob(response: Response, fallbackFilename: string): Promise<void> {
  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = getDownloadFilename(response.headers.get('content-disposition'), fallbackFilename)
  a.click()
  URL.revokeObjectURL(url)
}

function getDownloadFilename(contentDisposition: string | null, fallbackFilename: string): string {
  const match = /filename="([^"]+)"/.exec(contentDisposition ?? '')
  return match?.[1] ?? fallbackFilename
}

// Search
export type SearchResult = {
  name: string
  mbid?: string
  disambiguation?: string
  images: { url: string; source: string }[]
  genres: string[]
  popularity?: number
  listeners?: number
  sources: { id: string; url?: string; externalId?: string }[]
  inLibrary: boolean
  inRecommendations: boolean
}

export type SearchSourceOption = {
  id: string
  label: string
  available: boolean
  stability?: 'stable' | 'experimental'
  reason?: string
}

export const getSearchSources = () => fetchApi<{ sources: SearchSourceOption[] }>('/search/sources')

export async function searchArtists(
  query: string,
  sources?: string[],
  signal?: AbortSignal,
): Promise<{ results: SearchResult[] }> {
  const params = new URLSearchParams({ q: query })
  if (sources?.length) params.set('sources', sources.join(','))
  return fetchApi(`/search?${params}`, { signal })
}

// Mood discovery
export const moodDiscover = (query: string) =>
  fetchApi<{
    results: Array<{
      artistName: string
      reasoning: string
      confidence: number
      genres: string[]
      suggestedAlbum?: string
      inLibrary?: boolean
    }>
  }>('/mood/discover', { method: 'POST', body: JSON.stringify({ query }) })

// OAuth
export function initiateOAuth(
  provider: 'lastfm',
  data: Record<string, never>,
): Promise<{ authUrl: string }>
export function initiateOAuth(
  provider: string,
  data: { clientId: string; clientSecret: string; redirectUri: string },
): Promise<{ authUrl: string }>
export async function initiateOAuth(
  provider: string,
  data: { clientId: string; clientSecret: string; redirectUri: string } | Record<string, never>,
): Promise<{ authUrl: string }> {
  return fetchApi(`/auth/oauth/${provider}/initiate`, {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

export interface ScrobblerWriteBackStatus {
  listenbrainz: { configured: boolean; lastError: string | null }
  lastfm: { configured: boolean; connected: boolean; lastError: string | null }
}

export const getScrobblerWriteBackStatus = () =>
  fetchApi<ScrobblerWriteBackStatus>('/auth/me/write-back')

// User preferences (per-user scoring weights, thresholds, etc.)
export const getUserPreferences = () => fetchApi<Record<string, unknown>>('/auth/me/preferences')
export const updateUserPreferences = (prefs: Record<string, unknown>) =>
  fetchApi('/auth/me/preferences', { method: 'PATCH', body: JSON.stringify(prefs) })

export async function disconnectOAuth(provider: string): Promise<void> {
  await fetchApi(`/auth/oauth/${provider}`, { method: 'DELETE' })
}

export async function getOAuthStatus(
  provider: string,
): Promise<{ connected: boolean; scopes: string | null }> {
  return fetchApi(`/auth/oauth/${provider}/status`)
}

export async function getPopularAlbumsAvailability(): Promise<{
  available: boolean
  spotify: boolean
  lastfm: boolean
}> {
  return fetchApi('/recommendations/popular-albums/availability')
}

export type PendingPlayability = {
  pendingArtists: number
  withTrack: number
  withoutTrack: number
  reasons: { missingSource: number; noMatch: number; upstreamFailure: number; titleOnly: number }
  unknown: number
  checkedAt: string | null
}

export async function getPendingPlayability(): Promise<PendingPlayability> {
  return fetchApi('/recommendations/playability')
}

// Subscriptions
export type Subscription = {
  id: number
  name: string
  userId: number | null
  enabled: boolean
  sourceType: string
  sourceProvider: string
  sourceConfig: Record<string, unknown>
  maxArtistsPerRun: number
  listenerRange: { min?: number; max?: number } | null
  cron: string
  action: string
  scoreThreshold: number | null
  scoringWeightPreset: string | null
  scoringWeightOverrides: Record<string, number> | null
  lastRunAt: string | null
  lastResultCount: number | null
  lastError: string | null
  createdAt: string
  updatedAt: string
}

export type SubscriptionRun = {
  id: number
  type: string
  status: string
  startedAt: string
  completedAt: string | null
  durationMs: number | null
  error: string | null
  metadata: Record<string, unknown>
  subscriptionId: number | null
  batchId: number | null
}

export type SchedulerJob = {
  name: string
  expression: string
  nextRun: string | null
}

export const getSubscriptions = () => fetchApi<Subscription[]>('/subscriptions')

export const createSubscriptionApi = (data: {
  name: string
  sourceType: string
  sourceProvider: string
  sourceConfig: Record<string, unknown>
  cron: string
  enabled?: boolean
  maxArtistsPerRun?: number
  listenerRange?: { min?: number; max?: number } | null
  action?: string
  scoreThreshold?: number | null
  scoringWeightPreset?: string | null
  scoringWeightOverrides?: Record<string, number> | null
}) =>
  fetchApi<Subscription>('/subscriptions', {
    method: 'POST',
    body: JSON.stringify(data),
  })

// Mirrors the server's strict PATCH schema; source identity is fixed at creation.
export type SubscriptionUpdate = Partial<
  Pick<
    Subscription,
    'name' | 'enabled' | 'sourceConfig' | 'maxArtistsPerRun' | 'cron' | 'scoringWeightPreset'
  >
> & {
  listenerRange?: { min?: number; max?: number }
  scoreThreshold?: number
  scoringWeightOverrides?: Record<string, number>
}

export const updateSubscriptionApi = (id: number, data: SubscriptionUpdate) =>
  fetchApi<void>(`/subscriptions/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  })

export const deleteSubscriptionApi = (id: number) =>
  fetchApi<void>(`/subscriptions/${id}`, { method: 'DELETE' })

export const triggerSubscriptionRun = (id: number) =>
  fetchApi<{ message: string }>(`/subscriptions/${id}/run`, { method: 'POST' })

type SubscriptionImportResult = { message: string; subscriptionId: number; created: boolean }

const postImport = (path: string) => fetchApi<SubscriptionImportResult>(path, { method: 'POST' })

export const importSpotifyLikedSongs = () => postImport('/subscriptions/import/spotify-liked-songs')

export const importSpotifyPlaylist = (playlistId: string) =>
  fetchApi<SubscriptionImportResult>('/subscriptions/import/spotify-playlist', {
    method: 'POST',
    body: JSON.stringify({ playlistId }),
  })

export type SpotifyPlaylistSummary = {
  id: string
  name: string
  trackCount: number | null
  ownerId: string
  ownerName: string
  collaborative: boolean
  imageUrl?: string
  canImport: boolean
}

export const listSpotifyPlaylists = () =>
  fetchApi<{ playlists: SpotifyPlaylistSummary[] }>('/subscriptions/import/spotify-playlists')

export const importSpotifyPlaylists = (playlists: Array<{ id: string; name: string }>) =>
  fetchApi<{
    message: string
    subscriptionIds: number[]
    created: number
    failedPlaylistIds: string[]
  }>('/subscriptions/import/spotify-playlists', {
    method: 'POST',
    body: JSON.stringify({ playlists: playlists.map(({ id, name }) => ({ id, name })) }),
  })

export const importDeezerFavorites = () => postImport('/subscriptions/import/deezer-favorites')

export const importDeezerFollowed = () => postImport('/subscriptions/import/deezer-followed')

export const importCsvFile = async (file: File) => {
  const formData = new FormData()
  formData.append('file', file)
  return fetchApi<{
    message: string
    subscriptionId: number
    artistCount: number
    truncated: boolean
    unreadable: number
  }>('/subscriptions/import/csv', {
    method: 'POST',
    body: formData,
    // Do NOT set Content-Type - browser sets it with boundary for FormData
  })
}

export const getSubscriptionRuns = (id: number) =>
  fetchApi<SubscriptionRun[]>(`/subscriptions/${id}/runs`)

export const bulkToggleSubscriptions = (enabled: boolean) =>
  fetchApi<{ updated: number }>('/subscriptions/bulk-toggle', {
    method: 'POST',
    body: JSON.stringify({ enabled }),
  })

export const getSchedulerInfo = () => fetchApi<{ jobs: SchedulerJob[] }>('/subscriptions/scheduler')

// Dashboard
export type TasteGenre = {
  genre: string
  count: number
  percentage: number
}

export type GenreCoverage = {
  coveredArtists: number
  pendingArtists: number
  totalArtists: number
}

export const getDashboardTaste = () => fetchApi<TasteGenre[]>('/dashboard/taste')

export const getDashboardGenreCoverage = () =>
  fetchApi<GenreCoverage | null>('/dashboard/genre-coverage')

// Playlists
export type PlaylistConfig = {
  size: number
  genre?: string
  mood?: string
  trackSourcePriority: ('local' | 'spotify' | 'deezer')[]
}

export type PlaylistRow = {
  id: number
  userId: number | null
  name: string
  strategy: string
  targetIds: number[]
  schedule: string | null
  config: PlaylistConfig | null
  lastGeneratedAt: string | null
  trackCount: number | null
  enabled: boolean
  createdAt: string
}

export type PlaylistTrackRow = {
  recommendationId?: number
  id: number
  playlistId: number
  artistName: string
  trackName: string | null
  mbid: string | null
  spotifyUri: string | null
  deezerId: string | null
  localPath: string | null
  position: number
}

export type PlaylistInsert = {
  name: string
  strategy: string
  targetIds?: number[]
  schedule?: string | null
  config?: PlaylistConfig | null
}

export const getPlaylists = () => fetchApi<PlaylistRow[]>('/playlists')

export type PlaylistGeneration = {
  jobId: number
  status: string
  startedAt: string
  completedAt: string | null
  resolution: PlaylistGenerationSummary | null
  exports: PlaylistExportOutcome[] | null
}

export const getPlaylist = (id: number) =>
  fetchApi<{
    playlist: PlaylistRow
    tracks: PlaylistTrackRow[]
    generation: PlaylistGeneration | null
  }>(`/playlists/${id}`)

export const createPlaylistApi = (data: PlaylistInsert) =>
  fetchApi<{ id: number }>('/playlists', {
    method: 'POST',
    body: JSON.stringify(data),
  })

export const updatePlaylistApi = (id: number, data: Partial<PlaylistInsert>) =>
  fetchApi<void>(`/playlists/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  })

export const deletePlaylistApi = (id: number) =>
  fetchApi<void>(`/playlists/${id}`, { method: 'DELETE' })

export const generatePlaylistApi = (id: number) =>
  fetchApi<{ status: string }>(`/playlists/${id}/generate`, { method: 'POST' })

export async function exportPlaylistApi(
  id: number,
  format: 'json' | 'csv' | 'm3u' | 'xspf',
): Promise<void> {
  const response = await authedRawFetch(`/playlists/${id}/export/${format}`)
  if (!response.ok) throw new Error('Playlist export failed')
  await downloadResponseBlob(response, `playlist-${id}.${format}`)
}

export const getPlaylistScheduler = () =>
  fetchApi<{ nextRun: string | null; cron: string | null; enabled: boolean }>(
    '/playlists/scheduler',
  )

// Apple preview songs, looked up by the server
export const getApplePreviewSongs = (query: { name: string; id?: string }, signal?: AbortSignal) =>
  fetchApi<AppleSongLookup>(`/preview/apple?${new URLSearchParams(query).toString()}`, { signal })

export const getDeezerPreview = (query: { name: string; id?: string }) =>
  fetchApi<DeezerPreviewLookup>(`/preview/deezer?${new URLSearchParams(query)}`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(6000),
  })

// Artist top tracks
export const getArtistTopTracks = (artistId: number) =>
  fetchApi<{ tracks: Array<{ name: string; previewUrl?: string; durationMs?: number }> }>(
    `/artists/${artistId}/top-tracks`,
    { cache: 'no-store' },
  )

// ── Admin: Backup & Restore ────────────────────

export async function downloadBackup(includeCaches = false): Promise<void> {
  const qs = includeCaches ? '?includeCaches=true' : ''
  const res = await authedRawFetch(`/admin/backup${qs}`, { method: 'POST' })
  if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => ({})))
  await downloadResponseBlob(res, 'digarr-backup.json')
}

export const restoreBackupApi = async (file: File, force = false) => {
  const formData = new FormData()
  formData.append('file', file)
  const qs = force ? '?confirm=true&force=true' : '?confirm=true'
  return fetchApi<{
    tablesRestored: Record<string, number>
    warnings: string[]
    encryptionMismatch: boolean
    affectedEncryptedFields: string[]
  }>(`/admin/restore${qs}`, {
    method: 'POST',
    body: formData,
  })
}

export const getLastAutoBackup = () =>
  fetchApi<{
    lastAutoBackup: { filename: string; createdAt: string } | null
    encryptionKeyFile: string | null
  }>('/admin/backup/last')

// ── Admin: Check my setup ──────────────────────

export type SetupCheck = {
  id: string
  group: 'access' | 'services' | 'folders'
  name?: string
  status: 'ok' | 'warning' | 'error'
  messageKey: string
  params: string[]
  message: string
  detail?: string
}

export const checkSetup = (origin: string) =>
  fetchApi<{ checks: SetupCheck[] }>(`/admin/check-setup?${new URLSearchParams({ origin })}`)

// ── Admin: Migrations ──────────────────────────

export const getPendingMigrations = () =>
  fetchApi<{
    currentVersion: string | null
    targetVersion: string | null
    pendingCount: number
    pendingMigrations: string[]
    lastAutoBackup: { filename: string; createdAt: string } | null
  }>('/admin/migrations/pending')

// ── Admin: Migrate Backend ─────────────────────

type MigrateTarget = { backend: 'pglite'; path: string } | { backend: 'postgres'; dsn: string }

export const testMigrateTarget = (target: MigrateTarget) =>
  fetchApi<{ ok: boolean; backend?: string; description?: string; error?: string; code?: string }>(
    '/admin/migrate-backend/test',
    { method: 'POST', body: JSON.stringify(target) },
  )

export const migrateBackendApi = (target: MigrateTarget, overwrite = false) =>
  fetchApi<{
    ok: boolean
    verified: boolean
    contentVerified: boolean
    targetBackend: string
    targetDescription: string
    tablesMigrated: Record<string, number>
    excludedTables: string[]
    mismatches: { table: string; source: number; target: number; contentDiffers?: boolean }[]
    targetEnvHint: string
  }>('/admin/migrate-backend', {
    method: 'POST',
    body: JSON.stringify({ target, overwrite }),
  })

// ── Admin: Hygiene ─────────────────────────────

export const runHygieneTool = (tool: string, params?: Record<string, string>) => {
  const qs = params ? `?${new URLSearchParams(params).toString()}` : ''
  return fetchApi<Record<string, unknown>>(`/admin/hygiene/${tool}${qs}`, { method: 'POST' })
}

export const getAiAuditResults = () =>
  fetchApi<{ flaggedIds: number[]; fixedIds: number[]; inProgress: boolean }>(
    '/admin/hygiene/ai-audit/results',
  )

// Jobs

export type JobRun = {
  id: number
  type: string
  status: string
  userId: number | null
  startedAt: string
  completedAt: string | null
  durationMs: number | null
  error: string | null
  metadata: Record<string, unknown>
  sourceResults: Record<
    string,
    {
      status: string
      artists?: number
      ms?: number
      error?: string
      reason?: string
      seedsQueried?: number
      seedsWithResults?: number
      skipReasons?: Record<string, number>
    }
  > | null
  subscriptionId: number | null
  batchId: number | null
}

export type JobSummary = JobRun

export type JobHealth = {
  pipeline: { status: string; lastRun: string | null; nextRun: string | null }
  subscriptions: { status: string; healthy: number; total: number }
  playlists: { status: string; lastRun: string | null }
  librarySync?: { status: string; lastRun: string | null }
  sources: Record<string, string>
  integrations: IntegrationHealth[]
}

export type IntegrationHealth = {
  id: string
  label: string | null
  owner: { id: number; username: string } | null
  itemFailures: number
  kind: 'target' | 'library' | 'source' | 'subscription' | 'scrobbler'
  name: string
  status: 'ok' | 'failing'
  lastSuccess: string | null
  lastError: { at: string; message: string | null } | null
}

export const getJobHealth = () => fetchApi<JobHealth>('/jobs/health')

export const listJobs = (params?: {
  type?: string
  status?: string
  limit?: number
  offset?: number
}) => {
  const sp = new URLSearchParams()
  if (params?.type) sp.set('type', params.type)
  if (params?.status) sp.set('status', params.status)
  if (params?.limit !== undefined) sp.set('limit', String(params.limit))
  if (params?.offset !== undefined) sp.set('offset', String(params.offset))
  const qs = sp.toString()
  return fetchApi<{ items: JobSummary[]; total: number }>(`/jobs${qs ? `?${qs}` : ''}`)
}

export const getJob = (id: number) => fetchApi<JobRun>(`/jobs/${id}`)

// Artist Blocks (permanent rejection list)

import type { RejectionReason } from '../../core/recommendations/rejection-reasons'

export type BlockedArtistApi = {
  artistId: number
  name: string
  mbid: string | null
  reason: RejectionReason | null
  reasonText: string | null
  blockedAt: string
}

export const listArtistBlocks = (opts: {
  limit?: number
  cursor?: string
  q?: string
}): Promise<{ items: BlockedArtistApi[]; nextCursor: string | null }> => {
  const params = new URLSearchParams()
  if (opts.limit !== undefined) params.set('limit', String(opts.limit))
  if (opts.cursor) params.set('cursor', opts.cursor)
  if (opts.q) params.set('q', opts.q)
  const qs = params.toString()
  return fetchApi(`/artist-blocks${qs ? `?${qs}` : ''}`)
}

export const deleteArtistBlock = (artistId: number): Promise<void> =>
  fetchApi(`/artist-blocks/${artistId}`, { method: 'DELETE' })

export const createArtistBlock = (payload: {
  artistId: number
  reason?: RejectionReason | null
  reasonText?: string | null
}): Promise<void> =>
  fetchApi('/artist-blocks', {
    method: 'POST',
    body: JSON.stringify(payload),
  })

// Album Blocks (permanent album rejection list)

export type BlockedAlbumApi = {
  id: number
  artistId: number
  artistName: string
  artistMbid: string | null
  releaseGroupMbid: string
  albumTitle: string | null
  reason: RejectionReason | null
  reasonText: string | null
  blockedAt: string
}

export const listAlbumBlocks = (): Promise<{ items: BlockedAlbumApi[] }> =>
  fetchApi('/album-blocks')

export const deleteAlbumBlock = (releaseGroupMbid: string): Promise<void> =>
  fetchApi(`/album-blocks/${releaseGroupMbid}`, { method: 'DELETE' })
