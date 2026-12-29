// @vitest-environment jsdom

import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SpotifyPlaylistPicker } from '@/web/components/spotify-playlist-picker'
import * as api from '@/web/lib/api'
import { I18nProvider } from '@/web/lib/i18n'
import { createTestQueryClient } from '../helpers/query'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }))
vi.mock('@/web/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/web/lib/api')>()),
  listSpotifyPlaylists: vi.fn(),
  importSpotifyPlaylists: vi.fn(),
}))

const mocked = vi.mocked(api)

function mount() {
  const client = createTestQueryClient()
  return render(
    <I18nProvider>
      <QueryClientProvider client={client}>
        <SpotifyPlaylistPicker />
      </QueryClientProvider>
    </I18nProvider>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mocked.listSpotifyPlaylists.mockResolvedValue({
    playlists: [
      {
        id: 'owned',
        name: 'Road trip',
        trackCount: 9,
        ownerId: 'user-1',
        ownerName: 'Listener',
        collaborative: false,
        canImport: true,
      },
      {
        id: 'collab',
        name: 'Shared mix',
        trackCount: 4,
        ownerId: 'user-2',
        ownerName: 'Friend',
        collaborative: true,
        canImport: true,
      },
      {
        id: 'followed',
        name: 'Someone Else',
        trackCount: 3,
        ownerId: 'user-3',
        ownerName: 'Other',
        collaborative: false,
        canImport: false,
      },
    ],
  })
  mocked.importSpotifyPlaylists.mockResolvedValue({
    message: 'started',
    subscriptionIds: [1, 2],
    created: 2,
    failedPlaylistIds: [],
  })
})

describe('SpotifyPlaylistPicker', () => {
  it('opens a dropdown with select all and imports the checked playlists', async () => {
    mount()

    fireEvent.click(await screen.findByRole('button', { name: 'Select playlists' }))

    const selectAll = screen.getByRole('checkbox', { name: 'Select all' })
    expect(screen.getByRole('checkbox', { name: /Road trip/ })).toBeEnabled()
    expect(screen.getByRole('checkbox', { name: /Someone Else/ })).toBeDisabled()

    fireEvent.click(selectAll)
    expect(screen.getByRole('checkbox', { name: /Road trip/ })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: /Shared mix/ })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: /Someone Else/ })).not.toBeChecked()

    fireEvent.click(screen.getByRole('button', { name: 'Import Playlist' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(mocked.importSpotifyPlaylists).toHaveBeenCalledOnce()
    expect(mocked.importSpotifyPlaylists.mock.calls[0]?.[0]).toMatchObject([
      { id: 'owned', name: 'Road trip' },
      { id: 'collab', name: 'Shared mix' },
    ])
  })

  it('keeps the playlists that could not be started selected', async () => {
    mocked.importSpotifyPlaylists.mockResolvedValue({
      message: 'started',
      subscriptionIds: [1],
      created: 1,
      failedPlaylistIds: ['collab'],
    })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: 'Select playlists' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all' }))
    fireEvent.click(screen.getByRole('button', { name: 'Import Playlist' }))

    await waitFor(() =>
      expect(toast.warning).toHaveBeenCalledWith(
        'Started 1 of 2 playlist imports. The rest are still selected.',
      ),
    )
    expect(screen.getByRole('checkbox', { name: /Shared mix/ })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: /Road trip/ })).not.toBeChecked()
  })

  it('closes on Escape', async () => {
    mount()
    fireEvent.click(await screen.findByRole('button', { name: 'Select playlists' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('checkbox', { name: 'Select all' })).not.toBeInTheDocument()
  })

  it.each([
    [
      403,
      'Could not load Spotify playlists. Disconnect and reconnect Spotify to grant playlist access.',
    ],
    [500, 'Could not load Spotify playlists. Try again later, or paste a playlist URL.'],
  ])('explains a %i listing failure', async (status, message) => {
    mocked.listSpotifyPlaylists.mockRejectedValue(new api.ApiError(status, { error: 'nope' }))
    mount()

    expect(await screen.findByText(message)).toBeInTheDocument()
  })
})
