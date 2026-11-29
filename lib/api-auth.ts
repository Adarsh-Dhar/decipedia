import 'server-only'
import { ApiClientError, type AuthSessionProvider } from '@/lib/api-client'
import { createClient } from '@/lib/supabase/server'

export const supabaseApiAuth: AuthSessionProvider = {
  async getAccessToken() {
    const supabase = await createClient()
    const { data: { user }, error: userError } = await supabase.auth.getUser()
    if (userError || !user) throw new ApiClientError('Authentication is required.', 401)

    const { data: { session }, error: sessionError } = await supabase.auth.getSession()
    if (sessionError || !session?.access_token || session.user.id !== user.id || (session.expires_at && session.expires_at * 1000 <= Date.now())) {
      throw new ApiClientError('Your session is invalid or expired. Please sign in again.', 401)
    }

    return session.access_token
  },
}
