// Hand-written OpenAPI 3.1 contract. It intentionally grows by stable route
// group instead of migrating every Hono route through a generation framework in
// one pass.

import { LIBRARY_BULK_IGNORE_LIMIT } from '@/core/library/types'
import { buildCatalogPaths } from '@/server/helpers/openapi-routes'
import { VERSION } from '@/version'

const json = 'application/json'
const problemJson = 'application/problem+json'
const authSecurity = [{ sessionCookie: [] }, { bearerToken: [] }]
const unsafeAuthSecurity = [{ sessionCookie: [], csrfHeader: [] }, { bearerToken: [] }]
const problemResponse = { $ref: '#/components/responses/BadRequest' }
const validationResponse = { $ref: '#/components/responses/ValidationFailed' }
const unauthenticatedResponse = { $ref: '#/components/responses/Unauthenticated' }
const forbiddenResponse = { $ref: '#/components/responses/Forbidden' }
const notFoundResponse = { $ref: '#/components/responses/NotFound' }

function jsonSchema(ref: string) {
  return { content: { [json]: { schema: { $ref: ref } } } }
}

const authModeParameter = {
  name: 'X-Digarr-Auth-Mode',
  in: 'header',
  required: false,
  schema: { type: 'string', enum: ['cookie'] },
  description:
    'Set to cookie for an HttpOnly session cookie without a token in the response body. Omit for the bearer-token API response.',
}

const publicBrowserCsrfParameter = {
  name: 'X-Digarr-CSRF',
  in: 'header',
  required: false,
  schema: { type: 'string', const: '1' },
  description:
    'Required with value 1 for browser-shaped mutations; non-browser requests without Origin, Referer, or Sec-Fetch-Site remain compatible.',
}

function sessionResponse(description: string) {
  return {
    description,
    headers: {
      'Set-Cookie': {
        schema: { type: 'string' },
        description: 'Present when X-Digarr-Auth-Mode is cookie.',
      },
    },
    content: {
      [json]: {
        schema: {
          oneOf: [
            { $ref: '#/components/schemas/AuthTokenResponse' },
            { $ref: '#/components/schemas/AuthCookieResponse' },
          ],
        },
      },
    },
  }
}

