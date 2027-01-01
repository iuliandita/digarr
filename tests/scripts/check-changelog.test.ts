import { describe, expect, it } from 'vitest'
import { needsChangelog } from '../../scripts/check-changelog'

describe('needsChangelog', () => {
  it.each([
    ['feat: x', [], true],
    ['fix(scan)!: x', [], true],
    ['fix(deps): x', [], false],
    ['fix(ci): x', [], false],
    ['chore(release): v1.0.0', [], false],
    ['fix(scan): x', ['skip-changelog'], false],
  ])('%s %j -> %s', (title, labels, expected) => {
    expect(needsChangelog(title, labels)).toBe(expected)
  })
})
