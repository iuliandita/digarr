import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { errMsg } from '@/core/validation'
import { getCurrentUser, getUserPreferences, updateUserPreferences } from '../lib/api'

/**
 * The `applePreviews` preference as consumers see it. 'unknown' covers both
 * "still loading" and "could not be loaded": either way the Spotify player
 * must not be used, because the user may have opted out of it.
 */
export type ApplePreviewsPreference = 'on' | 'off' | 'unknown'

/** The per-user `applePreviews` preference: Apple clips instead of the Spotify player. */
export function useApplePreviews() {
  const client = useQueryClient()
  const { data: user } = useQuery({ queryKey: ['currentUser'], queryFn: getCurrentUser })
  // Other preference controls write optimistically to the shared preferences cache.
  const queryKey = ['apple-previews', user?.id]
  const mutationKey = ['save-apple-previews', user?.id]
  const { data, status, fetchStatus } = useQuery({
    queryKey,
    queryFn: async () => {
      const { applePreviews = false } = await getUserPreferences()
      return typeof applePreviews === 'boolean' ? applePreviews : null
    },
    enabled: Boolean(user),
  })
  const saving = useIsMutating({ mutationKey }) > 0
  const { mutate } = useMutation({
    mutationKey,
    mutationFn: (enabled: boolean) => updateUserPreferences({ applePreviews: enabled }),
    onSuccess: async (_result, enabled) => {
      await client.cancelQueries({ queryKey })
      client.setQueryData(queryKey, enabled)
      client.setQueryData<Record<string, unknown>>(['user-preferences'], (old) => ({
        ...old,
        applePreviews: enabled,
      }))
    },
    onError: async (error) => {
      toast.error(errMsg(error))
      await client.invalidateQueries({ queryKey })
    },
  })
  const preference: ApplePreviewsPreference =
    user && data === true
      ? 'on'
      : // A background refetch keeps status 'success'; only a failed one drops to 'unknown'.
        user && data === false && status === 'success' && !saving
        ? 'off'
        : 'unknown'
  return {
    preference,
    pending:
      preference === 'unknown' && (user === undefined || fetchStatus === 'fetching' || saving),
    enabled: data === true,
    ready: typeof data === 'boolean',
    saving,
    setEnabled: mutate,
  }
}
