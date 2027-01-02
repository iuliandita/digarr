import { Compass, Download } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import type { MessageKey } from '@/core/i18n/messages/types'
import { Field } from '../components/field'
import { Button } from '../components/ui/button'
import { Disclosure } from '../components/ui/disclosure'
import { Input } from '../components/ui/input'
import { Select } from '../components/ui/select'
import { ApiError, testService } from '../lib/api'
import { useI18n } from '../lib/i18n'

export type AppId = 'lidarr' | 'plex' | 'jellyfin' | 'emby' | 'subsonic' | 'slskd'
export type AppValues = Record<string, string>
type ProbeResult = Awaited<ReturnType<typeof testService>>

type AppField = {
  key: string
  label: MessageKey
  secret?: boolean
  optional?: boolean
  placeholder?: string
  help?: MessageKey
}

type AppDefinition = {
  id: AppId
  name: string
  icon?: string
  description: MessageKey
  url: string
  fields: AppField[]
  /** Menu path in the app itself, so it stays in English. */
  keyPath?: string
}

const API_KEY: AppField = { key: 'apiKey', label: 'setup.apiKey', secret: true }

export const SETUP_APPS: readonly AppDefinition[] = [
  {
    id: 'lidarr',
    name: 'Lidarr',
    icon: '/icons/lidarr.png',
    description: 'setup.lidarrModeDescription',
    url: 'http://lidarr:8686',
    fields: [API_KEY],
    keyPath: 'Settings > General',
  },
  {
    id: 'plex',
    name: 'Plex',
    icon: '/icons/plex.svg',
    description: 'settings.plexDescription',
    url: 'http://plex:32400',
    fields: [{ key: 'token', label: 'settings.plexToken', secret: true }],
  },
  {
    id: 'jellyfin',
    name: 'Jellyfin',
    icon: '/icons/jellyfin.svg',
    description: 'settings.jellyfinDescription',
    url: 'http://jellyfin:8096',
    fields: [
      API_KEY,
      { key: 'userId', label: 'settings.fieldUserId', help: 'settings.jellyfinUserIdHelp' },
    ],
    keyPath: 'Dashboard > API Keys',
  },
  {
    id: 'emby',
    name: 'Emby',
    icon: '/icons/emby.svg',
    description: 'settings.embyDescription',
    url: 'http://emby:8096',
    fields: [
      API_KEY,
      { key: 'userId', label: 'settings.fieldUserId', help: 'settings.embyUserIdHelp' },
    ],
    keyPath: 'Dashboard > API Keys',
  },
  {
    id: 'subsonic',
    name: 'Navidrome / Subsonic',
    icon: '/icons/subsonic.svg',
    description: 'settings.subsonicDescription',
    url: 'http://navidrome:4533',
    fields: [
      { key: 'username', label: 'settings.fieldUsername' },
      { key: 'password', label: 'settings.fieldPassword', secret: true },
    ],
  },
  {
    id: 'slskd',
    name: 'slskd',
    description: 'setup.slskdDescription',
    url: 'http://slskd:5030',
    fields: [{ ...API_KEY, optional: true }],
    keyPath: 'slskd.yml > web > authentication > api_keys',
  },
]

const LIDARR_PATH_FIELD: AppField = {
  key: 'lidarrDownloadPath',
  label: 'settings.slskdLidarrDownloadPath',
  optional: true,
  placeholder: '/downloads',
  help: 'settings.slskdLidarrDownloadPathHint',
}

const PLEX_TOKEN_URL =
  'https://support.plex.tv/articles/204059436-finding-an-authentication-token-x-plex-token/'

/** Flat field names expected by POST /setup/complete. */
export function appConfig(id: AppId, values: AppValues): Record<string, unknown> {
  const config: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(values)) {
    if (!value) continue
    const field = `${id}${key[0]?.toUpperCase()}${key.slice(1)}`
    config[field] = key === 'accountId' ? Number(value) : value
  }
  return config
}

export function MissingFields({ labels }: { labels: string[] }) {
  const { t } = useI18n()
  if (labels.length === 0) return null
  return (
    <p className="text-xs text-muted" aria-live="polite">
      {t('setup.continueRequires').replace('{0}', labels.join(', '))}
    </p>
  )
}

function probeError(error: unknown, fallback: string): string {
  if (!(error instanceof ApiError)) return fallback
  const detail = (error.data as { detail?: unknown } | null)?.detail
  return typeof detail === 'string' && detail ? detail : error.message
}

