import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  real,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import {
  type DashboardLayout,
  DEFAULT_DASHBOARD_LAYOUT,
  mergeDashboardLayout,
} from '@/core/dashboard-layout'
import type { HealthCheckResult, UnreconciledReason } from '@/core/library/types'
import type { NotificationChannel } from '@/core/notifications/types'
import type { GenreCoverage } from '@/core/types'

export type DiscoveryModeProvenance = {
  modeId: string
  settingsMode: 'easy' | 'advanced'
  providerPath: string[]
}

export type RecommendationBatchSourceConfig = Record<string, unknown> & {
  trigger?: 'manual' | 'scheduled'
  discoveryMode?: DiscoveryModeProvenance
}

export type JobMetadata = Record<string, unknown> & {
  trigger?: 'manual' | 'scheduled' | 'subscription'
  seedArtist?: string
  discoveryMode?: DiscoveryModeProvenance
  genreCoverage?: GenreCoverage
}

export const settings = pgTable('settings', {
  id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
  lidarrUrl: text('lidarr_url'),
  lidarrApiKey: text('lidarr_api_key'),
  listenbrainzUsername: text('listenbrainz_username'),
  listenbrainzToken: text('listenbrainz_token'),
  lastfmUsername: text('lastfm_username'),
  lastfmApiKey: text('lastfm_api_key'),
  aiProvider: text('ai_provider'),
  aiApiKey: text('ai_api_key'),
  aiModel: text('ai_model'),
  aiBaseUrl: text('ai_base_url'),
  oidcIssuerUrl: text('oidc_issuer_url'),
  oidcClientId: text('oidc_client_id'),
  oidcClientSecret: text('oidc_client_secret'),
  oidcScopes: text('oidc_scopes'),
  skipTlsVerify: boolean('skip_tls_verify').default(false).notNull(),
  audiodbApiKey: text('audiodb_api_key'),
  audiodbProxyImages: boolean('audiodb_proxy_images').notNull().default(false),
  tidalClientId: text('tidal_client_id'),
  tidalClientSecret: text('tidal_client_secret'),
  wikidataEnabled: boolean('wikidata_enabled').notNull().default(true),
  preferences: jsonb('preferences').$type<Preferences>(),
  setupComplete: boolean('setup_complete').default(false).notNull(),
  librarySyncIntervalHours: integer('library_sync_interval_hours').notNull().default(6),
  digestLastSentAt: timestamp('digest_last_sent_at', { withTimezone: true }),
  digestDeliveryPositions: jsonb('digest_delivery_positions').$type<
    Record<string, string | null>
  >(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

export const libraryHealthState = pgTable('library_health_state', {
  id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
  checks: jsonb('checks').$type<HealthCheckResult[]>().notNull().default([]),
  lastStartedAt: timestamp('last_started_at', { withTimezone: true }),
  lastCompletedAt: timestamp('last_completed_at', { withTimezone: true }),
  lastError: text('last_error'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

export type ApprovalPolicy = 'direct' | 'request_only' | 'auto_approve'
export type ApprovalRequestStatus = 'pending' | 'approved' | 'declined'

export const users = pgTable(
  'users',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    username: text('username').unique().notNull(),
    passwordHash: text('password_hash').notNull(),
    isAdmin: boolean('is_admin').default(false).notNull(),
    approvalPolicy: text('approval_policy').$type<ApprovalPolicy>().notNull().default('direct'),
    maxOpenRequests: integer('max_open_requests'),
    approvalThreshold: real('approval_threshold'),
    preferredLocale: text('preferred_locale'),
    email: text('email'),
    oidcIssuer: text('oidc_issuer'),
    oidcSubject: text('oidc_subject'),
    authProvider: text('auth_provider').notNull().default('local'),
    preferences: jsonb('preferences').$type<Preferences>(),
    listenbrainzUsername: text('listenbrainz_username'),
    listenbrainzToken: text('listenbrainz_token'),
    lastfmUsername: text('lastfm_username'),
    lastfmApiKey: text('lastfm_api_key'),
    plexUrl: text('plex_url'),
    plexToken: text('plex_token'),
    plexSectionId: text('plex_section_id'),
    plexAccountId: integer('plex_account_id'),
    plexAccountName: text('plex_account_name'),
    plexMachineIdentifier: text('plex_machine_identifier'),
    jellyfinUrl: text('jellyfin_url'),
    jellyfinApiKey: text('jellyfin_api_key'),
    jellyfinUserId: text('jellyfin_user_id'),
    jellyfinLibraryId: text('jellyfin_library_id'),
    embyUrl: text('emby_url'),
    embyApiKey: text('emby_api_key'),
    embyUserId: text('emby_user_id'),
    embyLibraryId: text('emby_library_id'),
    discogsToken: text('discogs_token'),
    discogsUsername: text('discogs_username'),
    subsonicUrl: text('subsonic_url'),
    subsonicUsername: text('subsonic_username'),
    subsonicPassword: text('subsonic_password'),
    musicAssistantUrl: text('music_assistant_url'),
    musicAssistantToken: text('music_assistant_token'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    approvalPolicyValid: check(
      'users_approval_policy_valid',
      sql`${table.approvalPolicy} IN ('direct', 'request_only', 'auto_approve')`,
    ),
    maxOpenRequestsValid: check(
      'users_max_open_requests_valid',
      sql`${table.maxOpenRequests} IS NULL OR ${table.maxOpenRequests} >= 0`,
    ),
    approvalThresholdValid: check(
      'users_approval_threshold_valid',
      sql`${table.approvalThreshold} IS NULL OR (${table.approvalThreshold} >= 0 AND ${table.approvalThreshold} <= 1)`,
    ),
    emailUniqueIdx: uniqueIndex('users_email_unique_idx')
      .on(table.email)
      .where(sql`${table.email} IS NOT NULL`),
    oidcIdentityUniqueIdx: uniqueIndex('users_oidc_identity_unique_idx').on(
      table.oidcIssuer,
      table.oidcSubject,
    ),
    oidcIdentityValid: check(
      'users_oidc_identity_valid',
      sql`${table.oidcIssuer} IS NULL OR (length(trim(${table.oidcIssuer})) > 0 AND ${table.oidcSubject} IS NOT NULL AND length(trim(${table.oidcSubject})) > 0)`,
    ),
  }),
)

export const genres = pgTable(
  'genres',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    name: text('name').notNull(),
    slug: text('slug').notNull().unique(),
    source: text('source').notNull(),
    parentGenreId: integer('parent_genre_id').references((): AnyPgColumn => genres.id),
    artistCount: integer('artist_count').default(0),
    cachedAt: timestamp('cached_at', { withTimezone: true }),
  },
  (table) => ({
    parentGenreIdx: index('genres_parent_genre_id_idx').on(table.parentGenreId),
  }),
)

export const subscriptions = pgTable(
  'subscriptions',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    name: text('name').notNull(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
    enabled: boolean('enabled').notNull().default(true),
    sourceType: text('source_type').notNull(),
    sourceProvider: text('source_provider').notNull(),
    sourceConfig: jsonb('source_config').notNull().$type<Record<string, unknown>>(),
    maxArtistsPerRun: integer('max_artists_per_run').notNull().default(20),
    listenerRange: jsonb('listener_range').$type<{ min?: number; max?: number } | null>(),
    cron: text('cron').notNull(),
    action: text('action').notNull().default('add_to_recommendations'),
    scoreThreshold: real('score_threshold'),
    scoringWeightPreset: text('scoring_weight_preset').default('default'),
    scoringWeightOverrides: jsonb('scoring_weight_overrides').$type<Record<
      string,
      number
    > | null>(),
    lastRunAt: timestamp('last_run_at', { withTimezone: true }),
    lastResultCount: integer('last_result_count'),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    userIdx: index('subscriptions_user_id_idx').on(table.userId),
    enabledIdx: index('subscriptions_enabled_idx').on(table.enabled),
  }),
)

export type TopTrack = {
  name: string
  previewUrl?: string
  durationMs?: number
}

export type TopTracksCache = {
  tracks: TopTrack[]
  cachedAt: string
}

export const artists = pgTable('artists', {
  id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
  mbid: uuid('mbid').unique().notNull(),
  name: text('name').notNull(),
  disambiguation: text('disambiguation'),
  tags: text('tags').array(),
  genres: text('genres').array(),
  imageUrl: text('image_url'),
  logoUrl: text('logo_url'),
  streamingUrls: jsonb('streaming_urls').$type<Record<string, string>>(),
  imageFailedAt: timestamp('image_failed_at', { withTimezone: true }),
  cachedAt: timestamp('cached_at', { withTimezone: true }),
  genresCachedAt: timestamp('genres_cached_at', { withTimezone: true }),
  beginYear: integer('begin_year'),
  endYear: integer('end_year'),
  topTracks: jsonb('top_tracks').$type<TopTracksCache>(),
  description: jsonb('description').$type<Record<string, string> | null>(),
  externalLinks: jsonb('external_links').$type<Record<string, string> | null>(),
  wikidataId: text('wikidata_id'),
  wikidataFetchedAt: timestamp('wikidata_fetched_at', { withTimezone: true }),
  wikidataFailedAt: timestamp('wikidata_failed_at', { withTimezone: true }),
})

export const artistGenreAliases = pgTable(
  'artist_genre_aliases',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    source: text('source').notNull(),
    nameNormalized: text('name_normalized').notNull(),
    mbid: uuid('mbid')
      .references(() => artists.mbid, { onDelete: 'cascade' })
      .notNull(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    sourceNameUnique: uniqueIndex('artist_genre_aliases_source_name_unique').on(
      table.source,
      table.nameNormalized,
    ),
    mbidIdx: index('artist_genre_aliases_mbid_idx').on(table.mbid),
  }),
)

export const rateLimitBuckets = pgTable('rate_limit_buckets', {
  key: text('key').primaryKey(),
  tokens: numeric('tokens', { precision: 10, scale: 4 }).notNull(),
  lastRefillAt: timestamp('last_refill_at', { withTimezone: true }).defaultNow().notNull(),
})

export const recommendationBatches = pgTable(
  'recommendation_batches',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    sourceConfig: jsonb('source_config').$type<RecommendationBatchSourceConfig | null>(),
    stats: jsonb('stats'),
    status: text('status').notNull().default('running'),
    subscriptionId: integer('subscription_id').references(() => subscriptions.id, {
      onDelete: 'set null',
    }),
  },
  (table) => ({
    subscriptionIdx: index('recommendation_batches_subscription_id_idx').on(table.subscriptionId),
    createdAtIdx: index('recommendation_batches_created_at_id_idx').on(table.createdAt, table.id),
  }),
)

export const recommendations = pgTable(
  'recommendations',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
    artistId: integer('artist_id')
      .references(() => artists.id)
      .notNull(),
    batchId: integer('batch_id')
      .references(() => recommendationBatches.id)
      .notNull(),
    score: real('score').notNull(),
    sources: jsonb('sources').$type<Record<string, number>>(),
    aiReasoning: text('ai_reasoning'),
    status: text('status').notNull().default('pending'),
    kind: text('kind').notNull().default('artist'),
    lidarrArtistId: integer('lidarr_artist_id'),
    lidarrError: text('lidarr_error'),
    recommendedReleaseGroupId: text('recommended_release_group_id'),
    recommendedReleaseGroupTitle: text('recommended_release_group_title'),
    recommendedRecordingMbid: text('recommended_recording_mbid'),
    recommendedRecordingTitle: text('recommended_recording_title'),
    targetActions: jsonb('target_actions').$type<Record<string, unknown>>(),
    rejectionReason: text('rejection_reason'),
    rejectionReasonText: text('rejection_reason_text'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    actedOnAt: timestamp('acted_on_at', { withTimezone: true }),
    importedAt: timestamp('imported_at', { withTimezone: true }),
  },
  (table) => ({
    batchIdx: index('recommendations_batch_idx').on(table.batchId),
    artistIdx: index('recommendations_artist_idx').on(table.artistId),
    userStatusScoreIdx: index('recommendations_user_status_score_idx').on(
      table.userId,
      table.status,
      table.score,
    ),
    userCreatedIdx: index('recommendations_user_created_idx').on(table.userId, table.createdAt),
    userActedOnIdx: index('recommendations_user_acted_on_idx').on(table.userId, table.actedOnAt),
    statusActedOnIdx: index('recommendations_status_acted_on_idx').on(
      table.status,
      table.actedOnAt,
    ),
  }),
)

export const approvalRequests = pgTable(
  'approval_requests',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    token: uuid('token').notNull().defaultRandom().unique(),
    recommendationId: integer('recommendation_id').references(() => recommendations.id, {
      onDelete: 'set null',
    }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: text('status').$type<ApprovalRequestStatus>().notNull().default('pending'),
    options: jsonb('options').$type<Record<string, unknown>>().notNull(),
    note: text('note'),
    lastError: text('last_error'),
    decidedBy: integer('decided_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
  },
  (table) => ({
    pendingUnique: uniqueIndex('approval_requests_pending_unique_idx')
      .on(table.recommendationId, table.userId)
      .where(sql`${table.status} = 'pending'`),
    recommendationIdx: index('approval_requests_recommendation_idx').on(table.recommendationId),
    userIdx: index('approval_requests_user_idx').on(table.userId),
    decidedByIdx: index('approval_requests_decided_by_idx').on(table.decidedBy),
    statusCreatedIdx: index('approval_requests_status_created_idx').on(
      table.status,
      table.createdAt,
    ),
    statusValid: check(
      'approval_requests_status_valid',
      sql`${table.status} IN ('pending', 'approved', 'declined')`,
    ),
  }),
)

export const jobRuns = pgTable(
  'job_runs',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    type: text('type').notNull(), // 'pipeline' | 'quick_discover' | 'subscription' | 'target' | 'playlist'
    status: text('status').notNull(), // 'running' | 'completed' | 'failed' | 'stuck' | 'cancelled'
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    durationMs: integer('duration_ms'),
    error: text('error'),
    metadata: jsonb('metadata').$type<JobMetadata>().notNull().default({}),
    sourceResults: jsonb('source_results'),
    subscriptionId: integer('subscription_id').references(() => subscriptions.id, {
      onDelete: 'set null',
    }),
    batchId: integer('batch_id').references(() => recommendationBatches.id, {
      onDelete: 'set null',
    }),
  },
  (table) => ({
    userIdx: index('job_runs_user_id_idx').on(table.userId),
    batchIdx: index('job_runs_batch_id_idx').on(table.batchId),
    subscriptionIdx: index('idx_job_runs_subscription')
      .on(table.subscriptionId)
      .where(sql`${table.subscriptionId} IS NOT NULL`),
    startedAtIdIdx: index('job_runs_started_at_id_idx').on(table.startedAt.desc(), table.id.desc()),
    typeStartedAtIdx: index('job_runs_type_started_at_idx').on(table.type, table.startedAt),
  }),
)

export const targets = pgTable(
  'targets',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    type: text('type').notNull(),
    name: text('name').notNull(),
    config: jsonb('config').$type<Record<string, unknown>>().notNull().default({}),
    userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
    enabled: boolean('enabled').default(true).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    userIdx: index('targets_user_id_idx').on(table.userId),
    typeIdx: index('targets_type_idx').on(table.type),
  }),
)

