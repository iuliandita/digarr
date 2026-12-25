import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { markdownTargets } from '../../scripts/check-docs-content'
import {
  absolutizeLinks,
  HUB_MAX_BYTES,
  publish,
  readmeSection,
  renderDockerHub,
} from '../../scripts/sync-dockerhub'

const GH = 'https://github.com/iuliandita/digarr'
const RAW = 'https://raw.githubusercontent.com/iuliandita/digarr'

afterEach(() => vi.unstubAllGlobals())

describe('Docker Hub page', () => {
  it('renders the real README within the limit, without relative links', () => {
    const page = renderDockerHub(
      readFileSync('docs/dockerhub.md', 'utf8'),
      readFileSync('README.md', 'utf8'),
      '9.8.7',
    )
    expect(page).toContain('| `9.8`, `9.8.7` |')
    expect(page).toContain('## Quick start')
    expect(markdownTargets(page).filter((target) => !target.startsWith('https://'))).toEqual([])
  })

  it.each([
    ['[a](docs/API.md#x)', 'README.md', `[a](${GH}/blob/develop/docs/API.md#x)`],
    ['[a](deploy/k8s/)', 'README.md', `[a](${GH}/tree/develop/deploy/k8s/)`],
    ['[a](#quick-start)', 'README.md', `[a](${GH}/blob/develop/README.md#quick-start)`],
    ['[a](../README.md)', 'docs/dockerhub.md', `[a](${GH}/blob/develop/README.md)`],
    ['![a](x.png)', 'docs/dockerhub.md', `![a](${RAW}/develop/docs/x.png)`],
    ['<img src="x.png">', 'docs/dockerhub.md', `<img src="${RAW}/develop/docs/x.png">`],
    ['[a](https://example.com)', 'README.md', '[a](https://example.com)'],
    ['```\n[a](b.md)\n```', 'README.md', '```\n[a](b.md)\n```'],
  ])('resolves %s from %s', (source, file, expected) => {
    expect(absolutizeLinks(source, file)).toBe(expected)
  })

  it('keeps subsections and fenced headings inside a section', () => {
    const readme = '## One\n\n### Sub\n\n```sh\n## comment\n```\n\n## Two\n'
    expect(readmeSection(readme, 'One')).toBe('## One\n\n### Sub\n\n```sh\n## comment\n```')
  })

  it.each([
    ['a missing section', '<!-- readme: Gone -->', /no "## Gone" section/],
    ['an unknown marker', '<!-- readme:Typo -->', /unresolved marker/],
    ['an oversized page', 'x'.repeat(HUB_MAX_BYTES + 1), /limit is 25000/],
  ])('rejects %s', (_name, template, message) => {
    expect(() => renderDockerHub(template, '# Digarr\n', '1.2.3')).toThrow(message)
  })
})

describe('publish', () => {
  function stubHub(initial: string, patchStatus = 200, stores = true) {
    let stored = initial
    const methods: string[] = []
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      methods.push(method)
      if (url.endsWith('/auth/token')) return Response.json({ access_token: 'jwt' })
      if (method === 'PATCH') {
        if (patchStatus !== 200) return new Response('', { status: patchStatus })
        if (stores) stored = JSON.parse(String(init?.body)).full_description
      }
      return Response.json({ full_description: stored })
    })
    return methods
  }

  it('skips the write when the page is current', async () => {
    const methods = stubHub('page')
    expect(await publish('page')).toBe(false)
    expect(methods).toEqual(['GET'])
  })

  it('writes a changed page and reads it back', async () => {
    const methods = stubHub('old')
    expect(await publish('page', 'user', 'token')).toBe(true)
    expect(methods).toEqual(['GET', 'POST', 'PATCH', 'GET'])
  })

  it.each([
    ['a token without permission', 403, true, /Read, Write, Delete/],
    ['a write that did not stick', 200, false, /returns different content/],
  ])('fails on %s', async (_name, status, stores, message) => {
    stubHub('old', status, stores)
    await expect(publish('page', 'user', 'token')).rejects.toThrow(message)
  })
})
