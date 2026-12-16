import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('node:dns/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:dns/promises')>()
  return { ...actual, lookup: vi.fn() }
})

import * as dns from 'node:dns/promises'

// Unlike oidc.test.ts, openid-client is real here: its discovery wraps errors thrown by
// the custom fetch, which is what testConnection has to see through.
describe('OidcService.testConnection through real discovery', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.stubEnv('DIGARR_OIDC_ALLOW_LOCAL', 'false')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it.each([
    [
      'private issuer',
      '192.168.1.10',
      'OIDC issuer resolves to a private/internal IP. Set DIGARR_OIDC_ALLOW_LOCAL=true to allow private, loopback and tailnet issuers.',
    ],
    ['public issuer with a broken discovery document', '93.184.216.34', 'something went wrong'],
  ])('%s -> %s', async (_label, address, message) => {
    vi.mocked(dns.lookup).mockResolvedValue({ address, family: 4 } as never)
    const fetchMock = vi.fn(async () => {
      throw new Error('boom')
    })
    vi.stubGlobal('fetch', fetchMock)
    const { OidcService } = await import('@/core/auth/oidc')

    const result = await new OidcService({
      issuerUrl: 'https://auth.example.com',
      clientId: 'client',
      scopes: 'openid',
    }).testConnection()

    expect(result).toEqual({ success: false, message })
  })
})
