import type { JobMetadata } from '@/db/schema'

export type JobType =
  'pipeline' | 'quick_discover' | 'subscription' | 'target' | 'playlist' | 'library_sync'
export type SourceStatus = 'ok' | 'error' | 'skipped'

export type SourceResult = {
  status: SourceStatus
  artists?: number
  ms?: number
  error?: string
  reason?: string
  seedsQueried?: number
  seedsWithResults?: number
  skipReasons?: Record<string, number>
}

export type JobRunRow = {
  id: number
  type: string
  status: string
  userId: number | null
  startedAt: Date
  completedAt: Date | null
  durationMs: number | null
  error: string | null
  metadata: JobMetadata
  sourceResults: Record<string, SourceResult> | null
  subscriptionId: number | null
  batchId: number | null
}

export type StartJobParams = {
  type: JobType
  userId?: number
  subscriptionId?: number
  metadata?: JobMetadata
}

export type CompleteJobParams = {
  metadata?: JobMetadata
  sourceResults?: Record<string, SourceResult>
  batchId?: number
}

export interface JobRecorder {
  start(params: StartJobParams): Promise<number>
  /** Keeps a long but healthy run from being marked stuck. */
  recordProgress?(jobId: number): void
  complete(jobId: number, params?: CompleteJobParams): Promise<void>
  fail(jobId: number, error: string): Promise<void>
  cancel(jobId: number): Promise<void>
  markStuck(): Promise<number>
}
