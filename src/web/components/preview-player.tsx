import { Music, SkipBack, SkipForward, Volume2, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { isAudioSource, type PreviewSource } from '@/web/hooks/use-preview'
import { type SpotifyPlaybackCommand, useSpotifyEmbed } from '@/web/hooks/use-spotify-embed'
import { useI18n } from '../lib/i18n'

const SOURCE_LABELS: Record<PreviewSource['type'], string> = {
  'apple-audio': 'Apple Music',
  'spotify-embed': 'Spotify',
  'deezer-audio': 'Deezer',
  'youtube-embed': 'YouTube',
}

type Props = {
  playing: boolean
  artistName: string | null
  source: PreviewSource | null
  loading: boolean
  onStop: () => void
  spotifyAllowed: boolean
  spotify: {
    command: SpotifyPlaybackCommand
    onPlaybackStarted: () => void
    onPlaybackPaused: () => void
    onPlaybackUnavailable: () => void
    onPlaybackEnded: () => void
  }
  volume: number
  onVolumeChange: (value: number) => void
  queue?: {
    index: number
    count: number
    onNext: () => void
    onPrevious: () => void
  }
}

/**
 * Global mini-player bar fixed to the bottom of the viewport, above the mobile bottom
 * nav. Only renders when a preview is active (loading or playing).
 */
export function PreviewPlayer({
  playing,
  artistName,
  source,
  loading,
  onStop,
  spotifyAllowed,
  spotify,
  volume,
  onVolumeChange,
  queue,
}: Props) {
  const { locale, t } = useI18n()
  const spotifyUrl = spotifyAllowed && source?.type === 'spotify-embed' ? source.url : null
  const queueActive = Boolean(queue)
  const reportedUnavailableUrlRef = useRef<string | null>(null)
  const {
    hostRef: spotifyHostRef,
    ready: spotifyReady,
    failed: spotifyControllerFailed,
  } = useSpotifyEmbed({
    url: spotifyUrl,
    keepAlive: spotifyAllowed && queueActive,
    command: spotify.command,
    onPlaybackStarted: spotify.onPlaybackStarted,
    onPlaybackPaused: spotify.onPlaybackPaused,
    onPlaybackEnded: spotify.onPlaybackEnded,
  })
  useEffect(() => {
    if (!spotifyControllerFailed) {
      reportedUnavailableUrlRef.current = null
    } else if (queueActive && spotifyUrl && reportedUnavailableUrlRef.current !== spotifyUrl) {
      reportedUnavailableUrlRef.current = spotifyUrl
      spotify.onPlaybackUnavailable()
    }
  }, [queueActive, spotifyControllerFailed, spotifyUrl, spotify.onPlaybackUnavailable])
  const visible = Boolean(source || loading || queue)
  const sectionRef = useRef<HTMLElement>(null)
  // Publishes the bar height so bars, toasts and page padding stack above it (see index.css).
  useEffect(() => {
    const el = sectionRef.current
    const root = document.documentElement
    if (!visible || !el) return
    const publish = () => root.style.setProperty('--player-offset', `${el.offsetHeight}px`)
    publish()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(publish)
    observer?.observe(el)
    return () => {
      observer?.disconnect()
      root.style.removeProperty('--player-offset')
    }
  }, [visible])
  if (!visible) return null

  const sourceLabel = source ? SOURCE_LABELS[source.type] : null
  const showYouTubeIframe = playing && source?.type === 'youtube-embed'
  const showSpotifyHost = Boolean(spotifyUrl || (spotifyAllowed && queueActive))
  const spotifyFallbackUrl =
    spotifyUrl && spotifyControllerFailed && !queueActive && source?.type === 'spotify-embed'
      ? source.embedUrl
      : null
  // Volume is only controllable for the HTML5 Deezer audio element; the
  // Spotify/YouTube embeds run in cross-origin iframes with their own controls.
  const showVolume = source != null && isAudioSource(source)
  const appleCredit = source?.appleCredit

  return (
    <section
      ref={sectionRef}
      className="fixed bottom-(--nav-offset) left-0 right-0 z-30 bg-surface border-t border-border shadow-lg"
      aria-label={t('preview.playerRegion')}
    >
      <div className="max-w-3xl mx-auto px-4 py-2">
        <div className="flex items-center gap-3">
          <Music size={16} className="text-muted shrink-0" aria-hidden="true" />

          <div className="flex-1 min-w-0" aria-live="polite">
            {loading && !artistName ? (
              <span className="text-sm text-muted">{t('preview.loadingPreview')}</span>
            ) : (
              <div className="flex items-center gap-2 min-w-0">
                {artistName && (
                  <span className="text-sm text-text font-medium truncate">{artistName}</span>
                )}
                {loading && (
                  <span className="text-xs text-muted shrink-0">{t('common.loading')}</span>
                )}
                {!loading && sourceLabel && (
                  <span className="text-xs text-muted uppercase shrink-0">{sourceLabel}</span>
                )}
              </div>
            )}
          </div>

          {queue && (
            <div className="shrink-0 flex items-center gap-1">
              <button
                type="button"
                onClick={queue.onPrevious}
                disabled={queue.index === 0}
                className="p-1.5 rounded text-muted hover:text-text hover:bg-bg/50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                aria-label={t('preview.queuePrevious')}
                title={t('preview.queuePrevious')}
              >
                <SkipBack size={14} aria-hidden="true" />
              </button>
              <span className="text-xs text-muted tabular-nums whitespace-nowrap">
                {t('preview.queuePosition')
                  .replace('{0}', String(queue.index + 1))
                  .replace('{1}', String(queue.count))}
              </span>
              <button
                type="button"
                onClick={queue.onNext}
                className="p-1.5 rounded text-muted hover:text-text hover:bg-bg/50 transition-colors"
                aria-label={t('preview.queueNext')}
                title={t('preview.queueNext')}
              >
                <SkipForward size={14} aria-hidden="true" />
              </button>
            </div>
          )}

          {showVolume && (
            <div className="shrink-0 flex items-center gap-1.5">
              <Volume2 size={14} className="text-muted" aria-hidden="true" />
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={volume}
                onChange={(e) => onVolumeChange(Number.parseFloat(e.target.value))}
                className="w-16 sm:w-24 accent-accent cursor-pointer"
                aria-label={t('preview.volume')}
              />
            </div>
          )}

          <button
            type="button"
            onClick={onStop}
            className="shrink-0 flex items-center gap-1 px-2 py-1 rounded text-sm text-muted hover:text-text hover:bg-bg/50 transition-colors"
            aria-label={t('preview.closePreview')}
          >
            <X size={14} aria-hidden="true" />
            <span className="hidden sm:inline">{t('common.close')}</span>
          </button>
        </div>

        {appleCredit && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <a
              className="text-caption text-muted underline hover:text-text"
              href={`https://music.apple.com/artist/${appleCredit.artistId}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('preview.appleCourtesy')}
            </a>
            <a
              href={`https://itunes.apple.com/us/song/id${appleCredit.trackId}?app=itunes`}
              target="_blank"
              rel="noopener noreferrer"
            >
              <img
                src={`/icons/itunes-store/${locale === 'uk' ? 'en' : locale}.svg`}
                alt={t('preview.itunesStoreBadge')}
                className="h-[30px] w-auto"
              />
            </a>
          </div>
        )}

        {showSpotifyHost && (
          <div
            className={`relative mt-2 rounded overflow-hidden ${spotifyUrl && !spotifyControllerFailed ? '' : 'hidden'}`}
          >
            {/* The bridge iframe paints the browser's default white until Spotify is ready. */}
            <div ref={spotifyHostRef} className={spotifyReady ? '' : 'invisible'} />
            {!spotifyReady && (
              <div className="absolute inset-0 flex items-center justify-center rounded bg-bg animate-pulse text-xs text-muted">
                {t('preview.loadingPreview')}
              </div>
            )}
          </div>
        )}

        {spotifyFallbackUrl && (
          <iframe
            src={spotifyFallbackUrl}
            height={80}
            width="100%"
            allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
            loading="lazy"
            title={artistName ?? sourceLabel ?? t('preview.loadingPreview')}
            className="mt-2 rounded"
          />
        )}

        {showYouTubeIframe && (
          <div className="mt-2">
            <iframe
              src={source.embedUrl}
              height={80}
              width="100%"
              allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
              loading="lazy"
              title={artistName ?? sourceLabel ?? t('preview.loadingPreview')}
              className="rounded"
            />
          </div>
        )}
      </div>
    </section>
  )
}
