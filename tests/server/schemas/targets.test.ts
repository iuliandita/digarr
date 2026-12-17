import { describe, expect, it } from 'vitest'
import { createTargetSchema } from '@/server/schemas/targets'

describe('createTargetSchema slskd releaseTypes', () => {
  it.each([
    [undefined, true],
    [['album', 'ep', 'single', 'compilation', 'live'], true],
    [[], false],
    [['album', 'remix'], false],
    ['album', false],
  ])('releaseTypes %j valid=%s', (releaseTypes, valid) => {
    const result = createTargetSchema.safeParse({
      type: 'slskd',
      name: 'slskd',
      config: { url: 'http://slskd:5030', ...(releaseTypes === undefined ? {} : { releaseTypes }) },
    })
    expect(result.success).toBe(valid)
  })
})
