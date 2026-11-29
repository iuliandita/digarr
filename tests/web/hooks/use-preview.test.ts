// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolvePreviewSource, usePreview } from '@/web/hooks/use-preview'
import { I18nProvider } from '@/web/lib/i18n'

vi.mock('sonner', async () => (await import('../helpers/sonner')).sonnerMock())

vi.mock('@/web/lib/locale-storage', async () =>
  (await import('../helpers/locale')).localeStorageMock(),
)

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network error')))
  vi.mocked(toast.error).mockClear()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('resolvePreviewSource', () => {
  it('returns null for null streamingUrls', async () => {
    const result = await resolvePreviewSource(null, 'Radiohead')
    expect(result).toBeNull()
  })

  it('returns null for empty streamingUrls', async () => {
    const result = await resolvePreviewSource({}, 'Radiohead')
    expect(result).toBeNull()
  })

  it('resolves Spotify embed URL with autoPlay', async () => {
    const result = await resolvePreviewSource(
      { spotify: 'https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb' },
      'Radiohead',
      { applePreviews: 'off' },
    )
    expect(result).not.toBeNull()
    expect(result?.type).toBe('spotify-embed')
    expect(result?.track).toBeUndefined()
    expect(result?.embedUrl).toContain('autoPlay=true')
  })

  it('resolves Spotify album embed URL with autoPlay', async () => {
    const result = await resolvePreviewSource(
      { spotify: 'https://open.spotify.com/album/6dVIqQ8qmQ5GBnJ9shOYGE' },
      'Radiohead',
      { applePreviews: 'off' },
    )
    expect(result).not.toBeNull()
    expect(result?.type).toBe('spotify-embed')
    expect(result?.embedUrl).toContain('autoPlay=true')
    expect(result?.embedUrl).toContain('/embed/album/')
  })

  it('skips Spotify when no confirmed preference is supplied', async () => {
    stubDeezerFetch()
    const result = await resolvePreviewSource(
      { spotify: 'https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb' },
      'Radiohead',
    )
    expect(result?.type).toBe('deezer-audio')
  })

  it('resolves YouTube embed URL with autoplay when Deezer fails', async () => {
    const result = await resolvePreviewSource(
      { youtube: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
      'Rick Astley',
    )
    expect(result).not.toBeNull()
    expect(result?.type).toBe('youtube-embed')
    expect(result?.track).toBeUndefined()
    expect(result?.embedUrl).toContain('autoplay=1')
  })

  it.each([
    ['Creep', { artistName: 'Radiohead', trackName: 'Creep' }],
    ['   ', undefined],
    [undefined, undefined],
    [123, undefined],
  ])('plays from the same-origin Deezer proxy with valid metadata (%j)', async (name, track) => {
    const previewUrl = 'https://cdns-preview-a.dzcdn.net/p.mp3'
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, json: async () => ({ track: { name, previewUrl } }) }),
    )
    expect(await resolvePreviewSource({ deezer: 'url' }, 'Radiohead')).toEqual({
      type: 'deezer-audio',
      url: previewUrl,
      embedUrl: `/api/v1/preview/audio?url=${encodeURIComponent(previewUrl)}`,
      ...(track ? { track } : {}),
    })
    expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/v1/preview/deezer?name=Radiohead', {
      cache: 'no-store',
      credentials: 'same-origin',
      headers: expect.any(Headers),
      signal: expect.any(AbortSignal),
    })
  })

  it('passes the ID from a Deezer artist link to the same-origin lookup', async () => {
    await resolvePreviewSource({ deezer: 'https://www.deezer.com/en/artist/1069' }, 'Portishead')
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      '/api/v1/preview/deezer?name=Portishead&id=1069',
      expect.objectContaining({ cache: 'no-store' }),
    )
  })

  describe('Apple previews', () => {
    const APPLE_PREVIEW = 'https://audio-ssl.itunes.apple.com/itunes-assets/a/b/preview.m4a'
    const song = (trackName?: string, previewUrl?: string) => ({
      trackId: 1,
      artistName: 'Radiohead',
      ...(trackName !== undefined ? { trackName } : {}),
      ...(previewUrl ? { previewUrl } : {}),
    })
    // Digarr's /api/v1/preview/apple answers; nothing else is reachable.
    const stubServer = (body: Record<string, unknown>) => {
      const fetchMock = vi.fn(async (url: string) => {
        if (!String(url).startsWith('/api/v1/preview/apple?')) throw new Error(`unexpected ${url}`)
        return { ok: true, status: 200, json: async () => ({ artistId: '657515', ...body }) }
      })
      vi.stubGlobal('fetch', fetchMock)
      return fetchMock
    }
    const requested = (fetchMock: ReturnType<typeof stubServer>) =>
      fetchMock.mock.calls.map(([url]) =>
        Object.fromEntries(new URL(String(url), 'http://digarr.test').searchParams),
      )
    const appleSource = (track?: { artistName: string; trackName: string }) => ({
      type: 'apple-audio',
      url: APPLE_PREVIEW,
      appleCredit: { artistId: '657515', trackId: 1 },
      embedUrl: `/api/v1/preview/audio?url=${encodeURIComponent(APPLE_PREVIEW)}`,
      ...(track ? { track } : {}),
    })

    it.each([
      'https://music.apple.com/gb/artist/radiohead/657515',
      'https://music.apple.com/us/artist/657515',
      'https://music.apple.com/artist/657515',
      'https://itunes.apple.com/us/artist/id657515',
    ])('asks the server by the artist ID in %s instead of using Spotify', async (appleMusic) => {
      const fetchMock = stubServer({ songs: [song('Creep', APPLE_PREVIEW)] })
      expect(
        await resolvePreviewSource(
          { appleMusic, spotify: 'https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb' },
          'Radiohead',
          { applePreviews: 'on' },
        ),
      ).toEqual(appleSource({ artistName: 'Radiohead', trackName: 'Creep' }))
      expect(requested(fetchMock)).toEqual([{ name: 'Radiohead', id: '657515' }])
    })

    it.each([
      [undefined],
      ['https://music.apple.com/search?term=Radiohead'],
      ['https://example.com/us/artist/657515'],
      ['http://music.apple.com/us/artist/657515'],
    ])('asks the server by name alone when the link is %j', async (link) => {
      const fetchMock = stubServer({ songs: [song('   ', APPLE_PREVIEW)] })
      expect(
        await resolvePreviewSource(link ? { appleMusic: link } : null, ' Radiohead ', {
          applePreviews: 'on',
        }),
      ).toEqual(appleSource())
      expect(requested(fetchMock)).toEqual([{ name: 'Radiohead' }])
    })

    it.each([
      ['the server finds no match', { songs: null, reason: 'no-match' }],
      ['the lookup failed', { songs: null, reason: 'lookup-failed' }],
      ['the song has no clip', { songs: [song('Creep')] }],
      ['the clip is on an unexpected host', { songs: [song('Creep', 'https://evil.example/a')] }],
      ['the answer is malformed', { nope: true }],
    ])('never falls back to Spotify when %s', async (_case, body) => {
      stubServer(body)
      expect(
        await resolvePreviewSource(
          { spotify: 'https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb' },
          'Radiohead',
          { applePreviews: 'on' },
        ),
      ).toBeNull()
    })

    it('treats a failed request as a failed lookup', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => ({
          ok: false,
          status: 429,
          json: async () => ({}),
          headers: new Headers(),
        })),
      )
      expect(
        await resolvePreviewSource({ appleMusic: 'https://music.apple.com/us/artist/1' }, 'X', {
          applePreviews: 'on',
        }),
      ).toBeNull()
    })

    it('still falls back to YouTube', async () => {
      stubServer({ songs: null, reason: 'no-match' })
      const result = await resolvePreviewSource(
        {
          spotify: 'https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb',
          youtube: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        },
        'Radiohead',
        { applePreviews: 'on' },
      )
      expect(result?.type).toBe('youtube-embed')
    })

    it('never contacts Apple from the browser', async () => {
      const fetchMock = stubServer({ songs: [song('Creep', APPLE_PREVIEW)] })
      await resolvePreviewSource(
        { appleMusic: 'https://music.apple.com/us/artist/657515' },
        'Radiohead',
        { applePreviews: 'on' },
      )
      expect(fetchMock).toHaveBeenCalledOnce()
      expect(fetchMock.mock.calls.every(([url]) => !String(url).includes('apple.com'))).toBe(true)
    })

    it('does not look Apple up unless the preference is on', async () => {
      const fetchMock = stubServer({ songs: [song('Creep', APPLE_PREVIEW)] })
      for (const applePreviews of ['off', 'unknown'] as const) {
        const result = await resolvePreviewSource(
          {
            appleMusic: 'https://music.apple.com/us/artist/657515',
            youtube: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          },
          'Radiohead',
          { applePreviews },
        )
        expect(result?.type).toBe('youtube-embed')
      }
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/preview/apple'))).toBe(
        false,
      )
    })

    it('resolves Spotify when the preference is off', async () => {
      stubServer({ songs: [song('Creep', APPLE_PREVIEW)] })
      const result = await resolvePreviewSource(
        {
          appleMusic: 'https://music.apple.com/us/artist/657515',
          spotify: 'https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb',
        },
        'Radiohead',
        { applePreviews: 'off' },
      )
      expect(result?.type).toBe('spotify-embed')
      expect(fetch).not.toHaveBeenCalled()
    })
  })

  it('returns null for invalid Spotify URL with no fallbacks', async () => {
    const result = await resolvePreviewSource(
      { spotify: 'https://open.spotify.com/invalid' },
      'Radiohead',
      { applePreviews: 'off' },
    )
    expect(result).toBeNull()
  })

  it('rejects a Spotify-shaped path on an untrusted host', async () => {
    const result = await resolvePreviewSource(
      { spotify: 'https://example.com/spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb' },
      'Radiohead',
      { applePreviews: 'off' },
    )
    expect(result).toBeNull()
  })
})

