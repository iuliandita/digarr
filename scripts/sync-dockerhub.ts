#!/usr/bin/env bun
import { readFileSync } from 'node:fs'
import { posix, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { withoutFences } from './check-docs-content'

const REPO = 'iuliandita/digarr'
const BRANCH = 'develop'
const TEMPLATE = 'docs/dockerhub.md'
const HUB_API = 'https://hub.docker.com/v2'
export const HUB_MAX_BYTES = 25_000

function absoluteUrl(target: string, file: string, image: boolean): string {
  if (/^([a-z][a-z\d+.-]*:|\/\/)/i.test(target)) return target
  const [path = '', anchor] = target.split('#', 2)
  const hash = anchor ? `#${anchor}` : ''
  const full = path ? posix.normalize(posix.join(posix.dirname(file), path)) : file
  if (full.startsWith('..')) throw new Error(`${file}: link leaves the repository: ${target}`)
  if (image) return `https://raw.githubusercontent.com/${REPO}/${BRANCH}/${full}`
  const kind = full.endsWith('/') ? 'tree' : 'blob'
  return `https://github.com/${REPO}/${kind}/${BRANCH}/${full}${hash}`
}

export function absolutizeLinks(source: string, file: string): string {
  const visible = withoutFences(source).split('\n')
  return source
    .split('\n')
    .map((line, i) => {
      if (!visible[i]) return line
      return line
        .replace(
          /(!?)(\[[^\]]*\])\(([^)\s]+)\)/g,
          (_all, bang: string, label: string, target: string) =>
            `${bang}${label}(${absoluteUrl(target, file, bang === '!')})`,
        )
        .replace(
          /\b(src|href)="([^"]+)"/g,
          (_all, attr: string, target: string) =>
            `${attr}="${absoluteUrl(target, file, attr === 'src')}"`,
        )
    })
    .join('\n')
}

export function readmeSection(readme: string, title: string): string {
  const lines = readme.split('\n')
  const visible = withoutFences(readme).split('\n')
  const start = visible.indexOf(`## ${title}`)
  if (start < 0) throw new Error(`README.md has no "## ${title}" section`)
  const next = visible.findIndex((line, i) => i > start && /^##? /.test(line))
  return lines
    .slice(start, next < 0 ? undefined : next)
    .join('\n')
    .trim()
}

function readmeIntro(readme: string): string {
  const intro = readme.split(/\n{2,}/).find((block) => block.startsWith('**'))
  if (!intro) throw new Error('README.md has no bold intro paragraph')
  return intro.trim()
}

export function renderDockerHub(template: string, readme: string, version: string): string {
  const source = absolutizeLinks(readme, 'README.md')
  const page = absolutizeLinks(template, TEMPLATE)
    .replace(/^<!-- Source of [^\n]*-->\n/, '')
    .replaceAll('{{version}}', version)
    .replaceAll('{{minor}}', version.split('.').slice(0, 2).join('.'))
    .replace(/^<!-- readme-intro -->$/m, () => readmeIntro(source))
    .replace(/^<!-- readme: (.+) -->$/gm, (_all, title: string) => readmeSection(source, title))
    .trim()
  const leftover = page.match(/<!-- readme.*|\{\{.*?\}\}/)
  if (leftover) throw new Error(`${TEMPLATE}: unresolved marker: ${leftover[0]}`)
  const bytes = Buffer.byteLength(page)
  if (bytes > HUB_MAX_BYTES) {
    throw new Error(`Docker Hub page is ${bytes} bytes; the limit is ${HUB_MAX_BYTES}`)
  }
  return page
}

async function hubRequest(path: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const response = await fetch(`${HUB_API}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
    signal: AbortSignal.timeout(30_000),
  })
  if (!response.ok) {
    const hint =
      response.status === 403 ? ' (DOCKERHUB_TOKEN needs the Read, Write, Delete permission)' : ''
    throw new Error(`Docker Hub ${init?.method ?? 'GET'} ${path}: HTTP ${response.status}${hint}`)
  }
  return (await response.json()) as Record<string, unknown>
}

const matches = (repository: Record<string, unknown>, page: string) =>
  String(repository.full_description ?? '').trim() === page

export async function publish(page: string, username?: string, token?: string): Promise<boolean> {
  const path = `/repositories/${REPO}/`
  if (matches(await hubRequest(path), page)) return false
  if (!username || !token) throw new Error('DOCKERHUB_USERNAME and DOCKERHUB_TOKEN are required')
  const auth = await hubRequest('/auth/token', {
    method: 'POST',
    body: JSON.stringify({ identifier: username, secret: token }),
  })
  const headers = { Authorization: `Bearer ${auth.access_token}` }
  await hubRequest(path, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ full_description: page }),
  })
  if (!matches(await hubRequest(path, { headers }), page)) {
    throw new Error('Docker Hub accepted the update but returns different content')
  }
  return true
}

async function main(): Promise<void> {
  const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
  const read = (file: string) => readFileSync(resolve(root, file), 'utf8')
  const page = renderDockerHub(
    read(TEMPLATE),
    read('README.md'),
    JSON.parse(read('package.json')).version,
  )
  const args = process.argv.slice(2)
  if (args.length === 0) {
    console.log(page)
    return
  }
  if (args.length !== 1 || args[0] !== '--push') {
    throw new Error('usage: sync-dockerhub.ts [--push]')
  }
  const changed = await publish(page, process.env.DOCKERHUB_USERNAME, process.env.DOCKERHUB_TOKEN)
  console.log(changed ? 'Docker Hub page updated' : 'Docker Hub page already current')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