/** Test button plus Continue. Changing any tested value asks for a new test. */
export function TestAndContinue({
  name,
  values,
  missing,
  onTest,
  onContinue,
  children,
}: {
  name: string
  values: Record<string, unknown>
  missing: string[]
  onTest: () => Promise<unknown>
  onContinue: () => void
  children?: ReactNode
}) {
  const { t } = useI18n()
  const [testing, setTesting] = useState(false)
  const [result, setResult] = useState<{ tested: string; error?: string } | null>(null)
  const fingerprint = JSON.stringify(values)
  const current = result?.tested === fingerprint ? result : null
  const passed = current !== null && current.error === undefined

  async function runTest() {
    setTesting(true)
    try {
      await onTest()
      setResult({ tested: fingerprint })
    } catch (error) {
      setResult({ tested: fingerprint, error: probeError(error, t('common.unknownError')) })
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="space-y-4">
      {passed && children}
      <div aria-live="polite">
        {passed && (
          <p className="text-sm text-approve">{t('setup.connected').replace('{0}', name)}</p>
        )}
        {current?.error !== undefined && (
          <p className="text-sm text-reject break-words">{current.error}</p>
        )}
      </div>
      {passed ? (
        <Button onClick={onContinue} className="w-full">
          {t('common.continue')}
        </Button>
      ) : (
        <>
          <Button onClick={runTest} disabled={testing || missing.length > 0} className="w-full">
            {testing ? t('settings.testing') : t('settings.testConnection')}
          </Button>
          <MissingFields labels={missing} />
          <Button
            variant="ghost"
            onClick={onContinue}
            disabled={testing || missing.length > 0}
            className="w-full"
          >
            {t('setup.continueWithoutTest')}
          </Button>
        </>
      )}
    </div>
  )
}

export function StepApps({
  selected,
  detected,
  onToggle,
  onContinue,
  onDiscoverOnly,
}: {
  selected: AppId[]
  detected: Partial<Record<AppId, string>>
  onToggle: (id: AppId) => void
  onContinue: () => void
  onDiscoverOnly: () => void
}) {
  const { t } = useI18n()
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-semibold text-text">{t('setup.appsTitle')}</h2>
        <p className="text-sm text-muted mt-1">{t('setup.appsDescription')}</p>
      </div>
      <div className="space-y-2">
        {SETUP_APPS.map((app) => {
          const checked = selected.includes(app.id)
          const url = detected[app.id]
          return (
            <label
              key={app.id}
              className={[
                'flex items-center gap-3 rounded-lg border p-3 cursor-pointer transition-colors',
                checked
                  ? 'border-accent bg-accent/10'
                  : 'border-border bg-surface hover:border-accent/50',
              ].join(' ')}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={() => onToggle(app.id)}
                aria-labelledby={`setup-app-${app.id}`}
                aria-describedby={`setup-app-${app.id}-description`}
                className="rounded border-border"
              />
              {app.icon ? (
                <img src={app.icon} alt="" className="w-8 h-8 shrink-0" />
              ) : (
                <Download size={24} className="w-8 shrink-0 text-accent-text" aria-hidden="true" />
              )}
              <span className="min-w-0">
                <span id={`setup-app-${app.id}`} className="text-sm font-medium text-text">
                  {app.name}
                </span>
                <span
                  id={`setup-app-${app.id}-description`}
                  className="block text-xs text-muted mt-0.5"
                >
                  {t(app.description)}
                  {url && (
                    <span className="block text-approve break-all">
                      {t('setup.appFound').replace('{0}', url)}
                    </span>
                  )}
                </span>
              </span>
            </label>
          )
        })}
      </div>
      <Button onClick={onContinue} disabled={selected.length === 0} className="w-full">
        {t('common.continue')}
      </Button>
      <div className="border-t border-border pt-4 space-y-2">
        <Button variant="outline" onClick={onDiscoverOnly} className="w-full">
          <Compass size={18} aria-hidden="true" />
          {t('setup.discoveryOnlyLabel')}
        </Button>
        <p className="text-xs text-muted">{t('setup.discoveryModeDescription')}</p>
      </div>
    </div>
  )
}

function PlexPickers({
  values,
  probe,
  onChange,
}: {
  values: AppValues
  probe: ProbeResult
  onChange: (values: AppValues) => void
}) {
  const { t } = useI18n()
  const accounts = probe.accounts ?? []
  return (
    <>
      <Field label={t('settings.plexLibrary')} id="plex-section">
        <Select
          id="plex-section"
          value={values.sectionId ?? ''}
          onChange={(e) => onChange({ ...values, sectionId: e.target.value })}
        >
          {(probe.sections ?? []).map((section) => (
            <option key={section.key} value={section.key}>
              {section.title}
            </option>
          ))}
        </Select>
      </Field>
      {accounts.length > 0 && (
        <Field label={t('settings.plexAccount')} id="plex-account">
          <Select
            id="plex-account"
            value={values.accountId ?? ''}
            onChange={(e) => onChange({ ...values, accountId: e.target.value })}
          >
            <option value="">{t('settings.plexAccountNone')}</option>
            {accounts.map((account) => (
              <option key={account.id} value={String(account.id)}>
                {account.name}
              </option>
            ))}
          </Select>
          <p className="text-xs text-muted mt-1">{t('setup.plexAccountHint')}</p>
        </Field>
      )}
    </>
  )
}

