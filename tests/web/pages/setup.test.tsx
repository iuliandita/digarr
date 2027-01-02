// @vitest-environment jsdom

import { fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '@/web/lib/i18n'
import { renderWithQuery } from '../helpers/query'

vi.mock('@/web/lib/locale-storage', async () =>
  (await import('../helpers/locale')).localeStorageMock(),
)

vi.mock('@/web/lib/api', () => ({
  completeSetup: vi.fn(),
  detectSetupApps: vi.fn(),
  testService: vi.fn(),
  ApiError: class ApiError extends Error {
    constructor(
      public status: number,
      public data: unknown,
    ) {
      super('Missing required fields')
    }
  },
}))

vi.mock('sonner', async () => (await import('../helpers/sonner')).sonnerMock())

import { toast } from 'sonner'
import { ApiError, completeSetup, detectSetupApps, testService } from '@/web/lib/api'
import { getStoredLocale } from '@/web/lib/locale-storage'
import { SetupWizard } from '@/web/pages/setup'

const mockGetStoredLocale = vi.mocked(getStoredLocale)
const mockCompleteSetup = vi.mocked(completeSetup)
const mockDetect = vi.mocked(detectSetupApps)
const mockTestService = vi.mocked(testService)
const mockToastError = vi.mocked(toast.error)

describe('SetupWizard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetStoredLocale.mockReturnValue('en')
    mockDetect.mockResolvedValue({ apps: [] })
  })

  function renderSetupWizard() {
    return renderWithQuery(
      <I18nProvider>
        <SetupWizard onComplete={vi.fn()} />
      </I18nProvider>,
    )
  }

  const button = (name: string) => screen.getByRole('button', { name })
  const type = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } })

  async function chooseApps(...names: string[]) {
    renderSetupWizard()
    for (const name of names) fireEvent.click(screen.getByRole('checkbox', { name }))
    fireEvent.click(button('Continue'))
    await screen.findByRole('heading', { name: /^Connect / })
  }

  async function goToLidarrStep() {
    await chooseApps('Lidarr')
  }

  function fillAndContinueLidarr() {
    type('URL', 'http://lidarr:8686')
    type('API Key', 'secret')
    fireEvent.click(button('Continue without testing'))
  }

  async function finishWithoutAi() {
    await screen.findByText('AI Provider')
    fireEvent.click(button('Skip for now'))
    fireEvent.click(await screen.findByRole('button', { name: 'Start Digging' }))
    await vi.waitFor(() => expect(mockCompleteSetup).toHaveBeenCalled())
  }

  it('moves to AI setup after continuing past Lidarr details', async () => {
    await goToLidarrStep()
    fillAndContinueLidarr()

    await screen.findByText('AI Provider')
    expect(
      screen.queryByText(/We'll start syncing your library in the background/i),
    ).not.toBeInTheDocument()
  })

  it('discovery mode goes straight to AI setup', async () => {
    renderSetupWizard()
    expect(button('Continue')).toBeDisabled()
    fireEvent.click(button('Just discover'))
    await screen.findByText('AI Provider')
  })

  it('walks through every chosen app and saves them together', async () => {
    mockCompleteSetup.mockResolvedValueOnce(undefined as never)
    await chooseApps('slskd', 'Navidrome / Subsonic', 'Jellyfin', 'Lidarr')

    expect(screen.getByRole('heading', { name: 'Connect Lidarr' })).toBeInTheDocument()
    fillAndContinueLidarr()
    await screen.findByRole('heading', { name: 'Connect Jellyfin' })
    type('URL', 'http://jellyfin:8096')
    type('API Key', 'jf-key')
    expect(screen.getByText('To continue, fill in: User ID')).toBeInTheDocument()
    type('User ID', 'me')
    fireEvent.click(button('Continue without testing'))
    await screen.findByRole('heading', { name: 'Connect Navidrome / Subsonic' })
    type('URL', 'http://navidrome:4533')
    type('Username', 'me')
    type('Password', 'pw')
    fireEvent.click(button('Continue without testing'))
    await screen.findByRole('heading', { name: 'Connect slskd' })
    type('URL', 'http://slskd:5030')
    type('Download root as seen by Lidarr (optional)', '/downloads')
    fireEvent.click(button('Continue without testing'))

    await finishWithoutAi()
    expect(mockCompleteSetup).toHaveBeenCalledWith({
      lidarrUrl: 'http://lidarr:8686',
      lidarrApiKey: 'secret',
      jellyfinUrl: 'http://jellyfin:8096',
      jellyfinApiKey: 'jf-key',
      jellyfinUserId: 'me',
      subsonicUrl: 'http://navidrome:4533',
      subsonicUsername: 'me',
      subsonicPassword: 'pw',
      slskdUrl: 'http://slskd:5030',
      slskdLidarrDownloadPath: '/downloads',
      skipTlsVerify: false,
    })
  })

  it('shows why a connection test failed and asks for a new test after a change', async () => {
    await goToLidarrStep()
    type('URL', 'http://lidarr:8686')
    type('API Key', 'wrong')
    mockTestService.mockRejectedValueOnce(new ApiError(502, { detail: 'HTTP 401' }))
    fireEvent.click(button('Test Connection'))
    expect(await screen.findByText('HTTP 401')).toBeInTheDocument()

    type('API Key', 'right')
    expect(screen.queryByText('HTTP 401')).toBeNull()
    mockTestService.mockResolvedValueOnce({ message: 'ok' })
    fireEvent.click(button('Test Connection'))
    expect(await screen.findByText('Lidarr is connected.')).toBeInTheDocument()
    expect(mockTestService).toHaveBeenLastCalledWith('lidarr', {
      url: 'http://lidarr:8686',
      apiKey: 'right',
      skipTlsVerify: false,
    })
    expect(button('Continue')).toBeEnabled()
  })

  it('offers the Plex library and listener after the test and saves the choice', async () => {
    mockCompleteSetup.mockResolvedValueOnce(undefined as never)
    await chooseApps('Plex')
    type('URL', 'http://plex:32400')
    type('Plex Token', 'token')
    mockTestService.mockResolvedValueOnce({
      message: 'ok',
      sectionId: '3',
      sections: [{ key: '3', title: 'Music' }],
      accounts: [{ id: 1, name: 'me' }],
    })
    fireEvent.click(button('Test Connection'))
    fireEvent.change(await screen.findByLabelText('Plex listener'), { target: { value: '1' } })
    fireEvent.click(button('Continue'))
    await finishWithoutAi()
    expect(mockCompleteSetup).toHaveBeenCalledWith({
      plexUrl: 'http://plex:32400',
      plexToken: 'token',
      plexSectionId: '3',
      plexAccountId: 1,
    })
  })

  it('prefills the address of an app found on the network', async () => {
    mockDetect.mockResolvedValue({ apps: [{ id: 'emby', url: 'http://emby:8096' }] })
    renderSetupWizard()
    expect(await screen.findByText('Found at http://emby:8096')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Emby' }))
    fireEvent.click(button('Continue'))
    expect(await screen.findByLabelText('URL')).toHaveValue('http://emby:8096')
  })

  it('surfaces the backend error (and missing fields) when setup completion fails', async () => {
    mockCompleteSetup.mockRejectedValueOnce(
      new ApiError(400, { error: 'Missing required fields', fields: ['aiModel'] }),
    )
    renderSetupWizard()

    fireEvent.click(screen.getByRole('button', { name: 'Just discover' }))
    await screen.findByText('AI Provider')
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'test-model' } })
    fireEvent.change(screen.getByLabelText('API Key'), { target: { value: 'secret-key' } })
    fireEvent.click(screen.getByRole('button', { name: 'Continue without testing' }))

    fireEvent.click(await screen.findByRole('button', { name: /Start Digging/i }))

    await vi.waitFor(() => expect(mockToastError).toHaveBeenCalled())
    expect(mockToastError).toHaveBeenCalledWith('Missing required fields: aiModel')
  })

  it('says why Continue is disabled and shows the provider name in the summary', async () => {
    renderSetupWizard()
    fireEvent.click(screen.getByRole('button', { name: 'Just discover' }))
    await screen.findByText('AI Provider')

    expect(screen.getByLabelText('Model')).toHaveAttribute(
      'placeholder',
      'e.g. claude-haiku-4-5-20251001',
    )
    expect(screen.getByText('To continue, fill in: Model, API Key')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'test-model' } })
    fireEvent.change(screen.getByLabelText('API Key'), { target: { value: 'secret-key' } })
    expect(screen.queryByText(/To continue, fill in/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Continue without testing' }))

    expect(await screen.findByText('Anthropic / test-model')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Back/ })).toBeInTheDocument()
  })

  it('lets discovery-only setup skip the AI provider (#887)', async () => {
    mockCompleteSetup.mockResolvedValueOnce(undefined as never)
    renderSetupWizard()

    fireEvent.click(screen.getByRole('button', { name: 'Just discover' }))
    await screen.findByText('AI Provider')
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'half-typed' } })
    fireEvent.click(screen.getByRole('button', { name: 'Skip for now' }))

    expect(await screen.findByText('Not set up')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Start Digging/i }))
    await vi.waitFor(() => expect(mockCompleteSetup).toHaveBeenCalledWith({}))
  })

  it('hides skip-TLS under Advanced on the Lidarr step and sends the value when set', async () => {
    mockCompleteSetup.mockResolvedValueOnce(undefined as never)
    await goToLidarrStep()
    const checkbox = screen.getByLabelText('Skip TLS verification')
    expect(checkbox).not.toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Advanced' }))
    expect(checkbox).toBeVisible()
    expect(screen.getByText(/Disables certificate checks/)).toBeVisible()
    fireEvent.click(checkbox)
    fillAndContinueLidarr()
    await screen.findByText('AI Provider')
    fireEvent.click(screen.getByRole('button', { name: 'Skip for now' }))
    fireEvent.click(await screen.findByRole('button', { name: /Start Digging/i }))
    await vi.waitFor(() =>
      expect(mockCompleteSetup).toHaveBeenCalledWith(
        expect.objectContaining({ skipTlsVerify: true }),
      ),
    )
  })

  it('reopens Advanced automatically when skip-TLS is already on', async () => {
    await goToLidarrStep()
    fireEvent.click(screen.getByRole('button', { name: 'Advanced' }))
    fireEvent.click(screen.getByLabelText('Skip TLS verification'))
    fillAndContinueLidarr()
    await screen.findByText('AI Provider')
    fireEvent.click(screen.getByRole('button', { name: /Back/ }))
    await screen.findByText('Connect Lidarr')
    expect(screen.getByLabelText('Skip TLS verification')).toBeVisible()
  })
})
