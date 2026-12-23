import { useEffect, useRef } from 'react'
import { COLUMN_WIDTH, createLedge, type Ledge, landFlake, resizeLedge } from '../lib/snow-ledge'

type Flake = {
  x: number
  y: number
  r: number
  speed: number
  sway: number
  phase: number
  passed?: Element
}
type Card = { el: Element; rect: DOMRect; ledge: Ledge }

const CARD_SELECTOR = '#main-content .bg-surface.border:not(button, input, select, textarea)'
const SCAN_INTERVAL_MS = 500
const MAX_CARDS = 60
// The rest drift past, otherwise the top card catches everything.
const LAND_CHANCE = 0.5

function spawn(width: number, height: number, anywhere: boolean): Flake {
  const r = 1 + Math.random() * 2.2
  return {
    x: Math.random() * width,
    y: anywhere ? Math.random() * height : -r * 2,
    r,
    speed: 22 + r * 16 + Math.random() * 14,
    sway: 6 + Math.random() * 14,
    phase: Math.random() * Math.PI * 2,
  }
}

function findCards(): Element[] {
  return [...document.querySelectorAll(CARD_SELECTOR)]
    .filter((el) => {
      if (el.parentElement?.closest(CARD_SELECTOR)) return false
      const rect = el.getBoundingClientRect()
      return rect.width >= 120 && rect.height >= 48
    })
    .slice(0, MAX_CARDS)
}

function drawLedge(ctx: CanvasRenderingContext2D, { rect, ledge }: Card) {
  const base = rect.top + 1
  const xAt = (i: number) => Math.min(rect.right - 3, rect.left + 3 + (i + 0.5) * COLUMN_WIDTH)
  ctx.beginPath()
  ctx.moveTo(rect.left + 3, base)
  ledge.forEach((depth, i) => {
    ctx.lineTo(xAt(i), base - depth)
  })
  ctx.lineTo(rect.right - 3, base)
  ctx.closePath()
  ctx.fill()
  // Outline only where snow lies, so bare edges keep the card's own border.
  ctx.beginPath()
  ledge.forEach((depth, i) => {
    const bare = depth === 0 && (ledge[i - 1] ?? 0) === 0
    if (i === 0 || bare) ctx.moveTo(xAt(i), base - depth)
    else ctx.lineTo(xAt(i), base - depth)
  })
  ctx.stroke()
}

export function Snowfall() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return

    const ledges = new WeakMap<Element, Ledge>()
    let elements: Element[] = []
    let flakes: Flake[] = []
    let width = 0
    let height = 0
    let lastScan = Number.NEGATIVE_INFINITY
    let last = performance.now()
    let frame = 0

    const resize = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, 2)
      width = window.innerWidth
      height = window.innerHeight
      canvas.width = width * ratio
      canvas.height = height * ratio
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      const count = Math.min(170, Math.round((width * height) / 9000))
      flakes = Array.from({ length: count }, () => spawn(width, height, true))
    }

    const visibleCards = (): Card[] => {
      const cards: Card[] = []
      for (const el of elements) {
        const rect = el.getBoundingClientRect()
        if (rect.width === 0 || rect.top < 0 || rect.top > height) continue
        const ledge = resizeLedge(ledges.get(el) ?? createLedge(rect.width - 6), rect.width - 6)
        ledges.set(el, ledge)
        cards.push({ el, rect, ledge })
      }
      return cards
    }

    const tick = (now: number) => {
      frame = requestAnimationFrame(tick)
      // Clamped so a throttled tab does not teleport flakes through cards.
      const dt = Math.min(now - last, 50) / 1000
      last = now
      if (now - lastScan > SCAN_INTERVAL_MS) {
        elements = findCards()
        lastScan = now
      }
      const cards = visibleCards()
      const light = document.documentElement.getAttribute('data-theme')?.endsWith('-light')
      ctx.clearRect(0, 0, width, height)
      // White snow disappears on a light background, so light themes get a blue tint and outline.
      ctx.fillStyle = light ? '#dbe8f6' : '#f4f8ff'
      ctx.strokeStyle = light ? '#8fa9c6' : 'transparent'
      ctx.lineWidth = 1

      for (const [i, flake] of flakes.entries()) {
        const before = flake.y
        flake.y += flake.speed * dt
        const x = flake.x + Math.sin(now / 1000 + flake.phase) * flake.sway
        const hit = cards.find(({ el, rect, ledge }) => {
          if (el === flake.passed || x < rect.left + 3 || x > rect.right - 3) return false
          const column = Math.floor((x - rect.left - 3) / COLUMN_WIDTH)
          const top = rect.top - (ledge[column] ?? 0)
          return before <= top && flake.y >= top
        })
        const lands = hit && Math.random() < LAND_CHANCE
        if (hit && !lands) flake.passed = hit.el
        if (lands) landFlake(hit.ledge, x - hit.rect.left - 3, flake.r * 1.2)
        if (lands || flake.y > height + flake.r) {
          flakes[i] = spawn(width, height, false)
          continue
        }
        ctx.beginPath()
        ctx.arc(x, flake.y, flake.r, 0, Math.PI * 2)
        ctx.fill()
        if (light) ctx.stroke()
      }
      for (const card of cards) drawLedge(ctx, card)
    }

    resize()
    window.addEventListener('resize', resize)
    frame = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', resize)
    }
  }, [])

  return (
    <div
      aria-hidden="true"
      data-testid="snowfall"
      className="pointer-events-none fixed inset-0 z-20"
    >
      <canvas ref={canvasRef} className="h-full w-full" />
    </div>
  )
}
