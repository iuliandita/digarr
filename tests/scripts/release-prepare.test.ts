import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { prepareRelease } from '../../scripts/release-prepare'

const files = [
  'CHANGELOG.md',
  'package.json',
  'README.md',
  'docs/API.md',
  'docs/ROADMAP.md',
  'deploy/helm/digarr/Chart.yaml',
  'deploy/docker/docker-compose.yml',
  'deploy/docker/docker-compose.pglite.yml',
]

// Run against copies of the real files, so a reworded version line fails here
// instead of on release day.
describe('prepareRelease', () => {
  let root: string
  const read = (path: string) => readFileSync(join(root, path), 'utf8')

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'release-prepare-'))
    for (const path of files) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      cpSync(path, join(root, path))
    }
    writeFileSync(
      join(root, 'CHANGELOG.md'),
      read('CHANGELOG.md').replace(/^## Unreleased\n/m, '## Unreleased\n\n- a change\n'),
    )
  })

  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('bumps every mechanical version string', () => {
    prepareRelease(root, 'v99.1.2', '2030-01-02')
    expect(read('CHANGELOG.md')).toContain('## Unreleased\n\n## v99.1.2 - 2030-01-02\n')
    expect(read('package.json')).toContain('"version": "99.1.2"')
    expect(read('docs/ROADMAP.md')).toContain('Updated: 2030-01-02 | Current: v99.1.2')
    expect(read('README.md')).toContain('`:99.1.2`')
    expect(read('README.md')).toContain('`:99.1`')
    expect(read('deploy/docker/docker-compose.yml')).toContain('digarr:99.1.2-debian')
  })

  it('writes nothing when Unreleased is empty', () => {
    writeFileSync(join(root, 'CHANGELOG.md'), '## Unreleased\n\n## v1.0.0 - 2026-01-01\n')
    expect(() => prepareRelease(root, 'v99.1.2', '2030-01-02')).toThrow(/nothing under/)
    expect(read('package.json')).not.toContain('99.1.2')
  })
})
