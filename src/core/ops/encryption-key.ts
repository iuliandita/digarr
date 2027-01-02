import { randomBytes } from 'node:crypto'
import { closeSync, fsyncSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { sql } from 'drizzle-orm'
import { initEncryption, isEncryptionEnabled } from '@/core/crypto'
import { COLUMN_SITES } from './encryption-sites'
import type { OpsDb } from './types'

export const ENCRYPTION_KEY_FILE = 'digarr-encryption-key'

export type EncryptionKeyOptions = {
  backend: 'postgres' | 'pglite'
  dataDir: string
  key: string | undefined
  nextKey: string | undefined
}

let keyFileInUse: string | null = null

/** Path of the generated key file while it is the active key, for the backup reminder. */
export function getEncryptionKeyFileInUse(): string | null {
  return keyFileInUse
}

function readKeyFile(path: string): string | undefined {
  let content: string
  try {
    content = readFileSync(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
  const key = content.trim()
  if (!key) throw new Error(`The encryption key file ${path} is empty. Restore it from a backup.`)
  return key
}

// Synced to disk before use: credentials are encrypted with it right after.
function createKeyFile(dataDir: string, path: string): string {
  const key = randomBytes(32).toString('hex')
  const tmpPath = `${path}.tmp`
  const file = openSync(tmpPath, 'w', 0o600)
  try {
    writeSync(file, `${key}\n`)
    fsyncSync(file)
  } finally {
    closeSync(file)
  }
  renameSync(tmpPath, path)
  const dir = openSync(dataDir, 'r')
  try {
    fsyncSync(dir)
  } finally {
    closeSync(dir)
  }
  return key
}

/** Call before any DB operation. A configured key always wins over a generated one. */
export function loadEncryptionKey({ backend, dataDir, key, nextKey }: EncryptionKeyOptions): void {
  const path = join(dataDir, ENCRYPTION_KEY_FILE)
  keyFileInUse = null
  if (key) {
    // Values saved with the generated key stay readable after the operator sets their own.
    initEncryption(key, nextKey ?? readKeyFile(path))
    return
  }
  const fileKey = backend === 'pglite' ? readKeyFile(path) : undefined
  initEncryption(fileKey, nextKey)
  if (fileKey) keyFileInUse = path
}

export async function hasEncryptedValues(db: OpsDb): Promise<boolean> {
  const checks = [
    ...COLUMN_SITES.map(
      ({ table, column }) =>
        sql`EXISTS (SELECT 1 FROM ${sql.identifier(table)} WHERE ${sql.identifier(column)} LIKE 'enc:v1:%')`,
    ),
    ...['settings', 'users'].map(
      (table) =>
        sql`EXISTS (SELECT 1 FROM ${sql.identifier(table)} WHERE preferences::text LIKE '%"enc:v1:%')`,
    ),
    sql`EXISTS (SELECT 1 FROM targets WHERE config::text LIKE '%"enc:v1:%')`,
  ]
  const result = await db.execute(sql`SELECT (${sql.join(checks, sql` OR `)}) AS found`)
  return (result.rows[0] as { found?: boolean } | undefined)?.found === true
}

/**
 * Call after migrations. With no key yet, the embedded database gets a generated one next to the
 * data it protects. PostgreSQL does not: Digarr may have no folder there that outlives the container.
 */
export async function ensureEncryptionKey(db: OpsDb, options: EncryptionKeyOptions): Promise<void> {
  if (isEncryptionEnabled()) return
  const path = join(options.dataDir, ENCRYPTION_KEY_FILE)
  const encrypted = await hasEncryptedValues(db)

  if (options.backend === 'postgres') {
    // Moved over from the embedded database, whose generated key encrypted these values.
    const fileKey = encrypted ? readKeyFile(path) : undefined
    if (!fileKey) return
    initEncryption(fileKey, options.nextKey)
    keyFileInUse = path
    console.warn(
      `Using the encryption key in ${path}. Set DIGARR_ENCRYPTION_KEY to its content, so this database no longer depends on that file.`,
    )
    return
  }

  if (encrypted) {
    throw new Error(
      `The database has encrypted credentials, but there is no encryption key. Restore ${path} from a backup, or set DIGARR_ENCRYPTION_KEY to the key you used before. If the key is lost for good, see https://github.com/iuliandita/digarr/blob/main/docs/AUTHENTICATION.md#lost-encryption-key`,
    )
  }
  initEncryption(createKeyFile(options.dataDir, path), options.nextKey)
  keyFileInUse = path
  console.log(
    `Created an encryption key in ${path}. Keep a copy somewhere safe: application backups do not include it.`,
  )
}
