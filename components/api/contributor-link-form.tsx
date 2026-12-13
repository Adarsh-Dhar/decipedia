'use client'

import Link from 'next/link'
import { useState, type FormEvent } from 'react'
import useSWR from 'swr'
import { connectWalletSession, signInWithWallet, useWalletSession } from '@/lib/wallet-session'

type LinkedUser = { id: string; username: string | null; displayName: string | null; walletAddress: string | null }

async function fetchLinkedUser(url: string): Promise<LinkedUser | null> {
  const response = await fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store' })
  if (response.status === 401) return null
  if (!response.ok) throw new Error('request failed')
  const body = (await response.json()) as LinkedUser | { user?: LinkedUser }
  return 'user' in body && body.user ? body.user : (body as LinkedUser)
}

// Links a public contributor profile to the connected wallet using a
// one-time claim token issued out-of-band by the profile owner or an
// administrator (backend/scripts/issue-claim-token.mjs). Only rendered in
// API content mode; the backend stores the token hash, never the token.
export function ContributorLinkForm() {
  const session = useWalletSession()
  const { data: user, error, mutate } = useSWR<LinkedUser | null>(session.authenticated ? ['api-content-me', session.address] : null, () => fetchLinkedUser('/api/content/me'))
  const [username, setUsername] = useState('')
  const [claimToken, setClaimToken] = useState('')
  const [mode, setMode] = useState<'link' | 'create'>('create')
  const [displayName, setDisplayName] = useState('')
  const [bio, setBio] = useState('')
  const [pending, setPending] = useState(false)
  const [notice, setNotice] = useState('')
  const [formError, setFormError] = useState('')
  const [sessionBusy, setSessionBusy] = useState(false)
  const [sessionError, setSessionError] = useState('')

  const connect = async () => {
    setSessionBusy(true)
    setSessionError('')
    try { await connectWalletSession() }
    catch (error) { setSessionError(error instanceof Error ? error.message : 'The wallet could not be connected.') }
    finally { setSessionBusy(false) }
  }

  const signIn = async () => {
    setSessionBusy(true)
    setSessionError('')
    try { await signInWithWallet() }
    catch (error) { setSessionError(error instanceof Error ? error.message : 'Sign-in failed. Try again.') }
    finally { setSessionBusy(false) }
  }

  if (!session.authenticated) return <div className="profile-signin">
    <p>{session.address ? 'Sign in with your wallet to link a contributor profile to your account.' : 'Connect your wallet to link a contributor profile to your account.'}</p>
    {sessionError && <p className="settings-feedback" role="alert">{sessionError}</p>}
    <div className="history-header">
      {!session.address
        ? <button className="button button-dark" type="button" disabled={sessionBusy} onClick={() => void connect()}>{sessionBusy ? 'Connecting…' : 'Connect wallet'}</button>
        : <button className="button button-dark" type="button" disabled={sessionBusy} onClick={() => void signIn()}>{sessionBusy ? 'Signing in…' : 'Sign in'}</button>}
      <Link className="button button-outline" href="/contributors">Contributor profiles</Link>
    </div>
  </div>
  if (error) return <div className="profile-signin">
    <p className="settings-feedback" role="alert">Your linked contributor profile could not be checked. Refresh the page and try again.</p>
    <div className="history-header">
      <button className="button button-outline" type="button" onClick={() => void mutate()}>Try again</button>
      <Link className="button button-outline" href="/contributors">Contributor profiles</Link>
    </div>
  </div>
  if (user === null) return <div className="profile-signin">
    <p className="settings-feedback" role="alert">Your wallet session could not be verified. Reconnect your wallet and try again.</p>
    <div className="history-header">
      <button className="button button-dark" type="button" disabled={sessionBusy} onClick={() => void connect().then(() => mutate())}>{sessionBusy ? 'Connecting…' : 'Reconnect wallet'}</button>
      <Link className="button button-outline" href="/contributors">Contributor profiles</Link>
    </div>
  </div>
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
        body: JSON.stringify({ username: username.trim().replace(/^@/, ''), claimToken }),
      })
      const body = (await response.json().catch(() => null)) as { error?: { message?: string }; contributor?: { username?: string } } | null
      if (!response.ok) throw new Error(body?.error?.message || 'The contributor profile could not be linked.')
      setNotice(`Linked to @${body?.contributor?.username || username.trim().replace(/^@/, '')}. Your contributions now appear on your account.`)
      setUsername('')
      setClaimToken('')
      await mutate()
    } catch (submitError) {
      setFormError(submitError instanceof Error ? submitError.message : 'The contributor profile could not be linked. Please try again.')
    } finally {
      setPending(false)
    }
  }

  async function createProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFormError('')
    setNotice('')
    setPending(true)
    try {
      const response = await fetch('/api/content/me/contributor', {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username.trim().replace(/^@/, ''), name: displayName.trim(), bio: bio.trim() || undefined }),
      })
      const body = (await response.json().catch(() => null)) as { error?: { message?: string }; contributor?: { username?: string } } | null
      if (!response.ok) throw new Error(body?.error?.message || 'The contributor profile could not be created.')
      setNotice(`Contributor profile @${body?.contributor?.username || username.trim().replace(/^@/, '')} created. You can now publish articles.`)
      setUsername('')
      setDisplayName('')
      setBio('')
      await mutate()
    } catch (submitError) {
      setFormError(submitError instanceof Error ? submitError.message : 'The contributor profile could not be created. Please try again.')
    } finally {
      setPending(false)
    }
  }

  return <div className="contributor-link-panel-body">
    <div className="contributor-mode-tabs" role="tablist" aria-label="Contributor profile setup">
      <button type="button" role="tab" aria-selected={mode === 'create'} className={mode === 'create' ? 'is-active' : ''} onClick={() => { setMode('create'); setFormError(''); setNotice('') }}>Create profile</button>
      <button type="button" role="tab" aria-selected={mode === 'link'} className={mode === 'link' ? 'is-active' : ''} onClick={() => { setMode('link'); setFormError(''); setNotice('') }}>Link existing</button>
    </div>
    {mode === 'create' ? <form className="profile-settings-form contributor-link-form" onSubmit={createProfile}>
      <p className="contributor-link-hint">Create a public contributor profile for this wallet. Your username appears on articles and your public profile page.</p>
      <div className="contributor-link-grid">
        <label>Username
          <span className="input-affix"><span aria-hidden="true">@</span><input autoComplete="off" maxLength={80} value={username} onChange={(event) => setUsername(event.target.value)} placeholder="e.g. ada-works" pattern="[a-zA-Z0-9_.\-]+" required /></span>
        </label>
        <label>Display name
          <input autoComplete="off" maxLength={80} value={displayName} onChange={(event) => setDisplayName(event.target.value)} placeholder="Shown on your articles" required />
        </label>
      </div>
      <label>Bio <span className="field-optional">optional</span>
        <textarea rows={3} maxLength={500} value={bio} onChange={(event) => setBio(event.target.value)} placeholder="A short public bio for your contributor profile" />
      </label>
      <button className="button button-dark contributor-link-submit" type="submit" disabled={pending || !username.trim() || !displayName.trim()}>{pending ? 'Creating…' : 'Create contributor profile'}</button>
      {formError && <p className="settings-feedback" role="alert">{formError}</p>}
      {notice && <p className="settings-feedback" role="status">{notice}</p>}
    </form> : <form className="profile-settings-form contributor-link-form" onSubmit={submit}>
      <p className="contributor-link-hint">Attach a public contributor profile that already exists to this wallet. You need the one-time claim token issued for that profile — it is shown once and never stored by Decipedia.</p>
      <div className="contributor-link-grid">
        <label>Contributor username
          <span className="input-affix"><span aria-hidden="true">@</span><input autoComplete="off" maxLength={80} value={username} onChange={(event) => setUsername(event.target.value)} placeholder="e.g. editorial-team" required /></span>
        </label>
        <label>Claim token
          <input type="password" autoComplete="off" maxLength={256} value={claimToken} onChange={(event) => setClaimToken(event.target.value)} placeholder="Paste the one-time claim token" required />
        </label>
      </div>
      <p className="contributor-link-note">Find the profile under <Link href="/contributors">Contributors</Link>. Claim tokens are issued by the profile owner or an administrator.</p>
      <button className="button button-dark contributor-link-submit" type="submit" disabled={pending || !username.trim() || claimToken.length < 16}>{pending ? 'Linking…' : 'Link contributor profile'}</button>
      {formError && <p className="settings-feedback" role="alert">{formError}</p>}
      {notice && <p className="settings-feedback" role="status">{notice}</p>}
    </form>}
  </div>
}
