import { resolveSupportedLocale } from '@/core/i18n/locales'
import { createTranslator } from '@/core/i18n/translator'
import { dispatch, type SenderMap } from './registry'
import type { NotificationChannel, WebhookPayload } from './types'

type CreatedRequests = Extract<WebhookPayload, { event: 'request_created' }>['requests']

/** One message per action, so requesting 50 albums at once does not send 50 notifications. */
export async function notifyRequestsCreated(
  channels: NotificationChannel[],
  requester: { username: string; preferredLocale?: string | null },
  requests: CreatedRequests,
  opts: { senders?: Partial<SenderMap> } = {},
) {
  const [first] = requests
  if (!first) return []
  const t = createTranslator(resolveSupportedLocale(requester.preferredLocale))
  const subject = first.albumTitle ? `${first.artistName} - ${first.albumTitle}` : first.artistName
  return dispatch(
    channels,
    'request_created',
    {
      event: 'request_created',
      username: requester.username,
      requests,
      message:
        requests.length === 1
          ? t('notifications.requestCreated', requester.username, subject)
          : t('notifications.requestsCreated', requester.username, String(requests.length)),
      timestamp: new Date().toISOString(),
    },
    opts,
  )
}
