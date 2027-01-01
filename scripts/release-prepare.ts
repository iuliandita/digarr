#!/usr/bin/env bun
/**
 * Apply the mechanical part of a release commit.
 *
 * Usage: bun scripts/release-prepare.ts vX.Y.Z [YYYY-MM-DD]
 *
 * Bumps every version string that must move with package.json, turns the
 * CHANGELOG Unreleased entries into the release section and regenerates the
 * Kubernetes manifests. The README banner and the docs/ROADMAP.md "Current
 * release" paragraph are prose and stay manual: check:versions fails until the
 * banner is rewritten.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { releaseNotes } from './release-notes'

type Edit = [path: string, pattern: RegExp, replacement: string]

export function prepareRelease(root: string, tag: string, date: string): string[] {
  const version = /^v(\d+\.\d+\.\d+)$/.exec(tag)?.[1]
  if (!version) throw new Error(`Release tag must be vX.Y.Z, got ${tag}.`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`Date must be YYYY-MM-DD, got ${date}.`)
  const minor = version.split('.').slice(0, 2).join('.')

  const contents = new Map<string, string>()
  const read = (path: string) => contents.get(path) ?? readFileSync(resolve(root, path), 'utf8')

  const changelog = read('CHANGELOG.md')
  if (changelog.includes(`\n## ${tag} `)) throw new Error(`CHANGELOG.md already has ${tag}.`)
  if (!/^## Unreleased\n+(?!## )\S/m.test(changelog))
    throw new Error('CHANGELOG.md has nothing under Unreleased.')

  const image = String.raw`docker\.io/iuliandita/digarr:`
  const compose = ['deploy/docker/docker-compose.yml', 'deploy/docker/docker-compose.pglite.yml']
  const edits: Edit[] = [
    ['CHANGELOG.md', /^## Unreleased\n/m, `## Unreleased\n\n## ${tag} - ${date}\n`],
    ['package.json', /("version": ")\d+\.\d+\.\d+/, `$1${version}`],
    ['deploy/helm/digarr/Chart.yaml', /^(version: )\d+\.\d+\.\d+$/m, `$1${version}`],
    ['deploy/helm/digarr/Chart.yaml', /^(appVersion: ")\d+\.\d+\.\d+/m, `$1${version}`],
    [
      'docs/ROADMAP.md',
      /Updated: \d{4}-\d{2}-\d{2} \| Current: v\d+\.\d+\.\d+/,
      `Updated: ${date} | Current: ${tag}`,
    ],
    ['docs/API.md', /(This reference covers )v\d+\.\d+\.\d+/, `$1${tag}`],
    ['README.md', /(specific patch like `:)\d+\.\d+\.\d+/, `$1${version}`],
    ['README.md', /(minor tag like `:)\d+\.\d+/, `$1${minor}`],
    ...compose.map(
      (path): Edit => [path, new RegExp(`(${image})\\d+\\.\\d+\\.\\d+`, 'g'), `$1${version}`],
    ),
    [
      'deploy/docker/docker-compose.pglite.yml',
      new RegExp(`(${image})\\d+\\.\\d+(?![\\d.])`),
      `$1${minor}`,
    ],
    [
      'deploy/docker/docker-compose.yml',
      /^(\s*# {3}:)\d+\.\d+( -> current minor)/m,
      `$1${minor}$2`,
    ],
  ]

  // Edit in memory first, so a pattern that no longer matches writes nothing.
  for (const [path, pattern, replacement] of edits) {
    const before = read(path)
    if (before.search(pattern) === -1) throw new Error(`${path}: no match for ${pattern.source}`)
    contents.set(path, before.replace(pattern, replacement))
  }
  releaseNotes(read('CHANGELOG.md'), tag)

  for (const [path, content] of contents) writeFileSync(resolve(root, path), content)
  return [...contents.keys()]
}

export function main(args: string[], root = process.cwd()): number {
  try {
    const [tag, date = new Date().toISOString().slice(0, 10)] = args
    if (!tag || args.length > 2) throw new Error('Usage: release-prepare.ts vX.Y.Z [YYYY-MM-DD]')
    const written = prepareRelease(root, tag, date)
    execFileSync('./scripts/k8s-sync.sh', { cwd: root, stdio: 'inherit' })
    console.log(`Prepared ${tag}: ${written.join(', ')} and the rendered manifests.

Still to do by hand:
  1. Add a summary and "### Upgrade notes" at the top of the ${tag} CHANGELOG section.
  2. Rewrite the README banner and the docs/ROADMAP.md "Current release" paragraph.
  3. Record the release and deployment docs receipts (see docs/MAINTENANCE.md).
  4. Run bun run check:docs.`)
    return 0
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    return 1
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = main(process.argv.slice(2))
