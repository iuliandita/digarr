import { useCallback, useEffect, useState } from 'react'
import { prefersReducedMotion } from '../lib/utils'

const SNOW_KEY = 'digarr-snow'

export function isSnowDay(now = new Date()): boolean {
  return now.getMonth() === 11 && now.getDate() === 25
}

// Reduced motion starts with the snow off, but the button can still turn it on.
function getStoredSnow(): boolean {
  const stored = localStorage.getItem(SNOW_KEY)
  return stored === null ? !prefersReducedMotion() : stored === 'on'
}

export function useSnowDay() {
  const [today, setToday] = useState(() => isSnowDay())
  const [enabled, setEnabled] = useState(getStoredSnow)

  // Tabs stay open for days, so the date has to be rechecked.
  useEffect(() => {
    const timer = setInterval(() => setToday(isSnowDay()), 60_000)
    return () => clearInterval(timer)
  }, [])

  const toggle = useCallback(() => {
    localStorage.setItem(SNOW_KEY, enabled ? 'off' : 'on')
    setEnabled(!enabled)
  }, [enabled])

  return { today, snowing: today && enabled, toggle }
}