export const SLSKD_ACTIVE_JOB_STATES = [
  'pending',
  'searching',
  'queued',
  'downloading',
  'import_pending',
] as const

export const slskdJobs = pgTable(
  'slskd_jobs',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
    targetId: integer('target_id')
      .references(() => targets.id, { onDelete: 'cascade' })
      .notNull(),
    recommendationId: integer('recommendation_id').references(() => recommendations.id, {
      onDelete: 'set null',
    }),
    sourceType: text('source_type').notNull(),
    workKey: text('work_key').notNull(),
    artistMbid: uuid('artist_mbid').notNull(),
    artistName: text('artist_name').notNull(),
    releaseGroupMbid: text('release_group_mbid'),
    releaseTitle: text('release_title').notNull(),
    lidarrArtistId: integer('lidarr_artist_id'),
    lidarrAlbumId: integer('lidarr_album_id'),
    state: text('state').notNull().default('pending'),
    confidence: real('confidence'),
    slskdSearchId: text('slskd_search_id'),
    slskdQueueId: text('slskd_queue_id'),
    slskdDownloadId: text('slskd_download_id'),
    selectedResult: jsonb('selected_result').$type<Record<string, unknown> | null>(),
    lastError: text('last_error'),
    attempts: integer('attempts').notNull().default(0),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    activeWorkKeyIdx: uniqueIndex('slskd_jobs_active_work_key_idx')
      .on(table.workKey)
      .where(
        sql`${table.state} in ('pending', 'searching', 'queued', 'downloading', 'import_pending', 'failed')`,
      ),
    stateIdx: index('slskd_jobs_state_idx').on(table.state),
    userStateIdx: index('slskd_jobs_user_state_idx').on(table.userId, table.state),
    targetIdx: index('slskd_jobs_target_id_idx').on(table.targetId),
    recommendationIdx: index('slskd_jobs_recommendation_id_idx').on(table.recommendationId),
  }),
)

