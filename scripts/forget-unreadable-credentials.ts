#!/usr/bin/env bun

// Recovery for a lost encryption key, see docs/AUTHENTICATION.md#encryption-key.
// Lists what would be removed; pass --confirm to remove it. Stop Digarr first.

import { envConfig } from '../src/config/env'
import { loadEncryptionKey } from '../src/core/ops/encryption-key'
import { forgetUnreadableCredentials } from '../src/core/ops/forget-unreadable'
import { closeDb, db, dbBackend } from '../src/db'
import { getPgliteDataDir } from '../src/db/backend'

const apply = process.argv.includes('--confirm')

try {
  loadEncryptionKey({
    backend: dbBackend,
    dataDir: getPgliteDataDir(),
    key: envConfig.encryptionKey,
    nextKey: envConfig.encryptionKeyNext,
  })
  const found = await forgetUnreadableCredentials(db, { apply })
  for (const place of found) console.log(`  ${place}`)
  if (found.length === 0) {
    console.log('Every encrypted credential can be read. Nothing to remove.')
  } else if (apply) {
    console.log(
      `Removed ${found.length} unreadable credential(s). Start Digarr and enter them again.`,
    )
  } else {
    console.log(
      `${found.length} credential(s) cannot be read with the current key. Nothing was changed. Run again with --confirm to remove them.`,
    )
  }
} catch (error) {
  console.error('Could not check the saved credentials:', error)
  process.exitCode = 1
} finally {
  await closeDb()
}
