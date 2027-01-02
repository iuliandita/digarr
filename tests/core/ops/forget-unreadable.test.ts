// @vitest-environment node
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { encryptField, initEncryption } from '@/core/crypto'
import { forgetUnreadableCredentials } from '@/core/ops/forget-unreadable'
import type { OpsDb } from '@/core/ops/types'
import { oauthTokens, settings, targets, users } from '@/db/schema'
import { makeTestDb } from '../../helpers/test-db'

vi.setConfig({ testTimeout: 30000, hookTimeout: 30000 })

let db: OpsDb
let close: () => Promise<void>

beforeAll(async () => {
  const result = await makeTestDb()
  db = result.db as unknown as OpsDb
  close = result.close
})
afterAll(async () => {
  initEncryption(undefined)
  await close?.()
})

const enc = (key: string, value: string) => {
  initEncryption(key)
  return encryptField(value) as string
}

it('removes only credentials no key can read, and only when told to', async () => {
  const lost = enc('lost', 'gone')
  const kept = enc('current', 'here')
  const channel = { enabled: true, events: [] }
  await db.insert(settings).values({
    aiApiKey: lost,
    lidarrApiKey: kept,
    preferences: {
      scoreThreshold: 0.5,
      fanartApiKey: lost,
      channels: [
        { ...channel, id: 'a', type: 'telegram', botToken: lost, chatId: '1' },
        { ...channel, id: 'b', type: 'telegram', botToken: kept, chatId: '2' },
      ],
    },
  } as never)
  const [user] = await db
    .insert(users)
    .values({ username: 'u', passwordHash: 'x', plexToken: lost, listenbrainzToken: kept })
    .returning()
  if (!user) throw new Error('Missing user')
  const token = { userId: user.id, expiresAt: new Date() }
  await db.insert(oauthTokens).values([
    { ...token, provider: 'spotify', accessToken: lost, refreshToken: lost },
    { ...token, provider: 'deezer', accessToken: kept },
  ])
  await db.insert(targets).values([
    { type: 'plex', name: 'lost', config: { url: 'http://plex', token: lost } },
    { type: 'plex', name: 'kept', config: { url: 'http://plex', token: kept } },
  ])
  const snapshot = async () => ({
    settings: await db.select().from(settings),
    users: await db.select().from(users),
    tokens: await db.select().from(oauthTokens),
    targets: await db.select().from(targets).orderBy(targets.id),
  })
  const before = await snapshot()

  const listed = await forgetUnreadableCredentials(db, { apply: false })
  expect(listed).toHaveLength(6)
  expect(await snapshot()).toEqual(before)

  expect(await forgetUnreadableCredentials(db, { apply: true })).toEqual(listed)
  const after = await snapshot()
  expect(after.settings[0]).toMatchObject({ aiApiKey: null, lidarrApiKey: kept })
  expect(after.settings[0]?.preferences).toEqual({
    scoreThreshold: 0.5,
    channels: [
      { ...channel, id: 'a', type: 'telegram', botToken: '', chatId: '1', enabled: false },
      { ...channel, id: 'b', type: 'telegram', botToken: kept, chatId: '2' },
    ],
  })
  expect(after.users[0]).toMatchObject({ plexToken: null, listenbrainzToken: kept })
  expect(after.tokens.map((row) => row.provider)).toEqual(['deezer'])
  expect(after.targets).toMatchObject([
    { name: 'lost', config: { url: 'http://plex' }, enabled: false },
    { name: 'kept', config: { url: 'http://plex', token: kept }, enabled: true },
  ])
  expect(await forgetUnreadableCredentials(db, { apply: true })).toEqual([])
})
