import { expect, it } from 'vitest'
import { createLedge, landFlake, MAX_DEPTH, resizeLedge } from '@/web/lib/snow-ledge'

it('keeps a big flake where it lands on a bare card', () => {
  const ledge = createLedge(200)
  landFlake(ledge, 100, 4)
  expect(ledge[25]).toBe(4)
})

it('piles up, spreads out and stops at the depth cap', () => {
  const ledge = createLedge(200)
  for (let i = 0; i < 20; i++) landFlake(ledge, 100, 1)
  expect(ledge.filter((depth) => depth > 0).length).toBeGreaterThan(3)
  for (let i = 0; i < 5000; i++) landFlake(ledge, (i * 37) % 200, 1)
  expect(Math.max(...ledge)).toBeLessThanOrEqual(MAX_DEPTH)
  expect(Math.max(...ledge)).toBeGreaterThan(MAX_DEPTH / 2)
  expect(Math.max(...resizeLedge(ledge, 400))).toBe(Math.max(...ledge))
})
