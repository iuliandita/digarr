// @vitest-environment node

import { describe, expect, it } from 'vitest'
import { planFileChanges } from '../../scripts/release-signed-branch'

const Z = '0'.repeat(40)
const A = 'a'.repeat(40)
const B = 'b'.repeat(40)
const entry = (oldMode: string, newMode: string, status: string, path: string) =>
  `:${oldMode} ${newMode} ${oldMode === '000000' ? Z : A} ${newMode === '000000' ? Z : B} ${status}\0${path}\0`

describe('planFileChanges', () => {
  it('maps added, modified and deleted files to API changes', () => {
    const raw =
      entry('000000', '100644', 'A', 'docs/new file.md') +
      entry('100644', '100644', 'M', 'package.json') +
      entry('100755', '100755', 'M', 'scripts/k8s-sync.sh') +
      entry('100644', '000000', 'D', 'old.txt')
    expect(planFileChanges(raw)).toEqual({
      additions: ['docs/new file.md', 'package.json', 'scripts/k8s-sync.sh'],
      deletions: ['old.txt'],
    })
  })

  it.each([
    ['a new executable', entry('000000', '100755', 'A', 'scripts/new.sh')],
    ['a mode change', entry('100644', '100755', 'M', 'scripts/run.sh')],
    ['a symlink', entry('000000', '120000', 'A', 'link')],
    ['a type change', entry('120000', '100644', 'T', 'link')],
  ])('refuses %s', (_name, raw) => {
    expect(() => planFileChanges(raw)).toThrow(/cannot be written through the API/)
  })
})
