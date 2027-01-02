import { resolve } from 'node:path'
import { Hono } from 'hono'
import { compress } from 'hono/compress'
import { cors } from 'hono/cors'
import { HTTPException } from 'hono/http-exception'
import { secureHeaders } from 'hono/secure-headers'
import { envConfig } from '@/config/env'
import { parseCidrList } from '@/core/auth/cidr'
import { errMsg } from '@/core/validation'
import { apiTokenQueries } from '@/db/queries/api-tokens'
import { getUserCredentialsById, linkOidcIdentity } from '@/db/queries/users'
import { effectiveIsAdmin } from '@/server/middleware/admin-guard'
import { VERSION } from '@/version'
import { API_DOCS_CSP, API_DOCS_PAGE, loadApiDocsBundle } from './helpers/api-docs'
import { openapiDoc } from './helpers/openapi-doc'
import { problem, statusTitle } from './helpers/problem'
import { maintenanceMiddleware } from './maintenance'
import { adminGuard } from './middleware/admin-guard'
import { authGuard } from './middleware/auth'
import { csrfGuard } from './middleware/csrf'
import { requestLogger } from './middleware/logger'
import { problemJsonErrors } from './middleware/problem-json'
import { proxyAuthMiddleware } from './middleware/proxy-auth'
import { rateLimiter } from './middleware/rate-limit'
import { setupGuard } from './middleware/setup-guard'
import { adminRoutes } from './routes/admin'
import { albumBlocksRoutes } from './routes/album-blocks'
import { analyticsRoutes } from './routes/analytics'
import { approvalRequestRoutes } from './routes/approval-requests'
import { artistBlocksRoutes } from './routes/artist-blocks'
import { artistRoutes } from './routes/artists'
import { authRoutes } from './routes/auth'
import { batchRoutes } from './routes/batches'
import { checkSetupRoutes } from './routes/check-setup'
import { dashboardRoutes } from './routes/dashboard'
import { discoveryModeRoutes } from './routes/discovery-modes'
import { exportRoutes } from './routes/exports'
import { genreRoutes } from './routes/genres'
import { healthRoutes } from './routes/health'
import { jobRoutes } from './routes/jobs'
import { libraryRoutes } from './routes/library'
import { lidarrRoutes } from './routes/lidarr'
import { listeningRoutes } from './routes/listening'
import { mcpRoutes } from './routes/mcp'
import { mediaRoutes } from './routes/media'
import { moodRoutes } from './routes/mood'
import { oauthRoutes } from './routes/oauth'
import { oidcRoutes } from './routes/oidc'
import { pipelineRoutes } from './routes/pipeline'
import { playlistRoutes } from './routes/playlists'
import { recommendationRoutes } from './routes/recommendations'
import { searchRoutes } from './routes/search'
import { settingsRoutes } from './routes/settings'
import { setupRoutes } from './routes/setup'
import { slskdRoutes } from './routes/slskd'
import { subscriptionRoutes } from './routes/subscriptions'
import { targetRoutes } from './routes/targets'
import { testSeedRoutes } from './routes/test-seed'
import { userNotificationRoutes } from './routes/user-notifications'
import { userRoutes } from './routes/users'
import { webhookRoutes } from './routes/webhooks'
import { mountStatic } from './static'
import type { HonoEnv } from './types'

// AppDependencies is the intersection of every per-domain slice in deps.ts.
// Route files that only need a subset (see TargetDeps / LibraryDeps / etc.
// already defined locally in some routes) can import from `./deps` instead
// of accepting the full bag. Keeping this re-export stable avoids breaking
// every caller.
export type { AppDependencies } from './deps'

import type { AppDependencies } from './deps'

const COMPRESSIBLE_CONTENT_TYPE =
  /^\s*(?:application\/(?:[\w.-]+\+)?json|text\/javascript)(?:[;\s]|$)/i

