// @vitest-environment node
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { decryptField, encryptField, initEncryption, isEncryptionEnabled } from '@/core/crypto'
import {
  ENCRYPTION_KEY_FILE,
  type EncryptionKeyOptions,
  ensureEncryptionKey,
  getEncryptionKeyFileInUse,
  loadEncryptionKey,
} from '@/core/ops/encryption-key'
import type { OpsDb } from '@/core/ops/types'
import { targets, users } from '@/db/schema'
import { makeTestDb } from '../../helpers/test-db'

vi.setConfig({ testTimeout: 30000, hookTimeout: 30000 })

let db: OpsDb
let close: () => Promise<void>
let dataDir: string
let keyFile: string

beforeAll(async () => {
  const result = await makeTestDb()
  db = result.db as unknown as OpsDb
  close = result.close
})
afterAll(async () => {
  await close?.()
})
beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'digarr-key-'))
  keyFile = join(dataDir, ENCRYPTION_KEY_FILE)
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(async () => {
  await db.execute(sql`TRUNCATE users, targets CASCADE`)
  rmSync(dataDir, { recursive: true, force: true })
  initEncryption(undefined)
  vi.restoreAllMocks()
})

function options(overrides: Partial<EncryptionKeyOptions> = {}): EncryptionKeyOptions {
  return { backend: 'pglite', dataDir, key: undefined, nextKey: undefined, ...overrides }
}

async function boot(opts: EncryptionKeyOptions) {
  loadEncryptionKey(opts)
  await ensureEncryptionKey(db, opts)
}

const encryptedSites: Array<[string, (value: string) => Promise<unknown>]> = [
  [
    'a credential column',
    (v) => db.insert(users).values({ username: 'u', passwordHash: 'x', plexToken: v }),
  ],
  [
    'preferences',
    (v) =>
      db
        .insert(users)
        .values({ username: 'u', passwordHash: 'x', preferences: { fanartApiKey: v } } as never),
  ],
  [
    'a target',
    (v) => db.insert(targets).values({ type: 'plex', name: 'p', config: { token: v } } as never),
  ],
]

async function storeEncrypted(key: string): Promise<string> {
  initEncryption(key)
  const value = encryptField('secret') as string
  await encryptedSites[0]?.[1](value)
  return value
}

describe('generated encryption key', () => {
  it('creates a private key once and reuses it on the next start', async () => {
    await boot(options())

    const key = readFileSync(keyFile, 'utf8')
    expect(key).toMatch(/^[0-9a-f]{64}\n$/)
    expect(statSync(keyFile).mode & 0o777).toBe(0o600)
    expect(readdirSync(dataDir)).toEqual([ENCRYPTION_KEY_FILE])
    expect(getEncryptionKeyFileInUse()).toBe(keyFile)
    const value = encryptField('secret')

    await boot(options())
    expect(readFileSync(keyFile, 'utf8')).toBe(key)
    expect(decryptField(value)).toBe('secret')
  })

  it.each(encryptedSites)(
    'refuses to start without a key when %s is encrypted',
    async (_, store) => {
      initEncryption('lost')
      await store(encryptField('secret') as string)

      await expect(boot(options())).rejects.toThrow(/no encryption key/)
      expect(readdirSync(dataDir)).toEqual([])
    },
  )

  it('refuses an empty key file instead of replacing it', () => {
    writeFileSync(keyFile, '\n')
    expect(() => loadEncryptionKey(options())).toThrow(/is empty/)
  })

  it('prefers a configured key and can still read values saved with the generated one', async () => {
    await boot(options())
    const old = encryptField('secret')

    await boot(options({ key: 'mine' }))
    expect(getEncryptionKeyFileInUse()).toBeNull()
    expect(decryptField(old)).toBe('secret')
    const fresh = encryptField('new')
    initEncryption('mine')
    expect(decryptField(fresh)).toBe('new')
  })

  it('never creates a key for PostgreSQL', async () => {
    await boot(options({ backend: 'postgres' }))
    expect(isEncryptionEnabled()).toBe(false)
    expect(readdirSync(dataDir)).toEqual([])
  })

  it('uses a generated key for PostgreSQL only when the data moved over encrypted', async () => {
    writeFileSync(keyFile, 'generated\n')
    await boot(options({ backend: 'postgres' }))
    expect(isEncryptionEnabled()).toBe(false)

    const value = await storeEncrypted('generated')
    await boot(options({ backend: 'postgres' }))
    expect(decryptField(value)).toBe('secret')
    expect(getEncryptionKeyFileInUse()).toBe(keyFile)
  })
})
