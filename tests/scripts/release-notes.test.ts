import { describe, expect, it } from 'vitest'
import { releaseNotes } from '../../scripts/release-notes'

const changelog = `# Changelog

## Unreleased

## v1.1.0 - 2026-01-02

### Added

- See [docs](docs/A.md), [notes](#v100) and [site](https://example.com).

## v1.0.0 - 2026-01-01

- first
`

describe('releaseNotes', () => {
  it('prints the section with links pinned to the tag', () => {
    const base = 'https://github.com/iuliandita/digarr'
    expect(releaseNotes(changelog, 'v1.1.0')).toBe(
      `## Added

- See [docs](${base}/blob/v1.1.0/docs/A.md), [notes](${base}/blob/v1.1.0/CHANGELOG.md#v100) and [site](https://example.com).

**Full Changelog**: ${base}/compare/v1.0.0...v1.1.0
`,
    )
  })

  it.each([
    ['v2.0.0', /no section/],
    ['1.1.0', /must be vX\.Y\.Z/],
  ])('rejects %s', (tag, message) => {
    expect(() => releaseNotes(changelog, tag)).toThrow(message)
  })

  it('rejects an empty section', () => {
    expect(() => releaseNotes('## v1.0.0 - 2026-01-01\n', 'v1.0.0')).toThrow(/empty/)
  })
})
