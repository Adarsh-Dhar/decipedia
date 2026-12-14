'use client'

import { useState } from 'react'
import useSWR from 'swr'
import { fetchJson } from '../reviews/review-inbox'
import { useWalletSession } from '@/lib/wallet-session'
import { getCurrentUser } from '@/lib/account'

type Preferences = {
  theme: 'light' | 'dark' | 'system'
  notifyArticleUpdates?: boolean
  notifyReviewActivity?: boolean
  notifyDiscussionReplies?: boolean
  notifySourceHealth?: boolean
  notifyFollowedTopics?: boolean
  notifyDigest?: boolean
}

const TOGGLES: Array<{ key: keyof Preferences; label: string; hint: string }> = [
  { key: 'notifyArticleUpdates', label: 'Article updates', hint: 'Notifications when articles you follow are revised.' },
  { key: 'notifyReviewActivity', label: 'Review activity', hint: 'Notifications when reviews are submitted on your requests.' },
  { key: 'notifyDiscussionReplies', label: 'Discussion replies', hint: 'Notifications when someone replies to your comments or articles.' },
  { key: 'notifySourceHealth', label: 'Source health', hint: 'Notifications when a link in one of your articles breaks or is blocked.' },
  { key: 'notifyFollowedTopics', label: 'Followed topics', hint: 'Notifications when articles in topics you follow are published.' },
  { key: 'notifyDigest', label: 'Weekly digest', hint: 'A weekly summary of revisions from articles, contributors and topics you follow.' },
]

export function NotificationSettings() {
  const walletSession = useWalletSession()
  const currentUser = useSWR(walletSession.authenticated ? ['api-mode-current-user', walletSession.address] : null, getCurrentUser)
  const preferences = useSWR<Preferences>(currentUser.data ? '/api/content/me/preferences' : null, fetchJson<Preferences>)
  const [pending, setPending] = useState<string | null>(null)
  const [message, setMessage] = useState('')

  if (!walletSession.authenticated) {
    return <p className="review-empty">Connect your wallet and sign in to manage notification preferences.</p>
  }
  if (currentUser.isLoading || preferences.isLoading) return <p className="page-loading" role="status">Loading preferences…</p>
  if (preferences.error) return <p className="api-mode-notice" role="alert">{preferences.error.message}</p>

  const data = preferences.data || { theme: 'system' as const }

  const update = async (patch: Partial<Preferences>) => {
    const key = Object.keys(patch)[0]
    setPending(key)
    setMessage('')
    try {
      const theme = data.theme || 'system'
      const response = await fetch('/api/content/me/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ ...data, theme, ...patch }),
      })
      const body = await response.json().catch(() => null) as { error?: { message?: string } } | null
      if (!response.ok) throw new Error(body?.error?.message || 'Preferences could not be saved.')
      await preferences.mutate()
      setMessage('Preferences saved.')
    } catch (saveError) {
      setMessage(saveError instanceof Error ? saveError.message : 'Preferences could not be saved.')
    } finally {
      setPending(null)
    }
  }

  return <div className="settings-panel">
    <h2>Notification settings</h2>
    <p>Choose which updates Decipedia sends to your notification inbox.</p>
    {TOGGLES.map((toggle) => {
      const enabled = data[toggle.key] !== false
      return <div className="setting-row" key={toggle.key}>
        <span><b>{toggle.label}</b><small>{toggle.hint}</small></span>
        <button className="button button-outline" type="button" disabled={pending !== null} onClick={() => void update({ [toggle.key]: !enabled } as Partial<Preferences>)}>
          {pending === toggle.key ? 'Saving…' : enabled ? 'On' : 'Off'}
        </button>
      </div>
    })}
    {message && <p className="settings-feedback" role="status">{message}</p>}
  </div>
}

export function ThemePreference() {
  const walletSession = useWalletSession()
  const currentUser = useSWR(walletSession.authenticated ? ['api-mode-current-user', walletSession.address] : null, getCurrentUser)
  const preferences = useSWR<Preferences>(currentUser.data ? '/api/content/me/preferences' : null, fetchJson<Preferences>)
  const [message, setMessage] = useState('')

  const setTheme = async (theme: 'light' | 'dark' | 'system') => {
    setMessage('')
    try {
      const response = await fetch('/api/content/me/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ ...(preferences.data || {}), theme }),
      })
      if (!response.ok) throw new Error('Your preference could not be saved.')
      document.documentElement.classList.toggle('dark', theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches))
      window.dispatchEvent(new Event('deci-theme-change'))
      await preferences.mutate()
      setMessage('Appearance preference saved to your account.')
    } catch {
      setMessage('Appearance preference could not be saved.')
    }
  }

  return <div className="settings-panel">
    <h2>Preferences</h2>
    <div className="setting-row">
      <span><b>Appearance</b><small>Choose light, dark, or follow your system</small></span>
      <span className="review-actions">
        {(['light', 'dark', 'system'] as const).map((theme) => (
          <button key={theme} className="button button-outline" type="button" onClick={() => void setTheme(theme)}>
            {theme[0].toUpperCase() + theme.slice(1)}
          </button>
        ))}
      </span>
    </div>
    {message && <p className="settings-feedback" role="status">{message}</p>}
    <p className="review-empty">Notification controls live under <a href="/settings/notifications">Notification settings</a>.</p>
  </div>
}
