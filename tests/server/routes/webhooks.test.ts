// @vitest-environment node
import { Hono } from 'hono'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Database } from '@/db'
import { getUserById } from '@/db/queries/users'
import { artists, recommendationBatches, recommendations, users } from '@/db/schema'
import { webhookRoutes } from '@/server/routes/webhooks'
import type { HonoEnv } from '@/server/types'
import { makeTestDb } from '../../helpers/test-db'

const notify = vi.hoisted(() => vi.fn(async () => []))
vi.mock('@/core/notifications/album-ready', () => ({ notifyAlbumReady: notify }))
vi.setConfig({ testTimeout: 30000, hookTimeout: 30000 })

const ARTIST = '12345678-1234-1234-1234-123456789abc'
const ALBUM = 'aaaaaaaa-1111-2222-3333-444444444444'
const OTHER_ALBUM = 'bbbbbbbb-1111-2222-3333-444444444444'
const download = (albumMbid: string, extra = {}) => ({
  eventType: 'Download',
  instanceName: 'Lidarr',
  artist: { id: 4, name: 'Artist', mbId: ARTIST, tags: [] },
  album: { id: 9, title: 'Album', mbId: albumMbid },
  trackFiles: [],
  isUpgrade: false,
  ...extra,
})

let db: Database
let close: () => Promise<void>
let app: Hono<HonoEnv>
const post = (body: unknown, user = '1', scope = 'admin') =>
  app.request('/api/v1/webhooks/lidarr', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Test-User': user, 'X-Test-Scope': scope },
    body: JSON.stringify(body),
  })
const importedIds = async () =>
  (await db.select().from(recommendations)).filter((r) => r.importedAt).map((r) => r.id)

beforeAll(async () => {
  const h = await makeTestDb()
  db = h.db as unknown as Database
  close = h.close
  await db.insert(users).values([
    { id: 1, username: 'admin', passwordHash: 'x', isAdmin: true },
    { id: 2, username: 'user', passwordHash: 'x' },
  ])
  await db.insert(artists).values({ id: 1, mbid: ARTIST, name: 'Artist' })
  await db.insert(recommendationBatches).values({ id: 1 })
  app = new Hono<HonoEnv>()
  app.use('*', async (c, next) => {
    c.set('userId', Number(c.req.header('X-Test-User')))
    c.set('apiTokenScope', c.req.header('X-Test-Scope') === 'write' ? 'write' : 'admin')
    await next()
  })
  app.route(
    '/',
    webhookRoutes({ db, getUserById: (id) => getUserById(db, id), getSettings: async () => null }),
  )
})
beforeEach(async () => {
  notify.mockClear()
  await db.delete(recommendations)
  const base = { artistId: 1, batchId: 1, score: 0.9 }
  await db.insert(recommendations).values([
    { ...base, id: 1, userId: 2, status: 'added_to_lidarr' },
    {
      ...base,
      id: 2,
      userId: 1,
      status: 'approved',
      targetActions: { 'slskd-2': { status: 'queued' } },
      kind: 'album',
      recommendedReleaseGroupId: ALBUM,
    },
    { ...base, id: 3, userId: 2, status: 'pending' },
    {
      ...base,
      id: 5,
      userId: 2,
      status: 'approved',
      targetActions: { 'spotify-3': { status: 'added' } },
    },
    {
      ...base,
      id: 4,
      userId: 2,
      status: 'rejected',
      kind: 'album',
      recommendedReleaseGroupId: ALBUM,
    },
  ])
})
afterAll(async () => close())

describe('Lidarr webhook', () => {
  it('marks matching approvals once and notifies each owner', async () => {
    expect(await (await post(download(ALBUM.toUpperCase()))).json()).toEqual({ matched: 2 })
    expect(await importedIds()).toEqual([1, 2])
    await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(2))
    expect(await (await post(download(ALBUM))).json()).toEqual({ matched: 0 })
    expect(notify).toHaveBeenCalledTimes(2)
  })

  it('leaves an album approval alone when another album arrives', async () => {
    expect(await (await post(download(OTHER_ALBUM))).json()).toEqual({ matched: 1 })
    expect(await importedIds()).toEqual([1])
  })

  it.each([
    ['upgrade', download(ALBUM, { isUpgrade: true })],
    ['failed import', download(ALBUM, { eventType: 'ImportFailure' })],
    [
      'Test button',
      {
        eventType: 'Test',
        artist: { id: 1, name: 'Test Name', mbId: 'aaaaa-aaa-aaaa-aaaaaa' },
        albums: [{ id: 123, title: 'Test title' }],
      },
    ],
  ])('accepts and ignores: %s', async (_name, body) => {
    const response = await post(body)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ matched: 0 })
    expect(await importedIds()).toEqual([])
  })

  it.each([
    ['member', '2', [1]],
    ['admin account', '1', [2]],
  ])('limits a write token to its own approvals: %s', async (_name, user, ids) => {
    expect(await (await post(download(ALBUM), user, 'write')).json()).toEqual({ matched: 1 })
    expect(await importedIds()).toEqual(ids)
  })
})
