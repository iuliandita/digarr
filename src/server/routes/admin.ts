import { Hono } from 'hono'
import { createBackupSnapshot, PartialBackupConflictError, restoreBackup } from '@/core/ops/backup'
import { getEncryptionKeyFileInUse } from '@/core/ops/encryption-key'
import {
  aiReasoningAudit,
  clearImageFailures,
  dedupeRepair,
  getAiAuditStatus,
  purgeSessions,
  rebuildGenres,
  rescoreRecommendations,
} from '@/core/ops/hygiene'
import { MigrateBackendError, migrateBackend } from '@/core/ops/migrate-backend'
import type { BackupFile, OpsDb } from '@/core/ops/types'
import { getPendingMigrations } from '@/core/ops/upgrade'
import { waitForGenreWarmers } from '@/core/pipeline/genre-backfill'
import { isValidStatus } from '@/core/recommendations/statuses'
import { logAndSanitize } from '@/core/validation'
import { assertSafePglitePath, classifyTargetError, connectTarget } from '@/db/connect'
import { mergePreferences, type Preferences } from '@/db/schema'
import { problem } from '@/server/helpers/problem'
import { setMaintenance } from '@/server/maintenance'
import { backupFileSchema } from '@/server/schemas/admin'
import { migrateRequestSchema, migrateTargetSchema } from '@/server/schemas/migrate'
import type { HonoEnv } from '@/server/types'

export interface AdminDeps {
  db: OpsDb
  isPipelineRunning: () => boolean
  getUserById: (
    id: number,
  ) => Promise<{ isAdmin: boolean; preferences?: Partial<Preferences> | null } | null>
  getSettings: () => Promise<{ preferences?: Partial<Preferences> | null } | null>
  generateReasoning?: (artistName: string, genres: string[]) => Promise<string>
}

// Single in-flight migration at a time. The route is exempt from the maintenance
// lock (so the operator can drive it), so this flag is what blocks a second
// concurrent migration POST. Single-process, same rationale as the rate limiters.
let migrationInProgress = false

