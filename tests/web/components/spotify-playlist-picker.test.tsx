// @vitest-environment jsdom

import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SpotifyPlaylistPicker } from '@/web/components/spotify-playlist-picker'
import * as api from '@/web/lib/api'
import { I18nProvider } from '@/web/lib/i18n'
import { createTestQueryClient } from '../helpers/query'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/web/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/web/lib/api')>()),
  listSpotifyPlaylists: vi.fn(),
  importSpotifyPlaylist: vi.fn(),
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
  mocked.importSpotifyPlaylist.mockResolvedValue({
    message: 'started',
    subscriptionId: 1,
    created: true,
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
    await waitFor(() => {
      expect(mocked.importSpotifyPlaylist).toHaveBeenCalledWith('owned')
      expect(mocked.importSpotifyPlaylist).toHaveBeenCalledWith('collab')
    })
    expect(mocked.importSpotifyPlaylist).toHaveBeenCalledTimes(2)
  })

  it('asks the user to reconnect when playlist listing fails', async () => {
    mocked.listSpotifyPlaylists.mockRejectedValue(new Error('forbidden'))
    mount()

    expect(
      await screen.findByText(
        'Could not load Spotify playlists. Disconnect and reconnect Spotify to grant playlist access.',
      ),
    ).toBeInTheDocument()
  })
})
