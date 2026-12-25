import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { importSpotifyPlaylist, listSpotifyPlaylists } from '../lib/api'
import { useI18n } from '../lib/i18n'

type SpotifyPlaylistPickerProps = {
  compact?: boolean
  onImported?: () => void
}

export function SpotifyPlaylistPicker({ compact = false, onImported }: SpotifyPlaylistPickerProps) {
  const { t } = useI18n()
  const [importingId, setImportingId] = useState<string | null>(null)
  const { data, isLoading, isError } = useQuery({
    queryKey: ['spotify-playlists'],
    queryFn: listSpotifyPlaylists,
    retry: false,
  })
  const playlists = data?.playlists ?? []

  async function importPlaylist(playlistId: string) {
    setImportingId(playlistId)
    try {
      const res = await importSpotifyPlaylist(playlistId)
      toast.success(
        res.created
          ? t('settings.playlistImportStarted')
          : t('settings.playlistImportStartedAgain'),
      )
      onImported?.()
    } catch {
      toast.error(t('settings.spotifyPlaylistFailed'))
    } finally {
      setImportingId(null)
    }
  }

  return (
    <div className="space-y-2">
      <p className={compact ? 'text-xs font-medium text-text' : 'text-sm font-medium text-text'}>
        {t('settings.spotifyPlaylists')}
      </p>
      {isLoading ? (
        <p className="text-xs text-muted">{t('common.loading')}</p>
      ) : isError ? (
        <p className="text-xs text-muted">{t('settings.spotifyPlaylistsFailed')}</p>
      ) : playlists.length === 0 ? (
        <p className="text-xs text-muted">{t('settings.spotifyPlaylistsEmpty')}</p>
      ) : (
        <ul
          className={`divide-y divide-border overflow-y-auto rounded-md border border-border ${
            compact ? 'max-h-40' : 'max-h-56'
          }`}
        >
          {playlists.map((playlist) => (
            <li key={playlist.id} className="flex items-center gap-2 px-2.5 py-1.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-text">{playlist.name}</p>
                <p className="text-xs text-muted">
                  {t('settings.spotifyPlaylistTracks').replace('{0}', String(playlist.trackCount))}
                  {playlist.canImport ? '' : ` - ${t('settings.spotifyPlaylistCannotImport')}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => importPlaylist(playlist.id)}
                disabled={!playlist.canImport || importingId !== null}
                title={
                  playlist.canImport
                    ? t('settings.importPlaylist')
                    : t('settings.spotifyPlaylistCannotImport')
                }
                className="min-h-11 shrink-0 rounded-md bg-accent px-2.5 py-1.5 text-xs text-accent-fg transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2 disabled:opacity-50 sm:min-h-8"
              >
                {importingId === playlist.id ? t('common.importing') : t('settings.importPlaylist')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
