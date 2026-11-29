import 'server-only'
import { createClient } from '@/lib/supabase/server'
import type { AuthSessionProvider } from '@/lib/api-client'

export const supabaseApiAuth: AuthSessionProvider = {
  async getAccessToken() {
    const supabase = await createClient()
    const { data: { user }, error: userError } = await supabase.auth.getUser()
    if (userError || !user) return undefined
    const { data: { session }, error: sessionError } = await supabase.auth.getSession()
    if (sessionError || !session?.access_token) return undefined
    return session.access_token
  },
}
