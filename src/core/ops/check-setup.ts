import { lookup } from 'node:dns/promises'
import { createLidarrClient } from '@/core/clients/lidarr'
import type { MessageKey } from '@/core/i18n/messages/types'
import { createTranslator } from '@/core/i18n/translator'
import { BlockedTargetError, guardedFetch, type TargetPolicy } from '@/core/net/guarded-fetch'
import type { LidarrConnection } from '@/core/targets/lidarr-connection'
import type { ServiceTestResult } from '@/core/types'
import { errMsg, getLookupHostname, redactSecrets } from '@/core/validation'

const REACH_TIMEOUT_MS = 5_000
const TEST_TIMEOUT_MS = 20_000
const MAX_DETAIL_LENGTH = 300

export type SetupCheck = {
  id: string
  group: 'access' | 'services' | 'folders'
  /** Product or target name; access and folder checks are named by their message. */
  name?: string
  status: 'ok' | 'warning' | 'error'
  messageKey: MessageKey
  params: string[]
  /** English text of messageKey, for API clients. */
  message: string
  /** What the service itself answered, with secrets removed. */
  detail?: string
}

export type ServiceProbe = {
  id: string
  name: string
  /** Missing for hosted services, which have no address to get wrong. */
  url?: string
  skipTlsVerify?: boolean
  /** Same destination rules as the real client, so a blocked address is reported as blocked. */
  policy?: TargetPolicy
  test: () => Promise<ServiceTestResult>
  /** Set when this is a Lidarr, whose root folders are checked too. */
  lidarr?: LidarrConnection
}

const english = createTranslator('en')

function check(
  base: Pick<SetupCheck, 'id' | 'group' | 'status' | 'name'>,
  messageKey: MessageKey,
  params: string[] = [],
  detail?: string,
): SetupCheck {
  const cleaned = detail
    ? redactSecrets(detail).replace(/\s+/g, ' ').trim().slice(0, MAX_DETAIL_LENGTH)
    : ''
  return {
    ...base,
    messageKey,
    params,
    message: english(messageKey, ...params),
    ...(cleaned ? { detail: cleaned } : {}),
  }
}

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '::1' ||
    /^127(?:\.\d+){3}$/.test(host)
  )
}

/** Compares the address in the browser with the one Digarr was told to expect. */
export function checkAccess(input: {
  browserOrigin: string
  /** Null when neither ALLOWED_ORIGIN nor the request gives a usable origin. */
  expectedOrigin: string | null
  allowedOrigin: string | undefined
  secureCookies: boolean
}): SetupCheck[] {
  const { browserOrigin, expectedOrigin, allowedOrigin, secureCookies } = input
  const address = { id: 'address', group: 'access' } as const
  const cookies = { id: 'cookies', group: 'access' } as const
  const browser = new URL(browserOrigin)

  const addressCheck =
    expectedOrigin === browserOrigin
      ? check({ ...address, status: 'ok' }, 'checkSetup.addressOk', [browserOrigin])
      : allowedOrigin && expectedOrigin
        ? check({ ...address, status: 'error' }, 'checkSetup.addressMismatch', [
            browserOrigin,
            expectedOrigin,
          ])
        : check({ ...address, status: 'error' }, 'checkSetup.addressUnset', [browserOrigin])

  if (!secureCookies || browser.protocol === 'https:') {
    return [addressCheck, check({ ...cookies, status: 'ok' }, 'checkSetup.cookiesOk')]
  }
  return [
    addressCheck,
    isLoopbackHost(browser.hostname)
      ? check({ ...cookies, status: 'warning' }, 'checkSetup.cookiesLocalOnly')
      : check({ ...cookies, status: 'error' }, 'checkSetup.cookiesRejected', [browserOrigin]),
  ]
}

type Problem = { messageKey: MessageKey; params: string[]; detail?: string }

// Bun puts the code on the error, Node on its cause.
function errorCode(err: unknown): string {
  for (let current = err; current instanceof Error; current = current.cause) {
    const code = (current as { code?: unknown }).code
    if (typeof code === 'string') return code
  }
  return ''
}

