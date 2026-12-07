'use client'

import { useState, type FormEvent } from 'react'
import useSWR from 'swr'
import { useWalletUser } from '@/lib/account'
import { getOwnProfile, saveOwnProfile } from '@/lib/account-data'
import { appConfig } from '@/lib/app-config'

function getDemoProfile() {
  try {
    const stored = window.localStorage.getItem('deci-demo-profile')
    return stored ? JSON.parse(stored) as { display_name: string; bio: string } : { display_name: 'Demo Contributor', bio: '' }
  } catch {
    return { display_name: 'Demo Contributor', bio: '' }
  }
}

function ProfileForm({ initialDisplayName, initialBio, isLocal, onSave }: { initialDisplayName: string; initialBio: string; isLocal: boolean; onSave: (displayName: string, bio: string) => Promise<void> }) {
  const [displayName, setDisplayName] = useState(initialDisplayName)
  const [bio, setBio] = useState(initialBio)
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setMessage('')
    try {
      await onSave(displayName.trim(), bio.trim())
      setMessage(isLocal ? 'Demo profile saved on this device.' : 'Profile saved to your account.')
    } catch {
      setMessage('Profile could not be saved. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  return <form className="profile-settings-form" onSubmit={submit}>
    <label>Display name<input autoComplete="name" maxLength={80} value={displayName} onChange={(event) => setDisplayName(event.target.value)} required /></label>
    <label>About you<textarea maxLength={500} rows={4} value={bio} onChange={(event) => setBio(event.target.value)} /></label>
    <button className="button button-dark" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save profile'}</button>
    {message && <p className="settings-feedback" role="status">{message}</p>}
  </form>
}

export function ProfileSettings() {
  const isLocal = appConfig.accountMode === 'local'
  const user = useWalletUser()
  const { data: profile, error: profileError, mutate, isLoading: profileLoading } = useSWR(isLocal ? 'demo-profile' : user ? ['own-profile', user.id] : null, () => isLocal ? getDemoProfile() : getOwnProfile())

  if (profileError) return <p className="settings-feedback" role="alert">Your profile could not be loaded. Refresh the page and try again.</p>
  if (!isLocal && !user) return <div className="profile-signin"><p>Connect your wallet to keep your profile synced to your address.</p></div>
  if (profileLoading) return <p role="status">Loading your profile…</p>

  const saveProfile = async (displayName: string, bio: string) => {
    if (isLocal) window.localStorage.setItem('deci-demo-profile', JSON.stringify({ display_name: displayName, bio }))
    else await saveOwnProfile({ display_name: displayName, bio })
    await mutate()
  }

  const profileKey = profile ? `${profile.display_name}\0${profile.bio}` : 'empty'
  return <ProfileForm key={profileKey} initialDisplayName={profile?.display_name || ''} initialBio={profile?.bio || ''} isLocal={isLocal} onSave={saveProfile} />
}