export type ApiTokenScope = 'read' | 'write' | 'admin'

export const apiTokens = pgTable(
  'api_tokens',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    prefix: text('prefix').notNull(),
    scope: text('scope').$type<ApiTokenScope>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
  },
  (table) => [
    index('api_tokens_user_id_idx').on(table.userId),
    check('api_tokens_scope_check', sql`${table.scope} in ('read', 'write', 'admin')`),
    check('api_tokens_hash_check', sql`${table.tokenHash} ~ '^[a-f0-9]{64}$'`),
  ],
)

export const sessions = pgTable(
  'sessions',
  {
    token: text('token').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => ({
    userExpiresIdx: index('sessions_user_expires_idx').on(table.userId, table.expiresAt),
    expiresIdx: index('sessions_expires_idx').on(table.expiresAt),
  }),
)

export const artistMetadata = pgTable('artist_metadata', {
  id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
  name: text('name').notNull(),
  nameNormalized: text('name_normalized').notNull().unique(),
  spotifyGenres: text('spotify_genres').array(),
  spotifyPopularity: integer('spotify_popularity'),
  deezerFans: integer('deezer_fans'),
  cachedAt: timestamp('cached_at', { withTimezone: true }).defaultNow(),
})

export const oauthTokens = pgTable(
  'oauth_tokens',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    provider: text('provider').notNull(),
    accessToken: text('access_token').notNull(),
    refreshToken: text('refresh_token'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    scopes: text('scopes'),
    clientId: text('client_id'),
    clientSecret: text('client_secret'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [unique('oauth_tokens_user_provider').on(t.userId, t.provider)],
)

/**
 * In-flight provider OAuth authorizations. Kept out of `oauth_tokens` so an
 * abandoned flow can never clobber a working connection, and so the rows can be
 * swept on expiry. `state_hash` and `binding_hash` are SHA-256 of the opaque
 * state and of the browser-transaction cookie; the raw values never hit disk.
 * `payload` and `client_secret` are field-encrypted but deliberately left out of
 * key rotation and backups - the rows live ~10 minutes.
 */
export const oauthPendingAuths = pgTable(
  'oauth_pending_auths',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    provider: text('provider').notNull(),
    stateHash: text('state_hash').notNull(),
    bindingHash: text('binding_hash').notNull(),
    payload: text('payload'),
    scopes: text('scopes'),
    clientId: text('client_id'),
    clientSecret: text('client_secret'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    unique('oauth_pending_auths_provider_state').on(t.provider, t.stateHash),
    index('oauth_pending_auths_user_provider_idx').on(t.userId, t.provider),
    index('oauth_pending_auths_expires_idx').on(t.expiresAt),
  ],
)

export const playlists = pgTable(
  'playlists',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    strategy: text('strategy').notNull(),
    targetIds: jsonb('target_ids').$type<number[]>().default([]).notNull(),
    schedule: text('schedule'),
    config: jsonb('config').$type<PlaylistConfig>(),
    lastGeneratedAt: timestamp('last_generated_at', { withTimezone: true }),
    trackCount: integer('track_count').default(0),
    enabled: boolean('enabled').default(true).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    userIdx: index('playlists_user_id_idx').on(table.userId),
    enabledLastGeneratedIdx: index('playlists_enabled_last_generated_idx').on(
      table.enabled,
      table.lastGeneratedAt,
    ),
  }),
)

export const playlistExports = pgTable(
  'playlist_exports',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    playlistId: integer('playlist_id')
      .references(() => playlists.id, { onDelete: 'cascade' })
      .notNull(),
    targetId: integer('target_id')
      .references(() => targets.id, { onDelete: 'cascade' })
      .notNull(),
    remotePlaylistId: text('remote_playlist_id'),
    remoteScope: text('remote_scope').notNull(),
    state: text('state')
      .$type<'creating' | 'linked' | 'recovery_required'>()
      .notNull()
      .default('creating'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('playlist_exports_playlist_target_unique').on(table.playlistId, table.targetId),
    index('playlist_exports_target_id_idx').on(table.targetId),
    check('playlist_exports_scope_nonempty', sql`length(trim(${table.remoteScope})) > 0`),
    check(
      'playlist_exports_remote_id_valid',
      sql`${table.remotePlaylistId} IS NULL OR (length(trim(${table.remotePlaylistId})) > 0 AND length(${table.remotePlaylistId}) <= 2048)`,
    ),
    check(
      'playlist_exports_state_valid',
      sql`${table.state} IN ('creating', 'linked', 'recovery_required')`,
    ),
    check(
      'playlist_exports_linked_id_required',
      sql`${table.state} != 'linked' OR ${table.remotePlaylistId} IS NOT NULL`,
    ),
  ],
)

export const playlistTracks = pgTable(
  'playlist_tracks',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    playlistId: integer('playlist_id')
      .references(() => playlists.id, { onDelete: 'cascade' })
      .notNull(),
    artistName: text('artist_name').notNull(),
    trackName: text('track_name'),
    mbid: text('mbid'),
    spotifyUri: text('spotify_uri'),
    deezerId: text('deezer_id'),
    localPath: text('local_path'),
    position: integer('position').notNull(),
  },
  (table) => ({
    playlistPositionIdx: index('playlist_tracks_playlist_position_idx').on(
      table.playlistId,
      table.position,
    ),
  }),
)