const SPOTIFY_BRIDGE_CSP = [
  "default-src 'none'",
  "script-src 'self' https://open.spotify.com/embed/iframe-api/v1 https://embed-cdn.spotifycdn.com/_next/static/",
  "style-src 'unsafe-inline'",
  'img-src data: https://i.scdn.co https://*.spotifycdn.com',
  'connect-src https://*.spotify.com https://*.spotifycdn.com',
  'frame-src https://open.spotify.com',
  "frame-ancestors 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

export function createApp(deps: AppDependencies) {
  const app = new Hono<HonoEnv>()

  // Central error handler: maps HTTPException and unknown errors to RFC 9457
  // problem+json. Legacy `{error}` bodies are converted by problemJsonErrors().
  app.onError((err, c) => {
    if (err instanceof HTTPException) {
      const res = err.getResponse()
      // If the exception already carries a fully-formed response (e.g. from a
      // middleware that built its own body), prefer it over the problem+json
      // envelope to avoid clobbering specialised payloads.
      if (res.headers.get('content-type')?.includes('application/json')) return res
      return problem(
        c,
        `http-${err.status}`,
        statusTitle(err.status),
        err.status,
        err.message || undefined,
      )
    }
    const msg = errMsg(err)
    console.error('[server] unhandled error:', msg, err instanceof Error ? err.stack : '')
    return problem(c, 'internal-error', 'Internal Server Error', 500)
  })

  // 404 for unmatched /api/* requests. Non-API paths fall through to the SPA
  // static serving in production, so we only intercept API routes here.
  app.notFound((c) => {
    if (c.req.path.startsWith('/api/')) {
      return problem(c, 'not-found', 'Not Found', 404, `No route for ${c.req.method} ${c.req.path}`)
    }
    return c.text('Not Found', 404)
  })

  // Log all requests first - before auth/cors so we capture everything
  app.use('*', requestLogger())
  // JSON and the API viewer script only: SSE, the audio proxy and images pass through untouched.
  app.use('/api/*', compress({ contentTypeFilter: COMPRESSIBLE_CONTENT_TYPE }))
  app.use('*', problemJsonErrors())

  if (!envConfig.allowedOrigin && process.env.NODE_ENV === 'production') {
    console.warn(
      'ALLOWED_ORIGIN is not set in production - CORS will reject cross-origin requests. Set ALLOWED_ORIGIN to your app URL.',
    )
  }
  if (process.env.NODE_ENV === 'production' && envConfig.allowInsecureCookies) {
    console.warn(
      'DIGARR_ALLOW_INSECURE_COOKIES=true permits plaintext browser session cookies for HTTP origins.',
    )
  }
  // A Secure-only cookie still works on http://localhost (a secure context), so
  // this misconfiguration looks fine on the host and blocks every other client.
  if (process.env.NODE_ENV === 'production' && !envConfig.allowInsecureCookies) {
    const httpOrigin = envConfig.allowedOrigin?.startsWith('http://')
    if (httpOrigin || !envConfig.allowedOrigin) {
      console.warn(
        `Session cookies are Secure-only${
          httpOrigin
            ? ` but ALLOWED_ORIGIN is ${envConfig.allowedOrigin}`
            : ' and ALLOWED_ORIGIN is unset'
        }. Browsers accept them over HTTPS and on http://localhost only, so logins from other machines over plain HTTP will fail with "the browser did not accept the session cookie". Serve Digarr over HTTPS, or set DIGARR_ALLOW_INSECURE_COOKIES=true with a matching http:// ALLOWED_ORIGIN.`,
      )
    }
  }
  app.use(
    '*',
    cors({
      origin:
        envConfig.allowedOrigin ?? (process.env.NODE_ENV === 'production' ? () => undefined : '*'),
      allowHeaders: [
        'Authorization',
        'Content-Type',
        'X-Digarr-Locale',
        'X-Digarr-CSRF',
        'X-Digarr-Auth-Mode',
        'MCP-Protocol-Version',
        'MCP-Session-Id',
      ],
    }),
  )
  app.use('/api/v1/docs', async (c, next) => {
    await next()
    c.header('Content-Security-Policy', API_DOCS_CSP)
  })
  app.use('/spotify-embed-bridge.html', async (c, next) => {
    await next()
    c.header('Content-Security-Policy', SPOTIFY_BRIDGE_CSP)
    c.header('X-Frame-Options', 'SAMEORIGIN')
  })
  app.use(
    '*',
    secureHeaders({
      xFrameOptions: 'DENY',
      xContentTypeOptions: 'nosniff',
      referrerPolicy: 'strict-origin-when-cross-origin',
      crossOriginOpenerPolicy: 'same-origin',
      strictTransportSecurity: 'max-age=31536000; includeSubDomains',
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'https:'],
        connectSrc: ["'self'", 'https:'],
        fontSrc: ["'self'"],
        frameSrc: ["'self'", 'https://open.spotify.com', 'https://embed.music.apple.com'],
      },
    }),
  )
  const proxyAuth = proxyAuthMiddleware({
    enabled: envConfig.proxyAuthEnabled,
    trustedProxies: parseCidrList(envConfig.proxyAuthTrustedProxies),
    getUserByUsername: deps.getUserByUsername,
    createUser: deps.createUser,
  })
  app.use('*', (c, next) => (c.req.path === '/api/v1/mcp' ? next() : proxyAuth(c, next)))
  app.use(
    '*',
    authGuard({
      hasUsers: async () => (await deps.getUserCount()) > 0,
      isSetupComplete: deps.isSetupComplete,
      resolveApiToken: (token) => apiTokenQueries(deps.db).resolve(token),
    }),
  )
  app.use('*', csrfGuard)
  app.use('*', setupGuard(deps.isSetupComplete))
  app.use('*', maintenanceMiddleware)

  // Auth status (optional auth - tells the frontend whether auth is required
  // AND whether the caller is already authenticated via session cookie / bearer
  // token / proxy auth. Never returns a raw session token: the cookie handles
  // authentication on subsequent requests.
  //
  // Deployment-fingerprint fields (version, proxyAuthEnabled) live on
  // `/api/v1/auth/meta` behind auth so an unauthenticated attacker cannot
  // enumerate the build or infer deployment topology. `oidcEnabled` stays
  // here because the login screen needs it to render the SSO button.
  app.get('/api/v1/auth/status', async (c) => {
    const [userCount, setupComplete] = await Promise.all([
      deps.getUserCount(),
      deps.isSetupComplete(),
    ])
    const userId = c.get('userId')
    const user = typeof userId === 'number' ? await deps.getUserById(userId) : null
    const settings = await deps.getSettings()
    const oidcEnabled = !!(settings?.oidcIssuerUrl && settings.oidcClientId)

    return c.json({
      authenticated: !!user,
      userId: user?.id,
      isAdmin: effectiveIsAdmin(c, user),
      required: userCount > 0 || !!envConfig.authToken || setupComplete,
      hasUsers: userCount > 0,
      oidcEnabled,
    })
  })

  // Authenticated-only deployment metadata. Splits fingerprint-sensitive
  // fields off the public /api/auth/status surface. Not listed in
  // PUBLIC_PATHS / OPTIONAL_AUTH_PATHS, so authGuard enforces a 401 for
  // unauthenticated callers.
  app.get('/api/v1/auth/meta', async (c) => {
    const settings = await deps.getSettings()
    return c.json({
      version: VERSION,
      oidcEnabled: !!(settings?.oidcIssuerUrl && settings.oidcClientId),
      proxyAuthEnabled: envConfig.proxyAuthEnabled,
    })
  })

  // OpenAPI 3.1 spec and its self-hosted viewer. Intentionally public so
  // integrators can read the contract without credentials. The viewer ships in
  // the image and gets its own CSP (blob: workers for search); nothing loads
  // from a third party.
  app.get('/api/v1/docs/openapi.json', (c) =>
    c.json(openapiDoc, 200, { 'cache-control': 'public, max-age=60' }),
  )
  app.get('/api/v1/docs', (c) => c.html(API_DOCS_PAGE, 200, { 'cache-control': 'no-cache' }))
  app.get('/api/v1/docs/redoc.standalone.js', (c) =>
    c.body(loadApiDocsBundle(), 200, {
      'content-type': 'text/javascript; charset=utf-8',
      'cache-control': 'public, max-age=3600',
    }),
  )

  // Bound unauthenticated OIDC login traffic so a client cannot exhaust the
  // pending-transaction cap (OidcService) and lock out all logins. Callback is
  // intentionally not limited: legitimate provider redirects must get through.
  app.use(
    '/api/v1/auth/oidc/login',
    rateLimiter({ windowMs: 60_000, max: 10, keyPrefix: 'oidc-login' }),
  )
  app.use(
    '/api/v1/auth/oidc/link',
    rateLimiter({ windowMs: 60_000, max: 5, keyPrefix: 'oidc-link' }),
  )
  app.route(
    '/',
    oidcRoutes({
      getOidcService: deps.getOidcService,
      getUserByOidcIdentity: deps.getUserByOidcIdentity,
      getUserByUsername: deps.getUserByUsername,
      getUserCredentialsById: (id) => getUserCredentialsById(deps.db, id),
      createUser: deps.createUser,
      linkOidcIdentity: (params) => linkOidcIdentity(deps.db, params),
    }),
  )
  // Rate limit auth endpoints: 10 attempts per minute for login/register
  app.use('/api/v1/auth/login', rateLimiter({ windowMs: 60_000, max: 10, keyPrefix: 'auth' }))
  app.use('/api/v1/auth/register', rateLimiter({ windowMs: 60_000, max: 5, keyPrefix: 'reg' }))
  app.use(
    '/api/v1/auth/change-password',
    rateLimiter({ windowMs: 60_000, max: 5, keyPrefix: 'chpw' }),
  )
  // Throttle email writes so the email-collision 409 cannot be used as a fast
  // enumeration oracle against the user list.
  app.use('/api/v1/auth/me/email', rateLimiter({ windowMs: 60_000, max: 5, keyPrefix: 'email' }))
  // Rate limit AI-consuming endpoints to prevent API budget exhaustion
  app.use('/api/v1/mood/discover', rateLimiter({ windowMs: 60_000, max: 10, keyPrefix: 'mood' }))
  app.use(
    '/api/v1/pipeline/quick-discover',
    rateLimiter({ windowMs: 60_000, max: 5, keyPrefix: 'qdsc' }),
  )
  app.use('/api/v1/albums/*', rateLimiter({ windowMs: 60_000, max: 30, keyPrefix: 'albums' }))
  app.use(
    '/api/v1/search',
    rateLimiter({ windowMs: 60_000, max: 60, keyPrefix: 'search', getIp: () => null }),
  )
  app.use('/api/v1/pipeline/rescan', rateLimiter({ windowMs: 60_000, max: 2, keyPrefix: 'rscn' }))
  // Bound OAuth initiate: it writes pending state and, for TIDAL, drives traffic
  // against the instance-wide app any authenticated user can reach.
  app.use(
    '/api/v1/auth/oauth/:provider/initiate',
    rateLimiter({ windowMs: 60_000, max: 5, keyPrefix: 'oauth' }),
  )
  app.route('/', authRoutes(deps))
  app.route('/', userNotificationRoutes(deps))
  app.route('/', oauthRoutes(deps))
  app.route('/', healthRoutes({ db: deps.db }))
  app.route('/', setupRoutes(deps))
  app.route('/', settingsRoutes(deps))
  const pipeline = pipelineRoutes(deps)
  app.route('/', mcpRoutes(deps, pipeline))
  app.route('/', pipeline)
  app.route('/', recommendationRoutes(deps))
  app.route('/', approvalRequestRoutes(deps))
  app.route('/', batchRoutes(deps))
  app.use('/api/v1/admin/*', adminGuard(deps.getUserById))
  // Every run contacts each configured service once, including the AI provider.
  app.use(
    '/api/v1/admin/check-setup',
    rateLimiter({ windowMs: 60_000, max: 6, keyPrefix: 'check-setup' }),
  )
  app.route('/', checkSetupRoutes(deps))
  app.use('/api/v1/analytics/*', adminGuard(deps.getUserById))

  app.route(
    '/',
    adminRoutes({
      db: deps.db,
      isPipelineRunning: () => deps.orchestrator.isRunning,
      getUserById: deps.getUserById,
      getSettings: deps.getSettings,
      generateReasoning: async (artistName, genres) => {
        const settings = await deps.getSettings()
        const s = settings as Record<string, unknown> | null
        if (!s?.aiProvider) throw new Error('No AI provider configured')
        const provider = await deps.providerRegistry.create(s.aiProvider as string, {
          apiKey: (s.aiApiKey as string) ?? null,
          model: (s.aiModel as string) ?? '',
          baseUrl: (s.aiBaseUrl as string) ?? null,
          timeoutSeconds: envConfig.aiTimeoutSeconds ?? null,
        })
        const genreList = genres.length > 0 ? genres.join(', ') : 'unknown'
        const results = await provider.getRecommendations({
          topArtists: [],
          topGenres: [],
          listeningPatterns: { totalListens: 0, recentTrend: 'stable' },
          _rawPrompt: `Describe the artist ${JSON.stringify(artistName)} (genres: ${genreList}) in 2-3 sentences. First describe what they sound like and what they're known for, then explain why fans of ${genreList} might enjoy them. Return ONLY a JSON array with one element: [{"artistName":${JSON.stringify(artistName)},"reasoning":"...","confidence":0.8,"genres":${JSON.stringify(genres)}}]`,
        })
        return results[0]?.reasoning ?? `${artistName} is an artist in the ${genreList} genre.`
      },
    }),
  )
  app.route('/', analyticsRoutes(deps))
  app.route('/', artistRoutes(deps))
  app.route('/', mediaRoutes(deps))
  app.route('/', lidarrRoutes(deps))
  app.route('/', webhookRoutes(deps))
  app.route('/', listeningRoutes(deps))
  app.route('/', discoveryModeRoutes(deps))
  app.route('/', genreRoutes(deps))
  app.route('/', subscriptionRoutes(deps))
  app.route('/', userRoutes(deps))
  app.route('/', targetRoutes(deps))
  if (deps.slskdOrchestrator) {
    app.route(
      '/',
      slskdRoutes({
        getUserById: deps.getUserById,
        slskdOrchestrator: deps.slskdOrchestrator,
      }),
    )
  }
  app.route('/', dashboardRoutes(deps))
  app.route(
    '/',
    artistBlocksRoutes({
      listArtistBlocks: deps.listArtistBlocks,
      removeArtistBlock: deps.removeArtistBlock,
      addArtistBlock: deps.addArtistBlock,
    }),
  )
  app.route(
    '/',
    albumBlocksRoutes({
      listAlbumBlocks: deps.listAlbumBlocks,
      removeAlbumBlock: deps.removeAlbumBlock,
    }),
  )
  app.route(
    '/',
    jobRoutes({
      getUserById: deps.getUserById,
      jobQueries: deps.jobQueries,
      scheduler: {
        get nextRun() {
          return deps.scheduler.nextRun('main-pipeline')
        },
      },
    }),
  )
  app.route('/', exportRoutes(deps))
  if (deps.playlistDeps) {
    app.route('/', playlistRoutes(deps.playlistDeps))
  }
  app.route(
    '/',
    moodRoutes({
      getSettings: deps.getSettings,
      getUserById: deps.getUserById,
      providerRegistry: deps.providerRegistry,
    }),
  )
  app.route(
    '/',
    libraryRoutes({
      libraryHealth: deps.libraryHealth,
      skyhookWarmer: deps.skyhookWarmer,
      librarySync: deps.librarySync,
      librarySyncStore: deps.librarySyncStore,
      getSettings: deps.getSettings,
      albumCoverage: deps.albumCoverage,
      getUserById: deps.getUserById,
    }),
  )
  if (deps.search) {
    app.route('/', searchRoutes(deps.search))
  }

  // Test-only seed routes. The `=== 'test'` guard is inlined to `false` by Bun
  // at production build time (Dockerfile sets NODE_ENV=production), so this
  // branch and the imported module are tree-shaken out of the prod bundle.
  if (process.env.NODE_ENV === 'test') {
    app.route('/', testSeedRoutes(deps))
  }

  // Serve built SPA in production (dev uses Vite's dev server with proxy)
  // Absolute path required: @hono/node-server serveStatic resolves relative
  // to the module directory (dist/server/), not process.cwd()
  if (process.env.NODE_ENV === 'production') {
    const webRoot = resolve(process.cwd(), 'dist/web')
    mountStatic(app, webRoot)
  }

  return app
}