export function adminRoutes(deps: AdminDeps) {
  const router = new Hono<HonoEnv>()

  // POST /api/v1/admin/backup - download backup JSON
  router.post('/api/v1/admin/backup', async (c) => {
    const includeCaches = c.req.query('includeCaches') === 'true'
    const backup = await createBackupSnapshot(deps.db, { includeCaches })
    const json = JSON.stringify(backup, null, 2)
    const timestamp = new Date().toISOString().slice(0, 10)
    const suffix = includeCaches ? '-with-caches' : ''

    return new Response(json, {
      headers: {
        'Content-Type': 'application/json',
        'Content-Disposition': `attachment; filename="digarr-backup-${timestamp}${suffix}.json"`,
      },
    })
  })

  // POST /api/v1/admin/restore - upload and restore backup JSON.
  // Dual-format (multipart + raw JSON) rules out zJson middleware; we parse
  // then validate with the same schema in-handler. Zod catches prototype
  // pollution, missing top-level keys, and non-array table payloads before
  // restoreBackup touches the DB.
  router.post('/api/v1/admin/restore', async (c) => {
    const force = c.req.query('force') === 'true'
    const confirm = c.req.query('confirm') === 'true'
    if (!confirm) {
      return c.json(
        {
          error: 'Restore overwrites existing data. Re-submit with ?confirm=true to acknowledge.',
          code: 'confirmation_required' as const,
        },
        400,
      )
    }
    const contentType = c.req.header('content-type') ?? ''

    let raw: unknown
    try {
      if (contentType.includes('multipart/form-data')) {
        const form = await c.req.formData()
        const file = form.get('file')
        if (!file || !(file instanceof File)) {
          return c.json({ error: 'No file provided' }, 400)
        }
        const text = await file.text()
        raw = JSON.parse(text)
      } else {
        raw = await c.req.json()
      }
    } catch {
      return c.json({ error: 'Invalid backup file format' }, 400)
    }

    const parsed = backupFileSchema.safeParse(raw)
    if (!parsed.success) {
      const first = parsed.error.issues[0]
      const where = first?.path.length ? first.path.join('.') : 'root'
      const message = `Invalid backup file structure at ${where}: ${first?.message ?? 'unknown'}`
      return problem(c, 'validation-failed', 'Validation failed', 400, message, {
        code: 'validation_failed',
        details: parsed.error.issues.map((i) => ({
          path: i.path,
          code: i.code,
          message: i.message,
        })),
        error: message,
      })
    }
    const backup: BackupFile = parsed.data as BackupFile

    let result: Awaited<ReturnType<typeof restoreBackup>>
    try {
      result = await restoreBackup(deps.db, backup, { force })
    } catch (err) {
      if (err instanceof PartialBackupConflictError) {
        return c.json(
          {
            error: err.message,
            code: 'partial_backup_conflict' as const,
            affectedTables: err.affectedTables,
          },
          422,
        )
      }
      const message = logAndSanitize(err, 'admin-restore')
      return c.json({ error: `Restore failed (rolled back): ${message}` }, 500)
    }

    if (result.encryptionMismatch && !force) {
      return c.json(
        {
          error: 'Encryption key mismatch',
          affectedFields: result.affectedEncryptedFields,
          hint: 'Add ?force=true to restore anyway. Encrypted fields will need re-entry.',
        },
        409,
      )
    }

    return c.json(result)
  })

  // GET /api/v1/admin/backup/last - last auto-backup metadata and the key file backups leave out
  router.get('/api/v1/admin/backup/last', async (c) => {
    const status = await getPendingMigrations(deps.db)
    return c.json({
      lastAutoBackup: status.lastAutoBackup,
      encryptionKeyFile: getEncryptionKeyFileInUse(),
    })
  })

  // GET /api/v1/admin/migrations/pending - pending migration status
  router.get('/api/v1/admin/migrations/pending', async (c) => {
    const status = await getPendingMigrations(deps.db)
    return c.json(status)
  })

  // ── Hygiene endpoints ─────────────────────────

  router.post('/api/v1/admin/hygiene/clear-image-failures', async (c) => {
    const olderThan = c.req.query('olderThan')
    let days: number | undefined
    if (olderThan) {
      const match = olderThan.match(/^(\d+)d$/)
      if (match?.[1]) days = Number.parseInt(match[1], 10)
    }
    const result = await clearImageFailures(deps.db, days)
    return c.json(result)
  })

  router.post('/api/v1/admin/hygiene/rebuild-genres', async (c) => {
    const result = await rebuildGenres(deps.db)
    return c.json(result)
  })

  router.post('/api/v1/admin/hygiene/rescore', async (c) => {
    const userId = c.get('userId')
    if (!userId) return c.json({ error: 'No user context' }, 400)

    const user = await deps.getUserById(userId)
    const prefs = mergePreferences(user?.preferences)
    const statusParam = c.req.query('status') ?? 'pending'
    const statuses = statusParam.split(',').filter((s) => isValidStatus(s))
    if (statuses.length === 0) {
      return c.json({ error: 'No valid status values provided' }, 400)
    }

    const result = await rescoreRecommendations(deps.db, userId, prefs.scoringWeights, statuses)
    return c.json(result)
  })

  router.post('/api/v1/admin/hygiene/dedupe', async (c) => {
    const result = await dedupeRepair(deps.db)
    return c.json(result)
  })

  router.post('/api/v1/admin/hygiene/ai-audit', async (c) => {
    const autoFix = c.req.query('autoFix') === 'true'

    const result = await aiReasoningAudit(
      deps.db,
      autoFix && deps.generateReasoning
        ? { enabled: true, generateReasoning: deps.generateReasoning }
        : undefined,
    )

    if (result.autoFixStarted) {
      return c.json(result, 202)
    }
    return c.json(result)
  })

  router.get('/api/v1/admin/hygiene/ai-audit/results', async (c) => {
    return c.json(getAiAuditStatus())
  })

  router.post('/api/v1/admin/hygiene/purge-sessions', async (c) => {
    const result = await purgeSessions(deps.db)
    return c.json(result)
  })

  // POST /api/v1/admin/migrate-backend/test - validate target reachability.
  // For PGlite this is NON-DESTRUCTIVE: assertSafePglitePath validates containment
  // without creating the database file.
  router.post('/api/v1/admin/migrate-backend/test', async (c) => {
    const parsed = migrateTargetSchema.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success)
      return problem(c, 'validation-failed', 'Validation failed', 400, 'Invalid target', {
        code: 'validation_failed',
        details: parsed.error.issues.map((i) => ({
          path: i.path,
          code: i.code,
          message: i.message,
        })),
        error: 'Invalid target',
      })
    try {
      if (parsed.data.backend === 'pglite') {
        const abs = assertSafePglitePath(parsed.data.path)
        return c.json({ ok: true, backend: 'pglite', description: `PGlite file at ${abs}` })
      }
      const conn = await connectTarget(parsed.data)
      try {
        await conn.ping()
        return c.json({ ok: true, backend: 'postgres', description: conn.describe() })
      } finally {
        await conn.close()
      }
    } catch (err) {
      return c.json(
        { ok: false, code: classifyTargetError(err), error: logAndSanitize(err, 'migrate-test') },
        502,
      )
    }
  })

  // POST /api/v1/admin/migrate-backend - copy all data into target backend.
  router.post('/api/v1/admin/migrate-backend', async (c) => {
    const parsed = migrateRequestSchema.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success)
      return problem(c, 'invalid-request', 'Invalid request', 400, undefined, {
        issues: parsed.error.issues,
      })
    if (deps.isPipelineRunning()) {
      return problem(
        c,
        'migration-pipeline-running',
        'A pipeline is running. Disable schedules and retry once idle.',
        409,
        undefined,
        undefined,
        'pipeline_running',
      )
    }
    if (migrationInProgress) {
      return problem(
        c,
        'migration-in-progress',
        'A migration is already in progress.',
        409,
        undefined,
        undefined,
        'migration_in_progress',
      )
    }
    migrationInProgress = true
    setMaintenance(true)
    try {
      await waitForGenreWarmers()
      const report = await migrateBackend({
        sourceDb: deps.db,
        target: parsed.data.target,
        overwrite: parsed.data.overwrite,
        isPipelineRunning: deps.isPipelineRunning,
      })
      // The MigrationReport body is returned ONLY on success. A verification
      // failure becomes a problem+json 422 carrying the report as an extension,
      // so a 422 never holds two incompatible shapes.
      if (!report.ok) {
        return problem(
          c,
          'migration-verify-failed',
          'Migration completed but verification failed.',
          422,
          'Row counts or content differ between source and target.',
          { report },
          'migration_verify_failed',
        )
      }
      return c.json(report)
    } catch (err) {
      if (err instanceof MigrateBackendError) {
        // Known precondition failure: tell the operator what to fix. These messages
        // carry no credentials, so they are safe to return verbatim.
        const status = err.code === 'encryption_mismatch' ? 422 : 409
        return problem(c, 'migration-failed', err.message, status, undefined, undefined, err.code)
      }
      return problem(c, 'migration-internal', logAndSanitize(err, 'migrate-backend'), 500)
    } finally {
      setMaintenance(false)
      migrationInProgress = false
    }
  })

  return router
}
