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
        id: 'followed',
        name: 'Someone Else',
        trackCount: 3,
        ownerId: 'user-2',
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
  it('lists playlists and imports an owned playlist', async () => {
    mount()

    expect(await screen.findByText('Road trip')).toBeInTheDocument()
    expect(screen.getByText('Someone Else')).toBeInTheDocument()
    expect(
      screen.getByText(/Only playlists you own or collaborate on can be imported/),
    ).toBeInTheDocument()

    const importButtons = screen.getAllByRole('button', { name: 'Import Playlist' })
    expect(importButtons[1]).toBeDisabled()

    const ownedImport = importButtons[0]
    if (!ownedImport) throw new Error('owned playlist import button missing')
    fireEvent.click(ownedImport)
    await waitFor(() => {
      expect(mocked.importSpotifyPlaylist).toHaveBeenCalledWith('owned')
    })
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
