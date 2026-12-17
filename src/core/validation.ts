export function isHttpUrl(url: string): boolean {
  return url.startsWith('http://') || url.startsWith('https://')
}

export function parseDeezerArtistId(url: string | undefined): string | undefined {
  return url?.match(
    /^https?:\/\/(?:www\.)?deezer\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?artist\/([1-9]\d{0,14})\/?(?:[?#]|$)/i,
  )?.[1]
}

export function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export const MBID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isValidMbid(value: unknown): value is string {
  return typeof value === 'string' && MBID_RE.test(value)
}

const MIN_KNOWN_SECRET_LENGTH = 4
const SECRET_FIELD = String.raw`[\w-]*(?:api_?key|apikey|token|secret|password|authorization|auth|signature|sig)`
const JSON_SECRET_FIELD_RE = new RegExp(`("${SECRET_FIELD}"\\s*:\\s*)"(?:[^"\\\\]|\\\\.)*"`, 'gi')

/**
 * Pattern-based redaction plus exact removal of `knownSecrets`, the configured
 * values a caller just sent upstream (prefix-less keys match no pattern).
 */
export function redactSecrets(
  text: string,
  knownSecrets: readonly (string | null | undefined)[] = [],
): string {
  let out = text
  const exact = knownSecrets
    .filter((s): s is string => typeof s === 'string' && s.length >= MIN_KNOWN_SECRET_LENGTH)
    .flatMap((s) => [s, encodeURIComponent(s)])
    .sort((a, b) => b.length - a.length)
  for (const secret of exact) out = out.split(secret).join('[redacted]')
  return (
    out
      .replace(JSON_SECRET_FIELD_RE, '$1"[redacted]"')
      .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[redacted]')
      .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [redacted]')
      // The `[\w-]*` prefix catches snake_cased forms such as `client_secret=`
      // and `refresh_token=`, which a bare \b would skip (`_` is a word char).
      .replace(
        /\b[\w-]*(?:api_?key|apikey|token|secret|password|auth|signature|sig)=[^&\s"']+/gi,
        (match) => `${match.slice(0, match.indexOf('=') + 1)}[redacted]`,
      )
      .replace(/([?&](?:key|t|s)=)[^&\s"']+/gi, '$1[redacted]')
      .replace(/\bAIza[0-9A-Za-z_-]{30,}\b/g, '[redacted]')
      .replace(/\/\/([^/\s:@]+):([^@\s/]+)@/g, '//$1:[redacted]@')
  )
}

const CONCISE_ERROR_MAX_LENGTH = 300

export function conciseErrMsg(err: unknown): string {
  let root = err
  const seen = new Set<unknown>([root])
  while (root instanceof Error && root.cause !== undefined && !seen.has(root.cause)) {
    root = root.cause
    seen.add(root)
  }

  const message = redactSecrets(errMsg(root)).replace(/\s+/g, ' ').trim()
  const rawCode =
    typeof root === 'object' && root !== null && 'code' in root && typeof root.code === 'string'
      ? root.code
      : null
  const sqlState = rawCode && /^[0-9A-Z]{5}$/.test(rawCode) ? rawCode : null
  const suffix = sqlState && !message.includes(sqlState) ? ` (SQLSTATE ${sqlState})` : ''

  if (message.length + suffix.length <= CONCISE_ERROR_MAX_LENGTH) return message + suffix
  const bodyLength = CONCISE_ERROR_MAX_LENGTH - suffix.length - 3
  return `${message.slice(0, bodyLength)}...${suffix}`
}

export function logAndSanitize(err: unknown, context: string): string {
  const text = err instanceof Error ? `${err.name}: ${err.message}` : String(err)
  console.error(`[${context}]`, redactSecrets(text))
  return 'An unexpected error occurred'
}

export function normalizeIp(address: string): string {
  const bare =
    address
      .trim()
      .replace(/^\[|\]$/g, '')
      .toLowerCase()
      .split('%')[0] ?? ''
  if (!bare.startsWith('::ffff:')) return bare

  const mapped = bare.slice(7)
  if (/^\d+\.\d+\.\d+\.\d+$/.test(mapped)) return mapped

  const parts = mapped.split(':')
  const [highPart, lowPart] = parts
  if (
    highPart &&
    lowPart &&
    parts.length === 2 &&
    /^[0-9a-f]+$/i.test(highPart) &&
    /^[0-9a-f]+$/i.test(lowPart)
  ) {
    const high = Number.parseInt(highPart, 16)
    const low = Number.parseInt(lowPart, 16)
    return `${(high >> 8) & 0xff}.${high & 0xff}.${(low >> 8) & 0xff}.${low & 0xff}`
  }

  return mapped
}

export function getLookupHostname(input: string | URL): string {
  const url = typeof input === 'string' ? new URL(input) : input
  return normalizeIp(url.hostname)
}

export function formatUrlHostname(hostname: string): string {
  const normalized = normalizeIp(hostname)
  return normalized.includes(':') ? `[${normalized}]` : normalized
}

function parseIpv4(address: string): number | null {
  const parts = address.split('.')
  if (parts.length !== 4) return null

  let value = 0
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null
    const octet = Number.parseInt(part, 10)
    if (octet < 0 || octet > 255) return null
    value = (value << 8) | octet
  }

  return value >>> 0
}

function parseIpv6(address: string): number[] | null {
  if (!address.includes(':')) return null

  if (address.includes('.')) {
    const lastColon = address.lastIndexOf(':')
    if (lastColon === -1) return null

    const ipv4Tail = address.slice(lastColon + 1)
    const ipv4 = parseIpv4(ipv4Tail)
    if (ipv4 === null) return null

    const high = (ipv4 >>> 16) & 0xffff
    const low = ipv4 & 0xffff
    address = `${address.slice(0, lastColon + 1)}${high.toString(16)}:${low.toString(16)}`
  }

  const halves = address.split('::')
  if (halves.length > 2) return null

  const parseHalf = (half: string): number[] | null => {
    if (half === '') return []
    const groups = half.split(':')
    const parsed: number[] = []
    for (const group of groups) {
      if (!/^[0-9a-f]{1,4}$/i.test(group)) return null
      parsed.push(Number.parseInt(group, 16))
    }
    return parsed
  }

  const left = parseHalf(halves[0] ?? '')
  if (left === null) return null

  if (halves.length === 1) {
    return left.length === 8 ? left : null
  }

  const right = parseHalf(halves[1] ?? '')
  if (right === null) return null

  if (left.length + right.length > 8) return null
  return [...left, ...Array(8 - left.length - right.length).fill(0), ...right]
}

export function isPrivateIp(address: string): boolean {
  const normalized = normalizeIp(address)
  const ipv4 = parseIpv4(normalized)
  if (ipv4 !== null) {
    const octet1 = (ipv4 >>> 24) & 0xff
    const octet2 = (ipv4 >>> 16) & 0xff
    const octet3 = (ipv4 >>> 8) & 0xff

    if (octet1 === 0) return true
    if (octet1 === 10) return true
    if (octet1 === 127) return true
    if (octet1 === 100 && octet2 >= 64 && octet2 <= 127) return true
    if (octet1 === 169 && octet2 === 254) return true
    if (octet1 === 172 && octet2 >= 16 && octet2 <= 31) return true
    if (octet1 === 192 && octet2 === 168) return true
    if (octet1 === 192 && octet2 === 0 && octet3 === 2) return true
    if (octet1 === 198 && octet2 === 18) return true
    if (octet1 === 198 && octet2 === 19) return true
    if (octet1 === 198 && octet2 === 51 && octet3 === 100) return true
    if (octet1 === 203 && octet2 === 0 && octet3 === 113) return true
    if (octet1 >= 224) return true
    return false
  }

  const ipv6 = parseIpv6(normalized)
  if (ipv6 === null) return false

  const [
    group1 = 0,
    group2 = 0,
    group3 = 0,
    group4 = 0,
    group5 = 0,
    group6 = 0,
    group7 = 0,
    group8 = 0,
  ] = ipv6
  if (
    group1 === 0 &&
    group2 === 0 &&
    group3 === 0 &&
    group4 === 0 &&
    group5 === 0 &&
    group6 === 0 &&
    group7 === 0 &&
    group8 === 0
  ) {
    return true
  }
  if (
    group1 === 0 &&
    group2 === 0 &&
    group3 === 0 &&
    group4 === 0 &&
    group5 === 0 &&
    group6 === 0 &&
    group7 === 0 &&
    group8 === 1
  ) {
    return true
  }
  if (group1 >= 0xfc00 && group1 <= 0xfdff) return true
  if (group1 >= 0xfe80 && group1 <= 0xfebf) return true
  if (group1 >= 0xff00 && group1 <= 0xffff) return true
  if (group1 === 0x2001 && group2 === 0x0db8) return true
  // NAT64 (RFC 6052) maps IPv4 into IPv6; reject to prevent tunneled access to RFC1918.
  if (group1 === 0x0064 && group2 === 0xff9b) return true
  // Teredo (RFC 4380) embeds arbitrary IPv4 in 2001::/32; same rationale.
  if (group1 === 0x2001 && group2 === 0x0000) return true
  return false
}

export function isRfc1918(address: string): boolean {
  const ipv4 = parseIpv4(normalizeIp(address))
  if (ipv4 === null) return false
  const o1 = (ipv4 >>> 24) & 0xff
  const o2 = (ipv4 >>> 16) & 0xff
  if (o1 === 10) return true
  if (o1 === 172 && o2 >= 16 && o2 <= 31) return true
  if (o1 === 192 && o2 === 168) return true
  return false
}

// Cloud metadata endpoints inside otherwise-local ranges: Alibaba Cloud (CGNAT) and AWS IMDS (ULA).
const LOCAL_RANGE_METADATA_IPV4 = 0x646464c8 // 100.100.100.200
const LOCAL_RANGE_METADATA_IPV6 = 'fd00:ec2:0:0:0:0:0:254'

/**
 * Addresses an operator may run a self-hosted service on: RFC 1918, loopback, CGNAT
 * (Tailscale) and IPv6 ULA. Link-local and cloud metadata addresses are deliberately excluded.
 */
export function isLocalServiceIp(address: string): boolean {
  const normalized = normalizeIp(address)
  const ipv4 = parseIpv4(normalized)
  if (ipv4 !== null) {
    if (ipv4 === LOCAL_RANGE_METADATA_IPV4) return false
    const o1 = (ipv4 >>> 24) & 0xff
    const o2 = (ipv4 >>> 16) & 0xff
    return isRfc1918(normalized) || o1 === 127 || (o1 === 100 && o2 >= 64 && o2 <= 127)
  }
  const ipv6 = parseIpv6(normalized)
  if (ipv6 === null) return false
  if (ipv6.map((group) => group.toString(16)).join(':') === LOCAL_RANGE_METADATA_IPV6) return false
  const isLoopback = ipv6.slice(0, 7).every((group) => group === 0) && ipv6[7] === 1
  const first = ipv6[0] ?? 0
  return isLoopback || (first >= 0xfc00 && first <= 0xfdff)
}

export function isPrivateUrl(urlString: string): boolean {
  try {
    const hostname = getLookupHostname(urlString)
    if (isPrivateIp(hostname)) return true
    if (hostname === 'localhost') return true
    return false
  } catch {
    return true // invalid URL = reject
  }
}

export function isCloudMetadata(url: string): boolean {
  try {
    const hostname = new URL(url).hostname
    return hostname === '169.254.169.254' || hostname === 'metadata.google.internal'
  } catch {
    return false
  }
}