// Engine-level coverage for the audition-queue surface: play() outcomes,
// playbackEndedCount, and toast suppression.

class FakeAudio {
  static instances: FakeAudio[] = []
  static playImpl: () => Promise<void> = () => Promise.resolve()
  onended: (() => void) | null = null
  onerror: (() => void) | null = null
  src: string
  volume = 1
  constructor(src: string) {
    this.src = src
    FakeAudio.instances.push(this)
  }
  play() {
    return FakeAudio.playImpl()
  }
  pause() {}
}

const DEEZER_CLIP = 'https://cdns-preview-a.dzcdn.net/p.mp3'

function stubDeezerFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (!url.startsWith('/api/v1/preview/deezer?')) throw new Error(`unexpected ${url}`)
      return {
        ok: true,
        json: async () => ({ track: { previewUrl: DEEZER_CLIP, name: 'Creep' } }),
      }
    }),
  )
}

const APPLE_CLIP = 'https://audio-ssl.itunes.apple.com/itunes-assets/a/b/preview.m4a'

// Digarr's Apple lookup route answers with one clip.
function stubAppleSongs() {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        artistId: '657515',
        songs: [
          { trackId: 1, artistName: 'Radiohead', trackName: 'Creep', previewUrl: APPLE_CLIP },
        ],
      }),
    }),
  )
}

