import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import type { MessageKey } from '@/core/i18n/messages/types'
import type { NotificationChannel, NotificationEvent } from '@/core/notifications/types'
import { Field } from '../../components/field'
import { ServiceCard } from '../../components/service-card'
import { WebhookIcon } from '../../components/service-icons'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { Disclosure } from '../../components/ui/disclosure'
import { Input } from '../../components/ui/input'
import { Select } from '../../components/ui/select'
import {
  ApiError,
  getPersonalNotificationChannels,
  testNotificationChannel,
  updatePersonalNotificationChannels,
  updateSettings,
} from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { cn } from '../../lib/utils'
import { textareaClass } from './shared'
import type { Settings } from './types'

const CHANNEL_TYPES = ['webhook', 'ntfy', 'telegram', 'apprise'] as const

type ChannelType = (typeof CHANNEL_TYPES)[number]

const EVENT_LABEL = {
  batch_complete: 'settings.channels.eventBatch',
  digest: 'settings.channels.eventDigest',
  approval_failed: 'settings.channels.eventApprovalFailed',
  request_created: 'notifications.events.request_created',
  request_resolved: 'notifications.events.request_resolved',
  album_ready: 'notifications.events.album_ready',
} as const satisfies Record<NotificationEvent, MessageKey>

const CHANNEL_TYPE_LABEL: Record<ChannelType, MessageKey> = {
  webhook: 'settings.channels.typeWebhook',
  ntfy: 'settings.channels.typeNtfy',
  telegram: 'settings.channels.typeTelegram',
  apprise: 'settings.channels.typeApprise',
}

function makeChannel(type: ChannelType): NotificationChannel {
  const base = {
    id: crypto.randomUUID(),
    enabled: true,
    events: ['batch_complete', 'digest'] as NotificationEvent[],
  }
  switch (type) {
    case 'webhook':
      return { ...base, type, url: '' }
    case 'ntfy':
      return { ...base, type, server: '', topic: '' }
    case 'telegram':
      return { ...base, type, botToken: '', chatId: '' }
    case 'apprise':
      return { ...base, type, endpoint: '', urls: '' }
  }
}

// Hosts only: webhook and Apprise URLs can carry tokens, and the collapsed row should not show them.
function hostOf(value: string): string {
  try {
    return new URL(value).host
  } catch {
    return value
  }
}

function channelTarget(channel: NotificationChannel): string {
  switch (channel.type) {
    case 'webhook':
      return hostOf(channel.url)
    case 'ntfy':
      return [hostOf(channel.server), channel.topic].filter(Boolean).join(' / ')
    case 'telegram':
      return channel.chatId
    case 'apprise':
      return hostOf(channel.endpoint)
  }
}

// Per-type secret fields, mirroring the backend's CHANNEL_SECRET_FIELDS.
const CHANNEL_SECRET_FIELDS: Record<ChannelType, readonly string[]> = {
  webhook: ['signingSecret'],
  ntfy: ['token'],
  telegram: ['botToken'],
  apprise: ['urls'],
}

// Optional secrets can be cleared (sent as ''). botToken and urls are required by the
// backend schema (min 1), so an empty value would be rejected; they only offer replace.
const CLEARABLE_SECRET_FIELDS: Record<ChannelType, readonly string[]> = {
  webhook: ['signingSecret'],
  ntfy: ['token'],
  telegram: [],
  apprise: [],
}

function secretKey(channelId: string, field: string): string {
  return `${channelId}:${field}`
}

// The API returns set secrets masked as '***'. Strip them to empty inputs (like the
// sibling connection fields do for lidarrApiKey etc.) and remember which were set.
function stripSecrets(channels: NotificationChannel[]): NotificationChannel[] {
  return channels.map((channel) => {
    const copy = { ...channel } as Record<string, unknown>
    for (const f of CHANNEL_SECRET_FIELDS[channel.type]) {
      if (copy[f] === '***') copy[f] = ''
    }
    return copy as NotificationChannel
  })
}

function computeHadSecret(channels: NotificationChannel[]): Record<string, boolean> {
  const had: Record<string, boolean> = {}
  for (const channel of channels) {
    for (const f of CHANNEL_SECRET_FIELDS[channel.type]) {
      if ((channel as Record<string, unknown>)[f] === '***') had[secretKey(channel.id, f)] = true
    }
  }
  return had
}

