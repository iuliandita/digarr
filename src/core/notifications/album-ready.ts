import { decryptChannelSecrets } from '@/core/crypto'
import { resolveSupportedLocale } from '@/core/i18n/locales'
import { createTranslator } from '@/core/i18n/translator'
import type { Preferences } from '@/db/schema'
import { dispatch, type SenderMap } from './registry'
import type { NotificationChannel } from './types'

export async function notifyAlbumReady(
  globalChannels: NotificationChannel[],
  owner: { preferences: Preferences | null; preferredLocale?: string | null } | null,
  album: { recommendationId: number; artistName: string; albumTitle: string },
  opts: { senders?: Partial<SenderMap> } = {},
) {
  const t = createTranslator(resolveSupportedLocale(owner?.preferredLocale))
  const personal = decryptChannelSecrets(owner?.preferences?.channels ?? []).map((channel) => ({
    ...channel,
    allowPrivateTarget: false,
  }))
  return dispatch(
    [...globalChannels, ...personal],
    'album_ready',
    {
      event: 'album_ready',
      ...album,
      message: t('notifications.albumReady', album.artistName, album.albumTitle),
      timestamp: new Date().toISOString(),
    },
    opts,
  )
}
