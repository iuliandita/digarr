import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { Field } from '../components/field'
import { LanguageSwitcher } from '../components/language-switcher'
import { Logo } from '../components/logo'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { Select } from '../components/ui/select'
import { ApiError, completeSetup, detectSetupApps, testService } from '../lib/api'
import { useI18n } from '../lib/i18n'
import {
  type AppId,
  type AppValues,
  appConfig,
  SETUP_APPS,
  StepApp,
  StepApps,
  TestAndContinue,
} from './setup-apps'

type AiForm = { provider: string; model: string; apiKey: string; baseUrl: string }

function StepIndicator({ current, total }: { current: number; total: number }) {
  const { t } = useI18n()
  // Up to nine steps have to fit on a phone.
  const connectorWidth = total < 6 ? 'w-12' : 'w-1 sm:w-3'
  return (
    <div className="flex items-center justify-center gap-0 mb-8">
      {Array.from({ length: total }, (_, i) => {
        const step = i + 1
        const done = step < current
        const active = step === current

        return (
          <div key={step} className="flex items-center">
            <div
              aria-current={active ? 'step' : undefined}
              className={[
                'flex h-8 w-8 items-center justify-center rounded-full text-sm font-semibold border',
                active
                  ? 'bg-accent text-accent-fg border-accent'
                  : done
                    ? 'bg-approve text-bg border-approve'
                    : 'bg-surface text-muted border-border',
              ].join(' ')}
            >
              <span className="sr-only">
                {t('setup.stepOf').replace('{0}', String(step)).replace('{1}', String(total))}
              </span>
              {done ? (
                <svg
                  className="h-4 w-4"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2.5}
                  aria-label={t('setup.stepComplete')}
                  role="img"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                </svg>
              ) : (
                <span aria-hidden="true">{step}</span>
              )}
            </div>
            {i < total - 1 && (
              <div className={`h-px ${connectorWidth} ${done ? 'bg-approve' : 'bg-border'}`} />
            )}
          </div>
        )
      })}
    </div>
  )
}

function StepAi({
  form,
  onFormChange,
  onContinue,
  onSkip,
}: {
  form: AiForm
  onFormChange: (v: AiForm) => void
  onContinue: () => void
  onSkip: () => void
}) {
  const { t } = useI18n()
  const needsApiKey = form.provider !== 'ollama' && form.provider !== 'openai-compatible'
  const apiKeyOptional = form.provider === 'openai-compatible'
  const needsBaseUrl = form.provider === 'ollama' || form.provider === 'openai-compatible'

  const modelSuggestions: Record<string, Array<{ value: string; label: string }>> = {
    anthropic: [
      { value: 'claude-haiku-4-5-20251001', label: t('setup.modelSuggestionAnthropicHaiku') },
      { value: 'claude-sonnet-4-6', label: t('setup.modelSuggestionAnthropicSonnet') },
      { value: 'claude-opus-4-6', label: t('setup.modelSuggestionAnthropicOpus') },
    ],
    openai: [
      { value: 'gpt-5.4-nano', label: t('setup.modelSuggestionOpenAiNano') },
      { value: 'gpt-5.4-mini', label: t('setup.modelSuggestionOpenAiMini') },
      { value: 'gpt-5.4', label: t('setup.modelSuggestionOpenAi') },
    ],
    gemini: [
      { value: 'gemini-3-flash-preview', label: t('setup.modelSuggestionGeminiFlashPreview') },
      { value: 'gemini-2.5-flash', label: t('setup.modelSuggestionGeminiFlash') },
      { value: 'gemini-2.5-pro', label: t('setup.modelSuggestionGeminiPro') },
    ],
    ollama: [
      { value: 'llama4', label: 'Llama 4' },
      { value: 'qwen3', label: 'Qwen 3' },
      { value: 'deepseek-r1', label: 'DeepSeek R1' },
    ],
  }

  const apiKeyLinks: Record<string, { url: string; label: string }> = {
    anthropic: { url: 'https://console.anthropic.com/settings/keys', label: 'Get API key' },
    openai: { url: 'https://platform.openai.com/api-keys', label: 'Get API key' },
    gemini: { url: 'https://aistudio.google.com/app/apikey', label: 'Get API key' },
  }

  const link = apiKeyLinks[form.provider]
  const suggestions = modelSuggestions[form.provider] ?? []

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-semibold text-text">{t('setup.aiProvider')}</h2>
        <p className="text-sm text-muted mt-1">{t('setup.aiDescription')}</p>
      </div>
      <Field label={t('setup.provider')} id="ai-provider">
        <Select
          id="ai-provider"
          value={form.provider}
          onChange={(e) => onFormChange({ ...form, provider: e.target.value, model: '' })}
        >
          <option value="anthropic">{t('setup.providerAnthropic')}</option>
          <option value="openai">{t('setup.providerOpenAi')}</option>
          <option value="gemini">{t('setup.providerGemini')}</option>
          <option value="ollama">{t('setup.providerOllama')}</option>
          <option value="openai-compatible">{t('setup.providerOpenAiCompatible')}</option>
        </Select>
      </Field>
      <Field label={t('setup.model')} id="ai-model">
        <Input
          id="ai-model"
          list="ai-model-suggestions"
          placeholder={
            suggestions[0]
              ? t('setup.modelExample').replace('{0}', suggestions[0].value)
              : t('setup.modelPlaceholder')
          }
          value={form.model}
          onChange={(e) => onFormChange({ ...form, model: e.target.value })}
        />
        {suggestions.length > 0 && (
          <datalist id="ai-model-suggestions">
            {suggestions.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </datalist>
        )}
      </Field>
      {(needsApiKey || apiKeyOptional) && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label htmlFor="ai-apikey" className="text-sm text-muted">
              {apiKeyOptional
                ? `${t('setup.apiKey')} (${t('common.optional')})`
                : t('setup.apiKey')}
            </label>
            {link && (
              <a
                href={link.url}
                target="_blank"
                rel="noreferrer"
                className="text-xs text-accent-text underline"
              >
                {t('setup.getApiKey')}
              </a>
            )}
          </div>
          <Input
            id="ai-apikey"
            type="password"
            placeholder={form.provider === 'anthropic' ? 'sk-ant-...' : 'sk-...'}
            value={form.apiKey}
            onChange={(e) => onFormChange({ ...form, apiKey: e.target.value })}
          />
        </div>
      )}
      {form.provider === 'openai-compatible' && (
        <p className="text-xs text-muted">{t('setup.openAiCompatibleHint')}</p>
      )}
      {needsBaseUrl && (
        <Field label={t('setup.baseUrl')} id="ai-baseurl">
          <Input
            id="ai-baseurl"
            type="url"
            placeholder={
              form.provider === 'openai-compatible'
                ? 'http://localhost:8080'
                : 'http://localhost:11434'
            }
            value={form.baseUrl}
            onChange={(e) => onFormChange({ ...form, baseUrl: e.target.value })}
          />
        </Field>
      )}
      <TestAndContinue
        name={providerLabel(form.provider, t)}
        values={form}
        missing={[
          ...(form.model ? [] : [t('setup.model')]),
          ...(needsApiKey && !form.apiKey ? [t('setup.apiKey')] : []),
          ...(needsBaseUrl && !form.baseUrl ? [t('setup.baseUrl')] : []),
        ]}
        onTest={() =>
          testService('ai', {
            provider: form.provider,
            model: form.model,
            ...(needsApiKey || apiKeyOptional ? { apiKey: form.apiKey } : {}),
            ...(needsBaseUrl ? { baseUrl: form.baseUrl } : {}),
          })
        }
        onContinue={onContinue}
      />
      <Button variant="ghost" onClick={onSkip} className="w-full">
        {t('setup.skipAi')}
      </Button>
      <p className="text-xs text-muted">{t('setup.aiSkipHint')}</p>
    </div>
  )
}

