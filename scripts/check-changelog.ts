#!/usr/bin/env bun
/**
 * Fail a feat or fix pull request that leaves CHANGELOG.md untouched.
 *
 * Usage: PR_TITLE="..." PR_LABELS="a,b" bun scripts/check-changelog.ts <base-sha>
 *
 * Dependency and CI fixes are exempt, as is any PR labeled skip-changelog.
 */
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export function needsChangelog(title: string, labels: string[]): boolean {
  if (labels.includes('skip-changelog')) return false
  const match = /^(?:feat|fix)(?:\(([^)]*)\))?!?:/.exec(title)
  if (!match) return false
  return !['deps', 'ci'].includes(match[1] ?? '')
}

export function main(args: string[], env = process.env): number {
  try {
    const [base] = args
    if (args.length !== 1 || !base) throw new Error('Usage: check-changelog.ts <base-sha>')
    const title = env.PR_TITLE
    if (!title) throw new Error('PR_TITLE is required.')
    if (!needsChangelog(title, (env.PR_LABELS ?? '').split(',').filter(Boolean))) return 0
    const changed = execFileSync('git', ['diff', '--name-only', `${base}...HEAD`], {
      encoding: 'utf8',
    }).split('\n')
    if (changed.includes('CHANGELOG.md')) return 0
    throw new Error(
      'This feat/fix PR does not touch CHANGELOG.md. Add an entry under Unreleased, or label it skip-changelog and re-run the job.',
    )
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    return 1
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = main(process.argv.slice(2))
