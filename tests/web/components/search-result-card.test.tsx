// @vitest-environment jsdom

import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SearchResultCard } from '@/web/components/search-result-card'
import type { SearchResult } from '@/web/lib/api'
import { I18nProvider } from '@/web/lib/i18n'
import { PreviewContext } from '@/web/lib/preview-context'

vi.mock('@/web/lib/api', () => ({ quickDiscover: vi.fn() }))

const preview = {
  play: vi.fn(),
  stop: vi.fn(),
  startLocalPlayback: vi.fn(() => 0),
  isCurrentPlayback: vi.fn(() => true),
  hasPreview: () => false,
  currentMbid: null,
  playing: false,
  globalPlayId: 0,
  volume: 1,
  setVolume: vi.fn(),
  applePreviews: 'off',
} as unknown as NonNullable<React.ContextType<typeof PreviewContext>>

const base: SearchResult = {
  name: 'Nirvana',
  mbid: '11111111-1111-1111-1111-111111111111',
  images: [],
  genres: [],
  sources: [{ id: 'musicbrainz' }],
  inLibrary: false,
  inRecommendations: false,
}

describe('SearchResultCard', () => {
  it.each([
    ['shows', '1960s band from the UK'],
    ['omits', undefined],
  ])('%s the MusicBrainz disambiguation under the name', (_label, disambiguation) => {
    const { container } = render(
      <I18nProvider>
        <PreviewContext.Provider value={preview}>
          <SearchResultCard result={{ ...base, disambiguation }} />
        </PreviewContext.Provider>
      </I18nProvider>,
    )

    const heading = screen.getByRole('heading', { name: 'Nirvana' })
    const note = heading.nextElementSibling
    if (disambiguation) {
      expect(note).toHaveTextContent(disambiguation)
      expect(note).toHaveClass('text-muted')
    } else {
      expect(note).toBeNull()
      expect(container.querySelectorAll('p')).toHaveLength(0)
    }
  })
})
