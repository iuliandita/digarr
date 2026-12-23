import { expect, it, vi } from 'vitest'
import { notifyAlbumReady } from '@/core/notifications/album-ready'
import { notifyRequestsCreated } from '@/core/notifications/request-created'
import type { NotificationChannel, NotificationEvent } from '@/core/notifications/types'
import { mergePreferences } from '@/db/schema'

const channel = (id: string, events: NotificationEvent[]): NotificationChannel => ({
  id,
  type: 'webhook',
  enabled: true,
  events,
  url: 'https://example.com/hook',
  allowPrivateTarget: true,
})
const request = (id: number) => ({
  requestId: id,
  recommendationId: id + 10,
  artistName: 'Artist',
  albumTitle: null,
})

it.each([
  [[request(1)], 'sam requested Artist.'],
  [[request(1), request(2)], 'sam sent 2 new requests.'],
])('sends one message per batch of new requests', async (requests, message) => {
  const webhook = vi.fn(async () => ({ ok: true }))
  const channels = [channel('old', ['batch_complete']), channel('new', ['request_created'])]
  await notifyRequestsCreated(channels, { username: 'sam' }, requests, { senders: { webhook } })
  expect(webhook).toHaveBeenCalledTimes(1)
  expect(webhook).toHaveBeenCalledWith(
    expect.objectContaining({ id: 'new' }),
    expect.objectContaining({ event: 'request_created', requests, message }),
  )
})

it('tells admins and the owner, and keeps personal channels off the private network', async () => {
  const webhook = vi.fn(async () => ({ ok: true }))
  await notifyAlbumReady(
    [channel('global', ['album_ready'])],
    { preferences: mergePreferences({ channels: [channel('mine', ['album_ready'])] }) },
    { recommendationId: 1, artistName: 'Artist', albumTitle: 'Album' },
    { senders: { webhook } },
  )
  expect(webhook).toHaveBeenCalledWith(
    expect.objectContaining({ id: 'global', allowPrivateTarget: true }),
    expect.objectContaining({ event: 'album_ready', recommendationId: 1 }),
  )
  expect(webhook).toHaveBeenCalledWith(
    expect.objectContaining({ id: 'mine', allowPrivateTarget: false }),
    expect.anything(),
  )
})
