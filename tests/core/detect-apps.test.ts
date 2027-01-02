// @vitest-environment node

import { afterEach, expect, it, vi } from 'vitest'

const { lookup } = vi.hoisted(() => ({ lookup: vi.fn() }))
vi.mock('node:dns/promises', () => ({ lookup, default: { lookup } }))

import { detectApps } from '@/core/detect-apps'

afterEach(() => vi.unstubAllGlobals())

it('reports private neighbours that answer and never contacts public addresses', async () => {
  const addresses: Record<string, string> = {
    plex: '172.18.0.2',
    emby: '172.18.0.3',
    jellyfin: '93.184.216.34',
  }
  lookup.mockImplementation(async (host: string) => {
    const address = addresses[host]
    if (!address) throw new Error('ENOTFOUND')
    return { address, family: 4 }
  })
  const fetchMock = vi.fn(async (url: string) => {
    if (url.includes('172.18.0.3')) throw new Error('ECONNREFUSED')
    return new Response(null, { status: 401 })
  })
  vi.stubGlobal('fetch', fetchMock)

  expect(await detectApps()).toEqual([{ id: 'plex', url: 'http://plex:32400' }])
  expect(fetchMock.mock.calls.map(([url]) => url).sort()).toEqual([
    'http://172.18.0.2:32400/',
    'http://172.18.0.3:8096/',
  ])
})
