import { expect, test } from '@playwright/test'
import { ensureAdminToken, installAuthCookie, installBrowserLocale } from './auth'

test.describe('Setup Wizard (several apps)', () => {
  test('walks through each chosen app and tests it before setup is complete', async ({ page }) => {
    const token = await ensureAdminToken(page.request)
    expect(token).toBeTruthy()
    if (!token) return
    await installBrowserLocale(page, 'en')
    await installAuthCookie(page)
    await page.goto('/')

    await page.getByRole('checkbox', { name: 'Plex' }).check({ timeout: 10_000 })
    await page.getByRole('checkbox', { name: 'Emby' }).check()
    await page.getByRole('button', { name: 'Continue', exact: true }).click()

    await expect(page.getByRole('heading', { name: 'Connect Plex' })).toBeVisible()
    await page.getByLabel('URL').fill('http://127.0.0.1:1')
    await page.getByLabel('Plex Token').fill('not-a-token')
    // The server must answer this test before setup is complete, and refuse loopback.
    await page.getByRole('button', { name: 'Test Connection' }).click()
    await expect(page.getByText('URL points to a private/internal address')).toBeVisible()
    await page.getByRole('button', { name: 'Continue without testing' }).click()
    await expect(page.getByRole('heading', { name: 'Connect Emby' })).toBeVisible()
  })
})
