// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'
import { createSession } from '@/core/sessions'
import type { SettingsRow } from '@/db/queries/settings'
import type { TargetRow } from '@/db/queries/targets'
import { createTestApp } from '../../helpers/test-app'

const { checkServices } = vi.hoisted(() => ({
  checkServices: vi.fn(async (_probes: Array<{ id: string; test: () => unknown }>) => []),
}))

vi.mock('@/core/ops/check-setup', async () => ({
  ...(await vi.importActual<object>('@/core/ops/check-setup')),
  checkServices,
}))
vi.mock('@/db/queries/users', async () => ({
  ...(await vi.importActual<object>('@/db/queries/users')),
  getUserConnections: vi.fn(async () => ({
    jellyfinUrl: 'http://jellyfin:8096',
    jellyfinApiKey: 'key',
    plexUrl: 'http://plex:32400',
  })),
}))

const token = 'check-setup-session'
const headers = { Authorization: `Bearer ${token}` }
const path = '/api/v1/admin/check-setup'

beforeEach(async () => {
  vi.clearAllMocks()
  await createSession(1, token)
})

function target(id: number, type: string, config: Record<string, unknown>, enabled = true) {
  return { id, type, name: type, config, enabled, userId: 1 } as TargetRow
}

it('checks every configured service once and hands slskd its linked Lidarr', async () => {
  const { app, deps } = createTestApp({
    getSettings: vi.fn(
      async () => ({ lidarrUrl: 'http://lidarr:8686', lidarrApiKey: 'key' }) as SettingsRow,
    ),
  })
  deps.targetQueries.getAllTargets = vi.fn(async () => [
    target(1, 'lidarr', { useServerConnection: true }),
    target(2, 'slskd', { url: 'http://slskd:5030', lidarrTargetId: 1 }),
    target(3, 'navidrome-playlist', { url: 'http://navidrome:4533' }, false),
    target(4, 'spotify-playlist', {}),
  ])
  deps.testTargetConnection = vi.fn(async () => ({ success: true, message: '' }))

  const res = await app.request(`${path}?origin=https://digarr.example.com/`, { headers })
  expect(res.status).toBe(200)
  const { checks } = (await res.json()) as { checks: Array<{ id: string }> }
  expect(checks.map((check) => check.id)).toEqual(['address', 'cookies', 'backup-folder'])

  const probes = checkServices.mock.calls[0]?.[0] ?? []
  // Plex has no token saved and the first target is the Lidarr from settings.
  expect(probes.map((probe) => probe.id)).toEqual(['lidarr', 'jellyfin', 'target-2'])
  await probes[2]?.test()
  expect(deps.testTargetConnection).toHaveBeenCalledWith(
    'slskd',
    expect.anything(),
    expect.objectContaining({ url: 'http://lidarr:8686', apiKey: 'key' }),
  )
})

it('rejects an origin that is not a web address', async () => {
  const { app } = createTestApp()
  const res = await app.request(`${path}?origin=javascript:alert(1)`, { headers })
  expect(res.status).toBe(400)
  expect(checkServices).not.toHaveBeenCalled()
})

it('is for admins only', async () => {
  const { app } = createTestApp({
    getUserById: vi.fn(async () => ({ id: 1, isAdmin: false })) as never,
  })
  expect((await app.request(path, { headers })).status).toBe(403)
  expect(checkServices).not.toHaveBeenCalled()
})