export type PlaylistConfig = {
  size: number // default 25
  genre?: string // for genre_focus strategy
  mood?: string // for mood_mix strategy
  trackSourcePriority: ('local' | 'spotify' | 'deezer')[]
}

export type PlaylistStrategy =
  'weekly_digest' | 'genre_focus' | 'mood_mix' | 'rediscover' | 'audition'

export type Preferences = {
  dashboardLayout?: DashboardLayout
  qualityProfileId: number
  metadataProfileId: number
  rootFolderId?: number
  scheduleCron: string
  scoreThreshold: number
  scoringWeights: {
    consensus: number
    similarity: number
    genreOverlap: number
    aiConfidence: number
    feedbackBoost: number
    popularity: number
  }
  rejectionCooldownDays: number
  topArtistsLimit: number
  librarySeedRatio: number // 0-1: fraction of seed artists from Lidarr library
  primaryGenres?: string[]
  secondaryGenres?: string[]
  webhookUrl?: string
  channels?: NotificationChannel[]
  digestCron?: string // cron string for the periodic digest webhook; absent/empty = disabled
  lidarrPublicUrl?: string // browser-accessible Lidarr URL (may differ from API URL)
  lidarrRequireFiles?: boolean // library sync counts only Lidarr albums with files; absent = true
  autoApproveEnabled?: boolean
  autoApproveThreshold?: number // 0-1: minimum score to auto-approve
  autoApproveMonitorOption?: 'all' | 'new' | 'missing' | 'existing' | 'latest' | 'first' | 'none'
  playlistSize?: number // default 25
  playlistSchedule?: string // cron, default '0 6 * * 1' (Monday 6am)
  playlistEnabled?: boolean // default false
  dismissedHints?: string[] // for UX hints system
  subscriptionMode?: 'active' | 'ai-only' | null
  fanartApiKey?: string
  audiomuseUrl?: string
  audiomuseToken?: string
  audiomuseSkipTlsVerify?: boolean
  metadataFallbackUrl?: string
  showExperimentalIntegrations?: boolean
  netNewAlbumDiscovery?: boolean // C: promote AI suggestedAlbum to a first-class album rec
  listenbrainzLoveEnabled?: boolean
  listenbrainzPlaylistEnabled?: boolean
  lastfmLoveEnabled?: boolean
  spotifyAutoloadDashboard?: boolean
  applePreviews?: boolean
  musicAssistantFavoriteSeeds?: boolean // favourites seed scans; unset means on
  musicAssistantSimilarArtists?: boolean // ask MA for similar artists; unset means on
  musicAssistantFavoriteApprove?: boolean // favouriting a suggested artist approves it; unset means off
  musicAssistantSkipLocalFiles?: boolean // ignore items that exist only as local files
  appleAutoloadDashboard?: boolean
  excludeRecentlyPlayed?: ExcludeRecentlyPlayed
}

