#!/usr/bin/env bun
/**
 * Print the CHANGELOG.md section for a release as GitHub release notes.
 *
 * Usage: bun scripts/release-notes.ts vX.Y.Z
 *
 * Relative links are pinned to the release tag, because a release page has no
 * directory to resolve them against. Fails when the section is missing or
 * empty, so a release cannot publish without notes.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_URL = 'https://github.com/iuliandita/digarr'

function sectionTag(section = ''): string | undefined {
  return /^## (v\d+\.\d+\.\d+)(?![\d.])/.exec(section)?.[1]
}

export function releaseNotes(changelog: string, tag: string): string {
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw new Error(`Release tag must be vX.Y.Z, got ${tag}.`)

  const sections = changelog.split(/^(?=## )/m)
  const index = sections.findIndex((section) => sectionTag(section) === tag)
  if (index === -1) throw new Error(`CHANGELOG.md has no section for ${tag}.`)

  const body = (sections[index] ?? '').replace(/^.*\n?/, '').trim()
  if (!body) throw new Error(`CHANGELOG.md section for ${tag} is empty.`)

  const linked = body
    .replace(
      /\]\((?![a-z][a-z0-9+.-]*:)([^)\s]+)\)/gi,
      (_match, target: string) =>
        `](${REPO_URL}/blob/${tag}/${target.startsWith('#') ? `CHANGELOG.md${target}` : target})`,
    )
    .replace(/^### /gm, '## ')

  const previous = sectionTag(sections[index + 1])
  const compare = previous ? `\n\n**Full Changelog**: ${REPO_URL}/compare/${previous}...${tag}` : ''
  return `${linked}${compare}\n`
}

export function main(args: string[], root = process.cwd()): number {
  try {
    if (args.length !== 1 || !args[0]) throw new Error('Usage: release-notes.ts vX.Y.Z')
    process.stdout.write(releaseNotes(readFileSync(resolve(root, 'CHANGELOG.md'), 'utf8'), args[0]))
    return 0
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    return 1
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = main(process.argv.slice(2))
