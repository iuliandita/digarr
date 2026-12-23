import * as z from 'zod'
import { dashboardLayoutSchema } from '@/core/dashboard-layout'
import type { NotificationChannel } from '@/core/notifications/types'
import { cronSchema } from './subscriptions'

export const preferredGenreListSchema = z
  .array(z.string().trim().min(1).max(64))
  .max(24)
  .transform((values) => [...new Set(values.map((value) => value.toLowerCase()))])

// Inner preferences object. Enforces numeric ranges where they exist and
// keeps every field optional so partial PATCH merges stay ergonomic. Strict
// shape (no passthrough) rejects unknown keys up front so a hostile or buggy
// admin client cannot inflate the preferences jsonb with arbitrary garbage.
// Every key here must stay in lockstep with Preferences in src/db/schema.ts.
const scoringWeightsSchema = z
  .object({
    consensus: z.number().min(0).max(1).optional(),
    similarity: z.number().min(0).max(1).optional(),
    genreOverlap: z.number().min(0).max(1).optional(),
    aiConfidence: z.number().min(0).max(1).optional(),
    feedbackBoost: z.number().min(0).max(1).optional(),
    popularity: z.number().min(0).max(1).optional(),
  })
  .strict()

// Notification channels. Secret string fields (telegram botToken, ntfy token,
// webhook signingSecret, apprise urls) stay plain z.string() so the masked '***' placeholder round-trips
// on save; only real URLs that are never masked get .url() validation.
const notificationEvent = z.enum([
  'batch_complete',
  'digest',
  'approval_failed',
  'request_created',
  'request_resolved',
  'album_ready',
])
const channelBase = {
  id: z.string().min(1),
  enabled: z.boolean(),
  events: z.array(notificationEvent),
  allowPrivateTarget: z.boolean().optional(),
}
export const notificationChannel = z.discriminatedUnion('type', [
  z.object({
    ...channelBase,
    type: z.literal('webhook'),
    url: z.string().url(),
    signingSecret: z.string().optional(),
  }),
  z.object({
    ...channelBase,
    type: z.literal('ntfy'),
    server: z.string().url(),
    topic: z.string().min(1),
    priority: z
      .union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)])
      .optional(),
    token: z.string().optional(),
  }),
  z.object({
    ...channelBase,
    type: z.literal('telegram'),
    botToken: z.string().min(1),
    chatId: z.string().min(1),
  }),
  z.object({
    ...channelBase,
    type: z.literal('apprise'),
    endpoint: z.string().url(),
    urls: z.string().min(1),
  }),
]) satisfies z.ZodType<NotificationChannel>

// Empty string clears the schedule; anything else must parse, or the boot scheduler throws on it.
const optionalCronSchema = z.union([z.literal(''), cronSchema]).optional()

export const preferencesSchema = z
  .object({
    dashboardLayout: dashboardLayoutSchema.optional(),
    qualityProfileId: z.number().int().optional(),
    metadataProfileId: z.number().int().optional(),
    rootFolderId: z.number().int().optional(),
    scheduleCron: optionalCronSchema,
    digestCron: optionalCronSchema,
    scoreThreshold: z.number().min(0).max(1).optional(),
    scoringWeights: scoringWeightsSchema.optional(),
    rejectionCooldownDays: z.number().int().min(0).optional(),
    topArtistsLimit: z.number().int().min(1).optional(),
    librarySeedRatio: z.number().min(0).max(1).optional(),
    netNewAlbumDiscovery: z.boolean().optional(),
    excludeRecentlyPlayed: z
      .object({ enabled: z.boolean(), windowDays: z.number().int().min(1).max(365) })
      .strict()
      .optional(),
    listenbrainzLoveEnabled: z.boolean().optional(),
    spotifyAutoloadDashboard: z.boolean().optional(),
    applePreviews: z.boolean().optional(),
    musicAssistantFavoriteSeeds: z.boolean().optional(),
    musicAssistantSimilarArtists: z.boolean().optional(),
    musicAssistantFavoriteApprove: z.boolean().optional(),
    musicAssistantSkipLocalFiles: z.boolean().optional(),
    appleAutoloadDashboard: z.boolean().optional(),
    listenbrainzPlaylistEnabled: z.boolean().optional(),
    lastfmLoveEnabled: z.boolean().optional(),
    showExperimentalIntegrations: z.boolean().optional(),
    primaryGenres: preferredGenreListSchema.optional(),
    secondaryGenres: preferredGenreListSchema.optional(),
    webhookUrl: z.string().optional(),
    lidarrPublicUrl: z.string().optional(),
    lidarrRequireFiles: z.boolean().optional(),
    autoApproveEnabled: z.boolean().optional(),
    autoApproveThreshold: z.number().min(0).max(1).optional(),
    autoApproveMonitorOption: z
      .enum(['all', 'new', 'missing', 'existing', 'latest', 'first', 'none'])
      .optional(),
    playlistSize: z.number().int().min(1).optional(),
    playlistSchedule: optionalCronSchema,
    playlistEnabled: z.boolean().optional(),
    dismissedHints: z.array(z.string()).optional(),
    subscriptionMode: z.enum(['active', 'ai-only']).nullable().optional(),
    fanartApiKey: z.string().optional(),
    audiomuseUrl: z.union([z.literal(''), z.string().url().max(2048)]).optional(),
    audiomuseToken: z.string().max(4096).optional(),
    audiomuseSkipTlsVerify: z.boolean().optional(),
    metadataFallbackUrl: z.string().optional(),
    channels: z
      .array(notificationChannel)
      .refine(
        (channels) => new Set(channels.map((channel) => channel.id)).size === channels.length,
        {
          message: 'Notification channel IDs must be unique',
        },
      )
      .optional(),
  })
  .strict()

