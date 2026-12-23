import * as z from 'zod'

// Not a UUID check: Lidarr's own Test button sends a made-up id.
const mbid = z.string().max(64)

/** Lidarr's Connect > Webhook body. Other events carry other fields, so only eventType is required. */
export const lidarrWebhookSchema = z.looseObject({
  eventType: z.string().max(64),
  isUpgrade: z.boolean().optional(),
  artist: z.looseObject({ mbId: mbid.nullish(), name: z.string().max(1000).nullish() }).nullish(),
  album: z.looseObject({ mbId: mbid.nullish(), title: z.string().max(1000).nullish() }).nullish(),
})