const wrapper = ({ children }: { children: ReactNode }) =>
  createElement(I18nProvider, null, children)

describe('usePreview play outcomes', () => {
  beforeEach(() => {
    FakeAudio.instances = []
    FakeAudio.playImpl = () => Promise.resolve()
    vi.stubGlobal('Audio', FakeAudio)
  })

  it("waits for Spotify's playback event before marking an embed as playing", async () => {
    const { result } = renderHook(() => usePreview({ applePreviews: 'off' }), { wrapper })
    let outcome: string | undefined
    await act(async () => {
      outcome = await result.current.play('m1', 'Radiohead', {
        spotify: 'https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb',
      })
    })
    expect(outcome).toBe('started')
    expect(result.current.state.playing).toBe(false)
    expect(result.current.state.source?.type).toBe('spotify-embed')
    expect(result.current.spotifyCommand.action).toBe('play')

    act(() => {
      result.current.onSpotifyPlaybackStarted()
    })
    expect(result.current.state.playing).toBe(true)

    act(() => {
      result.current.onSpotifyPlaybackPaused()
    })
    expect(result.current.state.playing).toBe(false)

    act(() => {
      result.current.onSpotifyPlaybackStarted()
    })

    act(() => {
      result.current.onSpotifyPlaybackEnded()
    })
    expect(result.current.state.playing).toBe(false)
    expect(result.current.playbackEndedCount).toBe(1)
  })

  it('routes Spotify pause and resume through controller commands', async () => {
    const { result } = renderHook(() => usePreview({ applePreviews: 'off' }), { wrapper })

    await act(async () => {
      await result.current.play('m1', 'Radiohead', {
        spotify: 'https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb',
      })
    })
    act(() => {
      result.current.onSpotifyPlaybackStarted()
    })

    let outcome: string | undefined
    await act(async () => {
      outcome = await result.current.play('m1', 'Radiohead', {
        spotify: 'https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb',
      })
    })
    expect(outcome).toBe('paused')
    expect(result.current.spotifyCommand.action).toBe('pause')

    await act(async () => {
      outcome = await result.current.play('m1', 'Radiohead', {
        spotify: 'https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb',
      })
    })
    expect(outcome).toBe('resumed')
    expect(result.current.spotifyCommand.action).toBe('play')
    expect(result.current.state.playing).toBe(false)
  })

  it.each([true, false])(
    'discards Spotify when Apple is enabled (was playing: %s)',
    async (playing) => {
      const urls = { spotify: 'https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb' }
      const { result, rerender } = renderHook(usePreview, {
        wrapper,
        initialProps: { applePreviews: 'off' },
      })
      await act(() => result.current.play('m1', 'Radiohead', urls))
      if (playing) act(() => result.current.onSpotifyPlaybackStarted())

      rerender({ applePreviews: 'on' })
      expect(result.current.state.source).toBeNull()
      expect(result.current.spotifyCommand.action).toBe('pause')

      stubAppleSongs()
      await act(async () =>
        expect(await result.current.play('m1', 'Radiohead', urls)).toBe('started'),
      )
      expect(result.current.state.source?.type).toBe('apple-audio')
      expect(result.current.spotifyCommand.action).toBe('pause')
    },
  )

  it('marks an unavailable Spotify controller as completed for queue recovery', async () => {
    const { result } = renderHook(() => usePreview({ applePreviews: 'off' }), { wrapper })

    await act(async () => {
      await result.current.play('m1', 'Radiohead', {
        spotify: 'https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb',
      })
    })
    act(() => result.current.onSpotifyPlaybackUnavailable())

    expect(result.current.state.playing).toBe(false)
    expect(result.current.playbackEndedCount).toBe(1)
    expect(result.current.getLastFailure()).toMatchObject({
      artistMbid: 'm1',
      reason: 'controller-unavailable',
    })
  })

  it("returns 'started', then 'paused', then 'resumed' for the same deezer artist", async () => {
    stubDeezerFetch()
    const { result } = renderHook(() => usePreview(), { wrapper })

    let outcome: string | undefined
    await act(async () => {
      outcome = await result.current.play('m1', 'Radiohead', { deezer: 'url' })
    })
    expect(outcome).toBe('started')
    expect(result.current.state.source?.track).toEqual({
      artistName: 'Radiohead',
      trackName: 'Creep',
    })

    await act(async () => {
      outcome = await result.current.play('m1', 'Radiohead', { deezer: 'url' })
    })
    expect(outcome).toBe('paused')
    expect(result.current.state.playing).toBe(false)

    await act(async () => {
      outcome = await result.current.play('m1', 'Radiohead', { deezer: 'url' })
    })
    expect(outcome).toBe('resumed')
    expect(result.current.state.playing).toBe(true)
    expect(FakeAudio.instances[0]?.src).toBe(
      `/api/v1/preview/audio?url=${encodeURIComponent(DEEZER_CLIP)}`,
    )
  })

  it('plays an Apple preview through the audio proxy, with pause and resume', async () => {
    stubAppleSongs()
    const urls = {
      appleMusic: 'https://music.apple.com/gb/artist/radiohead/657515',
      spotify: 'https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb',
    }
    const { result } = renderHook(() => usePreview({ applePreviews: 'on' }), { wrapper })

    let outcome: string | undefined
    await act(async () => {
      outcome = await result.current.play('m1', 'Radiohead', urls)
    })
    expect(outcome).toBe('started')
    expect(result.current.state.source?.type).toBe('apple-audio')
    expect(result.current.state.playing).toBe(true)
    expect(result.current.spotifyCommand.action).not.toBe('play')
    expect(FakeAudio.instances.at(-1)?.src).toBe(
      `/api/v1/preview/audio?url=${encodeURIComponent(APPLE_CLIP)}`,
    )

    await act(async () => {
      outcome = await result.current.play('m1', 'Radiohead', urls)
    })
    expect(outcome).toBe('paused')
    await act(async () => {
      outcome = await result.current.play('m1', 'Radiohead', urls)
    })
    expect(outcome).toBe('resumed')
    expect(result.current.state.playing).toBe(true)
  })

  describe('hasPreview', () => {
    const spotifyOnly = { spotify: 'https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb' }
    const appleOnly = { appleMusic: 'https://music.apple.com/gb/artist/radiohead/657515' }

    it('keeps the play button for a Spotify-only artist with the Apple preference on', () => {
      const { result } = renderHook(() => usePreview({ applePreviews: 'on' }), { wrapper })
      expect(result.current.hasPreview(spotifyOnly, 'Radiohead')).toBe(true)
      expect(result.current.hasPreview(appleOnly, 'Radiohead')).toBe(true)
      expect(result.current.hasPreview({ spotify: '' }, '  ')).toBe(false)
      expect(result.current.hasPreview(null, 'Radiohead')).toBe(true)
      expect(result.current.hasPreview({}, 'Radiohead')).toBe(true)
      expect(result.current.hasPreview(null, '  ')).toBe(false)
    })

    it('counts any streaming link with the Apple preference off', () => {
      const { result } = renderHook(() => usePreview({ applePreviews: 'off' }), { wrapper })
      expect(result.current.hasPreview(spotifyOnly, 'Radiohead')).toBe(true)
      expect(result.current.hasPreview(appleOnly, 'Radiohead')).toBe(true)
      expect(result.current.hasPreview({}, 'Radiohead')).toBe(false)
    })

    it('counts any streaming link while the preference is unknown', () => {
      const { result } = renderHook(
        () => usePreview({ applePreviews: 'unknown', applePreviewsPending: true }),
        { wrapper },
      )
      expect(result.current.hasPreview(spotifyOnly, 'Radiohead')).toBe(true)
      expect(result.current.hasPreview(appleOnly, 'Radiohead')).toBe(true)
      expect(result.current.hasPreview({}, 'Radiohead')).toBe(false)
    })
  })

  describe('while the Apple preference is still loading', () => {
    const urls = {
      appleMusic: 'https://music.apple.com/gb/artist/radiohead/657515',
      spotify: 'https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb',
    }
    type Props = { applePreviews: 'on' | 'off' | 'unknown'; applePreviewsPending?: boolean }
    const renderLoading = () =>
      renderHook((props: Props) => usePreview(props), {
        wrapper,
        initialProps: { applePreviews: 'unknown', applePreviewsPending: true },
      })

    it('waits without touching Spotify, then plays the Apple clip once the preference is on', async () => {
      stubAppleSongs()
      const { result, rerender } = renderLoading()
      let pending: Promise<string> | undefined
      act(() => {
        pending = result.current.play('m1', 'Radiohead', urls)
      })
      expect(result.current.state.loading).toBe(true)
      expect(result.current.state.source).toBeNull()
      expect(result.current.spotifyCommand.action).toBe('pause')
      expect(fetch).not.toHaveBeenCalled()

      let outcome: string | undefined
      act(() => rerender({ applePreviews: 'on' }))
      await act(async () => {
        outcome = await pending
      })
      expect(outcome).toBe('started')
      expect(result.current.state.source?.type).toBe('apple-audio')
      expect(result.current.spotifyCommand.action).toBe('pause')
    })

    it('starts Spotify only once the preference arrives as off', async () => {
      const { result, rerender } = renderLoading()
      let pending: Promise<string> | undefined
      act(() => {
        pending = result.current.play('m1', 'Radiohead', urls)
      })
      expect(result.current.spotifyCommand.action).toBe('pause')

      let outcome: string | undefined
      act(() => rerender({ applePreviews: 'off' }))
      await act(async () => {
        outcome = await pending
      })
      expect(outcome).toBe('started')
      expect(result.current.state.source?.type).toBe('spotify-embed')
      expect(result.current.spotifyCommand.action).toBe('play')
      expect(fetch).not.toHaveBeenCalled()
    })

    it('uses neither Spotify nor Apple when the preference cannot be loaded', async () => {
      stubDeezerFetch()
      const { result, rerender } = renderLoading()
      let pending: Promise<string> | undefined
      act(() => {
        pending = result.current.play('m1', 'Radiohead', urls)
      })

      let outcome: string | undefined
      act(() => rerender({ applePreviews: 'unknown', applePreviewsPending: false }))
      await act(async () => {
        outcome = await pending
      })
      expect(outcome).toBe('started')
      expect(result.current.state.source?.type).toBe('deezer-audio')
      expect(result.current.spotifyCommand.action).toBe('pause')
      expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual([
        '/api/v1/preview/deezer?name=Radiohead',
      ])
    })

    it('stops waiting after a short bound and resolves without Spotify', async () => {
      vi.useFakeTimers()
      try {
        const { result } = renderLoading()
        let pending: Promise<string> | undefined
        act(() => {
          pending = result.current.play('m1', 'Radiohead', urls)
        })
        let outcome: string | undefined
        await act(async () => {
          await vi.advanceTimersByTimeAsync(2000)
          outcome = await pending
        })
        expect(outcome).toBe('no-source')
        expect(result.current.spotifyCommand.action).toBe('pause')
      } finally {
        vi.useRealTimers()
      }
    })

    it('lets a newer play supersede one still waiting', async () => {
      stubDeezerFetch()
      const { result, rerender } = renderLoading()
      let first: Promise<string> | undefined
      act(() => {
        first = result.current.play('m1', 'Radiohead', urls)
      })
      let second: Promise<string> | undefined
      act(() => {
        second = result.current.play('m2', 'Portishead', { deezer: 'url' })
      })
      act(() => rerender({ applePreviews: 'off' }))
      await act(async () => {
        await Promise.all([first, second])
      })
      expect(await first).toBe('superseded')
      expect(await second).toBe('started')
      expect(result.current.state.artistMbid).toBe('m2')
      expect(result.current.spotifyCommand.action).toBe('pause')
    })
  })

  it("returns 'no-source' and toasts when nothing resolves", async () => {
    const { result } = renderHook(() => usePreview(), { wrapper })
    let outcome: string | undefined
    await act(async () => {
      outcome = await result.current.play('m1', 'Radiohead', null)
    })
    expect(outcome).toBe('no-source')
    expect(toast.error).toHaveBeenCalledTimes(1)
  })

  it('suppresses the no-source toast with suppressErrorToast', async () => {
    const { result } = renderHook(() => usePreview(), { wrapper })
    let outcome: string | undefined
    await act(async () => {
      outcome = await result.current.play('m1', 'Radiohead', null, { suppressErrorToast: true })
    })
    expect(outcome).toBe('no-source')
    expect(toast.error).not.toHaveBeenCalled()
  })

  it("returns 'blocked' when autoplay is rejected, suppressing the toast on request", async () => {
    stubDeezerFetch()
    FakeAudio.playImpl = () =>
      Promise.reject(new DOMException('Playback denied', 'NotAllowedError'))
    const { result } = renderHook(() => usePreview(), { wrapper })

    let outcome: string | undefined
    await act(async () => {
      outcome = await result.current.play('m1', 'Radiohead', { deezer: 'url' })
    })
    expect(outcome).toBe('blocked')
    expect(toast.error).toHaveBeenCalledTimes(1)

    vi.mocked(toast.error).mockClear()
    await act(async () => {
      outcome = await result.current.play(
        'm2',
        'Portishead',
        { deezer: 'url' },
        { suppressErrorToast: true },
      )
    })
    expect(outcome).toBe('blocked')
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('increments playbackEndedCount on ended and on error', async () => {
    stubDeezerFetch()
    const { result } = renderHook(() => usePreview(), { wrapper })

    await act(async () => {
      await result.current.play('m1', 'Radiohead', { deezer: 'url' })
    })
    expect(result.current.playbackEndedCount).toBe(0)

    act(() => {
      FakeAudio.instances[0]?.onended?.()
    })
    expect(result.current.playbackEndedCount).toBe(1)
    expect(result.current.state.playing).toBe(false)

    act(() => {
      FakeAudio.instances[0]?.onerror?.()
    })
    expect(result.current.playbackEndedCount).toBe(2)
    expect(result.current.failureEvent).toMatchObject({
      artistMbid: 'm1',
      reason: 'playback-failed',
    })
  })

  it.each<[Record<string, string> | null, { track: null; reason: string } | undefined, string]>([
    [null, undefined, 'missing-links'],
    [{ deezer: 'https://deezer.com/artist/1' }, { track: null, reason: 'no-match' }, 'no-match'],
    [{ deezer: 'https://deezer.com/artist/1' }, { track: null, reason: 'no-audio' }, 'no-audio'],
    [{ deezer: 'https://deezer.com/artist/1' }, undefined, 'lookup-failed'],
  ])('reports coarse resolution failure %s', async (links, data, reason) => {
    if (data)
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => data }))
    const { result } = renderHook(() => usePreview(), { wrapper })
    await act(async () => {
      await result.current.play('m1', 'Artist', links)
    })
    expect(result.current.failureEvent).toEqual({ sequence: 1, artistMbid: 'm1', reason })
    act(() => result.current.stop())
    expect(result.current.getLastFailure()).toMatchObject({ reason })
    act(() => result.current.clearFailure())
    expect(result.current.getLastFailure()).toBeNull()
  })

  it('does not mistake an error message for browser blocking, including on resume', async () => {
    stubDeezerFetch()
    const { result } = renderHook(() => usePreview(), { wrapper })
    await act(async () => {
      await result.current.play('m1', 'Artist', { deezer: 'url' })
    })
    await act(async () => {
      await result.current.play('m1', 'Artist', { deezer: 'url' })
    })
    FakeAudio.playImpl = () => Promise.reject(new Error('NotAllowedError'))
    let outcome: string | undefined
    await act(async () => {
      outcome = await result.current.play('m1', 'Artist', { deezer: 'url' })
    })
    expect(outcome).toBe('failed')
    expect(result.current.getLastFailure()?.reason).toBe('playback-failed')
  })

  it('ignores old audio callbacks after another artist starts or stops', async () => {
    stubDeezerFetch()
    const { result } = renderHook(() => usePreview(), { wrapper })
    await act(async () => {
      await result.current.play('m1', 'First', { deezer: 'url' })
    })
    const old = FakeAudio.instances[0]
    await act(async () => {
      await result.current.play('m2', 'Second', { deezer: 'url' })
    })
    act(() => {
      old?.onerror?.()
      old?.onended?.()
    })
    expect(result.current.playbackEndedCount).toBe(0)
    expect(result.current.getLastFailure()).toBeNull()
    act(() => result.current.stop())
    act(() => FakeAudio.instances[1]?.onerror?.())
    expect(result.current.playbackEndedCount).toBe(0)
  })
})

