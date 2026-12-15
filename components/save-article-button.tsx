'use client'

import { useState } from 'react'
import useSWR from 'swr'
import { Bookmark } from 'lucide-react'
import { useWalletSession } from '@/lib/wallet-session'
import { getCurrentUser } from '@/lib/account'
import { getSavedArticleSlugs, toggleSavedArticle } from '@/lib/account-data'
import { recordArticleEngagement } from '@/lib/expansion-data'

// Bookmark toggle for API-mode article lists. Shares the same SWR keys as the
// article reader so saved state stays in sync across the app.
export function SaveArticleButton({ slug, className = '' }: { slug: string; className?: string }) {
  const walletSession = useWalletSession()
  const currentUser = useSWR(walletSession.authenticated ? ['api-mode-current-user', walletSession.address] : null, getCurrentUser)
  const savedSlugs = useSWR<string[]>(currentUser.data ? ['api-saved-slugs', currentUser.data.id] : null, getSavedArticleSlugs)
  const [pending, setPending] = useState(false)
  const saved = Boolean(savedSlugs.data?.includes(slug))

  const notify = (message: string) => window.dispatchEvent(new CustomEvent('deci-app-notice', { detail: message }))

  const toggle = async () => {
    if (pending) return
    if (currentUser.error || savedSlugs.error) { notify('Your reading list could not be verified. Try again later.'); return }
    if (!currentUser.data) { notify('Connect your wallet and sign in to save articles.'); return }
    setPending(true)
    try {
      await toggleSavedArticle(slug, saved)
      if (!saved) void recordArticleEngagement(slug, 'save')
      await savedSlugs.mutate((items = []) => saved ? items.filter((item) => item !== slug) : [...items, slug], { revalidate: false })
    } catch {
      notify('Your reading list could not be updated. Please try again.')
    } finally {
      setPending(false)
    }
  }

  return <button
    type="button"
    className={`icon-button save-button ${saved ? 'is-saved' : ''} ${className}`}
    aria-label={saved ? 'Remove saved article' : 'Save article'}
    aria-pressed={saved}
    disabled={pending}
    title={saved ? 'Remove from saved articles' : 'Save article'}
    onClick={(event) => { event.preventDefault(); event.stopPropagation(); void toggle() }}
  ><Bookmark size={15} fill={saved ? 'currentColor' : 'none'} /></button>
}
