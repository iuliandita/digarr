export const COLUMN_WIDTH = 4
export const MAX_DEPTH = 14
const MAX_STEP = 1.5

/** Snow depth per column along the top edge of one card. */
export type Ledge = Float32Array

export function createLedge(width: number): Ledge {
  return new Float32Array(Math.max(1, Math.ceil(width / COLUMN_WIDTH)))
}

export function resizeLedge(ledge: Ledge, width: number): Ledge {
  const next = createLedge(width)
  if (next.length === ledge.length) return ledge
  for (let i = 0; i < next.length; i++) {
    next[i] = ledge[Math.floor((i * ledge.length) / next.length)] ?? 0
  }
  return next
}

/** Lands a flake at `x` (relative to the card), sliding downhill so drifts stay rounded. */
export function landFlake(ledge: Ledge, x: number, amount: number): void {
  let i = Math.min(ledge.length - 1, Math.max(0, Math.floor(x / COLUMN_WIDTH)))
  for (let hops = 0; hops < ledge.length; hops++) {
    const here = ledge[i] ?? 0
    const left = i > 0 ? (ledge[i - 1] ?? 0) : Number.POSITIVE_INFINITY
    const right = i < ledge.length - 1 ? (ledge[i + 1] ?? 0) : Number.POSITIVE_INFINITY
    const lowest = Math.min(left, right)
    if (lowest >= here || here + amount - lowest <= MAX_STEP) break
    i += left <= right ? -1 : 1
  }
  // Taper toward the card's rounded corners.
  const edge = Math.min(i, ledge.length - 1 - i)
  const cap = Math.min(MAX_DEPTH, 2 + edge * MAX_STEP)
  ledge[i] = Math.min(cap, (ledge[i] ?? 0) + amount)
}
