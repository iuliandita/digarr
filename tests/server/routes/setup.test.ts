// @vitest-environment node

import { describe, expect, it, vi } from 'vitest'
import { envConfig } from '@/config/env'
import {
  SetupAdminRequiredError,
  SetupAlreadyCompleteError,
  SetupOwnerRequiredError,
} from '@/db/queries/setup'
import type { AppDependencies } from '@/server'
import { createApp } from '@/server'
import { makeDeps as makeSharedDeps } from '../../helpers/test-app'

vi.mock('@/config/env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/config/env')>()
  return { ...actual, envConfig: { ...actual.envConfig, authToken: null } }
})

vi.mock('node:dns/promises', () => ({
  lookup: vi.fn(async () => ({ address: '93.184.216.34', family: 4 })),
}))

vi.mock('@/core/sessions', async () => {
  const actual = await vi.importActual<typeof import('@/core/sessions')>('@/core/sessions')
  return {
    ...actual,
    getSession: vi.fn(async (token: string) =>
      token === 'test-session-token' ? { userId: 42, token } : null,
    ),
  }
})

function makeDeps(overrides: Partial<AppDependencies> = {}): AppDependencies {
  return makeSharedDeps({
    storeDb: {} as unknown as AppDependencies['storeDb'],
    scheduler: {} as AppDependencies['scheduler'],
    providerRegistry: {} as unknown as AppDependencies['providerRegistry'],
    isSetupComplete: vi.fn(async () => false),
    getSettings: vi.fn(async () => null),
    completeSetup: vi.fn(async () => ({ id: 1, setupComplete: true })),
    getUserCount: vi.fn(async () => 1),
    ...overrides,
  })
}

const { detectApps } = vi.hoisted(() => ({ detectApps: vi.fn() }))
vi.mock('@/core/detect-apps', () => ({ detectApps }))
vi.mock('@/db/queries/users', async (original) => ({
  ...(await original<typeof import('@/db/queries/users')>()),
  getUserConnections: vi.fn(async () => null),
}))

describe('GET /api/v1/setup/status', () => {
  it('returns setupComplete: false when setup is not done', async () => {
    const app = createApp(makeDeps())
    const res = await app.request('/api/v1/setup/status')
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.setupComplete).toBe(false)
  })

  it('returns setupComplete: true after setup is complete', async () => {
    const app = createApp(makeDeps({ isSetupComplete: async () => true }))
    const res = await app.request('/api/v1/setup/status')
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.setupComplete).toBe(true)
  })
})

