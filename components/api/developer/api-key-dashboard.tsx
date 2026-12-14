'use client'

import Link from 'next/link'
import useSWR from 'swr'
import type { ApiKey } from '@/lib/api-schemas'
import { apiKeyListResponseSchema } from '@/lib/api-schemas'
import { useWalletSession } from '@/lib/wallet-session'
import { getCurrentUser } from '@/lib/account'
import { fetchJson } from '../reviews/review-inbox'
import { ApiKeyCreateForm } from './api-key-create-form'
import { ApiKeyList } from './api-key-list'
import { ApiDocumentation } from './api-documentation'

export function ApiKeyDashboard() {
  const walletSession = useWalletSession()
  const currentUser = useSWR(walletSession.authenticated ? ['api-mode-current-user', walletSession.address] : null, getCurrentUser)
  const keys = useSWR<{ items: ApiKey[] }>(currentUser.data ? '/api/content/me/api-keys' : null, async (url: string) =>
    apiKeyListResponseSchema.parse(await fetchJson(url)))
  const refresh = () => { void keys.mutate() }

  if (!walletSession.authenticated || !walletSession.address) {
    return <section className="api-mode-notice" role="status"><span className="eyebrow">DEVELOPER API</span><h2>Sign in to manage API keys</h2><p>Connect your wallet to create and revoke developer API keys.</p></section>
  }
  if (currentUser.isLoading || keys.isLoading) return <p className="page-loading" role="status">Loading API keys…</p>
  if (keys.error) return <p className="api-mode-notice" role="alert">{(keys.error as Error).message}</p>

  return <article className="article-reader">
    <div className="breadcrumbs"><Link href="/settings">Settings</Link><span>/</span><span>Developer</span></div>
    <span className="article-topic-pill">Developer API</span>
    <h1>API keys</h1>
    <p className="article-deck">Create scoped, rate-limited keys for the public developer API. The full key is shown once at creation — only its hash is stored.</p>
    <ApiKeyCreateForm onCreated={refresh} />
    <ApiKeyList items={keys.data?.items || []} onChanged={refresh} />
    <ApiDocumentation />
  </article>
}
