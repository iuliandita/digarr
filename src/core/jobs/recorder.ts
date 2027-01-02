import { and, eq, lt, notInArray, sql } from 'drizzle-orm'
import type { Database } from '@/db'
import { jobRuns, recommendationBatches } from '@/db/schema'
import { classifyFailure } from './failure-scope'
import type { CompleteJobParams, JobRecorder, StartJobParams } from './types'

// drizzle error text embeds the full SQL and every bound param; never persist or show it.
const DB_ERROR_MESSAGE = 'Database error - see server logs for details'

function sanitizeJobError(error: string): string {
  return /^Failed query:/i.test(error.trimStart()) ? DB_ERROR_MESSAGE : error
}

// Measured from the last reported progress, or from the start for jobs that report none.
const STUCK_THRESHOLDS_MS: Record<string, number> = {
  pipeline: 10 * 60 * 1000,
  quick_discover: 5 * 60 * 1000,
  subscription: 5 * 60 * 1000,
  target: 2 * 60 * 1000,
  // Track resolution is rate-limited to ~1.4s per artist, so a 100-artist Audition takes over 2 min.
  playlist: 15 * 60 * 1000,
  library_sync: 90 * 60 * 1000,
}

export const INTERRUPTED_JOB_ERROR = 'Interrupted by a server restart'

// Every job type runs in-process, so a row still 'running' from before this boot belongs to a
// dead process. Assumes one app replica (documented); a second live replica's jobs would be hit.
// The startedAt cutoff keeps work that started after boot safe from this late-landing update.
export async function markInterruptedJobs(db: Database, bootedAt = new Date()): Promise<number> {
  const jobs = await db
    .update(jobRuns)
    .set({
      status: 'failed',
      completedAt: bootedAt,
      durationMs: sql<number>`ROUND(EXTRACT(EPOCH FROM (${bootedAt.toISOString()}::timestamptz - ${jobRuns.startedAt})) * 1000)::integer`,
      error: INTERRUPTED_JOB_ERROR,
    })
    .where(and(eq(jobRuns.status, 'running'), lt(jobRuns.startedAt, bootedAt)))
    .returning({ id: jobRuns.id })
  await db
    .update(recommendationBatches)
    .set({ status: 'failed' })
    .where(
      and(
        eq(recommendationBatches.status, 'running'),
        lt(recommendationBatches.createdAt, bootedAt),
      ),
    )
  return jobs.length
}

export function createJobRecorder(db: Database): JobRecorder {
  // In memory because every job runs in this process.
  const lastProgressAt = new Map<number, number>()

  return {
    async start(params: StartJobParams): Promise<number> {
      const rows = await db
        .insert(jobRuns)
        .values({
          type: params.type,
          status: 'running',
          userId: params.userId ?? null,
          subscriptionId: params.subscriptionId ?? null,
          metadata: params.metadata ?? {},
        })
        .returning({ id: jobRuns.id })
      const row = rows[0]
      if (!row) throw new Error('insertJobRun: no row returned')
      return row.id
    },

    recordProgress(jobId: number): void {
      lastProgressAt.set(jobId, Date.now())
    },

    async complete(jobId: number, params?: CompleteJobParams): Promise<void> {
      lastProgressAt.delete(jobId)
      const now = new Date()
      await db
        .update(jobRuns)
        .set({
          status: 'completed',
          completedAt: now,
          durationMs: sql<number>`ROUND(EXTRACT(EPOCH FROM (NOW() - ${jobRuns.startedAt})) * 1000)::integer`,
          ...(params?.metadata != null
            ? {
                metadata: sql`${jobRuns.metadata} || ${JSON.stringify(params.metadata)}::jsonb`,
              }
            : {}),
          ...(params?.sourceResults !== undefined
            ? { sourceResults: params.sourceResults as unknown }
            : {}),
          ...(params?.batchId !== undefined ? { batchId: params.batchId } : {}),
        })
        .where(eq(jobRuns.id, jobId))
    },

    async fail(jobId: number, error: string): Promise<void> {
      lastProgressAt.delete(jobId)
      const MAX_ERROR_LENGTH = 2048
      const safeError = sanitizeJobError(error)
      if (safeError !== error) console.error(`[jobs] job ${jobId} failed:`, error)
      const truncatedError =
        safeError.length > MAX_ERROR_LENGTH
          ? `${safeError.slice(0, MAX_ERROR_LENGTH)}...`
          : safeError
      const now = new Date()
      const failureScope = classifyFailure(safeError)
      await db
        .update(jobRuns)
        .set({
          status: 'failed',
          completedAt: now,
          durationMs: sql<number>`ROUND(EXTRACT(EPOCH FROM (NOW() - ${jobRuns.startedAt})) * 1000)::integer`,
          error: truncatedError,
          ...(failureScope
            ? { metadata: sql`${jobRuns.metadata} || ${JSON.stringify({ failureScope })}::jsonb` }
            : {}),
        })
        .where(eq(jobRuns.id, jobId))
    },

    async cancel(jobId: number): Promise<void> {
      lastProgressAt.delete(jobId)
      const now = new Date()
      await db
        .update(jobRuns)
        .set({
          status: 'cancelled',
          completedAt: now,
          durationMs: sql<number>`ROUND(EXTRACT(EPOCH FROM (NOW() - ${jobRuns.startedAt})) * 1000)::integer`,
        })
        .where(eq(jobRuns.id, jobId))
    },

    async markStuck(): Promise<number> {
      let totalMarked = 0
      for (const [type, thresholdMs] of Object.entries(STUCK_THRESHOLDS_MS)) {
        const cutoff = new Date(Date.now() - thresholdMs)
        const active = [...lastProgressAt]
          .filter(([, at]) => at >= cutoff.getTime())
          .map(([id]) => id)
        try {
          const result = await db
            .update(jobRuns)
            .set({ status: 'stuck' })
            .where(
              and(
                eq(jobRuns.type, type),
                eq(jobRuns.status, 'running'),
                lt(jobRuns.startedAt, cutoff),
                active.length > 0 ? notInArray(jobRuns.id, active) : undefined,
              ),
            )
            .returning({ id: jobRuns.id })
          if (result.length > 0) {
            console.warn(`[jobs] Marked ${result.length} stuck ${type} job(s)`)
            totalMarked += result.length
          }
        } catch (err) {
          console.error(`[jobs] Failed to mark stuck ${type} jobs:`, err)
        }
      }
      return totalMarked
    },
  }
}