// PATCH body for /api/settings. Every field optional - it's a partial update.
// Unknown top-level keys are silently stripped (matches the existing allowlist
// behavior). Per-field types prevent accidental string-where-number bugs from
// the UI or curl.
export const updateSettingsSchema = z.object({
  // Lidarr (global, admin-only in handler)
  lidarrUrl: z.string().optional(),
  lidarrApiKey: z.string().optional(),
  skipTlsVerify: z.boolean().optional(),
  librarySyncIntervalHours: z.number().int().min(1).max(24).optional(),

  // AI (global, admin-only)
  aiProvider: z.string().optional(),
  aiApiKey: z.string().optional(),
  aiModel: z.string().optional(),
  aiBaseUrl: z.string().optional(),

  // Metadata enrichment (global)
  audiodbApiKey: z.string().nullable().optional(),
  audiodbProxyImages: z.boolean().optional(),
  wikidataEnabled: z.boolean().optional(),

  // TIDAL search (global, admin-only) - client credentials for the experimental search source
  tidalClientId: z.string().nullable().optional(),
  tidalClientSecret: z.string().nullable().optional(),

  // Preferences (nested)
  preferences: preferencesSchema.optional(),

  // OIDC (global, admin-only)
  oidcIssuerUrl: z.string().optional(),
  oidcClientId: z.string().optional(),
  oidcClientSecret: z.string().optional(),
  oidcScopes: z.string().optional(),

  // Per-user connection fields (persisted on users table; user-scoped)
  listenbrainzUsername: z.string().nullable().optional(),
  listenbrainzToken: z.string().nullable().optional(),
  lastfmUsername: z.string().nullable().optional(),
  lastfmApiKey: z.string().nullable().optional(),
  plexUrl: z.string().nullable().optional(),
  plexToken: z.string().nullable().optional(),
  plexSectionId: z.string().nullable().optional(),
  plexAccountId: z.number().int().positive().nullable().optional(),
  jellyfinUrl: z.string().nullable().optional(),
  jellyfinApiKey: z.string().nullable().optional(),
  jellyfinUserId: z.string().nullable().optional(),
  jellyfinLibraryId: z.string().nullable().optional(),
  embyUrl: z.string().nullable().optional(),
  embyApiKey: z.string().nullable().optional(),
  embyUserId: z.string().nullable().optional(),
  embyLibraryId: z.string().nullable().optional(),
  discogsToken: z.string().nullable().optional(),
  discogsUsername: z.string().nullable().optional(),
  subsonicUrl: z.string().nullable().optional(),
  subsonicUsername: z.string().nullable().optional(),
  subsonicPassword: z.string().nullable().optional(),
  musicAssistantUrl: z.string().nullable().optional(),
  musicAssistantToken: z.string().nullable().optional(),
})