// Rebuild outgoing secrets before Save/Test: a blank input on a channel that already
// had a stored secret round-trips as '***' (backend restores the stored ciphertext);
// a non-empty input sends the new plaintext; a blank input on a brand-new channel
// stays blank. This avoids appending to the '***' placeholder (apprise multiline).
// A secret marked for removal stays '' so the backend clears it.
function applyStoredSecrets(
  channel: NotificationChannel,
  hadSecret: Record<string, boolean>,
  cleared: ReadonlySet<string>,
): NotificationChannel {
  const copy = { ...channel } as Record<string, unknown>
  for (const f of CHANNEL_SECRET_FIELDS[channel.type]) {
    const key = secretKey(channel.id, f)
    if (copy[f] === '' && hadSecret[key] && !cleared.has(key)) copy[f] = '***'
  }
  return copy as NotificationChannel
}

function ChannelFields({
  channel,
  onPatch,
  hadSecret,
  cleared,
  onToggleClear,
  t,
}: {
  channel: NotificationChannel
  onPatch: (patch: Record<string, unknown>) => void
  hadSecret: Record<string, boolean>
  cleared: ReadonlySet<string>
  onToggleClear: (field: string, clear: boolean) => void
  t: (key: MessageKey) => string
}) {
  const isCleared = (field: string) => cleared.has(secretKey(channel.id, field))
  const keepPlaceholder = (field: string) =>
    hadSecret[secretKey(channel.id, field)]
      ? t(
          isCleared(field)
            ? 'settings.channels.secretRemovePending'
            : 'settings.channels.secretKeepPlaceholder',
        )
      : undefined
  const secretStatus = (field: string, value: string) => {
    if (!hadSecret[secretKey(channel.id, field)] || value) return null
    const clearable = (CLEARABLE_SECRET_FIELDS[channel.type] as readonly string[]).includes(field)
    const pending = isCleared(field)
    return (
      <div className="flex items-center justify-between gap-2 text-xs text-muted">
        <span>
          {pending
            ? t('settings.channels.secretRemovePending')
            : t('settings.channels.secretSaved')}
        </span>
        {clearable && (
          <Button size="sm" variant="ghost" onClick={() => onToggleClear(field, !pending)}>
            {pending ? t('settings.channels.secretUndo') : t('settings.channels.secretRemove')}
          </Button>
        )}
      </div>
    )
  }
  switch (channel.type) {
    case 'webhook':
      return (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label={t('settings.channels.webhookUrl')} id={`ch-${channel.id}-url`}>
            <Input
              id={`ch-${channel.id}-url`}
              type="url"
              placeholder="https://example.com/digarr-webhook"
              value={channel.url}
              onChange={(e) => onPatch({ url: e.target.value })}
            />
          </Field>
          <Field label={t('settings.channels.webhookSigningSecret')} id={`ch-${channel.id}-sign`}>
            <Input
              id={`ch-${channel.id}-sign`}
              type="password"
              placeholder={keepPlaceholder('signingSecret')}
              value={channel.signingSecret ?? ''}
              onChange={(e) => onPatch({ signingSecret: e.target.value })}
            />
            {secretStatus('signingSecret', channel.signingSecret ?? '')}
          </Field>
        </div>
      )
    case 'ntfy':
      return (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label={t('settings.channels.ntfyServer')} id={`ch-${channel.id}-server`}>
            <Input
              id={`ch-${channel.id}-server`}
              type="url"
              placeholder="https://ntfy.sh"
              value={channel.server}
              onChange={(e) => onPatch({ server: e.target.value })}
            />
          </Field>
          <Field label={t('settings.channels.ntfyTopic')} id={`ch-${channel.id}-topic`}>
            <Input
              id={`ch-${channel.id}-topic`}
              value={channel.topic}
              onChange={(e) => onPatch({ topic: e.target.value })}
            />
          </Field>
          <Field label={t('settings.channels.ntfyToken')} id={`ch-${channel.id}-token`}>
            <Input
              id={`ch-${channel.id}-token`}
              type="password"
              placeholder={keepPlaceholder('token')}
              value={channel.token ?? ''}
              onChange={(e) => onPatch({ token: e.target.value })}
            />
            {secretStatus('token', channel.token ?? '')}
          </Field>
        </div>
      )
    case 'telegram':
      return (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label={t('settings.channels.telegramBotToken')} id={`ch-${channel.id}-bot`}>
            <Input
              id={`ch-${channel.id}-bot`}
              type="password"
              placeholder={keepPlaceholder('botToken')}
              value={channel.botToken}
              onChange={(e) => onPatch({ botToken: e.target.value })}
            />
            {secretStatus('botToken', channel.botToken)}
          </Field>
          <Field label={t('settings.channels.telegramChatId')} id={`ch-${channel.id}-chat`}>
            <Input
              id={`ch-${channel.id}-chat`}
              value={channel.chatId}
              onChange={(e) => onPatch({ chatId: e.target.value })}
            />
          </Field>
        </div>
      )
    case 'apprise':
      return (
        <div className="space-y-3">
          <Field label={t('settings.channels.appriseEndpoint')} id={`ch-${channel.id}-endpoint`}>
            <Input
              id={`ch-${channel.id}-endpoint`}
              type="url"
              placeholder="https://apprise.example.com/notify"
              value={channel.endpoint}
              onChange={(e) => onPatch({ endpoint: e.target.value })}
            />
          </Field>
          <Field label={t('settings.channels.appriseUrls')} id={`ch-${channel.id}-urls`}>
            <textarea
              id={`ch-${channel.id}-urls`}
              className={textareaClass}
              placeholder={keepPlaceholder('urls')}
              value={channel.urls}
              onChange={(e) => onPatch({ urls: e.target.value })}
            />
            {secretStatus('urls', channel.urls)}
          </Field>
          <p className="text-xs text-muted">{t('settings.channels.appriseUrlsHelp')}</p>
        </div>
      )
    default: {
      const _exhaustive: never = channel
      return _exhaustive
    }
  }
}