describe('POST /api/v1/setup/complete', () => {
  const validBody = {
    lidarrUrl: 'http://lidarr:8686',
    lidarrApiKey: 'abc123',
    aiProvider: 'ollama',
    aiModel: 'llama3',
  }

  it('accepts authenticated admin setup with Lidarr and returns 204', async () => {
    const app = createApp(makeDeps())
    const res = await app.request('/api/v1/setup/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-session-token' },
      body: JSON.stringify(validBody),
    })
    expect(res.status).toBe(204)
  })

  it('calls completeSetup with the config', async () => {
    const completeSetup = vi.fn(async () => ({ id: 1, setupComplete: true }))
    const app = createApp(makeDeps({ completeSetup }))
    await app.request('/api/v1/setup/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-session-token' },
      body: JSON.stringify(validBody),
    })
    expect(completeSetup).toHaveBeenCalledTimes(1)
  })

  it('rejects missing lidarrUrl with 400', async () => {
    const app = createApp(makeDeps())
    const { lidarrUrl: _, ...body } = validBody
    const res = await app.request('/api/v1/setup/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-session-token' },
      body: JSON.stringify(body),
    })
    expect(res.status).toBe(400)
  })

  it('rejects missing lidarrApiKey with 400', async () => {
    const app = createApp(makeDeps())
    const { lidarrApiKey: _, ...body } = validBody
    const res = await app.request('/api/v1/setup/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-session-token' },
      body: JSON.stringify(body),
    })
    expect(res.status).toBe(400)
  })

  it('rejects missing aiProvider with 400', async () => {
    const app = createApp(makeDeps())
    const { aiProvider: _, ...body } = validBody
    const res = await app.request('/api/v1/setup/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-session-token' },
      body: JSON.stringify(body),
    })
    expect(res.status).toBe(400)
  })

  it('rejects missing aiModel with 400', async () => {
    const app = createApp(makeDeps())
    const { aiModel: _, ...body } = validBody
    const res = await app.request('/api/v1/setup/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-session-token' },
      body: JSON.stringify(body),
    })
    expect(res.status).toBe(400)
  })

  it('accepts anonymous AI-only setup with no users or legacy token', async () => {
    const app = createApp(makeDeps({ getUserCount: vi.fn(async () => 0) }))
    const body = {
      aiProvider: 'ollama',
      aiModel: 'llama3',
    }
    const res = await app.request('/api/v1/setup/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    expect(res.status).toBe(204)
  })

  it.each([
    { authenticated: false, status: 401 },
    { authenticated: true, status: 403 },
  ])('rejects AI-only setup after registration with $status', async ({ authenticated, status }) => {
    const deps = makeDeps()
    const admin = await deps.getUserById(42)
    if (!admin) throw new Error('Test admin unavailable')
    vi.mocked(deps.getUserById).mockResolvedValue({ ...admin, id: 42, isAdmin: false })
    const res = await createApp(deps).request('/api/v1/setup/complete', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(authenticated ? { Authorization: 'Bearer test-session-token' } : {}),
      },
      body: JSON.stringify({ aiProvider: 'ollama', aiModel: 'llama3', skipTlsVerify: true }),
    })
    expect(res.status).toBe(status)
    expect(res.headers.get('content-type')).toContain('application/problem+json')
    expect(deps.completeSetup).not.toHaveBeenCalled()
  })

  it('rejects anonymous AI-only bootstrap when a legacy token is configured', async () => {
    Object.defineProperty(envConfig, 'authToken', { value: 'legacy-secret' })
    try {
      const deps = makeDeps({ getUserCount: vi.fn(async () => 0) })
      const res = await createApp(deps).request('/api/v1/setup/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aiProvider: 'ollama', aiModel: 'llama3' }),
      })
      expect(res.status).toBe(401)
      expect(deps.completeSetup).not.toHaveBeenCalled()
    } finally {
      Object.defineProperty(envConfig, 'authToken', { value: null })
    }
  })

  it('accepts setup without an AI provider (#887)', async () => {
    const completeSetup = vi.fn(async () => ({ id: 1, setupComplete: true }))
    const app = createApp(makeDeps({ completeSetup }))
    for (const body of [{}, { aiProvider: ' ' }]) {
      const anonymous = await app.request('/api/v1/setup/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      expect(anonymous.status).toBe(401)
    }

    const res = await app.request('/api/v1/setup/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-session-token' },
      body: JSON.stringify({}),
    })
    expect(res.status).toBe(204)
    expect(completeSetup).toHaveBeenCalledTimes(1)
    expect(completeSetup).toHaveBeenCalledWith({}, expect.anything())
  })

  it('strips legacy listening-source fields before persisting setup', async () => {
    const completeSetup = vi.fn(async () => ({ id: 1, setupComplete: true }))
    const app = createApp(makeDeps({ completeSetup }))
    const body = {
      ...validBody,
      listenbrainzUsername: 'legacy-lb',
      listenbrainzToken: 'legacy-token',
      lastfmUsername: 'legacy-lastfm',
      lastfmApiKey: 'legacy-key',
    }
    const res = await app.request('/api/v1/setup/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-session-token' },
      body: JSON.stringify(body),
    })
    expect(res.status).toBe(204)
    expect(completeSetup).toHaveBeenCalledWith(
      {
        lidarrUrl: 'http://lidarr:8686',
        lidarrApiKey: 'abc123',
        aiProvider: 'ollama',
        aiModel: 'llama3',
      },
      { userId: 42 },
    )
  })

  it('rejects emby fields when apiKey or userId are missing', async () => {
    const app = createApp(makeDeps())
    const res = await app.request('/api/v1/setup/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-session-token' },
      body: JSON.stringify({
        embyUrl: 'http://emby:8096',
        aiProvider: 'ollama',
        aiModel: 'llama3',
      }),
    })
    expect(res.status).toBe(400)
  })

  it('hands Emby credentials and ownership to atomic completion', async () => {
    const deps = makeDeps()
    const res = await createApp(deps).request('/api/v1/setup/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-session-token' },
      body: JSON.stringify({
        embyUrl: 'http://emby:8096',
        embyApiKey: 'key',
        embyUserId: 'user-1',
        skipTlsVerify: true,
        aiProvider: 'ollama',
        aiModel: 'llama3',
      }),
    })
    expect(res.status).toBe(204)
    expect(deps.completeSetup).toHaveBeenCalledWith(
      { skipTlsVerify: true, aiProvider: 'ollama', aiModel: 'llama3' },
      { userId: 42, emby: { url: 'http://emby:8096', apiKey: 'key', userId: 'user-1' } },
    )
    expect(deps.targetQueries.createTarget).not.toHaveBeenCalled()
  })

  it.each([
    { lidarrUrl: 'http://lidarr:8686', lidarrApiKey: 'key' },
    { embyUrl: 'http://emby:8096', embyApiKey: 'key', embyUserId: 'user-1' },
    { plexUrl: 'http://plex:32400', plexToken: 'token' },
    { slskdUrl: 'http://slskd:5030' },
  ])('requires an owner for requested services before writes: %o', async (service) => {
    const deps = makeDeps()
    const res = await createApp(deps).request('/api/v1/setup/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ aiProvider: 'ollama', aiModel: 'llama3', ...service }),
    })
    expect(res.status).toBe(401)
    expect(deps.completeSetup).not.toHaveBeenCalled()
    expect(deps.targetQueries.createTarget).not.toHaveBeenCalled()
  })

  it.each([
    { error: new Error('private-api-key'), status: 500 },
    { error: new SetupOwnerRequiredError(), status: 401 },
    { error: new SetupAdminRequiredError(), status: 403 },
    { error: new SetupAlreadyCompleteError(), status: 409 },
  ])('reports persistence failures safely with status $status', async ({ error, status }) => {
    const secret = 'private-api-key'
    const deps = makeDeps({ completeSetup: vi.fn().mockRejectedValue(error) })
    const res = await createApp(deps).request('/api/v1/setup/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-session-token' },
      body: JSON.stringify({ ...validBody, lidarrApiKey: secret }),
    })
    expect(res.status).toBe(status)
    if (status !== 409)
      expect(res.headers.get('content-type')).toContain('application/problem+json')
    const response = await res.json()
    if (status === 500) expect(response).toEqual(expect.objectContaining({ code: 'setup.failed' }))
    expect(JSON.stringify(response)).not.toContain(secret)
  })

  it.each([
    { embyUrl: 'http://127.0.0.1:8096', embyApiKey: 'key', embyUserId: 'user-1' },
    { plexUrl: 'http://169.254.169.254', plexToken: 'token' },
    { slskdUrl: 'file:///etc/passwd' },
    { plexUrl: 'http://plex:32400' },
    { slskdUrl: 'http://slskd:5030', slskdLidarrDownloadPath: '/downloads' },
  ])('rejects app details that could not work: %o', async (fields) => {
    const deps = makeDeps()
    const res = await createApp(deps).request('/api/v1/setup/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-session-token' },
      body: JSON.stringify(fields),
    })
    expect(res.status).toBe(400)
    expect(deps.completeSetup).not.toHaveBeenCalled()
  })
})