const PROVIDER_LABEL_KEYS = {
  anthropic: 'setup.providerAnthropic',
  openai: 'setup.providerOpenAi',
  gemini: 'setup.providerGemini',
  ollama: 'setup.providerOllama',
  'openai-compatible': 'setup.providerOpenAiCompatible',
} as const

function providerLabel(provider: string, t: ReturnType<typeof useI18n>['t']): string {
  const key = PROVIDER_LABEL_KEYS[provider as keyof typeof PROVIDER_LABEL_KEYS]
  return key ? t(key) : provider
}

function StepDone({
  apps,
  appValues,
  ai,
  aiSkipped,
  onStart,
  starting,
}: {
  apps: AppId[]
  appValues: Partial<Record<AppId, AppValues>>
  ai: AiForm
  aiSkipped: boolean
  onStart: () => void
  starting: boolean
}) {
  const { t } = useI18n()
  const rows = SETUP_APPS.filter((app) => apps.includes(app.id)).map((app) => ({
    label: app.name,
    value: appValues[app.id]?.url ?? '',
  }))
  if (rows.length === 0) rows.push({ label: t('setup.mode'), value: t('setup.discoveryOnly') })
  rows.push({
    label: t('setup.aiProvider'),
    value: aiSkipped
      ? t('setup.aiNotConfigured')
      : `${providerLabel(ai.provider, t)}${ai.model ? ` / ${ai.model}` : ''}`,
  })

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-text">{t('setup.readyTitle')}</h2>
        <p className="text-sm text-muted mt-1">{t('setup.readyDescription')}</p>
        <p className="text-xs text-muted mt-2">{t('setup.personalSourcesAfterSetup')}</p>
      </div>
      <div className="rounded-lg border border-border bg-surface divide-y divide-border">
        {rows.map((row) => (
          <div key={row.label} className="flex items-center justify-between gap-4 px-4 py-3">
            <span className="text-sm text-muted">{row.label}</span>
            <span className="min-w-0 break-all text-right text-sm text-text font-medium">
              {row.value}
            </span>
          </div>
        ))}
      </div>
      <Button onClick={onStart} disabled={starting} className="w-full" size="lg">
        {starting ? t('setup.starting') : t('setup.startDigging')}
      </Button>
    </div>
  )
}

