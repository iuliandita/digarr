import { useMutation } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import type { MessageKey } from '@/core/i18n/messages/types'
import { StatusIcon } from '../../components/status-icon'
import { Button } from '../../components/ui/button'
import { checkSetup, type SetupCheck } from '../../lib/api'
import { useI18n } from '../../lib/i18n'

const GROUPS = [
  { id: 'access', label: 'checkSetup.access' },
  { id: 'services', label: 'checkSetup.services' },
  { id: 'folders', label: 'checkSetup.folders' },
] as const

function fill(template: string, params: string[]): string {
  return template.replace(/\{(\d+)\}/g, (_, index) => params[Number(index)] ?? '')
}

function CheckRow({ check }: { check: SetupCheck }) {
  const { t } = useI18n()
  const isTarget = check.id.startsWith('target-')
  return (
    <li className="flex items-start gap-3 px-4 py-3 text-sm">
      <span className="mt-0.5">
        <StatusIcon status={check.status === 'warning' ? 'degraded' : check.status} />
      </span>
      <div className="min-w-0 space-y-1 break-words">
        {check.name && (
          <p className="font-medium text-text">
            {check.name}
            {isTarget && (
              <span className="ml-2 text-xs font-normal text-muted">
                {t('systemHealth.kind.target')}
              </span>
            )}
          </p>
        )}
        <p className={check.status === 'ok' ? 'text-muted' : 'text-text'}>
          {fill(t(check.messageKey as MessageKey), check.params)}
        </p>
        {check.detail && <p className="text-xs text-muted">{check.detail}</p>}
        {check.status !== 'ok' && check.group === 'services' && (
          <Link
            to={`/settings?tab=${isTarget ? 'targets' : 'connections'}`}
            className="text-xs text-accent-text underline"
          >
            {t(isTarget ? 'checkSetup.openTargets' : 'checkSetup.openConnections')}
          </Link>
        )}
      </div>
    </li>
  )
}

export function CheckSetupTab() {
  const { t } = useI18n()
  const { mutate, data, error, isPending } = useMutation({
    mutationFn: () => checkSetup(window.location.origin),
  })
  const problems = data?.checks.filter((check) => check.status !== 'ok').length ?? 0

  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-3">
        <h2 className="text-lead font-semibold text-text">{t('checkSetup.title')}</h2>
        <p className="text-sm text-muted">{t('checkSetup.hint')}</p>
        <Button onClick={() => mutate()} disabled={isPending}>
          {t(isPending ? 'checkSetup.running' : 'checkSetup.run')}
        </Button>
        <p role="status" className="text-sm font-medium text-text">
          {!isPending &&
            data &&
            (problems === 0
              ? t('checkSetup.allGood')
              : fill(t('checkSetup.problems'), [String(problems)]))}
        </p>
        {error && (
          <p role="alert" className="text-sm text-reject">
            {error.message}
          </p>
        )}
      </div>
      {data &&
        GROUPS.map(({ id, label }) => {
          const checks = data.checks.filter((check) => check.group === id)
          if (checks.length === 0) return null
          return (
            <section key={id} aria-label={t(label)} className="space-y-2">
              <h3 className="text-sm font-medium text-text">{t(label)}</h3>
              <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
                {checks.map((check) => (
                  <CheckRow key={check.id} check={check} />
                ))}
              </ul>
            </section>
          )
        })}
    </div>
  )
}