describe('usePreview unmount', () => {
  beforeEach(() => {
    FakeAudio.instances = []
    FakeAudio.playImpl = () => Promise.resolve()
    vi.stubGlobal('Audio', FakeAudio)
  })

  it('pauses playing audio on unmount', async () => {
    stubDeezerFetch()
    const { result, unmount } = renderHook(() => usePreview(), { wrapper })
    await act(async () => {
      await result.current.play('m1', 'Radiohead', { deezer: 'url' })
    })
    const audio = FakeAudio.instances[0]
    if (!audio) throw new Error('audio was not created')
    const pause = vi.spyOn(audio, 'pause')
    unmount()
    expect(pause).toHaveBeenCalled()
  })

  it('does not start playback when a pending lookup resolves after unmount', async () => {
    let resolveFetch: (v: unknown) => void = () => {}
    vi.stubGlobal(
      'fetch',
      vi.fn().mockReturnValue(
        new Promise((resolve) => {
          resolveFetch = resolve
        }),
      ),
    )
    const { result, unmount } = renderHook(() => usePreview(), { wrapper })
    let pending: Promise<string> | undefined
    act(() => {
      pending = result.current.play('m1', 'Radiohead', { deezer: 'url' })
    })
    unmount()
    resolveFetch({
      ok: true,
      json: async () => ({ track: { previewUrl: DEEZER_CLIP, name: 'Creep' } }),
    })
    expect(await pending).toBe('superseded')
    expect(FakeAudio.instances).toHaveLength(0)
  })
})
