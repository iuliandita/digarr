// @vitest-environment node
import { PGlite } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/pglite'
import { migrate } from 'drizzle-orm/pglite/migrator'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
import { createJobRecorder } from '@/core/jobs/recorder'
import type { Database } from '@/db'
import * as schema from '@/db/schema'

const MINUTE = 60_000
const client = new PGlite()
const db = drizzle(client, { schema })

beforeAll(async () => {
  await migrate(db, { migrationsFolder: './drizzle' })
}, 120_000)
afterEach(() => {
  vi.restoreAllMocks()
})
afterAll(async () => {
  await client.close()
})

async function statusOf(id: number) {
  const [row] = await db.select().from(schema.jobRuns).where(eq(schema.jobRuns.id, id))
  return row?.status
}

it('marks a long scan stuck only once it stops reporting progress', async () => {
  const recorder = createJobRecorder(db as unknown as Database)
  const active = await recorder.start({ type: 'pipeline' })
  const silent = await recorder.start({ type: 'pipeline' })
  const startedAt = Date.now()
  const clock = vi.spyOn(Date, 'now')

  clock.mockReturnValue(startedAt + 74 * MINUTE)
  recorder.recordProgress?.(active)
  clock.mockReturnValue(startedAt + 75 * MINUTE)

  expect(await recorder.markStuck()).toBe(1)
  expect(await statusOf(active)).toBe('running')
  expect(await statusOf(silent)).toBe('stuck')

  clock.mockReturnValue(startedAt + 85 * MINUTE)
  expect(await recorder.markStuck()).toBe(1)
  expect(await statusOf(active)).toBe('stuck')
})
