import type { Context, Next } from 'hono'

// Paths exempt from the setup-complete check (pre-setup accessible)
const SETUP_EXEMPT = new Set([
  '/api/v1/setup',
  '/api/v1/setup/status',
  '/api/v1/setup/lidarr',
  '/api/v1/setup/discover',
  '/api/v1/setup/complete',
  '/api/v1/setup/detect',
  '/health',
])

// Prefixes exempt from setup check (auth must work before setup completes)
const SETUP_EXEMPT_PREFIXES = ['/api/v1/auth/'] as const

// Connection tests for the setup wizard. Signed-in callers only: an anonymous first run counts
// as admin in resolveAdmin and could otherwise make the server call any address.
const SIGNED_IN_PREFIX = '/api/v1/settings/test/'

export function setupGuard(isSetupComplete: () => Promise<boolean>) {
  // Setup only ever flips to complete, so a true result is cached for the process lifetime.
  let known = false
  return async (c: Context, next: Next) => {
    const path = c.req.path
    if (SETUP_EXEMPT.has(path) || SETUP_EXEMPT_PREFIXES.some((p) => path.startsWith(p))) {
      return next()
    }
    if (path.startsWith(SIGNED_IN_PREFIX) && c.get('userId')) return next()
    if (path.startsWith('/api/v1/')) {
      if (!known) {
        known = await isSetupComplete()
        if (!known) {
          return c.json({ error: 'Setup not complete', redirect: '/setup' }, 403)
        }
      }
    }
    return next()
  }
}
