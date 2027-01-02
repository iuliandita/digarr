import { sql } from 'drizzle-orm'
import {
  decryptField,
  encryptedChannelFieldsFor,
  isEncryptionEnabled,
  SENSITIVE_TARGET_CONFIG,
} from '@/core/crypto'
import { COLUMN_SITES, NESTED_SITES } from './encryption-sites'
import type { OpsDb } from './types'

type JsonObject = Record<string, unknown>

function isUnreadable(value: unknown): boolean {
  if (typeof value !== 'string' || !value.startsWith('enc:v1:')) return false
  if (!isEncryptionEnabled()) return true
  try {
    return decryptField(value) === value
  } catch {
    return true
  }
}

function unreadableKeys(obj: JsonObject, keys: readonly string[]): string[] {
  return keys.filter((key) => isUnreadable(obj[key]))
}

function without(obj: JsonObject, keys: readonly string[]): JsonObject {
  return Object.fromEntries(Object.entries(obj).filter(([key]) => !keys.includes(key)))
}

/**
 * Last resort after the encryption key is lost: startup cannot read the settings then. Removes only
 * values no configured key can decrypt, and turns off the channels and targets that lose one.
 * Returns where they were found; changes nothing unless `apply` is set.
 */
export async function forgetUnreadableCredentials(
  db: OpsDb,
  { apply }: { apply: boolean },
): Promise<string[]> {
  return db.transaction(async (tx) => {
    const found: string[] = []
    const connections = new Set<number>()

    for (const { table, column } of COLUMN_SITES) {
      const t = sql.identifier(table)
      const c = sql.identifier(column)
      const rows = (
        await tx.execute(sql`SELECT id, ${c} AS v FROM ${t} WHERE ${c} LIKE 'enc:v1:%'`)
      ).rows as Array<{ id: number; v: string }>
      for (const row of rows) {
        if (!isUnreadable(row.v)) continue
        // A provider connection is useless without its tokens, and access_token cannot be null.
        if (table === 'oauth_tokens') {
          if (!connections.has(row.id)) found.push(`${table} id=${row.id}`)
          connections.add(row.id)
        } else {
          found.push(`${table}.${column} id=${row.id}`)
        }
        if (!apply) continue
        await tx.execute(
          table === 'oauth_tokens'
            ? sql`DELETE FROM ${t} WHERE id = ${row.id}`
            : sql`UPDATE ${t} SET ${c} = NULL WHERE id = ${row.id}`,
        )
      }
    }

    for (const table of ['settings', 'users']) {
      const t = sql.identifier(table)
      const rows = (
        await tx.execute(sql`SELECT id, preferences FROM ${t} WHERE preferences IS NOT NULL`)
      ).rows as Array<{ id: number; preferences: JsonObject }>
      const keys = NESTED_SITES.filter((site) => site.table === table).map(
        (site) => site.path[0] as string,
      )
      for (const row of rows) {
        const before = found.length
        const lost = unreadableKeys(row.preferences, keys)
        for (const key of lost) found.push(`${table}.preferences.${key} id=${row.id}`)
        const next = without(row.preferences, lost)
        if (Array.isArray(next.channels)) {
          next.channels = (next.channels as JsonObject[]).map((channel, index) => {
            const fields = unreadableKeys(channel, encryptedChannelFieldsFor(String(channel.type)))
            if (fields.length === 0) return channel
            found.push(`${table}.preferences.channels[${index}] id=${row.id}`)
            return {
              ...channel,
              ...Object.fromEntries(fields.map((field) => [field, ''])),
              enabled: false,
            }
          })
        }
        if (apply && found.length > before) {
          await tx.execute(
            sql`UPDATE ${t} SET preferences = ${JSON.stringify(next)}::jsonb WHERE id = ${row.id}`,
          )
        }
      }
    }

    const targets = (await tx.execute(sql`SELECT id, config FROM targets`)).rows as Array<{
      id: number
      config: JsonObject
    }>
    for (const row of targets) {
      const lost = unreadableKeys(row.config, SENSITIVE_TARGET_CONFIG)
      if (lost.length === 0) continue
      found.push(`targets.config.${lost.join(',')} id=${row.id}`)
      if (!apply) continue
      await tx.execute(
        sql`UPDATE targets SET config = ${JSON.stringify(without(row.config, lost))}::jsonb, enabled = false WHERE id = ${row.id}`,
      )
    }

    return found
  })
}
