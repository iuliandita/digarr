// @vitest-environment node
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { checkAccess, checkServices, type ServiceProbe } from '@/core/ops/check-setup'

vi.mock('node:dns/promises', () => ({
  lookup: vi.fn(async (hostname: string) => {
    if (hostname === 'missing') throw new Error('getaddrinfo ENOTFOUND missing')
    return { address: '127.0.0.1', family: 4 }
  }),
}))

describe('checkAccess', () => {
  const https = 'https://digarr.example.com'
  const lan = 'http://192.0.2.10:3000'
  it.each([
    ['matching https', https, https, https, true, 'addressOk', 'cookiesOk'],
    [
      'other address',
      'https://other.example.com',
      https,
      https,
      true,
      'addressMismatch',
      'cookiesOk',
    ],
    [
      'unset behind TLS',
      https,
      'http://digarr.example.com',
      undefined,
      true,
      'addressUnset',
      'cookiesOk',
    ],
    ['unusable ALLOWED_ORIGIN', https, null, 'digarr', false, 'addressUnset', 'cookiesOk'],
    ['plain http on the LAN', lan, lan, lan, true, 'addressOk', 'cookiesRejected'],
    ['plain http allowed', lan, lan, lan, false, 'addressOk', 'cookiesOk'],
    [
      'localhost',
      'http://localhost:3000',
      'http://localhost:3000',
      undefined,
      true,
      'addressOk',
      'cookiesLocalOnly',
    ],
  ])('%s', (_, browserOrigin, expectedOrigin, allowedOrigin, secureCookies, address, cookies) => {
    const keys = checkAccess({ browserOrigin, expectedOrigin, allowedOrigin, secureCookies }).map(
      (check) => check.messageKey,
    )
    expect(keys).toEqual([`checkSetup.${address}`, `checkSetup.${cookies}`])
  })
})

describe('checkServices', () => {
  let server: Server
  let port: number
  let closedPort: number
  let rootFolders: unknown[] = []

  beforeAll(async () => {
    server = createServer((_, res) => {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(rootFolders))
    })
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    port = (server.address() as AddressInfo).port
    const spare = createServer()
    await new Promise<void>((done) => spare.listen(0, '127.0.0.1', done))
    closedPort = (spare.address() as AddressInfo).port
    await new Promise((done) => spare.close(done))
  })
  afterAll(() => new Promise((done) => server.close(done)))

  const probe = (overrides: Partial<ServiceProbe>): ServiceProbe => ({
    id: 'app',
    name: 'App',
    test: vi.fn(async () => ({ success: true, message: 'Connected' })),
    ...overrides,
  })

  it.each([
    ['bad address', () => 'lidarr:8686', 'urlInvalid'],
    ['unknown name', () => 'http://missing:8686', 'nameUnknown'],
    ['closed port', () => `http://127.0.0.2:${closedPort}`, 'refusedLocalhost'],
    ['https to an http port', () => `https://127.0.0.1:${port}`, 'notHttps'],
  ])('explains a %s without running the test', async (_, url, key) => {
    const app = probe({ url: url() })
    const [result] = await checkServices([app])
    expect(result).toMatchObject({ status: 'error', messageKey: `checkSetup.${key}` })
    expect(app.test).not.toHaveBeenCalled()
  })

  it('reports an address the media-server rules block', async () => {
    const [result] = await checkServices([
      probe({ url: `http://plex.example:${port}`, policy: 'lan' }),
    ])
    expect(result?.messageKey).toBe('checkSetup.addressBlocked')
  })

  it.each([
    ['HTTP 401 from http://app: nope', 'credentials'],
    ['Invalid JSON: <html>', 'serviceFailed'],
    ['getaddrinfo ENOTFOUND api.listenbrainz.org', 'unreachable'],
  ])('separates a refused login, a wrong app and no connection: %s', async (message, key) => {
    const [result] = await checkServices([
      probe({ url: `http://127.0.0.1:${port}`, test: async () => ({ success: false, message }) }),
    ])
    expect(result).toMatchObject({ messageKey: `checkSetup.${key}`, detail: message })
  })

  it('puts the slskd download folder in its own row', async () => {
    const results = await checkServices([
      probe({
        test: async () => ({
          success: false,
          message: '',
          details: { messageKey: 'settings.slskdPathHttpError', params: ['500'] },
        }),
      }),
    ])
    expect(results).toMatchObject([
      { group: 'services', status: 'ok' },
      { group: 'folders', status: 'error', params: ['500'] },
    ])
  })

  it.each([
    [[], ['rootFolderNone']],
    [
      [
        { id: 1, path: '/music', accessible: true },
        { id: 2, path: '/gone', accessible: false },
      ],
      ['rootFolderOk', 'rootFolderUnavailable'],
    ],
  ])('checks Lidarr root folders: %j', async (folders, keys) => {
    rootFolders = folders
    const url = `http://127.0.0.1:${port}`
    const [, ...rows] = await checkServices([
      probe({ url, lidarr: { url, apiKey: 'key', skipTlsVerify: false } }),
    ])
    expect(rows.map((row) => row.messageKey)).toEqual(keys.map((key) => `checkSetup.${key}`))
  })
})