export type ExcludeRecentlyPlayed = { enabled: boolean; windowDays: number }

const DEFAULT_EXCLUDE_RECENTLY_PLAYED: ExcludeRecentlyPlayed = { enabled: false, windowDays: 30 }

export type ScoringWeights = Preferences['scoringWeights']

export const DEFAULT_PREFERENCES: Preferences = {
  dashboardLayout: DEFAULT_DASHBOARD_LAYOUT,
  qualityProfileId: 1,
  metadataProfileId: 1,
  scheduleCron: '0 0 * * 0',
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
  autoApproveEnabled: false,
  autoApproveThreshold: 0.8,
  autoApproveMonitorOption: 'all',
  playlistSize: 25,
  playlistSchedule: '0 6 * * 1',
  playlistEnabled: false,
  dismissedHints: [],
  subscriptionMode: null,
  netNewAlbumDiscovery: false,
  listenbrainzLoveEnabled: false,
  listenbrainzPlaylistEnabled: false,
  lastfmLoveEnabled: false,
  spotifyAutoloadDashboard: false,
  applePreviews: false,
  appleAutoloadDashboard: false,
  showExperimentalIntegrations: false,
  excludeRecentlyPlayed: DEFAULT_EXCLUDE_RECENTLY_PLAYED,
}

