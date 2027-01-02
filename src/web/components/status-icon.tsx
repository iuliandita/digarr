import { useI18n } from '../lib/i18n'

type HealthLevel = 'ok' | 'degraded' | 'error'

export function healthLevel(status: string): HealthLevel {
  return status === 'ok' ? 'ok' : status === 'degraded' ? 'degraded' : 'error'
}

export const STATUS_LABEL_KEY = {
  ok: 'systemHealth.statusOk',
  degraded: 'systemHealth.statusDegraded',
  error: 'systemHealth.statusError',
} as const

export function StatusIcon({ status }: { status: string }) {
  const { t } = useI18n()
  const level = healthLevel(status)
  const color =
    level === 'ok' ? 'text-approve' : level === 'degraded' ? 'text-warning' : 'text-reject'
  const shape =
    level === 'ok' ? (
      <path d="M3.5 8.5l3 3 6-6.5" />
    ) : level === 'degraded' ? (
      <path d="M8 2.5l6 10.5H2z M8 7v2.5 M8 11.2v.1" />
    ) : (
      <path d="M4 4l8 8 M12 4l-8 8" />
    )
  return (
    <>
      <svg
        viewBox="0 0 16 16"
        className={`h-3.5 w-3.5 shrink-0 ${color}`}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        data-status={level}
      >
        {shape}
      </svg>
      <span className="sr-only">{t(STATUS_LABEL_KEY[level])}</span>
    </>
  )
}
