// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isSnowDay, useSnowDay } from '@/web/hooks/use-snow-day'

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('snow day', () => {
  it.each([
    [new Date(2026, 11, 24, 23, 59), false],
    [new Date(2026, 11, 25, 0, 0), true],
    [new Date(2027, 11, 25, 23, 59), true],
    [new Date(2026, 11, 26, 0, 0), false],
    [new Date(2026, 10, 25), false],
  ])('%s -> %s', (date, expected) => {
    expect(isSnowDay(date)).toBe(expected)
  })

  it('starts and stops in a tab that stays open past midnight', () => {
    vi.setSystemTime(new Date(2026, 11, 24, 23, 59, 30))
    const { result } = renderHook(() => useSnowDay())
    expect(result.current.snowing).toBe(false)
    act(() => void vi.advanceTimersByTime(60_000))
    expect(result.current.snowing).toBe(true)
    vi.setSystemTime(new Date(2026, 11, 26, 0, 0))
    act(() => void vi.advanceTimersByTime(60_000))
    expect(result.current).toMatchObject({ today: false, snowing: false })
  })

  it('remembers being turned off', () => {
    vi.setSystemTime(new Date(2026, 11, 25, 12))
    const first = renderHook(() => useSnowDay())
    act(() => first.result.current.toggle())
    expect(first.result.current).toMatchObject({ today: true, snowing: false })
    expect(renderHook(() => useSnowDay()).result.current.snowing).toBe(false)
  })

  it('starts off with reduced motion until turned on', () => {
    vi.setSystemTime(new Date(2026, 11, 25, 12))
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    const { result } = renderHook(() => useSnowDay())
    expect(result.current).toMatchObject({ today: true, snowing: false })
    act(() => result.current.toggle())
    expect(result.current.snowing).toBe(true)
  })
})