/**
 * Merge a partial/unknown preferences value with DEFAULT_PREFERENCES.
 * Handles the scoringWeights sub-object so neither level is left with
 * undefined fields when the DB row contains only a partial preference set.
 */
export function mergePreferences(raw: Partial<Preferences> | null | undefined): Preferences {
  const partial = raw ?? {}
  const merged: Preferences = {
    ...DEFAULT_PREFERENCES,
    ...partial,
    dashboardLayout: mergeDashboardLayout(partial.dashboardLayout),
    scoringWeights: {
      ...DEFAULT_PREFERENCES.scoringWeights,
      ...partial.scoringWeights,
    },
    excludeRecentlyPlayed: {
      ...DEFAULT_EXCLUDE_RECENTLY_PLAYED,
      ...partial.excludeRecentlyPlayed,
    },
  }
  if ((!merged.channels || merged.channels.length === 0) && merged.webhookUrl) {
    merged.channels = [
      {
        id: 'legacy-webhook',
        type: 'webhook',
        enabled: true,
        events: ['batch_complete', 'digest'],
        url: merged.webhookUrl,
      },
    ]
  }
  return merged
}

export const libraryArtists = pgTable(
  'library_artists',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
    // null = global config (Lidarr), non-null = per-user (Plex/Jellyfin/Emby)
    source: text('source').notNull(),
    // 'lidarr' | 'plex' | 'jellyfin' | 'emby'
    sourceArtistId: text('source_artist_id').notNull(),
    name: text('name').notNull(),
    nameNormalized: text('name_normalized').notNull(),
    mbid: uuid('mbid'),
    // null when reconciliation failed; dedup query uses `WHERE mbid IS NOT NULL`
    matchMethod: text('match_method'),
    // 'mbid' | 'name_exact' | 'name_anchored' | 'name_disambiguated' | null
    matchConfidence: real('match_confidence'),
    unreconciledReason: text('unreconciled_reason').$type<UnreconciledReason>(),
    genres: text('genres').array(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).defaultNow().notNull(),
    // gap-fill rotation cursor: least-recently-checked artists first; null = never checked
    lastGapCheckAt: timestamp('last_gap_check_at', { withTimezone: true }),
  },
  (table) => ({
    naturalKey: uniqueIndex('library_artists_natural_key_idx').on(
      table.userId,
      table.source,
      table.sourceArtistId,
    ),
    dedupIdx: index('library_artists_dedup_idx').on(table.userId, table.mbid),
    nameIdx: index('library_artists_name_idx').on(table.userId, table.nameNormalized),
  }),
)