/** Returns why nothing answers at the URL, or null when something does. */
async function findConnectionProblem(probe: {
  url: string
  skipTlsVerify?: boolean
  policy?: TargetPolicy
}): Promise<Problem | null> {
  let parsed: URL
  try {
    parsed = new URL(probe.url)
  } catch {
    return { messageKey: 'checkSetup.urlInvalid', params: [] }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { messageKey: 'checkSetup.urlInvalid', params: [] }
  }
  const { origin, hostname } = parsed

  const init = {
    redirect: 'manual' as const,
    signal: AbortSignal.timeout(REACH_TIMEOUT_MS),
    ...(probe.skipTlsVerify ? { tls: { rejectUnauthorized: false } } : {}),
  }
  try {
    await lookup(getLookupHostname(parsed))
  } catch {
    return { messageKey: 'checkSetup.nameUnknown', params: [hostname] }
  }
  try {
    const res = probe.policy
      ? await guardedFetch(probe.url, init, { policy: probe.policy })
      : await fetch(probe.url, init as RequestInit)
    await res.body?.cancel()
    return null
  } catch (err) {
    if (err instanceof BlockedTargetError) {
      return { messageKey: 'checkSetup.addressBlocked', params: [origin] }
    }
    if (err instanceof Error && err.name === 'TimeoutError') {
      return { messageKey: 'checkSetup.timeout', params: [origin] }
    }
    const code = errorCode(err)
    if (code === 'ECONNREFUSED') {
      return isLoopbackHost(hostname)
        ? { messageKey: 'checkSetup.refusedLocalhost', params: [origin] }
        : { messageKey: 'checkSetup.refused', params: [origin] }
    }
    if (code === 'EPROTO' || code === 'ERR_SSL_WRONG_VERSION_NUMBER') {
      return { messageKey: 'checkSetup.notHttps', params: [origin] }
    }
    if (/CERT|ISSUER|SIGNATURE/.test(code)) {
      return { messageKey: 'checkSetup.certificate', params: [origin], detail: errMsg(err) }
    }
    return { messageKey: 'checkSetup.unreachable', params: [origin], detail: errMsg(err) }
  }
}

async function withTimeout<T>(work: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), TEST_TIMEOUT_MS)
  })
  try {
    return await Promise.race([work, expired])
  } finally {
    clearTimeout(timer)
  }
}

const REFUSED_LOGIN = /\b40[13]\b|unauthori[sz]ed|wrong username or password/i
const NO_CONNECTION =
  /ENOTFOUND|EAI_AGAIN|ECONN|ENETUNREACH|fetch failed|unable to connect|connection error|timed out/i
const FOLDER_MESSAGE = /^settings\.slskd(?:Path|Linked)/

async function checkService(probe: ServiceProbe): Promise<SetupCheck[]> {
  const base = { id: probe.id, group: 'services', name: probe.name } as const
  const error = { ...base, status: 'error' } as const
  const ok = check({ ...base, status: 'ok' }, 'checkSetup.serviceOk')

  if (probe.url !== undefined) {
    const problem = await findConnectionProblem({ ...probe, url: probe.url })
    if (problem) return [check(error, problem.messageKey, problem.params, problem.detail)]
  }

  let result: ServiceTestResult | null
  try {
    result = await withTimeout(probe.test())
  } catch (err) {
    result = { success: false, message: errMsg(err) }
  }
  if (!result) return [check(error, 'checkSetup.timeout', [probe.name])]

  // A linked slskd test also asks Lidarr about the download folder; that is its own row.
  const key = result.details?.messageKey
  if (typeof key === 'string' && FOLDER_MESSAGE.test(key)) {
    const params = Array.isArray(result.details?.params) ? result.details.params.map(String) : []
    return [
      ok,
      check(
        {
          id: `${probe.id}-folder`,
          group: 'folders',
          name: probe.name,
          status: result.success ? 'ok' : 'error',
        },
        key as MessageKey,
        params,
      ),
    ]
  }
  if (!result.success) {
    const { message } = result
    if (REFUSED_LOGIN.test(message)) {
      return [check(error, 'checkSetup.credentials', [], message)]
    }
    // Hosted services have no address to try first, so their test is where being offline shows.
    return NO_CONNECTION.test(message)
      ? [check(error, 'checkSetup.unreachable', [probe.name], message)]
      : [check(error, 'checkSetup.serviceFailed', [], message)]
  }
  return probe.lidarr ? [ok, ...(await checkRootFolders(probe, probe.lidarr))] : [ok]
}

async function checkRootFolders(
  probe: ServiceProbe,
  { url, apiKey, skipTlsVerify }: LidarrConnection,
): Promise<SetupCheck[]> {
  const base = { group: 'folders', name: probe.name } as const
  const id = `${probe.id}-root`
  try {
    const folders = await withTimeout(
      createLidarrClient(url, apiKey, skipTlsVerify).getRootFolders(),
    )
    if (!folders)
      return [check({ ...base, id, status: 'error' }, 'checkSetup.timeout', [probe.name])]
    if (folders.length === 0) {
      return [check({ ...base, id, status: 'error' }, 'checkSetup.rootFolderNone')]
    }
    return folders.map((folder) =>
      folder.accessible === false
        ? check(
            { ...base, id: `${id}-${folder.id}`, status: 'error' },
            'checkSetup.rootFolderUnavailable',
            [folder.path],
          )
        : check({ ...base, id: `${id}-${folder.id}`, status: 'ok' }, 'checkSetup.rootFolderOk', [
            folder.path,
          ]),
    )
  } catch (err) {
    return [check({ ...base, id, status: 'error' }, 'checkSetup.serviceFailed', [], errMsg(err))]
  }
}

export async function checkServices(probes: ServiceProbe[]): Promise<SetupCheck[]> {
  return (await Promise.all(probes.map(checkService))).flat()
}

export function checkBackupFolder(folder: { path: string; writable: boolean }): SetupCheck {
  return check(
    { id: 'backup-folder', group: 'folders', status: folder.writable ? 'ok' : 'error' },
    folder.writable ? 'checkSetup.backupFolderOk' : 'checkSetup.backupFolderReadOnly',
    [folder.path],
  )
}