export function NotificationChannelsCard({
  settings,
  isAdmin,
  onSaved,
  personal = false,
}: {
  settings: Settings
  isAdmin: boolean
  onSaved: () => void
  personal?: boolean
}) {
  const { t } = useI18n()
  const [channels, setChannels] = useState<NotificationChannel[]>(() =>
    stripSecrets((settings.preferences?.channels ?? []) as NotificationChannel[]),
  )
  const [hadSecret, setHadSecret] = useState<Record<string, boolean>>(() =>
    computeHadSecret((settings.preferences?.channels ?? []) as NotificationChannel[]),
  )
  const [cleared, setCleared] = useState<ReadonlySet<string>>(() => new Set())
  const [addOpen, setAddOpen] = useState(false)
  const [addType, setAddType] = useState<ChannelType>('webhook')
  const [openIds, setOpenIds] = useState<Set<string>>(() => new Set())
  const [saving, setSaving] = useState(false)
  const [testingId, setTestingId] = useState<string | null>(null)

  function patchChannel(id: string, patch: Record<string, unknown>) {
    setChannels((prev) =>
      prev.map((c) => (c.id === id ? ({ ...c, ...patch } as NotificationChannel) : c)),
    )
  }

  function toggleClear(channelId: string, field: string, clear: boolean) {
    setCleared((prev) => {
      const next = new Set(prev)
      const key = secretKey(channelId, field)
      if (clear) next.add(key)
      else next.delete(key)
      return next
    })
  }

  function setChannelOpen(id: string, open: boolean) {
    setOpenIds((prev) => {
      const next = new Set(prev)
      if (open) next.add(id)
      else next.delete(id)
      return next
    })
  }

  function addChannel() {
    const channel = makeChannel(addType)
    if (personal) channel.events = []
    setChannels((prev) => [...prev, channel])
    setChannelOpen(channel.id, true)
    setAddOpen(false)
  }

  function toggleEvent(id: string, event: NotificationEvent) {
    setChannels((prev) =>
      prev.map((c) => {
        if (c.id !== id) return c
        const has = c.events.includes(event)
        return { ...c, events: has ? c.events.filter((e) => e !== event) : [...c.events, event] }
      }),
    )
  }

  async function handleSave() {
    setSaving(true)
    try {
      if (personal) {
        await updatePersonalNotificationChannels(
          channels.map((channel) => ({
            ...applyStoredSecrets(channel, hadSecret, cleared),
            allowPrivateTarget: false,
          })),
        )
      } else
        await updateSettings({
          preferences: {
            ...(settings.preferences ?? {}),
            channels: channels.map((c) => applyStoredSecrets(c, hadSecret, cleared)),
          },
        })
      if (cleared.size > 0) {
        setHadSecret((prev) => {
          const next = { ...prev }
          for (const key of cleared) delete next[key]
          return next
        })
        setCleared(new Set())
      }
      toast.success(t('settings.channels.saved'))
      onSaved()
    } catch {
      toast.error(t('settings.channels.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  async function handleTest(channel: NotificationChannel) {
    setTestingId(channel.id)
    try {
      await testNotificationChannel(applyStoredSecrets(channel, hadSecret, cleared))
      toast.success(t('settings.channels.testOk'))
    } catch (err) {
      let detail = ''
      if (err instanceof ApiError && err.data && typeof err.data === 'object') {
        const d = (err.data as Record<string, unknown>).detail
        if (typeof d === 'string' && d.trim()) detail = d.trim()
      }
      toast.error(
        t('settings.channels.testFailed').replace('{0}', detail || t('common.unknownError')),
      )
    } finally {
      setTestingId(null)
    }
  }

  const enabledCount = channels.filter((c) => c.enabled).length
  let summary = t('settings.channels.empty')
  if (channels.length === 1) {
    summary = t('settings.channels.summarySingle').replace('{0}', String(enabledCount))
  } else if (channels.length > 1) {
    summary = t('settings.channels.summary')
      .replace('{0}', String(channels.length))
      .replace('{1}', String(enabledCount))
  }

  // Personal channels use an owner-scoped endpoint; global channels require admin.
  if (!personal && !isAdmin) return null

  return (
    <ServiceCard
      name={t('settings.channels.title')}
      description={t(
        personal ? 'approvalRequests.notificationsHelp' : 'settings.channels.description',
      )}
      status={(settings.preferences?.channels?.length ?? 0) > 0 ? 'saved' : 'not_configured'}
      icon={<WebhookIcon />}
      badge={<span className="text-caption font-normal text-muted">{summary}</span>}
    >
      <div className="space-y-3">
        {channels.map((channel) => (
          <Disclosure
            key={channel.id}
            open={openIds.has(channel.id)}
            onOpenChange={(open) => setChannelOpen(channel.id, open)}
            title={
              <span className="flex min-w-0 flex-1 items-center gap-2">
                <Badge variant="outline">{t(CHANNEL_TYPE_LABEL[channel.type])}</Badge>
                <span className="min-w-0 truncate font-normal text-muted">
                  {channelTarget(channel)}
                </span>
                <span
                  className={cn(
                    'ml-auto shrink-0 text-caption font-normal',
                    channel.enabled ? 'text-approve' : 'text-muted',
                  )}
                >
                  {channel.enabled
                    ? t('settings.channels.enabled')
                    : t('settings.channels.disabled')}
                </span>
              </span>
            }
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-sm text-text">
                  <input
                    type="checkbox"
                    checked={channel.enabled}
                    onChange={(e) => patchChannel(channel.id, { enabled: e.target.checked })}
                    className="rounded border-border"
                  />
                  {t('settings.channels.enabled')}
                </label>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setChannels((prev) => prev.filter((c) => c.id !== channel.id))}
                >
                  {t('settings.channels.remove')}
                </Button>
              </div>

              <ChannelFields
                channel={channel}
                t={t}
                hadSecret={hadSecret}
                cleared={cleared}
                onToggleClear={(field, clear) => toggleClear(channel.id, field, clear)}
                onPatch={(patch) => patchChannel(channel.id, patch)}
              />

              <div className="space-y-1.5">
                <span className="text-sm text-muted">{t('settings.channels.events')}</span>
                <div className="flex flex-wrap gap-4">
                  {(
                    (personal
                      ? ['request_resolved', 'album_ready']
                      : [
                          'batch_complete',
                          'digest',
                          'approval_failed',
                          'request_created',
                          'album_ready',
                        ]) as NotificationEvent[]
                  ).map((event) => (
                    <label key={event} className="flex items-center gap-2 text-sm text-text">
                      <input
                        type="checkbox"
                        checked={channel.events.includes(event)}
                        onChange={() => toggleEvent(channel.id, event)}
                        className="rounded border-border"
                      />
                      {t(EVENT_LABEL[event])}
                    </label>
                  ))}
                </div>
              </div>

              {!personal && (
                <Disclosure
                  title={
                    <span>
                      {t('settings.advancedSettings')}
                      <span className="sr-only"> ({t(CHANNEL_TYPE_LABEL[channel.type])})</span>
                    </span>
                  }
                >
                  <div className="space-y-3">
                    {channel.type === 'ntfy' && (
                      <Field
                        label={t('settings.channels.ntfyPriority')}
                        id={`ch-${channel.id}-priority`}
                      >
                        <Select
                          id={`ch-${channel.id}-priority`}
                          value={channel.priority != null ? String(channel.priority) : ''}
                          onChange={(e) =>
                            patchChannel(channel.id, {
                              priority: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        >
                          <option value="">{t('settings.channels.ntfyPriorityDefault')}</option>
                          {[1, 2, 3, 4, 5].map((p) => (
                            <option key={p} value={p}>
                              {p}
                            </option>
                          ))}
                        </Select>
                      </Field>
                    )}
                    <label className="flex items-center gap-2 text-sm text-text">
                      <input
                        type="checkbox"
                        checked={channel.allowPrivateTarget ?? false}
                        onChange={(e) =>
                          patchChannel(channel.id, { allowPrivateTarget: e.target.checked })
                        }
                        className="rounded border-border"
                      />
                      {t('settings.channels.allowPrivate')}
                    </label>
                  </div>
                </Disclosure>
              )}
              {!personal && channel.allowPrivateTarget && (
                <p className="text-xs text-warning">{t('settings.channels.allowPrivateWarning')}</p>
              )}

              {!personal && (
                <div className="flex justify-end">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleTest(channel)}
                    disabled={testingId === channel.id}
                  >
                    {testingId === channel.id ? t('settings.sending') : t('settings.channels.test')}
                  </Button>
                </div>
              )}
            </div>
          </Disclosure>
        ))}
      </div>

      <div className="space-y-3">
        <Button
          size="sm"
          variant="outline"
          aria-expanded={addOpen}
          onClick={() => setAddOpen((v) => !v)}
        >
          {t('settings.channels.add')}
        </Button>
        {addOpen && (
          <div className="flex flex-wrap items-end gap-2">
            <Field label={t('settings.channels.type')} id="add-channel-type">
              <Select
                id="add-channel-type"
                value={addType}
                onChange={(e) => setAddType(e.target.value as ChannelType)}
                className="w-auto"
              >
                {CHANNEL_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {t(CHANNEL_TYPE_LABEL[type])}
                  </option>
                ))}
              </Select>
            </Field>
            <Button size="sm" variant="outline" onClick={addChannel}>
              {t('settings.channels.addConfirm')}
            </Button>
          </div>
        )}
      </div>

      <div className="flex justify-end pt-1">
        <Button size="sm" onClick={handleSave} disabled={saving}>
          {saving ? t('settings.saving') : t('settings.save')}
        </Button>
      </div>
    </ServiceCard>
  )
}

export function PersonalNotificationChannels() {
  const { t } = useI18n()
  const query = useQuery({
    queryKey: ['personal-notification-channels'],
    queryFn: getPersonalNotificationChannels,
  })
  if (query.isLoading)
    return (
      <p role="status" className="text-sm text-muted">
        {t('common.loading')}
      </p>
    )
  if (query.error)
    return (
      <p role="alert" className="text-sm text-reject">
        {query.error.message}
      </p>
    )
  if (!query.data) return null
  return (
    <NotificationChannelsCard
      key={query.dataUpdatedAt}
      personal
      isAdmin={false}
      settings={{ preferences: { channels: query.data.channels } }}
      onSaved={() => {
        void query.refetch()
      }}
    />
  )
}