export const libraryAlbums = pgTable(
  'library_albums',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
    source: text('source').notNull(),
    sourceAlbumId: text('source_album_id').notNull(),
    sourceArtistId: text('source_artist_id').notNull(),
    title: text('title').notNull(),
    titleNormalized: text('title_normalized').notNull(),
    albumMbid: uuid('album_mbid'),
    artistMbid: uuid('artist_mbid'),
    releaseYear: integer('release_year'),
    primaryType: text('primary_type'),
    matchMethod: text('match_method'),
    matchConfidence: real('match_confidence'),
    unreconciledReason: text('unreconciled_reason').$type<UnreconciledReason>(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    naturalKey: uniqueIndex('library_albums_natural_key_idx').on(
      table.userId,
      table.source,
      table.sourceAlbumId,
    ),
    artistLookup: index('library_albums_artist_idx').on(table.userId, table.artistMbid),
  }),
)

export const libraryMatchOverrides = pgTable(
  'library_match_overrides',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
    source: text('source').notNull(),
    sourceArtistId: text('source_artist_id').notNull(),
    correctMbid: uuid('correct_mbid'),
    // null means "this row has no MB equivalent, leave unreconciled forever"
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    naturalKey: uniqueIndex('library_match_overrides_natural_key_idx').on(
      table.userId,
      table.source,
      table.sourceArtistId,
    ),
  }),
)

