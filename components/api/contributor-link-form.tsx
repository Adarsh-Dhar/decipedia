'use client'

import Link from 'next/link'
import { useState, type FormEvent } from 'react'
import useSWR from 'swr'

type LinkedUser = { id: string; username: string | null; displayName: string | null; walletAddress: string | null }

async function fetchLinkedUser(url: string): Promise<LinkedUser | null> {
  const response = await fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store' })
  if (response.status === 401) return null
  if (!response.ok) throw new Error('request failed')
  const body = (await response.json()) as { user?: LinkedUser }
  return body.user || null
}

// Links a public contributor profile to the signed-in account using a
// one-time claim token issued out-of-band by the profile owner or an
// administrator (backend/scripts/issue-claim-token.mjs). Only rendered in
// API content mode; the backend stores the token hash, never the token.
export function ContributorLinkForm() {
  const { data: user, error, mutate } = useSWR<LinkedUser | null>('api-content-me', fetchLinkedUser)
  const [username, setUsername] = useState('')
  const [claimToken, setClaimToken] = useState('')
  const [pending, setPending] = useState(false)
  const [notice, setNotice] = useState('')
  const [formError, setFormError] = useState('')

  if (error) return <p className="settings-feedback" role="alert">Your linked contributor profile could not be checked. Refresh the page and try again.</p>
  if (user === null) return <div className="profile-signin"><p>Sign in to link a contributor profile to your account.</p><Link className="button button-dark" href="/auth/login?next=%2Fsettings%2Fprofile">Sign in</Link></div>
  if (user === undefined) return <p role="status">Checking your contributor link…</p>
  if (user.username) return <p className="settings-feedback">Linked contributor profile: <strong>@{user.username}</strong></p>

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFormError('')
    setNotice('')
    setPending(true)
    try {
      const response = await fetch('/api/content/me/contributor-link', {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username.trim(), claimToken }),
      })
      const body = (await response.json().catch(() => null)) as { error?: { message?: string }; contributor?: { username?: string } } | null
      if (!response.ok) throw new Error(body?.error?.message || 'The contributor profile could not be linked.')
      setNotice(`Linked to @${body?.contributor?.username || username.trim()}. Your contributions now appear on your account.`)
      setUsername('')
      setClaimToken('')
      await mutate()
    } catch (submitError) {
      setFormError(submitError instanceof Error ? submitError.message : 'The contributor profile could not be linked. Please try again.')
    } finally {
      setPending(false)
    }
  }

  return <form className="profile-settings-form" onSubmit={submit}>
    <p>Link an existing public contributor profile to this account. You need the one-time claim token issued for that profile — it is shown once by the profile owner or an administrator and is never stored by Decipedia.</p>
    <label>Contributor username<input autoComplete="off" maxLength={80} value={username} onChange={(event) => setUsername(event.target.value)} required /></label>
    <label>Claim token<input type="password" autoComplete="off" maxLength={256} value={claimToken} onChange={(event) => setClaimToken(event.target.value)} required /></label>
    <button className="button button-dark" type="submit" disabled={pending || !username.trim() || claimToken.length < 16}>{pending ? 'Linking…' : 'Link contributor profile'}</button>
    {formError && <p className="settings-feedback" role="alert">{formError}</p>}
    {notice && <p className="settings-feedback" role="status">{notice}</p>}
  </form>
}