const baseDoc = {
  openapi: '3.1.0',
  info: {
    title: 'digarr API',
    version: VERSION,
    description:
      'Backend API for Digarr. This specification lists every route operation; docs/API.md remains the detailed contract where a response schema here is a loose object. REST error responses use RFC 9457 problem+json (`application/problem+json`); MCP protocol and tool errors keep their MCP shapes. Errors from routes that used to return `{error}` keep a deprecated `error` member with the same text as `detail`. Operations that need an admin account say "Admin only" in their description. Authentication is session-cookie OR `Authorization: Bearer <token>` per request; /api/v1/mcp accepts personal API tokens only.',
  },
  servers: [{ url: '/', description: 'Current deployment' }],
  components: {
    securitySchemes: {
      sessionCookie: {
        type: 'apiKey',
        in: 'cookie',
        name: 'digarr_session',
        description:
          'HttpOnly session cookie set by cookie-mode login, OIDC, or proxy auth. Unsafe requests also require X-Digarr-CSRF: 1 and same-origin browser evidence.',
      },
      bearerToken: {
        type: 'http',
        scheme: 'bearer',
        description:
          'Session token issued at login. Equivalent to the cookie; prefer the cookie for browser clients.',
      },
      csrfHeader: {
        type: 'apiKey',
        in: 'header',
        name: 'X-Digarr-CSRF',
        description:
          'Cookie-authenticated unsafe requests must send the literal value `1` with exact same-origin browser evidence.',
      },
    },
    schemas: {
      Problem: {
        type: 'object',
        required: ['type', 'title', 'status'],
        properties: {
          type: {
            type: 'string',
            description: 'Relative problem-type slug, e.g. /problems/not-found.',
          },
          title: { type: 'string' },
          status: { type: 'integer' },
          detail: { type: 'string' },
          code: {
            type: 'string',
            description: 'Stable identifier: an i18n message key or a machine code.',
          },
          error: {
            type: 'string',
            deprecated: true,
            description: 'Same text as detail, kept for clients written against {error} bodies.',
          },
        },
        additionalProperties: true,
      },
      ValidationError: {
        allOf: [
          { $ref: '#/components/schemas/Problem' },
          {
            type: 'object',
            required: ['detail', 'code', 'details'],
            properties: {
              type: { type: 'string', const: '/problems/validation-failed' },
              code: { type: 'string', const: 'validation_failed' },
              details: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['path', 'code', 'message'],
                  properties: {
                    path: {
                      type: 'array',
                      items: { oneOf: [{ type: 'string' }, { type: 'integer' }] },
                    },
                    code: { type: 'string' },
                    message: { type: 'string' },
                  },
                },
              },
            },
          },
        ],
      },
      User: {
        type: 'object',
        required: ['id', 'username', 'isAdmin'],
        properties: {
          id: { type: 'integer' },
          username: { type: 'string' },
          isAdmin: { type: 'boolean' },
          preferredLocale: { type: ['string', 'null'] },
          approvalPolicy: {
            type: 'string',
            enum: ['direct', 'request_only', 'auto_approve'],
            default: 'direct',
          },
          approvalThreshold: { type: ['number', 'null'], minimum: 0, maximum: 1 },
          maxOpenRequests: { type: ['integer', 'null'], minimum: 0 },
        },
        additionalProperties: true,
      },
      AuthStatus: {
        type: 'object',
        required: ['authenticated', 'required', 'hasUsers', 'oidcEnabled'],
        properties: {
          authenticated: { type: 'boolean' },
          userId: { type: 'integer' },
          isAdmin: { type: 'boolean' },
          required: { type: 'boolean' },
          hasUsers: { type: 'boolean' },
          oidcEnabled: { type: 'boolean' },
        },
        additionalProperties: false,
      },
      AuthTokenResponse: {
        type: 'object',
        required: ['user', 'token'],
        properties: {
          user: { $ref: '#/components/schemas/User' },
          token: { type: 'string' },
        },
        additionalProperties: true,
      },
      AuthCookieResponse: {
        type: 'object',
        required: ['user'],
        properties: {
          user: { $ref: '#/components/schemas/User' },
        },
        additionalProperties: false,
      },
      Recommendation: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'integer' },
          kind: {
            type: 'string',
            enum: ['artist', 'album'],
            description: 'Whether this recommendation is for an artist or a specific album.',
          },
          status: { type: 'string' },
          score: { type: 'number' },
          artist: { type: 'object', additionalProperties: true },
        },
        additionalProperties: true,
      },
      RecommendationList: {
        type: 'object',
        required: ['items', 'total'],
        properties: {
          items: {
            type: 'array',
            items: { $ref: '#/components/schemas/Recommendation' },
          },
          total: { type: 'integer' },
        },
        additionalProperties: true,
      },
      RecommendationUpdateResult: {
        type: 'object',
        required: ['status'],
        properties: {
          status: { type: 'string' },
          targetActions: { type: 'object', additionalProperties: true },
          targetSummary: {
            type: 'object',
            required: ['total', 'succeeded', 'failed', 'failures', 'warnings'],
            properties: {
              total: { type: 'integer' },
              succeeded: { type: 'integer' },
              failed: { type: 'integer' },
              failures: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['id', 'name'],
                  properties: {
                    id: { type: 'string' },
                    name: { type: 'string' },
                    error: { type: 'string' },
                  },
                },
              },
              warnings: { type: 'array', items: { type: 'string' } },
            },
          },
          lidarrError: { type: 'string' },
          blockCreated: {
            type: 'boolean',
            description: 'Rejections only: true when this request created the permanent block.',
          },
        },
        additionalProperties: true,
      },
      ArtistBlock: {
        type: 'object',
        required: ['artistId', 'name', 'mbid', 'reason', 'reasonText', 'blockedAt'],
        properties: {
          artistId: { type: 'integer' },
          name: { type: 'string' },
          mbid: { type: ['string', 'null'] },
          blockedAt: { type: 'string', format: 'date-time' },
          reason: { type: ['string', 'null'] },
          reasonText: { type: ['string', 'null'] },
        },
        additionalProperties: true,
      },
      ArtistBlockList: {
        type: 'object',
        required: ['items', 'nextCursor'],
        properties: {
          items: { type: 'array', items: { $ref: '#/components/schemas/ArtistBlock' } },
          nextCursor: { type: ['string', 'null'] },
        },
        additionalProperties: false,
      },
      JobRun: {
        type: 'object',
        required: ['id', 'type', 'status'],
        properties: {
          id: { type: 'integer' },
          type: { type: 'string' },
          status: { type: 'string' },
          startedAt: { type: 'string', format: 'date-time' },
          completedAt: { type: ['string', 'null'], format: 'date-time' },
          error: { type: ['string', 'null'] },
        },
        additionalProperties: true,
      },
      JobList: {
        type: 'object',
        required: ['items', 'total'],
        properties: {
          items: { type: 'array', items: { $ref: '#/components/schemas/JobRun' } },
          total: { type: 'integer' },
        },
        additionalProperties: false,
      },
      JobHealth: {
        type: 'object',
        required: [
          'pipeline',
          'subscriptions',
          'playlists',
          'librarySync',
          'sources',
          'integrations',
        ],
        properties: {
          pipeline: { type: 'object', additionalProperties: true },
          subscriptions: { type: 'object', additionalProperties: true },
          playlists: { type: 'object', additionalProperties: true },
          librarySync: { type: 'object', additionalProperties: true },
          sources: { type: 'object', additionalProperties: true },
          integrations: {
            type: 'array',
            items: { $ref: '#/components/schemas/IntegrationHealth' },
          },
        },
        additionalProperties: true,
      },
      IntegrationHealth: {
        type: 'object',
        required: [
          'id',
          'kind',
          'name',
          'label',
          'owner',
          'status',
          'lastSuccess',
          'lastError',
          'itemFailures',
        ],
        properties: {
          id: { type: 'string' },
          label: { type: ['string', 'null'] },
          owner: {
            oneOf: [
              { type: 'null' },
              {
                type: 'object',
                required: ['id', 'username'],
                properties: { id: { type: 'integer' }, username: { type: 'string' } },
                additionalProperties: false,
              },
            ],
          },
          itemFailures: { type: 'integer', minimum: 0 },
          kind: {
            type: 'string',
            enum: ['target', 'library', 'source', 'subscription', 'scrobbler'],
          },
          name: { type: 'string' },
          status: { type: 'string', enum: ['ok', 'failing'] },
          lastSuccess: { type: ['string', 'null'], format: 'date-time' },
          lastError: {
            oneOf: [
              { type: 'null' },
              {
                type: 'object',
                required: ['at', 'message'],
                properties: {
                  at: { type: 'string', format: 'date-time' },
                  message: { type: ['string', 'null'] },
                },
                additionalProperties: false,
              },
            ],
          },
        },
        additionalProperties: false,
      },
      ProbeSuccess: {
        type: 'object',
        required: ['message'],
        properties: {
          message: { type: 'string' },
          version: { type: 'string' },
          latencyMs: { type: 'integer', minimum: 0 },
          sectionId: { type: 'string' },
          sections: {
            type: 'array',
            items: {
              type: 'object',
              properties: { key: { type: 'string' }, title: { type: 'string' } },
            },
          },
          libraryId: { type: 'string' },
          libraries: {
            type: 'array',
            items: {
              type: 'object',
              properties: { id: { type: 'string' }, name: { type: 'string' } },
            },
          },
          machineIdentifier: { type: 'string' },
          accounts: { type: 'array', items: { type: 'object', additionalProperties: true } },
          accountId: { type: 'number' },
          accountName: { type: 'string' },
        },
        additionalProperties: false,
      },
      CursorPage: {
        type: 'object',
        required: ['data', 'meta'],
        properties: {
          data: { type: 'array', items: { type: 'object', additionalProperties: true } },
          meta: {
            type: 'object',
            required: ['limit', 'nextCursor'],
            properties: {
              limit: { type: 'integer' },
              nextCursor: { type: ['string', 'null'] },
            },
          },
        },
      },
      LibraryArtistIdentity: {
        type: 'object',
        required: ['source', 'sourceArtistId'],
        properties: {
          source: { type: 'string', minLength: 1 },
          sourceArtistId: { type: 'string', minLength: 1 },
        },
        additionalProperties: false,
      },
      LibraryAlbumIdentity: {
        type: 'object',
        required: ['source', 'sourceAlbumId'],
        properties: {
          source: { type: 'string', minLength: 1 },
          sourceAlbumId: { type: 'string', minLength: 1 },
        },
        additionalProperties: false,
      },
      LibraryArtistBulkIgnoreRequest: {
        type: 'object',
        required: ['items'],
        properties: {
          items: {
            type: 'array',
            minItems: 1,
            maxItems: LIBRARY_BULK_IGNORE_LIMIT,
            uniqueItems: true,
            description: 'Exact duplicate identity pairs return 400.',
            items: { $ref: '#/components/schemas/LibraryArtistIdentity' },
          },
        },
        additionalProperties: false,
      },
      LibraryAlbumBulkIgnoreRequest: {
        type: 'object',
        required: ['items'],
        properties: {
          items: {
            type: 'array',
            minItems: 1,
            maxItems: LIBRARY_BULK_IGNORE_LIMIT,
            uniqueItems: true,
            description: 'Exact duplicate identity pairs return 400.',
            items: { $ref: '#/components/schemas/LibraryAlbumIdentity' },
          },
        },
        additionalProperties: false,
      },
      LibraryUnreconciledArtistRow: {
        type: 'object',
        required: ['id', 'source', 'sourceArtistId', 'name', 'unreconciledReason'],
        properties: {
          id: { type: 'integer' },
          source: { type: 'string' },
          sourceArtistId: { type: 'string' },
          name: { type: 'string' },
          unreconciledReason: {
            oneOf: [
              { type: 'string', enum: ['no_candidate', 'ambiguous', 'lookup_failed'] },
              { type: 'null' },
            ],
          },
        },
        additionalProperties: false,
      },
      LibraryUnreconciledAlbumRow: {
        type: 'object',
        required: [
          'id',
          'source',
          'sourceAlbumId',
          'title',
          'primaryType',
          'releaseYear',
          'unreconciledReason',
        ],
        properties: {
          id: { type: 'integer' },
          source: { type: 'string' },
          sourceAlbumId: { type: 'string' },
          title: { type: 'string' },
          primaryType: { type: ['string', 'null'] },
          releaseYear: { type: ['integer', 'null'] },
          unreconciledReason: {
            oneOf: [
              { type: 'string', enum: ['no_candidate', 'ambiguous', 'lookup_failed'] },
              { type: 'null' },
            ],
          },
        },
        additionalProperties: false,
      },
      LibraryUnreconciledArtistList: {
        type: 'object',
        required: ['items', 'total'],
        properties: {
          total: { type: 'integer' },
          items: {
            type: 'array',
            items: { $ref: '#/components/schemas/LibraryUnreconciledArtistRow' },
          },
        },
        additionalProperties: false,
      },
      LibraryUnreconciledAlbumList: {
        type: 'object',
        required: ['items', 'total'],
        properties: {
          total: { type: 'integer' },
          items: {
            type: 'array',
            items: { $ref: '#/components/schemas/LibraryUnreconciledAlbumRow' },
          },
        },
        additionalProperties: false,
      },
    },
    responses: {
      BadRequest: {
        description: 'Malformed request, missing input, or unsupported option.',
        content: {
          [problemJson]: { schema: { $ref: '#/components/schemas/Problem' } },
        },
      },
      Unauthenticated: {
        description: 'Authentication required or invalid.',
        headers: {
          'WWW-Authenticate': {
            schema: { type: 'string' },
            description: 'Bearer challenge with realm',
          },
        },
        content: {
          'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } },
        },
      },
      Forbidden: {
        description:
          'Permission denied or browser CSRF validation failed (type /problems/csrf-validation-failed).',
        content: {
          'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } },
        },
      },
      NotFound: {
        description: 'Resource not present (or hidden from the current caller).',
        content: {
          'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } },
        },
      },
      ValidationFailed: {
        description: 'Request body or query failed schema validation.',
        content: {
          [problemJson]: { schema: { $ref: '#/components/schemas/ValidationError' } },
        },
      },
      RateLimited: {
        description: 'Too many requests.',
        headers: {
          'Retry-After': {
            schema: { type: 'integer' },
            description: 'Seconds to wait before retrying.',
          },
          'RateLimit-Policy': {
            schema: { type: 'string' },
            description: 'Quota; e.g. "10;w=60".',
          },
        },
        content: {
          'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } },
        },
      },
      ProbeFailed: {
        description: 'The upstream service probe failed.',
        content: {
          [problemJson]: { schema: { $ref: '#/components/schemas/Problem' } },
        },
      },
    },
  },
  security: [{ sessionCookie: [] }, { bearerToken: [] }],
  paths: {
    '/api/v1/auth/status': {
      get: {
        tags: ['Auth'],
        operationId: 'getAuthStatus',
        summary: 'Get public auth requirement status',
        security: [],
        responses: {
          '200': { description: 'Auth status.', ...jsonSchema('#/components/schemas/AuthStatus') },
        },
      },
    },
    '/api/v1/auth/login': {
      post: {
        tags: ['Auth'],
        operationId: 'login',
        summary: 'Create a session from username and password',
        security: [],
        parameters: [authModeParameter, publicBrowserCsrfParameter],
        requestBody: {
          required: true,
          content: {
            [json]: {
              schema: {
                type: 'object',
                required: ['username', 'password'],
                properties: {
                  username: { type: 'string' },
                  password: { type: 'string', format: 'password' },
                },
              },
            },
          },
        },
        responses: {
          '200': sessionResponse('Authenticated session.'),
          '400': {
            description: 'Missing credentials.',
            content: { [problemJson]: { schema: { $ref: '#/components/schemas/Problem' } } },
          },
          '401': unauthenticatedResponse,
          '403': forbiddenResponse,
          '429': { $ref: '#/components/responses/RateLimited' },
        },
      },
    },
    '/api/v1/auth/register': {
      post: {
        tags: ['Auth'],
        operationId: 'register',
        summary: 'Create a local user and session',
        security: [],
        parameters: [authModeParameter, publicBrowserCsrfParameter],
        requestBody: {
          required: true,
          content: {
            [json]: {
              schema: {
                type: 'object',
                required: ['username', 'password'],
                properties: {
                  username: {
                    type: 'string',
                    description:
                      'Surrounding whitespace is trimmed before enforcing a normalized length of 2-50 characters.',
                  },
                  password: { type: 'string', format: 'password', minLength: 12 },
                },
              },
            },
          },
        },
        responses: {
          '201': sessionResponse('User and authenticated session created.'),
          '400': validationResponse,
          '403': {
            description:
              'Registration is disabled after the first user by default; DIGARR_DISABLE_REGISTRATION=false reopens it. Browser CSRF rejection instead returns a Problem with type /problems/csrf-validation-failed.',
            content: {
              [problemJson]: { schema: { $ref: '#/components/schemas/Problem' } },
            },
          },
          '409': {
            description: 'Username already exists.',
            content: {
              [problemJson]: { schema: { $ref: '#/components/schemas/Problem' } },
            },
          },
          '429': { $ref: '#/components/responses/RateLimited' },
        },
      },
    },
    '/api/v1/auth/session/migrate': {
      post: {
        tags: ['Auth'],
        operationId: 'migrateSessionToCookie',
        summary: 'Rotate an active bearer session into an HttpOnly cookie',
        security: [{ bearerToken: [] }],
        responses: {
          '204': {
            description: 'Bearer session replaced; the response sets the session cookie.',
            headers: {
              'Set-Cookie': {
                schema: { type: 'string' },
                description: 'The replacement HttpOnly session cookie.',
              },
            },
          },
          '401': unauthenticatedResponse,
          '403': forbiddenResponse,
          '409': {
            description: 'The source bearer session was already replaced.',
            content: {
              [problemJson]: { schema: { $ref: '#/components/schemas/Problem' } },
            },
          },
        },
      },
    },
    '/api/v1/recommendations': {
      get: {
        tags: ['Recommendations'],
        operationId: 'listRecommendations',
        summary: 'List recommendations with offset pagination',
        security: authSecurity,
        parameters: [
          { name: 'status', in: 'query', schema: { type: 'string' } },
          { name: 'batchId', in: 'query', schema: { type: 'integer', minimum: 1 } },
          {
            name: 'decades',
            in: 'query',
            schema: { type: 'string', maxLength: 100 },
            description:
              'Comma-separated 60s, 70s, 80s, 90s, 00s, 10s, or 20s+ (2020-2099). Encode + as %2B; unknown tokens are ignored.',
          },
          {
            name: 'sort',
            in: 'query',
            schema: {
              type: 'string',
              enum: ['score_desc', 'score_asc', 'created_desc', 'acted_on_desc', 'taste'],
            },
            description:
              'Taste ordering uses the authenticated user genre priorities without changing scores.',
          },
          {
            name: 'tasteTier',
            in: 'query',
            schema: { type: 'string', enum: ['primary', 'secondary'] },
            description: 'Filter by a preference group. Secondary excludes primary matches.',
          },
          {
            name: 'kind',
            in: 'query',
            schema: { type: 'string' },
            description:
              'Filter by artist or album. Omitted or unrecognized values return both kinds.',
          },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 200 } },
          { name: 'offset', in: 'query', schema: { type: 'integer', minimum: 0 } },
        ],
        responses: {
          '200': {
            description: 'Recommendation page.',
            ...jsonSchema('#/components/schemas/RecommendationList'),
          },
          '400': validationResponse,
          '401': unauthenticatedResponse,
        },
      },
    },
    '/api/v1/recommendations/{id}': {
      get: {
        tags: ['Recommendations'],
        operationId: 'getRecommendation',
        summary: 'Get one recommendation',
        security: authSecurity,
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
        responses: {
          '200': {
            description: 'Recommendation.',
            ...jsonSchema('#/components/schemas/Recommendation'),
          },
          '400': validationResponse,
          '401': unauthenticatedResponse,
          '404': notFoundResponse,
        },
      },
      patch: {
        tags: ['Recommendations'],
        operationId: 'updateRecommendation',
        summary: 'Approve, reject, or restore a recommendation',
        security: unsafeAuthSecurity,
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
        requestBody: { required: true, content: { [json]: { schema: { type: 'object' } } } },
        responses: {
          '200': {
            description: 'Updated recommendation status.',
            ...jsonSchema('#/components/schemas/RecommendationUpdateResult'),
          },
          '202': {
            description: 'Approval queued for admin review without contacting targets.',
            content: {
              [json]: {
                schema: {
                  type: 'object',
                  required: ['status', 'requestId', 'approvalRequest'],
                  properties: {
                    status: { type: 'string', const: 'requested' },
                    requestId: { type: 'integer' },
                    approvalRequest: { type: 'object' },
                  },
                },
              },
            },
          },
          '409': {
            description: 'The user has reached their admin-set open-request limit.',
            content: {
              [problemJson]: { schema: { $ref: '#/components/schemas/Problem' } },
            },
          },
          '400': {
            description:
              'Invalid input, target selection, popularity lookup, or rejection payload.',
            content: {
              [problemJson]: {
                schema: {
                  anyOf: [
                    { $ref: '#/components/schemas/ValidationError' },
                    {
                      allOf: [
                        { $ref: '#/components/schemas/Problem' },
                        {
                          type: 'object',
                          properties: {
                            code: { type: 'string', enum: ['no_source', 'no_match'] },
                          },
                        },
                      ],
                    },
                    { $ref: '#/components/schemas/Problem' },
                  ],
                },
              },
            },
          },
          '401': unauthenticatedResponse,
          '403': forbiddenResponse,
          '404': notFoundResponse,
        },
      },
    },
    '/api/v1/artist-blocks': {
      get: {
        tags: ['Artist blocks'],
        operationId: 'listArtistBlocks',
        summary: 'List blocked artists with cursor pagination',
        security: authSecurity,
        parameters: [
          { name: 'q', in: 'query', schema: { type: 'string' } },
          {
            name: 'limit',
            in: 'query',
            schema: { type: 'integer', default: 50 },
            description: 'Clamped to 1-200; defaults to 50. Non-integer values are rejected.',
          },
          { name: 'cursor', in: 'query', schema: { type: 'string' } },
        ],
        responses: {
          '200': {
            description: 'Artist block page.',
            ...jsonSchema('#/components/schemas/ArtistBlockList'),
          },
          '400': problemResponse,
          '401': unauthenticatedResponse,
        },
      },
      post: {
        tags: ['Artist blocks'],
        operationId: 'createArtistBlock',
        summary: 'Block an artist for the current user',
        security: unsafeAuthSecurity,
        requestBody: { required: true, content: { [json]: { schema: { type: 'object' } } } },
        responses: {
          '204': { description: 'Artist block created.' },
          '400': validationResponse,
          '401': unauthenticatedResponse,
          '403': forbiddenResponse,
        },
      },
    },
    '/api/v1/artist-blocks/{artistId}': {
      delete: {
        tags: ['Artist blocks'],
        operationId: 'deleteArtistBlock',
        summary: 'Remove an artist block',
        security: unsafeAuthSecurity,
        parameters: [{ name: 'artistId', in: 'path', required: true, schema: { type: 'integer' } }],
        responses: {
          '204': { description: 'Artist block removed or already absent.' },
          '400': problemResponse,
          '401': unauthenticatedResponse,
          '403': forbiddenResponse,
        },
      },
    },
    '/api/v1/jobs': {
      get: {
        tags: ['Jobs'],
        operationId: 'listJobs',
        summary: 'List job runs with offset pagination',
        description: 'Admin only.',
        security: authSecurity,
        parameters: [
          {
            name: 'type',
            in: 'query',
            schema: {
              type: 'string',
              enum: [
                'pipeline',
                'quick_discover',
                'subscription',
                'target',
                'playlist',
                'library_sync',
              ],
            },
          },
          {
            name: 'status',
            in: 'query',
            schema: { type: 'string', enum: ['running', 'completed', 'failed', 'stuck'] },
            description:
              'Cancelled rows may appear without a status filter; cancelled is not an accepted filter.',
          },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100 } },
          { name: 'offset', in: 'query', schema: { type: 'integer', minimum: 0 } },
        ],
        responses: {
          '200': {
            description:
              'Job summary page ordered by startedAt DESC, id DESC. Metadata contains description/counter fields only; sourceResults contain statuses only. Fetch job detail for full diagnostics.',
            ...jsonSchema('#/components/schemas/JobList'),
          },
          '400': validationResponse,
          '401': unauthenticatedResponse,
          '403': forbiddenResponse,
        },
      },
    },
    '/api/v1/jobs/{id}': {
      get: {
        tags: ['Jobs'],
        operationId: 'getJob',
        summary: 'Get one job run',
        description: 'Admin only.',
        security: authSecurity,
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
        responses: {
          '200': { description: 'Job run.', ...jsonSchema('#/components/schemas/JobRun') },
          '400': validationResponse,
          '401': unauthenticatedResponse,
          '403': forbiddenResponse,
          '404': notFoundResponse,
        },
      },
    },
    '/api/v1/jobs/health': {
      get: {
        tags: ['Jobs'],
        operationId: 'getJobHealth',
        summary: 'Get job system health',
        description: 'Admin only.',
        security: authSecurity,
        responses: {
          '200': {
            description: 'Job health summary.',
            ...jsonSchema('#/components/schemas/JobHealth'),
          },
          '401': unauthenticatedResponse,
          '403': forbiddenResponse,
        },
      },
    },
    '/api/v1/library/unreconciled': {
      get: {
        tags: ['Library'],
        operationId: 'listUnreconciledLibraryArtists',
        summary: 'List unreconciled library artists',
        description: 'Admin only.',
        security: authSecurity,
        parameters: [
          {
            name: 'limit',
            in: 'query',
            schema: { type: 'integer', minimum: 1, maximum: 500, default: 20 },
          },
          {
            name: 'offset',
            in: 'query',
            schema: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER, default: 0 },
          },
        ],
        responses: {
          '400': validationResponse,
          '200': {
            description: 'Unreconciled artist rows.',
            ...jsonSchema('#/components/schemas/LibraryUnreconciledArtistList'),
          },
          '401': unauthenticatedResponse,
          '403': forbiddenResponse,
        },
      },
    },
    '/api/v1/library/unreconciled-albums': {
      get: {
        tags: ['Library'],
        operationId: 'listUnreconciledLibraryAlbums',
        summary: 'List unreconciled library albums',
        description: 'Admin only.',
        security: authSecurity,
        parameters: [
          {
            name: 'limit',
            in: 'query',
            schema: { type: 'integer', minimum: 1, maximum: 500, default: 20 },
          },
          {
            name: 'offset',
            in: 'query',
            schema: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER, default: 0 },
          },
        ],
        responses: {
          '400': validationResponse,
          '200': {
            description: 'Unreconciled album rows.',
            ...jsonSchema('#/components/schemas/LibraryUnreconciledAlbumList'),
          },
          '401': unauthenticatedResponse,
          '403': forbiddenResponse,
        },
      },
    },
    '/api/v1/library/overrides/bulk-ignore': {
      post: {
        tags: ['Library'],
        operationId: 'bulkIgnoreLibraryArtists',
        summary: 'Ignore unreconciled library artists',
        description: 'Admin only.',
        security: unsafeAuthSecurity,
        requestBody: {
          required: true,
          content: {
            [json]: { schema: { $ref: '#/components/schemas/LibraryArtistBulkIgnoreRequest' } },
          },
        },
        responses: {
          '204': { description: 'Artist identities ignored.' },
          '400': validationResponse,
          '401': unauthenticatedResponse,
          '403': forbiddenResponse,
        },
      },
    },
    '/api/v1/library/album-overrides/bulk-ignore': {
      post: {
        tags: ['Library'],
        operationId: 'bulkIgnoreLibraryAlbums',
        summary: 'Ignore unreconciled library albums',
        description: 'Admin only.',
        security: unsafeAuthSecurity,
        requestBody: {
          required: true,
          content: {
            [json]: { schema: { $ref: '#/components/schemas/LibraryAlbumBulkIgnoreRequest' } },
          },
        },
        responses: {
          '204': { description: 'Album identities ignored.' },
          '400': validationResponse,
          '401': unauthenticatedResponse,
          '403': forbiddenResponse,
        },
      },
    },
    '/api/v1/settings/plex/sections': {
      get: {
        tags: ['Settings'],
        operationId: 'listSavedPlexMusicSections',
        summary: "List music libraries for the current user's saved Plex connection",
        description:
          "Uses only the authenticated user's saved Plex URL and token. Returns an empty sections array when no connection is configured; never uses shared credentials or changes the saved selection.",
        security: authSecurity,
        responses: {
          '200': {
            description: 'Available music libraries.',
            content: {
              [json]: {
                schema: {
                  type: 'object',
                  required: ['sections'],
                  properties: {
                    sections: {
                      type: 'array',
                      items: {
                        type: 'object',
                        required: ['key', 'title'],
                        properties: { key: { type: 'string' }, title: { type: 'string' } },
                      },
                    },
                  },
                },
              },
            },
          },
          '401': unauthenticatedResponse,
          '502': { $ref: '#/components/responses/ProbeFailed' },
        },
      },
    },
    '/api/v1/settings/test/{service}': {
      post: {
        tags: ['Settings'],
        operationId: 'testServiceConnection',
        summary: 'Test an external service connection',
        description:
          'Admin only, except probing your own Plex connection. Send a JSON object ({} for saved credentials where supported); a missing, malformed, or non-object payload returns 400 problem+json before saved credentials are read. Where supported, non-empty connection and credential strings override saved values; empty strings reuse saved values, so probe success may validate the previous configuration. Plex sectionId and Jellyfin/Emby libraryId clear with an empty string (null falls back), while Plex accountId clears with null. AudioMuse-AI accepts url, optional token, and skipTlsVerify; omitted fields use saved values, a masked token preserves the saved token, an empty token sends no Bearer header, and an empty URL is rejected. It probes /api/version for authentication and reachability, not index readiness. Every probe rejects a non-boolean skipTlsVerify with 400. Lidarr skipTlsVerify uses the saved setting when omitted (false when none is saved); send it explicitly to override. The TIDAL probe tests catalog credentials only; it does not validate experimental per-user authorization, token refresh, or favorite-artist retrieval, which remain unverified against a live account.',
        security: unsafeAuthSecurity,
        parameters: [{ name: 'service', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: { required: true, content: { [json]: { schema: { type: 'object' } } } },
        responses: {
          '200': {
            description: 'Probe succeeded.',
            ...jsonSchema('#/components/schemas/ProbeSuccess'),
          },
          '400': problemResponse,
          '401': unauthenticatedResponse,
          '403': forbiddenResponse,
          '500': {
            description: 'Unexpected probe failure.',
            content: { [problemJson]: { schema: { $ref: '#/components/schemas/Problem' } } },
          },
          '502': { $ref: '#/components/responses/ProbeFailed' },
        },
      },
    },
  },
} as const

export const openapiDoc = {
  ...baseDoc,
  paths: { ...buildCatalogPaths(baseDoc.paths), ...baseDoc.paths },
}
