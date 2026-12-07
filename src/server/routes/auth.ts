import { lookup } from 'node:dns/promises'
import { type Context, Hono, type MiddlewareHandler } from 'hono'
import { getCookie } from 'hono/cookie'
import { envConfig } from '@/config/env'
import { hashPassword, verifyPassword } from '@/core/auth'
import {
  encryptField,
  isEncryptionEnabled,
  maskChannelSecrets,
  SENSITIVE_PREFERENCES,
} from '@/core/crypto'
import { isUniqueViolation } from '@/core/db-errors'
import { normalizeLocale } from '@/core/i18n/locales'
import { getMessages } from '@/core/i18n/messages'
import { deleteSession, getSession, SessionRotationConflictError } from '@/core/sessions'
import { getLookupHostname, isHttpUrl, isPrivateIp, isPrivateUrl } from '@/core/validation'
import { apiTokenQueries } from '@/db/queries/api-tokens'
import { getLastWriteBackError } from '@/db/queries/jobs'
import { getOAuthToken } from '@/db/queries/oauth-tokens'
import { PasswordCredentialConflictError, sessionQueries } from '@/db/queries/sessions'
import {
  FirstUserRequiredError,
  getUserConnections,
  toUserResponse,
  updateUserPreferences,
} from '@/db/queries/users'
import { mergePreferences, type Preferences } from '@/db/schema'
import type { AppDependencies } from '@/server'
import { adminRequired, sessionAuthRequired } from '@/server/helpers/auth-problems'
import { problem } from '@/server/helpers/problem'
import { requireSessionUser } from '@/server/helpers/require-user'
import {
  changePasswordSession,
  clearSessionCookie,
  cookieModeRequested,
  issuePasswordSession,
  issueSession,
  prepareSessionCookie,
} from '@/server/helpers/session-auth'
import { resolveRequestLocale } from '@/server/locale'
import { effectiveIsAdmin } from '@/server/middleware/admin-guard'
import { SESSION_COOKIE_NAME } from '@/server/middleware/session-cookie'
import {
  changePasswordSchema,
  createApiTokenSchema,
  registerSchema,
  updateEmailSchema,
  updateLocaleSchema,
  updatePreferencesSchema,
} from '@/server/schemas/auth'
import { preferencesSchema, preferredGenreListSchema } from '@/server/schemas/settings'
import { idParamSchema, zJson, zParam } from '@/server/schemas/validator'
import type { HonoEnv } from '@/server/types'

// Pre-computed at module load so "username not found" still pays the scrypt
// cost during login, preventing a timing-based user enumeration oracle.
const DUMMY_PASSWORD_HASH = hashPassword(
  'digarr-login-dummy-hash-input-never-matches-any-real-user',
)

const ALLOWED_PREF_KEYS = new Set([
  'dashboardLayout',
  'scoreThreshold',
  'scoringWeights',
  'rejectionCooldownDays',
  'topArtistsLimit',
  'librarySeedRatio',
  'primaryGenres',
  'secondaryGenres',
  'scheduleCron',
  'webhookUrl',
  'autoApproveEnabled',
  'autoApproveThreshold',
  'autoApproveMonitorOption',
  'dismissedHints',
  'playlistSize',
  'playlistSchedule',
  'playlistEnabled',
  'qualityProfileId',
  'metadataProfileId',
  'rootFolderId',
  'fanartApiKey',
  'metadataFallbackUrl',
  'netNewAlbumDiscovery',
  'excludeRecentlyPlayed',
  'listenbrainzLoveEnabled',
  'listenbrainzPlaylistEnabled',
  'lastfmLoveEnabled',
  'spotifyAutoloadDashboard',
  'applePreviews',
  'appleAutoloadDashboard',
  'musicAssistantFavoriteSeeds',
  'musicAssistantSimilarArtists',
  'musicAssistantFavoriteApprove',
  'musicAssistantSkipLocalFiles',
])

