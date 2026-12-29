import { useQuery } from '@tanstack/react-query'
import { ChevronDown } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { ApiError, importSpotifyPlaylists, listSpotifyPlaylists } from '../lib/api'
import { useI18n } from '../lib/i18n'

type SpotifyPlaylistPickerProps = {
  compact?: boolean
  onImported?: () => void
}

export function SpotifyPlaylistPicker({ compact = false, onImported }: SpotifyPlaylistPickerProps) {
  const { t } = useI18n()
  const listId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [importing, setImporting] = useState(false)
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['spotify-playlists'],
    queryFn: listSpotifyPlaylists,
    retry: false,
  })
  const playlists = data?.playlists ?? []
  const importableIds = playlists
    .filter((playlist) => playlist.canImport)
    .map((playlist) => playlist.id)
  const selectedImportable = selectedIds.filter((id) => importableIds.includes(id))
  const allSelected = importableIds.length > 0 && selectedImportable.length === importableIds.length
  const someSelected = selectedImportable.length > 0 && !allSelected

  useEffect(() => {
    if (!open) return
    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  function togglePlaylist(playlistId: string, checked: boolean) {
    setSelectedIds((current) => {
      if (checked) return current.includes(playlistId) ? current : [...current, playlistId]
      return current.filter((id) => id !== playlistId)
    })
  }

  function toggleSelectAll(checked: boolean) {
    setSelectedIds(checked ? importableIds : [])
  }

  async function importSelected() {
    if (selectedImportable.length === 0) return
    setImporting(true)
    try {
      const res = await importSpotifyPlaylists(
        playlists.filter((playlist) => selectedImportable.includes(playlist.id)),
      )
      const started = res.subscriptionIds.length
      setSelectedIds(res.failedPlaylistIds)
      if (started === 0) {
        toast.error(t('settings.spotifyPlaylistFailed'))
        return
      }
      if (res.failedPlaylistIds.length > 0) {
        toast.warning(
          t('settings.spotifyPlaylistsPartial')
            .replace('{0}', String(started))
            .replace('{1}', String(selectedImportable.length)),
        )
      } else {
        toast.success(
          res.created > 0 || started > 1
            ? t('settings.playlistImportStarted')
            : t('settings.playlistImportStartedAgain'),
        )
        setOpen(false)
      }
      onImported?.()
    } catch {
      toast.error(t('settings.spotifyPlaylistFailed'))
    } finally {
      setImporting(false)
    }
  }

  const triggerLabel =
    selectedImportable.length === 0
      ? t('settings.spotifyPlaylistSelect')
      : allSelected
        ? t('settings.spotifyPlaylistSelectAll')
        : t('settings.spotifyPlaylistsSelected').replace('{0}', String(selectedImportable.length))

  return (
    <div className="space-y-2">
      {isLoading ? (
        <p className="text-xs text-muted">{t('common.loading')}</p>
      ) : isError ? (
        <p className="text-xs text-muted">
          {error instanceof ApiError && error.status === 403
            ? t('settings.spotifyPlaylistsFailed')
            : t('settings.spotifyPlaylistsUnavailable')}
        </p>
      ) : playlists.length === 0 ? (
        <p className="text-xs text-muted">{t('settings.spotifyPlaylistsEmpty')}</p>
      ) : (
        <div className={`flex gap-1.5 ${compact ? '' : 'pt-1'}`}>
          <div ref={rootRef} className="relative min-w-0 flex-1">
            <button
              type="button"
              aria-expanded={open}
              aria-controls={listId}
              aria-haspopup="true"
              onClick={() => setOpen((value) => !value)}
              className="flex min-h-11 w-full items-center justify-between gap-2 rounded-md border border-border bg-bg px-2.5 py-1.5 text-left text-sm text-text focus:border-accent focus:outline-none sm:min-h-8"
            >
              <span className="truncate">{triggerLabel}</span>
              <ChevronDown size={14} className="shrink-0 text-muted" />
            </button>
            {open ? (
              <ul
                id={listId}
                className="absolute z-20 mt-1 max-h-56 w-full overflow-y-auto rounded-md border border-border bg-surface py-1 shadow-lg"
              >
                <li className="border-b border-border">
                  <label className="flex cursor-pointer items-center gap-2 px-2.5 py-1.5 text-sm text-text">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      disabled={importing}
                      ref={(node) => {
                        if (node) node.indeterminate = someSelected
                      }}
                      onChange={(event) => toggleSelectAll(event.target.checked)}
                      className="rounded border-border"
                    />
                    {t('settings.spotifyPlaylistSelectAll')}
                  </label>
                </li>
                {playlists.map((playlist) => {
                  const checked = selectedImportable.includes(playlist.id)
                  return (
                    <li key={playlist.id}>
                      <label
                        className={`flex items-center gap-2 px-2.5 py-1.5 text-sm ${
                          playlist.canImport
                            ? 'cursor-pointer text-text'
                            : 'cursor-not-allowed text-muted'
                        }`}
                        title={
                          playlist.canImport
                            ? playlist.name
                            : t('settings.spotifyPlaylistCannotImport')
                        }
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={!playlist.canImport || importing}
                          onChange={(event) => togglePlaylist(playlist.id, event.target.checked)}
                          className="rounded border-border"
                        />
                        <span className="min-w-0 flex-1 truncate">{playlist.name}</span>
                        {playlist.trackCount !== null ? (
                          <span className="shrink-0 text-xs text-muted">
                            {t('settings.spotifyPlaylistTracks').replace(
                              '{0}',
                              String(playlist.trackCount),
                            )}
                          </span>
                        ) : null}
                      </label>
                    </li>
                  )
                })}
              </ul>
            ) : null}
          </div>
          <button
            type="button"
            onClick={importSelected}
            disabled={selectedImportable.length === 0 || importing}
            className="min-h-11 shrink-0 rounded-md border border-border px-2.5 py-1.5 text-sm text-text transition-opacity hover:bg-bg focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2 disabled:opacity-50 sm:min-h-8"
          >
            {importing ? t('common.importing') : t('settings.importPlaylist')}
          </button>
        </div>
      )}
    </div>
  )
}
