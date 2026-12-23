export type NotificationEvent =
  | 'batch_complete'
  | 'digest'
  | 'approval_failed'
  | 'request_created'
  | 'request_resolved'
  | 'album_ready'

export type WebhookPayload =
  | {
      event: 'request_created'
      username: string
      requests: {
        requestId: number
        recommendationId: number
        artistName: string
        albumTitle: string | null
      }[]
      message: string
      timestamp: string
    }
  | {
      event: 'album_ready'
      recommendationId: number
      artistName: string
      albumTitle: string
      message: string
      timestamp: string
    }
  | {
      event: 'request_resolved'
      recommendationId: number
      status: 'approved' | 'declined'
      message: string
      timestamp: string
    }
  | { event: 'approval_failed'; recommendationId: number; message: string; timestamp: string }
  | {
      event: 'batch_complete'
      batchId: number
      stats: { discovered: number; added: number; failed: number }
      userId?: number
      /** Highest score first, still pending after auto-approval. IDs only: other admins may read this channel. */
      recommendationIds?: number[]
      message: string
      timestamp: string
    }
  | {
      event: 'digest'
      window: string
      stats: { discovered: number; added: number; runs: number }
      message: string
      timestamp: string
    }

type ChannelBase = {
  id: string
  enabled: boolean
  events: NotificationEvent[]
  allowPrivateTarget?: boolean
}

export type WebhookChannel = ChannelBase & { type: 'webhook'; url: string; signingSecret?: string }
export type NtfyChannel = ChannelBase & {
  type: 'ntfy'
  server: string
  topic: string
  priority?: 1 | 2 | 3 | 4 | 5
  token?: string
}
export type TelegramChannel = ChannelBase & { type: 'telegram'; botToken: string; chatId: string }
export type AppriseChannel = ChannelBase & { type: 'apprise'; endpoint: string; urls: string }

export type NotificationChannel = WebhookChannel | NtfyChannel | TelegramChannel | AppriseChannel