export function authRoutes(deps: AppDependencies) {
  const router = new Hono<HonoEnv>()

  const tokens = apiTokenQueries(deps.db)
  const cookieSessionRequired: MiddlewareHandler<HonoEnv> = async (c, next) => {
    if (c.get('authMethod') !== 'session-cookie') {
      const cookieToken = getCookie(c, SESSION_COOKIE_NAME)
      const session =
        c.get('authMethod') === 'proxy' && cookieToken ? await getSession(cookieToken) : null
      if (!session || session.userId !== c.get('userId')) return sessionAuthRequired(c)
    }
    c.header('Cache-Control', 'no-store')
    return next()
  }
  router.use('/api/v1/auth/tokens', cookieSessionRequired)
  router.use('/api/v1/auth/tokens/*', cookieSessionRequired)
  router.get('/api/v1/auth/tokens', async (c) => {
    const auth = requireSessionUser(c)
    if (!auth.ok) return auth.response
    return c.json(await tokens.list(auth.userId))
  })
  router.post('/api/v1/auth/tokens', zJson(createApiTokenSchema), async (c) => {
    const auth = requireSessionUser(c)
    if (!auth.ok) return auth.response
    const { name, scope, expiresInDays } = c.req.valid('json')
    const user = await deps.getUserById(auth.userId)
    if (!user) return sessionAuthRequired(c)
    if (scope === 'admin' && !effectiveIsAdmin(c, user)) return adminRequired(c)
    const expiresAt = expiresInDays ? new Date(Date.now() + expiresInDays * 86_400_000) : null
    return c.json(await tokens.create(auth.userId, name, scope, expiresAt), 201)
  })
  router.delete('/api/v1/auth/tokens/:id', zParam(idParamSchema), async (c) => {
    const auth = requireSessionUser(c)
    if (!auth.ok) return auth.response
    const { id } = c.req.valid('param')
    if (!(await tokens.revoke(auth.userId, id))) {
      return problem(
        c,
        'token-not-found',
        'Token not found',
        404,
        undefined,
        undefined,
        'tokens.notFoundError',
      )
    }
    return c.body(null, 204)
  })

  const passwordSessions = deps.passwordSessions ?? sessionQueries(deps.db)

  const getRequestMessages = (c: Context<HonoEnv>) =>
    getMessages(
      resolveRequestLocale({
        requestLocale: c.req.header('X-Digarr-Locale'),
        acceptLanguage: c.req.header('Accept-Language'),
      }),
    )

  // Register a new user. First user becomes admin.
  router.post('/api/v1/auth/register', zJson(registerSchema), async (c) => {
    // Registration closed by default after first user. Set DIGARR_DISABLE_REGISTRATION=false to open.
    const userCount = await deps.getUserCount()
    if (userCount > 0 && envConfig.disableRegistration) {
      return c.json(
        {
          error:
            'Registration is disabled. Set DIGARR_DISABLE_REGISTRATION=false to allow open registration.',
        },
        403,
      )
    }

    const { username, password } = c.req.valid('json')

    const existingUser = await deps.getUserByUsername(username)
    if (existingUser) {
      return problem(
        c,
        'auth-username-taken',
        'Username already taken',
        409,
        undefined,
        undefined,
        'errors.auth.usernameTaken',
      )
    }

    const cookie = cookieModeRequested(c)
    const preparedCookie = cookie ? prepareSessionCookie(c) : false

    const passwordHash = await hashPassword(password)
    let user: Awaited<ReturnType<typeof deps.createUser>>
    try {
      user = await deps.createUser(
        { username, passwordHash },
        {
          bootstrap: envConfig.disableRegistration ? 'first-user-only' : 'allow-existing',
        },
      )
    } catch (err: unknown) {
      if (err instanceof FirstUserRequiredError) {
        return c.json(
          {
            error:
              'Registration is disabled. Set DIGARR_DISABLE_REGISTRATION=false to allow open registration.',
          },
          403,
        )
      }
      if (!isUniqueViolation(err, 'users_username_unique')) throw err
      return problem(
        c,
        'auth-username-taken',
        'Username already taken',
        409,
        undefined,
        undefined,
        'errors.auth.usernameTaken',
      )
    }

    const existingCookie = getCookie(c, SESSION_COOKIE_NAME)
    const token = await issueSession(c, user.id, {
      kind: 'create',
      cookie: preparedCookie,
      revokeTokens: cookie && existingCookie ? [existingCookie] : undefined,
    })

    const publicUser = toUserResponse(user)
    return cookie ? c.json({ user: publicUser }, 201) : c.json({ user: publicUser, token }, 201)
  })

  // Login with username + password.
  // Keeps manual validation so the "credentials required" error stays
  // i18n'd via the request-locale messages bundle - login is the most
  // user-visible error surface and the existing locales cover it.
  router.post('/api/v1/auth/login', async (c) => {
    const messages = getRequestMessages(c)
    const body = (await c.req.json().catch(() => null)) as {
      username?: unknown
      password?: unknown
    } | null
    const username = typeof body?.username === 'string' ? body.username : ''
    const password = typeof body?.password === 'string' ? body.password : ''

    if (!username || !password) {
      return c.json({ error: messages['auth.credentialsRequired'] }, 400)
    }

    const user = await deps.getUserByUsername(username)
    // Always run scrypt to equalize response time between "user missing"
    // and "user exists but password wrong". Without this, a username enumeration
    // oracle exists via timing.
    const hashToVerify = user?.passwordHash ?? (await DUMMY_PASSWORD_HASH)
    const passwordOk = await verifyPassword(password, hashToVerify)
    if (!user || !passwordOk) {
      return problem(
        c,
        'auth-invalid-credentials',
        messages['auth.invalidCredentials'],
        401,
        undefined,
        undefined,
        'errors.auth.invalidCredentials',
      )
    }

    const cookie = cookieModeRequested(c)
    const preparedCookie = cookie ? prepareSessionCookie(c) : false
    const existingCookie = getCookie(c, SESSION_COOKIE_NAME)
    let token: string
    try {
      token = await issuePasswordSession(
        c,
        passwordSessions,
        user.id,
        user.passwordHash,
        preparedCookie,
        cookie && existingCookie ? [existingCookie] : [],
      )
    } catch (error) {
      // A stale verified hash means the password changed between our read and the
      // atomic write; treat it as invalid credentials rather than leaking the race.
      if (error instanceof PasswordCredentialConflictError) {
        return problem(
          c,
          'auth-invalid-credentials',
          messages['auth.invalidCredentials'],
          401,
          undefined,
          undefined,
          'errors.auth.invalidCredentials',
        )
      }
      throw error
    }

    const publicUser = toUserResponse(user)
    return cookie ? c.json({ user: publicUser }) : c.json({ user: publicUser, token })
  })

  router.post('/api/v1/auth/session/migrate', async (c) => {
    const authMethod = c.get('authMethod')
    if (authMethod === 'legacy-bearer') {
      return problem(
        c,
        'auth-session-migration-legacy-token',
        'Legacy token cannot be migrated',
        403,
      )
    }
    if (authMethod !== 'session-bearer') {
      return problem(c, 'auth-session-migration-requires-bearer', 'Bearer session required', 403)
    }

    const auth = requireSessionUser(c)
    if (!auth.ok) return auth.response
    const header = c.req.header('Authorization')
    const bearer = header?.startsWith('Bearer ') ? header.slice(7) : ''
    if (!bearer) {
      return problem(c, 'auth-session-migration-requires-bearer', 'Bearer session required', 403)
    }

    const existingCookie = getCookie(c, SESSION_COOKIE_NAME)
    try {
      const cookie = prepareSessionCookie(c)
      await issueSession(c, auth.userId, {
        kind: 'rotate',
        cookie,
        requiredSourceToken: bearer,
        revokeTokens: existingCookie && existingCookie !== bearer ? [existingCookie] : undefined,
      })
    } catch (error) {
      if (error instanceof SessionRotationConflictError) {
        return problem(c, 'auth-session-migration-conflict', 'Session migration conflict', 409)
      }
      throw error
    }

    return c.body(null, 204)
  })

  // Logout (invalidate all credentials presented by this request)
  router.post('/api/v1/auth/logout', async (c) => {
    const header = c.req.header('Authorization')
    const tokens = new Set<string>()
    if (header?.startsWith('Bearer ') && header.length > 7) {
      tokens.add(header.slice(7))
    }
    const cookieToken = getCookie(c, SESSION_COOKIE_NAME)
    if (cookieToken) tokens.add(cookieToken)
    for (const token of tokens) await deleteSession(token)
    c.header('Cache-Control', 'no-store')
    clearSessionCookie(c)
    return c.body(null, 204)
  })

  // Get current user from session token
  router.get('/api/v1/auth/me', async (c) => {
    const userId = c.get('userId')
    if (!userId) {
      return problem(
        c,
        'auth-not-authenticated',
        'Not authenticated',
        401,
        undefined,
        undefined,
        'errors.auth.notAuthenticated',
      )
    }
    const user = await deps.getUserById(userId)
    if (!user) {
      return c.json({ error: 'User not found' }, 404)
    }
    return c.json(toUserResponse(user))
  })

  router.get('/api/v1/auth/validate', (c) => {
    const userId = c.get('userId')
    if (!userId) {
      return problem(
        c,
        'auth-not-authenticated',
        'Not authenticated',
        401,
        undefined,
        undefined,
        'errors.auth.notAuthenticated',
      )
    }
    return c.body(null, 204)
  })

  router.patch('/api/v1/auth/me/locale', zJson(updateLocaleSchema), async (c) => {
    const auth = requireSessionUser(c)
    if (!auth.ok) return auth.response

    const { preferredLocale: rawPreferredLocale } = c.req.valid('json')

    const user = await deps.getUserById(auth.userId)
    if (!user) return c.json({ error: 'User not found' }, 404)

    const preferredLocale = rawPreferredLocale === null ? null : normalizeLocale(rawPreferredLocale)

    if (rawPreferredLocale !== null && !preferredLocale) {
      return c.json({ error: 'Unsupported locale' }, 400)
    }

    await deps.updateUserPreferredLocale(auth.userId, preferredLocale)
    return c.json({ preferredLocale })
  })

  // Set or clear the current session user's email. Enforces uniqueness so a
  // user cannot claim another account's address (which would let them hijack
  // an OIDC auto-link). The partial unique index is the race backstop.
  router.patch('/api/v1/auth/me/email', zJson(updateEmailSchema), async (c) => {
    const auth = requireSessionUser(c)
    if (!auth.ok) return auth.response

    const { email: rawEmail } = c.req.valid('json')
    // Normalize to lowercase so Mixed@Case and mixed@case cannot become two
    // distinct rows (which would also widen the OIDC auto-link match surface).
    const email = rawEmail?.toLowerCase() || null

    const user = await deps.getUserById(auth.userId)
    if (!user) return problem(c, 'auth-user-not-found', 'User not found', 404)

    if (email) {
      const existing = await deps.getUserByEmail(email)
      if (existing && existing.id !== auth.userId) {
        return problem(
          c,
          'auth-email-taken',
          'Email already in use',
          409,
          undefined,
          undefined,
          'errors.auth.emailTaken',
        )
      }
    }

    try {
      await deps.updateUser(auth.userId, { email })
    } catch (err: unknown) {
      if (isUniqueViolation(err, 'users_email_unique_idx')) {
        return problem(
          c,
          'auth-email-taken',
          'Email already in use',
          409,
          undefined,
          undefined,
          'errors.auth.emailTaken',
        )
      }
      throw err
    }

    return c.json({ email })
  })

  // Change password for the current session user (requires session auth, not legacy token)
  router.post('/api/v1/auth/change-password', zJson(changePasswordSchema), async (c) => {
    const auth = requireSessionUser(c)
    if (!auth.ok) return auth.response

    const { currentPassword, newPassword } = c.req.valid('json')

    const user = await deps.getUserById(auth.userId)
    if (!user) {
      return c.json({ error: 'User not found' }, 404)
    }

    // Need the full row with passwordHash for verification
    const fullUser = await deps.getUserByUsername(user.username)
    if (!fullUser || !(await verifyPassword(currentPassword, fullUser.passwordHash))) {
      return problem(
        c,
        'auth-password-incorrect',
        'Current password is incorrect',
        401,
        undefined,
        undefined,
        'errors.auth.passwordIncorrect',
      )
    }

    const cookieRequested =
      c.get('authMethod') === 'session-cookie' || c.get('authMethod') === 'proxy'
    const preparedCookie = cookieRequested ? prepareSessionCookie(c) : false
    const newHash = await hashPassword(newPassword)
    try {
      const newToken = await changePasswordSession(
        c,
        passwordSessions,
        auth.userId,
        fullUser.passwordHash,
        newHash,
        preparedCookie,
      )
      return cookieRequested ? c.body(null, 204) : c.json({ token: newToken })
    } catch (error) {
      if (error instanceof PasswordCredentialConflictError) {
        return problem(
          c,
          'auth-password-incorrect',
          'Current password is incorrect',
          401,
          undefined,
          undefined,
          'errors.auth.passwordIncorrect',
        )
      }
      throw error
    }
  })

  router.get('/api/v1/auth/me/write-back', async (c) => {
    const auth = requireSessionUser(c)
    if (!auth.ok) return auth.response
    const [connections, token, listenbrainzError, lastfmError] = await Promise.all([
      getUserConnections(deps.db, auth.userId),
      getOAuthToken(deps.db, auth.userId, 'lastfm'),
      getLastWriteBackError(deps.db, auth.userId, 'listenbrainz'),
      getLastWriteBackError(deps.db, auth.userId, 'lastfm'),
    ])
    const configured = Boolean(
      connections?.lastfmApiKey && envConfig.lastfmSharedSecret && isEncryptionEnabled(),
    )
    return c.json({
      listenbrainz: {
        configured: Boolean(connections?.listenbrainzToken),
        lastError: listenbrainzError,
      },
      lastfm: {
        configured,
        connected: Boolean(
          configured &&
            token?.accessToken &&
            token.clientId === connections?.lastfmApiKey &&
            token.clientSecret === envConfig.lastfmSharedSecret &&
            !token.accessToken.startsWith('enc:'),
        ),
        lastError: lastfmError,
      },
    })
  })

  // Get the authenticated user's merged preferences
  router.get('/api/v1/auth/me/preferences', async (c) => {
    const userId = c.get('userId')
    if (!userId)
      return problem(
        c,
        'auth-not-authenticated',
        'Not authenticated',
        401,
        undefined,
        undefined,
        'errors.auth.notAuthenticated',
      )
    const user = await deps.getUserById(userId)
    if (!user) return c.json({ error: 'User not found' }, 404)
    const merged = mergePreferences(user.preferences)
    // Decrypt sensitive fields, then mask for the response
    const response = { ...merged, channels: maskChannelSecrets(merged.channels ?? []) } as Record<
      string,
      unknown
    >
    for (const key of SENSITIVE_PREFERENCES) {
      const val = response[key]
      if (typeof val === 'string' && val) {
        response[key] = '***'
      }
    }
    return c.json(response)
  })

  // Update the authenticated user's preferences (partial merge)
  router.patch('/api/v1/auth/me/preferences', zJson(updatePreferencesSchema), async (c) => {
    const auth = requireSessionUser(c)
    if (!auth.ok) return auth.response
    const body = c.req.valid('json')
    const user = await deps.getUserById(auth.userId)
    if (!user) return c.json({ error: 'User not found' }, 404)
    // Filter to allowed preference keys only
    const filtered: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(body)) {
      if (ALLOWED_PREF_KEYS.has(key)) {
        filtered[key] = value
      }
    }

    for (const key of ['primaryGenres', 'secondaryGenres']) {
      if (!Object.hasOwn(filtered, key)) continue
      const parsed = preferredGenreListSchema.safeParse(filtered[key])
      if (!parsed.success)
        return problem(
          c,
          'invalid-genre-priorities',
          'Invalid genre priorities',
          400,
          undefined,
          undefined,
          'errors.preferences.invalidGenres',
        )
      filtered[key] = parsed.data
    }

    const validated = preferencesSchema.safeParse(filtered)
    if (!validated.success) {
      return problem(c, 'invalid-preferences', 'Invalid preference values', 400)
    }
    Object.assign(filtered, validated.data)

    if (filtered.lastfmLoveEnabled === true) {
      const [connections, token] = await Promise.all([
        getUserConnections(deps.db, auth.userId),
        getOAuthToken(deps.db, auth.userId, 'lastfm'),
      ])
      if (
        !isEncryptionEnabled() ||
        !envConfig.lastfmSharedSecret ||
        !token?.accessToken ||
        token.accessToken.startsWith('enc:') ||
        token.clientId !== connections?.lastfmApiKey ||
        token.clientSecret !== envConfig.lastfmSharedSecret
      ) {
        return c.json({ error: 'Connect Last.fm in Account settings before enabling loves' }, 400)
      }
    }

    // SSRF protection: validate metadataFallbackUrl against private IP ranges
    const fallbackUrl = filtered.metadataFallbackUrl
    if (typeof fallbackUrl === 'string' && fallbackUrl) {
      if (!isHttpUrl(fallbackUrl)) {
        return c.json({ error: 'Metadata fallback URL must use http:// or https://' }, 400)
      }
      if (isPrivateUrl(fallbackUrl)) {
        return c.json({ error: 'Metadata fallback URL must not point to a private address' }, 400)
      }
      try {
        const hostname = getLookupHostname(fallbackUrl)
        const { address } = await lookup(hostname)
        if (isPrivateIp(address)) {
          return c.json({ error: 'Metadata fallback URL resolves to a private/internal IP' }, 400)
        }
      } catch {
        return c.json({ error: 'Could not resolve metadata fallback URL hostname' }, 400)
      }
    }

    // Encrypt sensitive preference values before storage (skip masked placeholders)
    for (const key of SENSITIVE_PREFERENCES) {
      const val = filtered[key]
      if (val === '***') {
        delete filtered[key]
      } else if (typeof val === 'string' && val) {
        filtered[key] = encryptField(val)
      }
    }

    // Merge incoming with existing to preserve fields not being updated
    const current = (user.preferences ?? {}) as Record<string, unknown>
    const updated = { ...current, ...filtered }
    await updateUserPreferences(deps.db, auth.userId, updated as Preferences)
    return c.body(null, 204)
  })

  return router
}
