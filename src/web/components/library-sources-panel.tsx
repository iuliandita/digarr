import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { getLibrarySources, triggerLibrarySync } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { Button } from './ui/button'

function statusColor(status: string | null): string {
  if (status === 'completed') return 'text-approve'
  if (status === 'failed') return 'text-reject'
  if (status === 'running') return 'text-warning'
  return 'text-muted'
}

export function LibrarySourcesPanel() {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  // Tracks which button fired the current sync so only its spinner animates.
  // `undefined` means no in-flight sync; `null` means "Sync all"; a string means a source id.
  const [pendingTarget, setPendingTarget] = useState<string | null | undefined>(undefined)

  function timeAgo(iso: string | null): string {
    if (!iso) return t('librarySources.neverSynced')
    const ms = Date.now() - new Date(iso).getTime()
    if (ms < 60_000) return t('librarySources.justNow')
    if (ms < 3600_000)
      return t('librarySources.minAgo').replace('{0}', String(Math.floor(ms / 60_000)))
    return t('librarySources.hoursAgo').replace('{0}', String(Math.floor(ms / 3600_000)))
  }

  // The server flips a source to 'running' a moment after the 202, so keep polling briefly
  // even when the first refetch still shows the old status.
  const pollUntil = useRef(0)

  const sourcesQuery = useQuery({
    queryKey: ['library', 'sources'],
    queryFn: getLibrarySources,
    refetchInterval: (query) =>
      query.state.data?.sources?.some((s) => s.lastSyncStatus === 'running') ||
      Date.now() < pollUntil.current
        ? 3000
        : false,
  })

  const syncMutation = useMutation({
    mutationFn: triggerLibrarySync,
    onSuccess: () => {
      pollUntil.current = Date.now() + 15_000
      toast.success(t('librarySources.syncStarted'))
      queryClient.invalidateQueries({ queryKey: ['library', 'sources'] })
    },
    onError: (err: Error) => {
      toast.error(`${t('librarySources.syncFailed')} ${err.message}`)
    },
    onSettled: () => {
      setPendingTarget(undefined)
    },
  })

  const isSyncing = syncMutation.isPending
  const allPending = isSyncing && pendingTarget === null
  const sourcePending = (sourceId: string) => isSyncing && pendingTarget === sourceId

  const sources = sourcesQuery.data?.sources ?? []
  const anyRunning = sources.some((s) => s.lastSyncStatus === 'running')
  const busy = isSyncing || anyRunning

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setPendingTarget(null)
            syncMutation.mutate(undefined)
          }}
          disabled={busy}
        >
          <RefreshCw
            size={14}
            className={allPending || anyRunning ? 'animate-spin' : undefined}
            aria-hidden="true"
          />
          {t('librarySources.syncAll')}
        </Button>
      </div>

      {anyRunning && sourcesQuery.data?.musicBrainzThrottled && (
        <p role="status" className="text-sm text-muted">
          {t('pipeline.musicBrainzBusy')}
        </p>
      )}
      {sources.length === 0 ? (
        <div className="bg-surface border border-border rounded-lg px-4 py-8 text-center text-muted text-sm">
          {t('librarySources.noSources')}
        </div>
      ) : (
        <div className="space-y-3">
          {sources.map((row) => {
            const counts = row.lastSyncCounts
            const unreconciled =
              counts != null
                ? (counts.unreconciledAmbiguous ?? 0) +
                  (counts.unreconciledNoCandidate ?? 0) +
                  (counts.unreconciledLookupFailed ?? 0)
                : null

            return (
              <div
                key={`${row.source}-${row.userId ?? 'global'}`}
                className="bg-surface border border-border rounded-lg p-4 space-y-2"
              >
                <div className="flex items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-3">
                      <span className="text-sm font-medium text-text">{row.source}</span>
                      <span className={`text-xs ${statusColor(row.lastSyncStatus)}`}>
                        {row.lastSyncStatus ?? t('librarySources.neverSynced')}
                      </span>
                    </div>
                    <div className="text-xs text-muted">
                      {t('librarySources.lastSynced')} {timeAgo(row.lastSyncCompletedAt)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPendingTarget(row.source)
                      syncMutation.mutate(row.source)
                    }}
                    disabled={busy}
                    className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-text border border-border rounded hover:opacity-90 disabled:opacity-50 transition-opacity shrink-0"
                  >
                    <RefreshCw
                      size={12}
                      className={
                        sourcePending(row.source) || row.lastSyncStatus === 'running'
                          ? 'animate-spin'
                          : undefined
                      }
                    />
                    {row.lastSyncStatus === 'running'
                      ? t('librarySources.syncing')
                      : t('librarySources.syncNow')}
                  </button>
                </div>

                {counts != null && (
                  <div className="space-y-2">
                    <div className="text-xs text-muted">
                      {t('librarySources.artistCount').replace('{0}', String(counts.total))}
                      {typeof counts.albumsSynced === 'number'
                        ? ` - ${t('librarySources.albumCount').replace('{0}', String(counts.albumsSynced))}`
                        : ''}
                      {' - '}
                      {t('librarySources.matchSummary')
                        .replace('{0}', String(counts.matchedMbid))
                        .replace('{1}', String(counts.matchedNameExact))
                        .replace('{2}', String(counts.matchedNameAnchored))
                        .replace('{3}', String(counts.matchedDisambiguated))
                        .replace('{4}', String(unreconciled))}
                    </div>

                    {typeof counts.mbApiCallsFailed === 'number' && counts.mbApiCallsFailed > 0 && (
                      <div
                        className="flex items-start gap-1.5 text-xs text-warning"
                        data-testid={`mb-warning-${row.source}`}
                      >
                        <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                        <span>
                          {t('librarySources.mbWarning').replace(
                            '{0}',
                            String(counts.mbApiCallsFailed),
                          )}
                        </span>
                      </div>
                    )}

                    {typeof counts.albumsSynced === 'number' && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-3 text-[11px] uppercase tracking-wide text-muted">
                          <span>{t('librarySources.albumsSynced')}</span>
                          <span className="font-medium text-text">{counts.albumsSynced}</span>
                        </div>
                        <div
                          data-testid={`albums-bar-${row.source}`}
                          className="h-1.5 overflow-hidden rounded-full bg-border/70"
                        >
                          <div className="h-full w-full rounded-full bg-accent" />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {row.lastSyncError && (
                  <div className="text-xs text-reject">{row.lastSyncError}</div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