export function SetupWizard({ onComplete }: { onComplete: () => void }) {
  const { locale, setLocale, t } = useI18n()
  const [step, setStep] = useState(1)
  const [selected, setSelected] = useState<AppId[]>([])
  const [appValues, setAppValues] = useState<Partial<Record<AppId, AppValues>>>({})
  const [skipTlsVerify, setSkipTlsVerify] = useState(false)
  const [ai, setAi] = useState<AiForm>({
    provider: 'anthropic',
    model: '',
    apiKey: '',
    baseUrl: '',
  })
  const [starting, setStarting] = useState(false)
  const [aiSkipped, setAiSkipped] = useState(false)
  // Only prefills addresses, so a failed lookup needs no message.
  const { data: detection } = useQuery({
    queryKey: ['setup-detect'],
    queryFn: detectSetupApps,
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
  })
  const detected: Partial<Record<AppId, string>> = Object.fromEntries(
    (detection?.apps ?? []).map((app) => [app.id, app.url]),
  )

  // Steps follow the order of the list, not the order of the clicks.
  const apps = SETUP_APPS.map((app) => app.id).filter((id) => selected.includes(id))
  const aiStep = apps.length + 2
  const doneStep = aiStep + 1
  const currentApp = apps[step - 2]

  function startApps() {
    setAppValues((previous) => {
      const next = { ...previous }
      for (const id of apps) {
        next[id] = { ...previous[id], url: previous[id]?.url || detected[id] || '' }
      }
      return next
    })
    setStep(2)
  }

  async function handleStart() {
    setStarting(true)
    const config: Record<string, unknown> = aiSkipped
      ? {}
      : {
          aiProvider: ai.provider,
          aiModel: ai.model,
          aiApiKey: ai.apiKey || null,
          aiBaseUrl: ai.baseUrl || null,
        }
    for (const id of apps) Object.assign(config, appConfig(id, appValues[id] ?? {}))
    if (!apps.includes('lidarr')) delete config.slskdLidarrDownloadPath
    if (apps.some((id) => id !== 'plex')) config.skipTlsVerify = skipTlsVerify
    try {
      await completeSetup(config)
      onComplete()
    } catch (err) {
      // Surface the backend's reason (missing field, validation, conflict)
      // instead of an opaque generic toast. ApiError.message already carries
      // the translated/server message; the missing-fields list adds detail.
      if (err instanceof ApiError) {
        const fields = (err.data as { fields?: string[] } | null)?.fields
        const detail = (err.data as { detail?: string } | null)?.detail
        const reason = fields?.length ? fields.join(', ') : detail
        toast.error(reason && reason !== err.message ? `${err.message}: ${reason}` : err.message)
      } else {
        toast.error(t('setup.failed'))
      }
      setStarting(false)
    }
  }

  return (
    <div className="min-h-screen bg-bg flex items-center justify-center p-6">
      <div className="w-full max-w-md">
        <h1 className="sr-only">{t('setup.title')}</h1>
        <div className="mb-8 text-center">
          <Logo size="lg" />
          <p className="text-muted text-sm mt-1">{t('setup.initialSetup')}</p>
        </div>

        <StepIndicator current={step} total={doneStep} />

        <div className="rounded-lg border border-border bg-surface p-6">
          {step === 1 && (
            <StepApps
              selected={selected}
              detected={detected}
              onToggle={(id) =>
                setSelected((ids) =>
                  ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id],
                )
              }
              onContinue={startApps}
              onDiscoverOnly={() => {
                setSelected([])
                setStep(2)
              }}
            />
          )}
          {step > 1 && currentApp && (
            <StepApp
              key={currentApp}
              id={currentApp}
              values={appValues[currentApp] ?? {}}
              lidarr={apps.includes('lidarr') ? appValues.lidarr : undefined}
              skipTlsVerify={skipTlsVerify}
              onChange={(values) =>
                setAppValues((previous) => ({ ...previous, [currentApp]: values }))
              }
              onSkipTlsVerifyChange={setSkipTlsVerify}
              onContinue={() => setStep((s) => s + 1)}
            />
          )}
          {step === aiStep && (
            <StepAi
              form={ai}
              onFormChange={setAi}
              onContinue={() => {
                setAiSkipped(false)
                setStep(doneStep)
              }}
              onSkip={() => {
                setAiSkipped(true)
                setStep(doneStep)
              }}
            />
          )}
          {step === doneStep && (
            <StepDone
              apps={apps}
              appValues={appValues}
              ai={ai}
              aiSkipped={aiSkipped}
              onStart={handleStart}
              starting={starting}
            />
          )}
        </div>

        {step > 1 && !starting && (
          <button
            type="button"
            onClick={() => setStep((s) => s - 1)}
            className="mt-4 text-sm text-muted hover:text-text"
          >
            &larr; {t('setup.back')}
          </button>
        )}

        <div className="mt-4 flex justify-center">
          <LanguageSwitcher value={locale} onChange={setLocale} placement="top" />
        </div>
      </div>
    </div>
  )
}