describe('connection checks before setup is complete', () => {
  const signedIn = { Authorization: 'Bearer test-session-token' }

  it.each([
    { name: 'anonymous first run', users: 0, isAdmin: true, headers: {}, probe: 403, detect: 401 },
    {
      name: 'signed-in admin',
      users: 1,
      isAdmin: true,
      headers: signedIn,
      probe: 400,
      detect: 200,
    },
    { name: 'non-admin', users: 1, isAdmin: false, headers: signedIn, probe: 403, detect: 403 },
  ])('$name', async ({ users, isAdmin, headers, probe, detect }) => {
    detectApps.mockResolvedValue([{ id: 'plex', url: 'http://plex:32400' }])
    const app = createApp(
      makeDeps({
        getUserCount: vi.fn(async () => users),
        getUserById: vi.fn(async () => ({ id: 42, isAdmin }) as never),
      }),
    )
    // 400 is the probe's own "missing URL" answer, so the request got past both guards.
    const probeRes = await app.request('/api/v1/settings/test/slskd', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: '{}',
    })
    expect(probeRes.status).toBe(probe)
    const detectRes = await app.request('/api/v1/setup/detect', { headers })
    expect(detectRes.status).toBe(detect)
    expect(detectApps).toHaveBeenCalledTimes(detect === 200 ? 1 : 0)
  })
})
