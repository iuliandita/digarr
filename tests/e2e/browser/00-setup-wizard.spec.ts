import { expect, test } from '@playwright/test'
import { ensureAdminToken, installAuthCookie, installBrowserLocale } from './auth'

test.describe('Setup Wizard', () => {
  test('loads and shows app selection', async ({ page }) => {
    const token = await ensureAdminToken(page.request)
    expect(token).toBeTruthy()
    if (!token) return
    await installBrowserLocale(page, 'en')
    await installAuthCookie(page)
    await page.goto('/')

    const discoverButton = page.getByRole('button', { name: /discover/i })
    await expect(discoverButton).toBeVisible({ timeout: 10_000 })
    for (const app of ['Lidarr', 'Plex', 'Jellyfin', 'Emby', 'Navidrome / Subsonic', 'slskd']) {
      await expect(page.getByRole('checkbox', { name: app })).toBeVisible()
    }

    await discoverButton.click()
    await expect(page.getByRole('heading', { name: 'AI Provider' })).toBeVisible({
      timeout: 10_000,
    })
    await expect(page.getByRole('button', { name: 'Skip for now' })).toBeEnabled()
  })
})
