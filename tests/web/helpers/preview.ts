import type { ContextType } from 'react'
import { vi } from 'vitest'
import type { PreviewContext } from '@/web/lib/preview-context'

export function makePreviewStub(): NonNullable<ContextType<typeof PreviewContext>> {
  return {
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
  } as unknown as NonNullable<ContextType<typeof PreviewContext>>
}