export function StepApp({
  id,
  values,
  lidarr,
  skipTlsVerify,
  onChange,
  onSkipTlsVerifyChange,
  onContinue,
}: {
  id: AppId
  values: AppValues
  /** Set when Lidarr is also being connected, so slskd can hand downloads to it. */
  lidarr?: AppValues
  skipTlsVerify: boolean
  onChange: (values: AppValues) => void
  onSkipTlsVerifyChange: (skip: boolean) => void
  onContinue: () => void
}) {
  const { t } = useI18n()
  const [probe, setProbe] = useState<ProbeResult | null>(null)
  const app = SETUP_APPS.find((candidate) => candidate.id === id)
  if (!app) throw new Error(`Unknown setup app: ${id}`)

  const isPlex = id === 'plex'
  const fields: AppField[] = [
    { key: 'url', label: 'settings.fieldUrl', placeholder: app.url },
    ...app.fields,
    ...(id === 'slskd' && lidarr ? [LIDARR_PATH_FIELD] : []),
  ]
  const connection = Object.fromEntries(fields.map(({ key }) => [key, values[key] ?? '']))
  const missing = fields
    .filter((field) => !field.optional && !connection[field.key]?.trim())
    .map((field) => t(field.label))

  function setField(key: string, value: string) {
    const next = { ...values, [key]: value }
    // Library and listener IDs belong to the server they were read from.
    if (isPlex) {
      delete next.sectionId
      delete next.accountId
    }
    onChange(next)
  }

  async function runTest() {
    const result = await testService(id, {
      ...connection,
      ...(isPlex ? { sectionId: values.sectionId ?? '' } : { skipTlsVerify }),
      ...(connection.lidarrDownloadPath
        ? { lidarrUrl: lidarr?.url, lidarrApiKey: lidarr?.apiKey }
        : {}),
    })
    setProbe(result)
    if (isPlex && result.sectionId) onChange({ ...values, sectionId: result.sectionId })
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-semibold text-text">
          {t('setup.connectApp').replace('{0}', app.name)}
        </h2>
        <p className="text-sm text-muted mt-1">{t(app.description)}</p>
      </div>
      {fields.map((field) => {
        const inputId = `${id}-${field.key.toLowerCase()}`
        const label = t(field.label)
        return (
          <Field
            key={field.key}
            id={inputId}
            label={field.optional ? `${label} (${t('common.optional')})` : label}
          >
            <Input
              id={inputId}
              type={field.key === 'url' ? 'url' : field.secret ? 'password' : 'text'}
              autoComplete="off"
              placeholder={field.placeholder}
              value={values[field.key] ?? ''}
              onChange={(e) => setField(field.key, e.target.value)}
            />
            {field.key === 'url' && (
              <p className="text-xs text-muted mt-1">{t('setup.addressHint')}</p>
            )}
            {field.key === 'apiKey' && app.keyPath && (
              <p className="text-xs text-muted mt-1">
                {t('setup.apiKeyWhere').replace('{0}', app.name).replace('{1}', app.keyPath)}
              </p>
            )}
            {field.key === 'token' && (
              <a
                href={PLEX_TOKEN_URL}
                target="_blank"
                rel="noreferrer"
                className="text-xs text-accent-text underline"
              >
                {t('setup.plexTokenHelp')}
              </a>
            )}
            {field.help && <p className="text-xs text-muted mt-1">{t(field.help)}</p>}
          </Field>
        )
      })}
      {!isPlex && (
        <Disclosure title={t('settings.advancedSettings')} defaultOpen={skipTlsVerify}>
          <label className="flex items-center gap-2 text-sm text-muted cursor-pointer">
            <input
              type="checkbox"
              checked={skipTlsVerify}
              onChange={(e) => onSkipTlsVerifyChange(e.target.checked)}
              className="rounded border-border"
            />
            {t('setup.skipTlsVerification')}
          </label>
          <p className="mt-2 text-xs text-warning">{t('setup.skipTlsVerificationHint')}</p>
        </Disclosure>
      )}
      <TestAndContinue
        name={app.name}
        values={{ ...connection, skipTlsVerify }}
        missing={missing}
        onTest={runTest}
        onContinue={onContinue}
      >
        {isPlex && probe && <PlexPickers values={values} probe={probe} onChange={onChange} />}
      </TestAndContinue>
    </div>
  )
}
