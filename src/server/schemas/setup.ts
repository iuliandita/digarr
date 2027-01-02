import * as z from 'zod'

// Setup wizard accepts a bunch of fields, most optional, with
// conditional-require rules enforced in the handler (e.g., lidarrApiKey
// required when lidarrUrl is set). The schema normalizes types and caps
// length so opaque blobs cannot slip through.
export const setupCompleteSchema = z
  .object({
    // Global settings (filtered via allowlist in handler)
    lidarrUrl: z.string().max(2048).optional(),
    lidarrApiKey: z.string().max(200).optional(),
    skipTlsVerify: z.boolean().optional(),
    aiProvider: z.string().max(64).optional(),
    aiApiKey: z.string().max(500).nullish(),
    aiModel: z.string().max(200).optional(),
    aiBaseUrl: z.string().max(2048).nullish(),
    preferences: z.record(z.string(), z.unknown()).optional(),
    // App credentials (persisted on the owner's user row and as targets)
    plexUrl: z.string().max(2048).optional(),
    plexToken: z.string().max(500).optional(),
    plexSectionId: z.string().max(64).optional(),
    plexAccountId: z.number().int().nonnegative().optional(),
    jellyfinUrl: z.string().max(2048).optional(),
    jellyfinApiKey: z.string().max(200).optional(),
    jellyfinUserId: z.string().max(200).optional(),
    subsonicUrl: z.string().max(2048).optional(),
    subsonicUsername: z.string().max(200).optional(),
    subsonicPassword: z.string().max(500).optional(),
    slskdUrl: z.string().max(2048).optional(),
    slskdApiKey: z.string().max(500).optional(),
    slskdLidarrDownloadPath: z.string().max(2048).optional(),
    embyUrl: z.string().max(2048).optional(),
    embyApiKey: z.string().max(200).optional(),
    embyUserId: z.string().max(200).optional(),
  })
  .passthrough()
