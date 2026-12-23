import * as z from 'zod'
import { notificationChannel } from './settings'

const PERSONAL_EVENTS = new Set(['request_resolved', 'album_ready'])

export const userNotificationChannelsSchema = z.strictObject({
  channels: z
    .array(notificationChannel)
    .max(20)
    .refine(
      (channels) => new Set(channels.map((channel) => channel.id)).size === channels.length,
      'Notification channel IDs must be unique',
    )
    .refine(
      (channels) =>
        channels.every(
          (channel) =>
            channel.events.every((event) => PERSONAL_EVENTS.has(event)) &&
            channel.allowPrivateTarget !== true,
        ),
      'Personal channels only support request outcomes, imported albums and public targets',
    ),
})
