// Catalog search with app credentials, built from TIDAL's published OpenAPI spec and not
// verified against a live account. Search errors are thrown so callers can report them.

import { createHttpClient } from '@/core/clients/http'
import type { ServiceTestResult } from '@/core/types'
import { errMsg, redactSecrets } from '@/core/validation'

const DEFAULT_TOKEN_URL = 'https://auth.tidal.com/v1/oauth2/token'
const DEFAULT_SEARCH_BASE_URL = 'https://openapi.tidal.com/v2'
// App tokens carry no user country.
const COUNTRY_CODE = 'US'
const MAX_QUERY_LENGTH = 256

export type TidalSearchResult = {
  id: number
  name: string
  popularity: number
  url: string
}

type TidalTokenResponse = {
  access_token: string
  token_type: string
  expires_in: number
}

type TidalArtistAttributes = {
  name?: string
  popularity?: number
  externalLinks?: Array<{ href?: string; meta?: { type?: string } }>
}

type TidalSearchResponse = {
  data?: Array<{ relationships?: { artists?: { data?: Array<{ id?: string }> } } }>
  included?: Array<{ id?: string; type?: string; attributes?: TidalArtistAttributes }>
}

type CachedToken = {
  token: string
  expiresAt: number
}

export function createTidalClient(config: {
  clientId: string
  clientSecret: string
  baseUrl?: string
  tokenUrl?: string
}) {
  const searchBaseUrl = config.baseUrl ?? DEFAULT_SEARCH_BASE_URL
  const tokenUrl = config.tokenUrl ?? DEFAULT_TOKEN_URL

  let cachedToken: CachedToken | null = null

  async function getAccessToken(): Promise<string> {
    const now = Date.now()
    if (cachedToken && cachedToken.expiresAt > now + 60_000) {
      return cachedToken.token
    }

    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: config.clientId,
      client_secret: config.clientSecret,
    })

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 10_000)
    try {
      const res = await fetch(tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        signal: controller.signal,
      })

      if (!res.ok) {
        const text = await res.text().catch(() => '(unreadable)')
        const safe = redactSecrets(text, [config.clientId, config.clientSecret]).slice(0, 300)
        throw new Error(`TIDAL auth failed (${res.status}): ${safe}`)
      }

      const data = (await res.json()) as TidalTokenResponse
      cachedToken = {
        token: data.access_token,
        expiresAt: now + data.expires_in * 1000,
      }
      return cachedToken.token
    } finally {
      clearTimeout(timer)
    }
  }

  function extractUrl(attrs: TidalArtistAttributes, id: string): string {
    const link = attrs.externalLinks?.find((l) => l.meta?.type === 'TIDAL_SHARING')
    return link?.href ?? `https://tidal.com/artist/${id}`
  }

  async function searchArtists(query: string, limit = 25): Promise<TidalSearchResult[]> {
    const token = await getAccessToken()
    // Create a fresh http client per search so the Authorization header reflects
    // the current (possibly just-refreshed) token. The token fetch above uses raw
    // fetch because it hits a different base URL (auth.tidal.com) with form-encoded
    // body - createHttpClient only handles JSON, so the auth endpoint stays as-is.
    const http = createHttpClient({
      baseUrl: searchBaseUrl,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.api+json',
      },
    })

    const params = new URLSearchParams({
      'filter[query]': query.slice(0, MAX_QUERY_LENGTH),
      countryCode: COUNTRY_CODE,
      include: 'artists',
    })
    const doc = await http.get<TidalSearchResponse>(`/searchResults?${params}`)

    const byId = new Map<string, TidalArtistAttributes>()
    for (const inc of doc.included ?? []) {
      if (inc.type === 'artists' && inc.id) byId.set(inc.id, inc.attributes ?? {})
    }
    // `included` is unordered; the relationship data carries the relevance order.
    const refs = (doc.data ?? []).flatMap((entry) => entry.relationships?.artists?.data ?? [])
    if (refs.length > 0 && byId.size === 0) {
      throw new Error(
        `TIDAL returned ${refs.length} search results but no sideloaded "artists" resources - the include=artists response shape has changed`,
      )
    }

    return refs
      .flatMap(({ id }) => {
        const attrs = id ? byId.get(id) : undefined
        if (!id || !attrs?.name) return []
        return [
          {
            id: Number(id),
            name: attrs.name,
            // TIDAL reports 0.0-1.0; the other search sources use 0-100.
            popularity: Math.round((attrs.popularity ?? 0) * 100),
            url: extractUrl(attrs, id),
          },
        ]
      })
      .slice(0, limit)
  }

  async function testConnection(): Promise<ServiceTestResult> {
    try {
      await getAccessToken()
      const results = await searchArtists('test', 1)
      return {
        success: true,
        message: `Connected to TIDAL - API responding`,
        details: { resultCount: results.length },
      }
    } catch (err: unknown) {
      return { success: false, message: errMsg(err) }
    }
  }

  return {
    searchArtists,
    testConnection,
  }
}
