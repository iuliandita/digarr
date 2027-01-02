// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { I18nProvider } from '@/web/lib/i18n'
import { CheckSetupTab } from '@/web/pages/settings/check-setup-tab'

vi.mock('@/web/lib/locale-storage', async () =>
  (await import('../../helpers/locale')).localeStorageMock(),
)

const { checkSetup } = vi.hoisted(() => ({ checkSetup: vi.fn() }))
vi.mock('@/web/lib/api', () => ({ checkSetup }))

it('runs on request and shows each problem with its fix', async () => {
  checkSetup.mockResolvedValue({
    checks: [
      {
        id: 'cookies',
        group: 'access',
        status: 'ok',
        messageKey: 'checkSetup.cookiesOk',
        params: [],
      },
      {
        id: 'target-4',
        group: 'services',
        name: 'My slskd',
        status: 'error',
        messageKey: 'checkSetup.refused',
        params: ['http://slskd:5030'],
      },
    ],
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider>
        <MemoryRouter>
          <CheckSetupTab />
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  )
  expect(checkSetup).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Check now' }))

  expect(await screen.findByText(/Nothing answers at http:\/\/slskd:5030\./)).toBeInTheDocument()
  expect(screen.getByRole('status')).toHaveTextContent('1 to fix')
  expect(screen.getByRole('link', { name: 'Open Targets' })).toHaveAttribute(
    'href',
    '/settings?tab=targets',
  )
  expect(checkSetup).toHaveBeenCalledWith(window.location.origin)
})