export const libraryAlbumMatchOverrides = pgTable(
  'library_album_match_overrides',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
    source: text('source').notNull(),
    sourceAlbumId: text('source_album_id').notNull(),
    correctAlbumMbid: uuid('correct_album_mbid'),
    // null means "treat this source album as intentionally unmatched"
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    naturalKey: uniqueIndex('library_album_match_overrides_natural_key_idx').on(
      table.userId,
      table.source,
      table.sourceAlbumId,
    ),
  }),
)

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
  /** MB API calls that threw (5xx, timeout, network). Artists/albums degrade to unreconciled. */
  mbApiCallsFailed?: number
  estimatedSecondsRemaining?: number
  albumsSynced?: number
}

export const librarySyncState = pgTable(
  'library_sync_state',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
    source: text('source').notNull(),
    lastSyncStartedAt: timestamp('last_sync_started_at', { withTimezone: true }),
    lastSyncCompletedAt: timestamp('last_sync_completed_at', { withTimezone: true }),
    lastSyncStatus: text('last_sync_status'),
    // 'running' | 'completed' | 'failed'
    lastSyncError: text('last_sync_error'),
    lastSyncCounts: jsonb('last_sync_counts').$type<LibrarySyncCounts>(),
  },
  (table) => ({
    naturalKey: uniqueIndex('library_sync_state_natural_key_idx').on(table.userId, table.source),
  }),
)

export const recordingArtistCache = pgTable('recording_artist_cache', {
  recordingMbid: uuid('recording_mbid').primaryKey(),
  artistMbid: uuid('artist_mbid').notNull(),
  artistName: text('artist_name').notNull(),
  recordingTitle: text('recording_title'),
  cachedAt: timestamp('cached_at', { withTimezone: true }).defaultNow().notNull(),
})

// Rebuildable HTTP cache: excluded from backups and backend migration, safe to truncate.
export const musicbrainzCache = pgTable(
  'musicbrainz_cache',
  {
    key: text('key').primaryKey(),
    kind: text('kind').notNull(),
    status: integer('status').notNull(),
    body: jsonb('body'),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [index('musicbrainz_cache_expires_at_idx').on(table.expiresAt)],
)

export const artistBlocks = pgTable(
  'artist_blocks',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    artistId: integer('artist_id')
      .notNull()
      .references(() => artists.id, { onDelete: 'cascade' }),
    reason: text('reason'),
    reasonText: text('reason_text'),
    source: text('source').notNull().default('rejection'),
    blockedAt: timestamp('blocked_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    userArtistUnique: uniqueIndex('artist_blocks_user_artist_idx').on(table.userId, table.artistId),
    userIdx: index('artist_blocks_user_idx').on(table.userId),
    artistIdx: index('artist_blocks_artist_idx').on(table.artistId),
  }),
)

export const albumBlocks = pgTable(
  'album_blocks',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    artistId: integer('artist_id')
      .notNull()
      .references(() => artists.id, { onDelete: 'cascade' }),
    releaseGroupMbid: text('release_group_mbid').notNull(),
    albumTitle: text('album_title'),
    reason: text('reason'),
    reasonText: text('reason_text'),
    source: text('source').notNull().default('rejection'),
    blockedAt: timestamp('blocked_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    userReleaseGroupUnique: uniqueIndex('album_blocks_user_release_group_idx').on(
      table.userId,
      table.releaseGroupMbid,
    ),
    userIdx: index('album_blocks_user_idx').on(table.userId),
    artistIdx: index('album_blocks_artist_idx').on(table.artistId),
  }),
)
