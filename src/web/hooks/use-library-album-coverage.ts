import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef } from 'react'
import { ALBUM_COVERAGE_BATCH_LIMIT } from '@/core/library/types'
import { getLibraryAlbumCoverageBatch, type LibraryAlbumCoverage } from '../lib/api'

const BATCH_WINDOW_MS = 25
const POLL_INTERVAL_MS = 5_000
const MAX_POLLS = 15

type Request = {
  mbid: string
  signal: AbortSignal
  resolve: (coverage: LibraryAlbumCoverage | null) => void
  reject: (reason: unknown) => void
}

function createBatcher() {
  let waiting: Request[] = []

  async function send(requests: Request[]) {
    try {
      const mbids = [...new Set(requests.map(({ mbid }) => mbid))]
      const { coverage } = await getLibraryAlbumCoverageBatch(mbids)
      for (const { mbid, resolve } of requests) resolve(coverage[mbid] ?? null)
    } catch (err) {
      for (const { reject } of requests) reject(err)
    }
  }

  function flush() {
    const requests = waiting
    waiting = []
    const active = requests.filter(({ signal, reject }) => {
      if (!signal.aborted) return true
      reject(signal.reason)
      return false
    })
    for (let offset = 0; offset < active.length; offset += ALBUM_COVERAGE_BATCH_LIMIT) {
      void send(active.slice(offset, offset + ALBUM_COVERAGE_BATCH_LIMIT))
    }
  }

  return (mbid: string, signal: AbortSignal) =>
    new Promise<LibraryAlbumCoverage | null>((resolve, reject) => {
      if (waiting.length === 0) setTimeout(flush, BATCH_WINDOW_MS)
      waiting.push({ mbid: mbid.toLowerCase(), signal, resolve, reject })
    })
}

const batchers = new WeakMap<QueryClient, ReturnType<typeof createBatcher>>()

export function useLibraryAlbumCoverage(artistMbid: string, enabled: boolean) {
  const client = useQueryClient()
  const polling = useRef<{ artistMbid: string; firstUpdate: number } | null>(null)
  return useQuery({
    // A pending batch answer can't stand in for the dialog's interactive GET.
    queryKey: ['library-album-coverage', artistMbid, 'badge'],
    queryFn: ({ signal }) => {
      let batch = batchers.get(client)
      if (!batch) {
        batch = createBatcher()
        batchers.set(client, batch)
      }
      return batch(artistMbid, signal)
    },
    refetchInterval: ({ state }) => {
      if (!enabled || state.status !== 'success' || state.data !== null) {
        polling.current = null
        return false
      }
      if (polling.current?.artistMbid !== artistMbid) {
        polling.current = { artistMbid, firstUpdate: state.dataUpdateCount }
      }
      return state.dataUpdateCount - polling.current.firstUpdate < MAX_POLLS
        ? POLL_INTERVAL_MS
        : false
    },
    staleTime: (query) => (query.state.data === null ? POLL_INTERVAL_MS : 5 * 60 * 1000),
    enabled,
  })
}
