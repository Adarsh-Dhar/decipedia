'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import useSWR from 'swr'
import { ArrowRight, BookOpen, ShieldCheck } from 'lucide-react'
import { SaveOfflineButton } from '@/components/offline/SaveOfflineButton'
import {
  aiApi,
  aiProposalApi,
  archiveApi,
  claimApi,
  entityAdminApi,
  entityApi,
  recordArticleView,
  translationApi,
  trustApi,
  watchApi,
  type ApiArticleClaims,
  type ApiArticleTranslations,
  type ApiDigest,
  type ApiEntity,
  type ApiEntityDetail,
  type ApiFollows,
  type ApiKnowledgeGaps,
  type ApiPlatformTransparency,
  type ApiQualifications,
  type ApiAiProposal,
} from '@/lib/expansion-data'
import { getCurrentUser } from '@/lib/account'
import { getSavedBookmarks, saveUserDraft, toggleSavedArticle, updateSavedBookmark, type SavedBookmark } from '@/lib/account-data'
import { referenceHref } from '@/lib/reference-links'
import { connectWalletSession, signInWithWallet, useWalletSession } from '@/lib/wallet-session'
import type { ApiArticle } from '@/lib/api-schemas'
import ReactMarkdown from 'react-markdown'
import rehypeSanitize from 'rehype-sanitize'
import remarkGfm from 'remark-gfm'

function fetchJson<T>(url: string): Promise<T> {
  return fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store' }).then(async (response) => {
    const body = await response.json().catch(() => null)
    if (!response.ok) throw new Error(body?.error?.message || `The request failed (${response.status}).`)
    return body as T
  })
}

function dateLabel(value?: string | null) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' }).format(date)
}

function PageHead({ eyebrow, title, description }: { eyebrow: string; title: string; description: string }) {
  return <div className="page-intro"><div className="page-heading"><span className="eyebrow">{eyebrow}</span><h1>{title}</h1><p>{description}</p></div></div>
}

function Notice({ error, notice }: { error?: string; notice?: string }) {
  if (error) return <p className="api-mode-notice" role="alert">{error}</p>
  if (notice) return <p className="api-mode-notice" role="status">{notice}</p>
  return null
}

function SignInPrompt({ onSignIn }: { onSignIn: () => void }) {
  return <p className="api-mode-notice" role="status">Sign in with your wallet to use this feature. <button className="button button-outline" onClick={onSignIn}>Sign in</button></p>
}

function signIn() {
  void connectWalletSession().then(() => signInWithWallet()).catch(() => {})
}

function gradeClass(grade: string) {
  return `transparency-grade transparency-grade-${grade.toLowerCase()}`
}

// --- Platform transparency index ---------------------------------------------

export function TransparencyIndexPage() {
  const { data, error, isLoading, mutate } = useSWR<ApiPlatformTransparency>('/api/content/transparency?limit=500', fetchJson<ApiPlatformTransparency>)
  const [sort, setSort] = useState<'score' | 'title'>('score')
  const items = useMemo(() => {
    const list = [...(data?.items || [])]
    list.sort((a, b) => sort === 'title' ? a.title.localeCompare(b.title) : b.score - a.score)
    return list
  }, [data, sort])
  if (isLoading) return <p className="page-loading" role="status">Computing the transparency index…</p>
  if (error) return <p className="api-mode-notice" role="alert">{error.message}</p>
  if (!data) return null
  const distribution = Object.entries(data.gradeDistribution || {})
  return <>
    <PageHead eyebrow="KNOWLEDGE TRANSPARENCY" title="Transparency index" description="An explainable score for every published article: source coverage, review quality, freshness, disputes, provenance and knowledge connections."/>
    <div className="review-summary" role="status">
      <span><b>{data.articlesAssessed}</b> articles assessed</span>
      <span><b>{data.averageScore ?? '—'}</b> average score</span>
      {distribution.map(([grade, count]) => <span key={grade}><b>{count}</b> grade {grade}</span>)}
    </div>
    <p className="article-deck">Generated {dateLabel(data.generatedAt)}. Scores are computed from public signals only — open an article to see the full breakdown.</p>
    <div className="explore-controls"><label className="select-wrap select-sort"><span className="sr-only">Sort articles</span><select value={sort} onChange={(event) => setSort(event.target.value as 'score' | 'title')}><option value="score">Highest score</option><option value="title">Title</option></select></label><button className="button button-outline" onClick={() => void mutate()}>Refresh</button></div>
    <div className="recent-list">{items.map((item) => <Link className="article-row" href={`/articles/${item.slug}/transparency`} key={item.slug}>
      <span className="row-main"><b>{item.title}</b><span>{item.slug}</span></span>
      <span className={gradeClass(item.grade)}>{item.grade} · {item.score}</span>
    </Link>)}</div>
    {!items.length && <div className="empty-state"><h3>No articles assessed</h3><p>Published articles will appear here once the index can evaluate them.</p></div>}
  </>
}

// --- Article transparency dashboard -------------------------------------------

export function ArticleTransparencyPage({ slug }: { slug: string }) {
  const { data, error, isLoading } = useSWR(`/api/content/articles/${encodeURIComponent(slug)}/transparency`, fetchJson<import('@/lib/expansion-data').ApiArticleTransparency>)
  if (isLoading) return <p className="page-loading" role="status">Computing transparency score…</p>
  if (error) return <p className="api-mode-notice" role="alert">{error.message}</p>
  if (!data) return null
  return <article className="article-reader">
    <div className="breadcrumbs"><Link href={`/articles/${slug}`}>Article</Link><span>/</span><span>Transparency</span></div>
    <PageHead eyebrow="KNOWLEDGE TRANSPARENCY" title={`${data.grade} · ${data.score}/100`} description="An explainable trust score computed from public editorial signals."/>
    <p className="article-deck">
      Score version {data.scoreVersion ?? 1}
      {data.confidenceLevel ? ` · ${data.confidenceLevel} confidence` : ''}
      {data.sampleSize !== undefined ? ` · based on ${data.sampleSize} signal${data.sampleSize === 1 ? '' : 's'}` : ''}
      {data.insufficientEvidence ? ' — some dimensions lack evidence and are excluded from the score.' : ''}
    </p>
    <div className="review-summary" role="status">
      {data.dimensions.map((dimension) => <span key={dimension.key}><b>{dimension.score ?? '—'}</b> {dimension.label}{dimension.pending ? ' (insufficient evidence)' : ''}</span>)}
    </div>
    <section className="sources-panel" aria-label="Transparency dimensions">
      <h2>How this score is computed</h2>
      <ul className="relation-list">{data.dimensions.map((dimension) => <li key={dimension.key} className="relation-item">
        <span className="row-main"><b>{dimension.label}{dimension.score === null ? ' — insufficient evidence' : ` — ${dimension.score}/100`}</b><span>{dimension.explanation}{dimension.sampleSize !== undefined ? ` (n=${dimension.sampleSize})` : ''}{dimension.estimated ? ' Estimated from reference density.' : ''}</span></span>
      </li>)}</ul>
      <h3>Underlying signals</h3>
      <dl className="article-facts">{Object.entries(data.signals).map(([key, value]) => <div key={key}><dt>{key.replaceAll(/([A-Z])/g, ' $1').toLowerCase()}</dt><dd>{String(value)}</dd></div>)}</dl>
      <p className="article-deck">Generated {dateLabel(data.generatedAt)}. This index is descriptive, not a guarantee of accuracy.</p>
    </section>
    <nav className="history-header" aria-label="Trust pages">
      <Link className="button button-outline" href={`/articles/${slug}/claims`}>Claims &amp; sources</Link>
      <Link className="button button-outline" href={`/articles/${slug}/archive`}>Archive</Link>
      <Link className="button button-outline" href={`/articles/${slug}/analytics`}>Analytics</Link>
    </nav>
  </article>
}

// --- Claims & sources ---------------------------------------------------------

const ASSESSMENT_VERDICTS = [
  { value: 'supports', label: 'Supports' },
  { value: 'partially_supports', label: 'Partially supports' },
  { value: 'contradicts', label: 'Contradicts' },
  { value: 'not_relevant', label: 'Not relevant' },
  { value: 'quality_concern', label: 'Quality concern' },
] as const

function ClaimSourcesPanel({ slug, claimId, canAssess, onChanged }: { slug: string; claimId: string; canAssess: boolean; onChanged: () => void }) {
  const { data, error, isLoading, mutate } = useSWR(
    `/api/content/articles/${encodeURIComponent(slug)}/claims/${encodeURIComponent(claimId)}/sources`,
    fetchJson<import('@/lib/expansion-data').ApiClaimSources>,
  )
  const [verdicts, setVerdicts] = useState<Record<string, string>>({})
  const [rationales, setRationales] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const [notice, setNotice] = useState('')

  const assess = async (claimSourceId: string) => {
    const verdict = verdicts[claimSourceId]
    if (!verdict) return
    setBusy(true); setActionError(''); setNotice('')
    try {
      await claimApi.assessSource(claimId, { claimSourceId, verdict, rationale: (rationales[claimSourceId] || '').trim() || undefined })
      setNotice('Assessment recorded.')
      await mutate()
      onChanged()
    } catch (err) { setActionError(err instanceof Error ? err.message : 'The assessment could not be recorded.') }
    finally { setBusy(false) }
  }

  if (isLoading) return <div className="dashboard-card" style={{ marginTop: '0.5rem' }}><p className="article-deck">Loading sources…</p></div>
  if (error) return <div className="dashboard-card" style={{ marginTop: '0.5rem' }}><Notice error={error.message} /></div>
  if (!data) return null
  return <div className="dashboard-card" style={{ marginTop: '0.5rem' }}>
    <h3>Sources &amp; support assessments</h3>
    <p className="article-deck">Source availability (does the link resolve) is separate from source support (does it establish the claim). A reachable page is not proof.</p>
    <Notice error={actionError} notice={notice} />
    {data.sources.length === 0
      ? <p className="article-deck">No sources linked to this claim yet.</p>
      : <ul className="relation-list">{data.sources.map((source) => {
        const live = source.assessments.filter((a) => !a.supersededAt)
        const history = source.assessments.filter((a) => a.supersededAt)
        return <li key={source.id} className="relation-item" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
          <span className="row-main">
            <b><a href={source.referenceUrl} rel="noreferrer">{source.referenceUrl}</a></b>
            <span>
              {source.sourceType}
              {source.availability ? ` · ${source.availability.status}${source.availability.httpStatus ? ` (${source.availability.httpStatus})` : ''}` : ' · not yet checked'}
              {source.createdBy ? ` · added by ${source.createdBy.name}` : ''}
            </span>
          </span>
          {live.length > 0 && <ul className="relation-list">{live.map((assessment) => <li key={assessment.id} className="relation-item">
            <span className="row-main"><b>{ASSESSMENT_VERDICTS.find((v) => v.value === assessment.verdict)?.label || assessment.verdict}</b><span>{assessment.rationale || ''}{assessment.assessor ? ` · ${assessment.assessor.name}` : ''}</span></span>
            <span className="row-topic">{dateLabel(assessment.createdAt)}</span>
          </li>)}</ul>}
          {!live.length && <p className="article-deck">No support assessment yet.</p>}
          {history.length > 0 && <p className="article-deck">{history.length} earlier assessment{history.length === 1 ? '' : 's'} superseded.</p>}
          {canAssess && <div className="explore-controls" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <label className="select-wrap"><span className="sr-only">Verdict</span>
                <select value={verdicts[source.id] || ''} onChange={(event) => setVerdicts((prev) => ({ ...prev, [source.id]: event.target.value }))}>
                  <option value="">Assess this source…</option>
                  {ASSESSMENT_VERDICTS.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
                </select>
              </label>
              <button className="button button-dark" disabled={busy || !verdicts[source.id]} onClick={() => void assess(source.id)}>{busy ? 'Saving…' : 'Record assessment'}</button>
            </div>
            <input value={rationales[source.id] || ''} onChange={(event) => setRationales((prev) => ({ ...prev, [source.id]: event.target.value }))} placeholder="Rationale (optional)" maxLength={2000}/>
          </div>}
        </li>
      })}</ul>}
  </div>
}

export function ArticleClaimsPage({ slug }: { slug: string }) {
  const { data, error, isLoading, mutate } = useSWR<ApiArticleClaims>(`/api/content/articles/${encodeURIComponent(slug)}/claims`, fetchJson<ApiArticleClaims>)
  const article = useSWR<{ article?: ApiArticle }>(`/api/content/articles/${encodeURIComponent(slug)}`, fetchJson<{ article?: ApiArticle }>)
  const wallet = useWalletSession()
  const currentUser = useSWR(wallet.authenticated ? ['api-mode-current-user', wallet.address] : null, getCurrentUser)
  const [claimText, setClaimText] = useState('')
  const [referenceIndex, setReferenceIndex] = useState('')
  const [evidence, setEvidence] = useState('')
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const [notice, setNotice] = useState('')
  const [deciding, setDeciding] = useState<{ claimId: string; status: string } | null>(null)
  const [decisionReason, setDecisionReason] = useState('')
  const [decisionEvidence, setDecisionEvidence] = useState('')
  const [historyFor, setHistoryFor] = useState('')
  const [sourcesFor, setSourcesFor] = useState('')
  const profile = useSWR(currentUser.data ? '/api/content/me/profile' : null, fetchJson<{ contributor?: { username?: string } | null }>)
  const claimHistory = useSWR(historyFor ? `/api/content/articles/${encodeURIComponent(slug)}/claims/${encodeURIComponent(historyFor)}` : null, fetchJson<import('@/lib/expansion-data').ApiClaimDetail>)

  const references = article.data?.article?.references || []
  const myUsername = profile.data?.contributor?.username || null
  const submit = async () => {
    if (!claimText.trim() || !currentUser.data) return
    setBusy(true); setActionError(''); setNotice('')
    try {
      await claimApi.create(slug, {
        claimText: claimText.trim(),
        referenceIndex: referenceIndex === '' ? undefined : Number(referenceIndex),
        evidenceUrls: evidence.split('\n').map((line) => line.trim()).filter(Boolean),
      })
      setClaimText(''); setReferenceIndex(''); setEvidence('')
      setNotice('Claim recorded.')
      await mutate()
    } catch (err) { setActionError(err instanceof Error ? err.message : 'The claim could not be recorded.') }
    finally { setBusy(false) }
  }
  const remove = async (claimId: string) => {
    setBusy(true); setActionError('')
    try { await claimApi.remove(claimId); await mutate() }
    catch (err) { setActionError(err instanceof Error ? err.message : 'The claim could not be removed.') }
    finally { setBusy(false) }
  }
  const decide = async () => {
    if (!deciding || decisionReason.trim().length < 3) return
    setBusy(true); setActionError(''); setNotice('')
    try {
      await claimApi.decide(deciding.claimId, {
        status: deciding.status as 'active' | 'verified' | 'disputed' | 'retracted',
        reason: decisionReason.trim(),
        evidenceUrls: decisionEvidence.split('\n').map((line) => line.trim()).filter(Boolean),
      })
      setDeciding(null); setDecisionReason(''); setDecisionEvidence('')
      setNotice(`Claim marked ${deciding.status}.`)
      await mutate()
      if (historyFor === deciding.claimId) await claimHistory.mutate()
    } catch (err) { setActionError(err instanceof Error ? err.message : 'The decision could not be recorded.') }
    finally { setBusy(false) }
  }

  if (isLoading) return <p className="page-loading" role="status">Loading claims…</p>
  if (error) return <p className="api-mode-notice" role="alert">{error.message}</p>
  if (!data) return null
  const counts = data.counts
  return <article className="article-reader">
    <div className="breadcrumbs"><Link href={`/articles/${slug}`}>Article</Link><span>/</span><span>Claims &amp; sources</span></div>
    <PageHead eyebrow="CLAIM-TO-SOURCE MAPPING" title="Claims & sources" description="Factual claims recorded against this article's revisions, each optionally tied to a listed reference or external evidence."/>
    <div className="review-summary" role="status">
      <span><b>{counts.total}</b> claims</span>
      <span><b>{counts.sourced}</b> sourced</span>
      <span><b>{counts.verified}</b> verified</span>
      <span><b>{counts.disputed}</b> disputed</span>
      <span><b>{counts.active}</b> active</span>
    </div>
    {data.items.length === 0
      ? <div className="empty-state"><h3>No claims recorded yet</h3><p>Contributors can map factual claims to the references that support them.</p></div>
      : <ul className="relation-list">{data.items.map((claim) => <li key={claim.id} className="relation-item" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
        <span style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap' }}>
          <span className="row-main"><b>{claim.claimText}</b><span>
            {claim.referenceUrl && <>Reference: <a href={claim.referenceUrl} rel="noreferrer">{claim.referenceUrl}</a>{' · '}</>}
            {claim.evidenceUrls.map((url) => <a key={url} href={url} rel="noreferrer"> evidence</a>)}
            {claim.createdBy && ` · ${claim.createdBy.name}`}
          </span></span>
          <span className="row-topic">{claim.status}{claim.revisionNumber ? ` · rev ${claim.revisionNumber}` : ''}</span>
        </span>
        <span style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button className="button button-quiet" onClick={() => setSourcesFor(sourcesFor === claim.id ? '' : claim.id)}>{sourcesFor === claim.id ? 'Hide sources' : 'Sources'}</button>
          <button className="button button-quiet" onClick={() => setHistoryFor(historyFor === claim.id ? '' : claim.id)}>{historyFor === claim.id ? 'Hide history' : 'History'}</button>
          {currentUser.data && claim.createdBy?.username !== myUsername && <>
            {claim.status !== 'verified' && <button className="button button-quiet" disabled={busy} onClick={() => { setDeciding({ claimId: claim.id, status: 'verified' }); setDecisionReason(''); setDecisionEvidence('') }}>Verify</button>}
            {claim.status !== 'disputed' && <button className="button button-quiet" disabled={busy} onClick={() => { setDeciding({ claimId: claim.id, status: 'disputed' }); setDecisionReason(''); setDecisionEvidence('') }}>Dispute</button>}
            {claim.status !== 'retracted' && <button className="button button-quiet" disabled={busy} onClick={() => { setDeciding({ claimId: claim.id, status: 'retracted' }); setDecisionReason(''); setDecisionEvidence('') }}>Retract</button>}
            {(claim.status === 'verified' || claim.status === 'disputed' || claim.status === 'retracted') && <button className="button button-quiet" disabled={busy} onClick={() => { setDeciding({ claimId: claim.id, status: 'active' }); setDecisionReason(''); setDecisionEvidence('') }}>Reopen</button>}
          </>}
          {currentUser.data && claim.createdBy?.username === myUsername && <button className="button button-quiet" disabled={busy} onClick={() => void remove(claim.id)}>Remove</button>}
        </span>
        {sourcesFor === claim.id && <ClaimSourcesPanel slug={slug} claimId={claim.id} canAssess={Boolean(currentUser.data && claim.createdBy?.username !== myUsername)} onChanged={() => void mutate()} />}
        {historyFor === claim.id && <div className="dashboard-card" style={{ marginTop: '0.5rem' }}>
          <h3>Status history</h3>
          {claimHistory.isLoading && <p className="article-deck">Loading…</p>}
          {claimHistory.data && (claimHistory.data.events.length === 0
            ? <p className="article-deck">No recorded status changes.</p>
            : <ul className="relation-list">{claimHistory.data.events.map((event) => <li key={event.id} className="relation-item">
              <span className="row-main"><b>{event.fromStatus || '—'} → {event.toStatus}</b><span>{event.reason || ''}{event.actor ? ` · ${event.actor.name}` : ''} · {event.source}</span></span>
              <span className="row-topic">{dateLabel(event.createdAt)}</span>
            </li>)}</ul>)}
        </div>}
        {deciding?.claimId === claim.id && <div className="dashboard-card" style={{ marginTop: '0.5rem' }}>
          <h3>Mark claim {deciding.status}</h3>
          <div className="explore-controls" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
            <textarea value={decisionReason} onChange={(event) => setDecisionReason(event.target.value)} placeholder="Reason for this decision (required)" maxLength={2000} rows={2}/>
            <textarea value={decisionEvidence} onChange={(event) => setDecisionEvidence(event.target.value)} placeholder="Evidence URLs (one per line, optional)" rows={2}/>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <button className="button button-dark" disabled={busy || decisionReason.trim().length < 3} onClick={() => void decide()}>{busy ? 'Saving…' : `Confirm ${deciding.status}`}</button>
              <button className="button button-outline" disabled={busy} onClick={() => setDeciding(null)}>Cancel</button>
            </div>
          </div>
        </div>}
      </li>)}</ul>}
    {currentUser.data
      ? <section className="dashboard-card">
        <h3>Record a claim</h3>
        <div className="explore-controls" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
          <textarea value={claimText} onChange={(event) => setClaimText(event.target.value)} placeholder="State the factual claim exactly as it appears or should appear…" maxLength={2000} rows={3}/>
          {references.length > 0 && <label className="select-wrap"><span className="sr-only">Supporting reference</span><select value={referenceIndex} onChange={(event) => setReferenceIndex(event.target.value)}><option value="">No specific reference</option>{references.map((reference, index) => <option key={index} value={index}>{reference.length > 80 ? `${reference.slice(0, 77)}…` : reference || `Reference ${index + 1}`}</option>)}</select></label>}
          <textarea value={evidence} onChange={(event) => setEvidence(event.target.value)} placeholder="Evidence URLs (one per line, optional)" rows={2}/>
          <button className="button button-dark" disabled={busy || !claimText.trim()} onClick={() => void submit()}>{busy ? 'Saving…' : 'Record claim'}</button>
        </div>
      </section>
      : <SignInPrompt onSignIn={signIn} />}
    <Notice error={actionError} notice={notice} />
    {error && <Notice error={error.message} />}
  </article>
}

// --- Article analytics --------------------------------------------------------

export function ArticleAnalyticsPage({ slug }: { slug: string }) {
  const [days, setDays] = useState(30)
  const { data, error, isLoading } = useSWR(`/api/content/articles/${encodeURIComponent(slug)}/analytics?days=${days}`, fetchJson<import('@/lib/expansion-data').ApiArticleAnalytics>)
  if (isLoading) return <p className="page-loading" role="status">Loading analytics…</p>
  if (error) return <p className="api-mode-notice" role="alert">{error.message}</p>
  if (!data) return null
  const max = Math.max(1, ...data.series.map((point) => point.views))
  return <article className="article-reader">
    <div className="breadcrumbs"><Link href={`/articles/${slug}`}>Article</Link><span>/</span><span>Analytics</span></div>
    <PageHead eyebrow="READER ANALYTICS" title="Article analytics" description="Privacy-preserving view counts: each reader counts at most once per day, and only aggregates are public."/>
    <div className="review-summary" role="status">
      <span><b>{data.totalViews}</b> total views</span>
      <span><b>{data.recentViews}</b> last {data.days} days</span>
      <span><b>{data.revisionCount ?? '—'}</b> revisions</span>
      <span>Last view {data.lastViewDay ? dateLabel(data.lastViewDay) : 'never'}</span>
    </div>
    <div className="explore-controls"><label className="select-wrap select-sort"><span className="sr-only">Time range</span><select value={days} onChange={(event) => setDays(Number(event.target.value))}><option value={7}>7 days</option><option value={30}>30 days</option><option value={90}>90 days</option></select></label></div>
    <section className="sources-panel" aria-label="Daily views">
      <h2>Views per day</h2>
      {data.series.every((point) => point.views === 0)
        ? <p className="article-deck">No views recorded in this period yet.</p>
        : <div className="analytics-bars" role="img" aria-label="Bar chart of daily article views">{data.series.map((point) => <div key={point.day} className="analytics-bar" title={`${point.day}: ${point.views} views`} style={{ height: `${Math.max(2, (point.views / max) * 100)}%` }}><span className="analytics-bar-label">{point.views || ''}</span></div>)}</div>}
      <p className="article-deck">{data.series.length} days shown · deduplicated per viewer per day.</p>
    </section>
    {data.engagement && (
      <section className="sources-panel" aria-label="Engagement metrics">
        <h2>Engagement</h2>
        <div className="review-summary" role="status">
          <span><b>{data.engagement.totals.saves}</b> saves</span>
          <span><b>{data.engagement.totals.completions}</b> completions</span>
          <span><b>{data.engagement.totals.follows}</b> follows</span>
          <span><b>{data.engagement.totals.discussions}</b> discussion events</span>
          <span><b>{data.engagement.totals.proposals}</b> proposals</span>
          <span><b>{data.engagement.totals.acceptedCorrections}</b> accepted corrections</span>
          <span><b>{data.engagement.totals.revisionEvents}</b> revision events</span>
        </div>
        <p className="article-deck">Aggregate counts only — individual readers are never exposed.</p>
      </section>
    )}
  </article>
}

// --- Permanent archive --------------------------------------------------------

export function ArticleArchivePage({ slug }: { slug: string }) {
  const { data, error, isLoading, mutate } = useSWR(`/api/content/articles/${encodeURIComponent(slug)}/archive`, fetchJson<import('@/lib/expansion-data').ApiArticleArchive>)
  const wallet = useWalletSession()
  const currentUser = useSWR(wallet.authenticated ? ['api-mode-current-user', wallet.address] : null, getCurrentUser)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const [notice, setNotice] = useState('')

  const archive = async (all = false) => {
    setBusy(true); setActionError(''); setNotice('')
    try {
      const result = await archiveApi.archiveArticle(slug, all ? { all: true } : {})
      setNotice('archived' in result && typeof result.archived === 'number' ? `Archived ${result.archived} revision${result.archived === 1 ? '' : 's'}.` : 'Revision archived.')
      await mutate()
    } catch (err) { setActionError(err instanceof Error ? err.message : 'The archive request failed.') }
    finally { setBusy(false) }
  }

  if (isLoading) return <p className="page-loading" role="status">Loading archive records…</p>
  if (error) return <p className="api-mode-notice" role="alert">{error.message}</p>
  if (!data) return null
  return <article className="article-reader">
    <div className="breadcrumbs"><Link href={`/articles/${slug}`}>Article</Link><span>/</span><span>Archive</span></div>
    <PageHead eyebrow="PERMANENT ARCHIVE" title="Knowledge archive" description="Immutable snapshots of every published revision, stored with content hashes and mirrored to configured archive endpoints."/>
    <div className="review-summary" role="status">
      <span><b>{data.items.length}</b> archived revisions</span>
      <span>Current revision {data.currentRevisionArchived ? 'archived' : 'not yet archived'}</span>
    </div>
    {currentUser.data && <div className="explore-controls">
      <button className="button button-dark" disabled={busy} onClick={() => void archive(false)}>{busy ? 'Archiving…' : 'Archive current revision'}</button>
      <button className="button button-outline" disabled={busy} onClick={() => void archive(true)}>Archive all revisions</button>
    </div>}
    {!currentUser.data && <SignInPrompt onSignIn={signIn} />}
    <Notice error={actionError} notice={notice} />
    {data.items.length === 0
      ? <div className="empty-state"><h3>Nothing archived yet</h3><p>Snapshots are written automatically by the archive worker for every published revision, or on demand by the article owner.</p></div>
      : <ul className="relation-list">{data.items.map((record) => {
        const replicasOk = record.replicas.filter((replica) => replica.ok === true).length
        const replicasTotal = record.replicas.length
        return <li key={record.id} className="relation-item" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
          <span style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap' }}>
            <span className="row-main"><b>Revision {record.revisionNumber ?? '—'}</b><span><code>{record.contentHash.slice(0, 16)}…</code> · {record.bytes ? `${Math.round(record.bytes / 1024)} KB` : 'size unknown'}</span></span>
            <span className="row-topic">{record.status} · {dateLabel(record.archivedAt)}</span>
          </span>
          <span className="row-topic">
            {record.lastVerifiedAt ? `Hash verified ${dateLabel(record.lastVerifiedAt)}` : 'Not yet re-verified'}
            {replicasTotal > 0 && ` · ${replicasOk}/${replicasTotal} replicas healthy`}
            {record.downloadUrl && <> · <a href={record.downloadUrl}>Download snapshot</a></>}
          </span>
        </li>
      })}</ul>}
  </article>
}

// --- Translations -------------------------------------------------------------

const LANGUAGE_NAMES: Record<string, string> = { en: 'English', es: 'Spanish', fr: 'French', de: 'German', pt: 'Portuguese', it: 'Italian', ja: 'Japanese', zh: 'Chinese', ar: 'Arabic', hi: 'Hindi', ru: 'Russian', ko: 'Korean', nl: 'Dutch', pl: 'Polish', tr: 'Turkish', sv: 'Swedish', uk: 'Ukrainian' }
export const languageName = (code: string) => LANGUAGE_NAMES[code.toLowerCase()] || code

// Language switcher embedded on article pages: links to every linked
// translation of the article.
export function ArticleLanguageSwitcher({ slug }: { slug: string }) {
  const { data } = useSWR<ApiArticleTranslations>(`/api/content/articles/${encodeURIComponent(slug)}/translations`, fetchJson<ApiArticleTranslations>)
  if (!data) return null
  const others = [...data.translations, ...data.translatedBy]
  if (!others.length) return null
  return <p className="article-deck language-switcher">
    Available in: <strong>{languageName(data.language)}</strong>
    {others.map((item) => <> · <Link href={`/articles/${item.articleSlug}`}>{languageName(item.language)}{item.outdated ? ' (update pending)' : ''}</Link></>)}
    {' · '}<Link href={`/articles/${slug}/translations`}>All translations</Link>
  </p>
}

export function ArticleTranslationsPage({ slug }: { slug: string }) {
  const { data, error, isLoading, mutate } = useSWR<ApiArticleTranslations>(`/api/content/articles/${encodeURIComponent(slug)}/translations`, fetchJson<ApiArticleTranslations>)
  const proposals = useSWR(`/api/content/articles/${encodeURIComponent(slug)}/translation-proposals`, fetchJson<import('@/lib/expansion-data').ApiTranslationProposalHistory>)
  const wallet = useWalletSession()
  const currentUser = useSWR(wallet.authenticated ? ['api-mode-current-user', wallet.address] : null, getCurrentUser)
  const profile = useSWR(currentUser.data ? '/api/content/me/profile' : null, fetchJson<{ contributor?: { username?: string } | null }>)
  const myUsername = profile.data?.contributor?.username || null
  const inbox = useSWR(currentUser.data ? '/api/content/me/translation-proposals/inbox' : null, fetchJson<{ items: import('@/lib/expansion-data').ApiTranslationProposal[] }>)
  const [language, setLanguage] = useState('')
  const [targetSlug, setTargetSlug] = useState('')
  const [targetLanguage, setTargetLanguage] = useState('')
  const [proposalReason, setProposalReason] = useState('')
  const [reviewing, setReviewing] = useState('')
  const [targetDrafts, setTargetDrafts] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const [notice, setNotice] = useState('')
  const router = useRouter()

  // Resolve a translated article's recorded content hash — required before a
  // proposal can enter review or be approved.
  const contentHashFor = async (articleSlug: string): Promise<string> => {
    const detail = await fetchJson<{ article?: { contentHash?: string | null } }>(`/api/content/articles/${encodeURIComponent(articleSlug)}`)
    const hash = detail.article?.contentHash
    if (!hash) throw new Error(`Article "${articleSlug}" has no recorded content hash yet.`)
    return hash
  }

  const proposeTranslation = async () => {
    if (!targetLanguage) { setActionError('Choose the translation language first.'); return }
    const target = targetSlug.trim()
    if (!target) { setActionError('Enter the slug of the translated article first.'); return }
    setBusy(true); setActionError(''); setNotice('')
    try {
      const hash = await contentHashFor(target)
      const result = await translationApi.createProposal(slug, { targetLanguage, targetArticleSlug: target, translatedContentHash: hash }) as { proposal?: { id?: string } }
      if (result?.proposal?.id) await translationApi.submitProposal(result.proposal.id)
      setNotice('Translation proposal submitted for review.')
      setTargetSlug(''); setTargetLanguage('')
      await Promise.all([mutate(), proposals.mutate(), inbox.mutate()])
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'The translation proposal could not be created.')
    } finally { setBusy(false) }
  }

  const submitProposalFor = async (item: import('@/lib/expansion-data').ApiTranslationProposal) => {
    const target = (targetDrafts[item.id] ?? item.targetSlug ?? '').trim()
    if (!target) { setActionError('Enter the translated article slug for this proposal first.'); return }
    setBusy(true); setActionError(''); setNotice('')
    try {
      const hash = await contentHashFor(target)
      await translationApi.submitProposal(item.id, { targetArticleSlug: target, translatedContentHash: hash })
      setNotice('Proposal submitted for review.')
      await Promise.all([proposals.mutate(), inbox.mutate()])
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'The proposal could not be submitted.')
    } finally { setBusy(false) }
  }
  const startTranslation = async () => {
    if (!targetLanguage) { setActionError('Choose the translation language first.'); return }
    setBusy(true); setActionError(''); setNotice('')
    try {
      const detail = await fetchJson<{ article?: ApiArticle }>(`/api/content/articles/${encodeURIComponent(slug)}`)
      const article = detail.article
      if (!article) throw new Error('The source article could not be loaded.')
      const draftId = crypto.randomUUID()
      await saveUserDraft({
        id: draftId,
        title: `${article.title} (${languageName(targetLanguage)})`,
        summary: article.summary,
        topic: article.topic,
        tags: article.tags || [],
        references: article.references || [],
        content: article.content,
        article_slug: null,
      })
      router.push(`/articles/new?draft=${encodeURIComponent(draftId)}`)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'The translation draft could not be created.')
      setBusy(false)
    }
  }

  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true); setActionError(''); setNotice('')
    try { await action(); setNotice(done); await mutate() }
    catch (err) { setActionError(err instanceof Error ? err.message : 'The request failed.') }
    finally { setBusy(false) }
  }

  if (isLoading) return <p className="page-loading" role="status">Loading translations…</p>
  if (error) return <p className="api-mode-notice" role="alert">{error.message}</p>
  if (!data) return null
  const row = (item: ApiArticleTranslations['translations'][number], direction: string, onRemove?: () => void) => <li key={`${direction}-${item.articleSlug}`} className="relation-item">
    <Link className="row-main" href={`/articles/${item.articleSlug}`}><b>{item.title}</b><span>{item.summary}</span></Link>
    <span className="row-topic">{languageName(item.language)} · {direction}{item.outdated ? ' · outdated — source article has newer revisions' : ''}{item.createdBy ? ` · ${item.createdBy.name}` : ''}</span>
    {onRemove && currentUser.data && <button className="button button-quiet" disabled={busy} onClick={onRemove}>Unlink</button>}
  </li>
  return <article className="article-reader">
    <div className="breadcrumbs"><Link href={`/articles/${slug}`}>Article</Link><span>/</span><span>Translations</span></div>
    <PageHead eyebrow="GLOBAL KNOWLEDGE" title="Translations" description={`This article is in ${languageName(data.language)}. Linked translations let readers switch to the same knowledge in another language.`}/>
    <section className="sources-panel" aria-label="Translations">
      <h2>Available in other languages</h2>
      {data.translations.length + data.translatedBy.length === 0
        ? <p className="article-deck">No translations linked yet.</p>
        : <ul className="relation-list">
          {data.translations.map((item) => row(item, 'translation', () => void run(() => translationApi.unlink(slug, item.articleSlug), 'Translation unlinked.')))}
          {data.translatedBy.map((item) => row(item, 'translated from', () => void run(() => translationApi.unlink(slug, item.articleSlug), 'Translation unlinked.')))}
        </ul>}
    </section>
    {currentUser.data
      ? <section className="dashboard-card">
        <h3>Manage translations</h3>
        <div className="explore-controls" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
          <label className="select-wrap"><span className="sr-only">Article language</span><select value={language} onChange={(event) => setLanguage(event.target.value)}><option value="">Set article language…</option>{Object.entries(LANGUAGE_NAMES).map(([code, name]) => <option key={code} value={code}>{name} ({code})</option>)}</select></label>
          <button className="button button-outline" disabled={busy || !language} onClick={() => void run(() => translationApi.setLanguage(slug, language), 'Language updated.')}>Save language</button>
          <label className="select-wrap filter-field"><span className="sr-only">Translation article slug</span><input value={targetSlug} onChange={(event) => setTargetSlug(event.target.value)} placeholder="Translation article slug" maxLength={160}/></label>
          <label className="select-wrap"><span className="sr-only">Translation language</span><select value={targetLanguage} onChange={(event) => setTargetLanguage(event.target.value)}><option value="">Translation language…</option>{Object.entries(LANGUAGE_NAMES).map(([code, name]) => <option key={code} value={code}>{name} ({code})</option>)}</select></label>
          <button className="button button-dark" disabled={busy || !targetSlug.trim()} onClick={() => void run(() => translationApi.link(slug, { translationSlug: targetSlug.trim(), language: targetLanguage || undefined }), 'Translation linked.').then(() => { setTargetSlug(''); setTargetLanguage('') })}>Link translation</button>
          <button className="button button-outline" disabled={busy || !targetLanguage} onClick={() => void startTranslation()}>Start a new translation in {targetLanguage ? languageName(targetLanguage) : '…'}</button>
          <button className="button button-dark" disabled={busy || !targetLanguage || !targetSlug.trim()} onClick={() => void proposeTranslation()}>Propose a {targetLanguage ? languageName(targetLanguage) : ''} translation</button>
          <p className="article-deck">A proposal needs the slug of the translated article you published (or can edit) and its recorded content hash — both are attached automatically.</p>
        </div>
      </section>
      : <SignInPrompt onSignIn={signIn} />}
    <section className="dashboard-card" aria-label="Translation proposals">
      <h3>Translation proposals</h3>
      <p className="article-deck">Translations are accountable publications: a proposal records the exact source revision it translates and requires review before the link is created. Proposals go outdated when the source article changes.</p>
      {!proposals.data?.items.length && <p className="article-deck">No translation proposals yet.</p>}
      {proposals.data && proposals.data.items.length > 0 && <div className="explore-controls">
        <input value={proposalReason} onChange={(event) => setProposalReason(event.target.value)} placeholder="Review reason (required, 3+ characters)" maxLength={2000}/>
      </div>}
      <ul className="relation-list">{proposals.data?.items.map((item) => {
        const isProposer = item.proposedBy?.username === myUsername
        const canReview = currentUser.data && !isProposer && item.status === 'pending_review' && proposalReason.trim().length >= 3
        return <li key={item.id} className="relation-item" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
          <span style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap' }}>
            <span className="row-main"><b>{languageName(item.targetLanguage)}</b><span>
              {item.targetSlug ? <Link href={`/articles/${item.targetSlug}`}>{item.targetTitle || item.targetSlug}</Link> : 'no target article yet'}
              {item.proposedBy ? ` · by ${item.proposedBy.name}` : ''}
              {item.reviewedBy ? ` · reviewed by ${item.reviewedBy.name}` : ''}
            </span></span>
            <span className="row-topic">{item.status}{item.outdated ? ' · outdated' : ''}{item.sourceRevisionNumber ? ` · source rev ${item.sourceRevisionNumber}` : ''}{item.translatedContentHash ? ` · hash ${item.translatedContentHash.slice(0, 12)}…` : ''}</span>
          </span>
          {item.decisionReason && <p className="article-deck">Decision: {item.decisionReason}</p>}
          {item.events && item.events.length > 0 &&
            <ul className="relation-list" aria-label="Proposal history">{item.events.map((event) => <li key={event.id} className="relation-item">
              <span className="row-main"><b>{event.action}</b><span>
                {event.fromStatus ? `${event.fromStatus} → ` : ''}{event.toStatus}
                {event.actor ? ` · by ${event.actor.name}` : ''}
                {event.reason ? ` — ${event.reason}` : ''}
              </span></span>
              <span className="row-topic">{dateLabel(event.createdAt)}</span>
            </li>)}</ul>}
          {currentUser.data && isProposer && ['draft', 'outdated', 'rejected'].includes(item.status) &&
            <label className="select-wrap filter-field"><span className="sr-only">Translated article slug</span><input value={targetDrafts[item.id] ?? item.targetSlug ?? ''} onChange={(event) => setTargetDrafts((current) => ({ ...current, [item.id]: event.target.value }))} placeholder="Translated article slug" maxLength={160}/></label>}
          <span style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            {currentUser.data && isProposer && ['draft', 'outdated', 'rejected'].includes(item.status) &&
              <button className="button button-dark" disabled={busy} onClick={() => void submitProposalFor(item)}>Submit for review</button>}
            {currentUser.data && isProposer && !['approved', 'rejected', 'withdrawn'].includes(item.status) &&
              <button className="button button-quiet" disabled={busy} onClick={() => void run(() => translationApi.withdrawProposal(item.id), 'Proposal withdrawn.')}>Withdraw</button>}
            {canReview && <>
              <button className="button button-dark" disabled={busy || reviewing === item.id} onClick={() => { setReviewing(item.id); void run(() => translationApi.reviewProposal(item.id, { decision: 'approved', reason: proposalReason.trim() }).then(async () => { setProposalReason(''); await proposals.mutate() }), 'Translation approved.') }}>{busy ? 'Saving…' : 'Approve'}</button>
              <button className="button button-outline" disabled={busy || reviewing === item.id} onClick={() => { setReviewing(item.id); void run(() => translationApi.reviewProposal(item.id, { decision: 'rejected', reason: proposalReason.trim() }).then(async () => { setProposalReason(''); await proposals.mutate() }), 'Translation rejected.') }}>Reject</button>
            </>}
          </span>
        </li>
      })}</ul>
    </section>
    {currentUser.data && (inbox.data?.items.length ?? 0) > 0 &&
      <section className="dashboard-card" aria-label="Translation review inbox">
        <h3>Translation reviews awaiting you</h3>
        <p className="article-deck">Pending translation proposals you are qualified to review. Approval verifies the target article&rsquo;s language and content hash, then links it as a translation of the source.</p>
        <div className="explore-controls">
          <input value={proposalReason} onChange={(event) => setProposalReason(event.target.value)} placeholder="Review reason (required, 3+ characters)" maxLength={2000}/>
        </div>
        <ul className="relation-list">{inbox.data?.items.map((item) => {
          const canReview = proposalReason.trim().length >= 3 && !reviewing
          return <li key={item.id} className="relation-item" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
            <span style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap' }}>
              <span className="row-main"><b>{languageName(item.targetLanguage)}</b><span>
                <Link href={`/articles/${item.sourceSlug}`}>{item.sourceTitle || item.sourceSlug}</Link>
                {' → '}{item.targetSlug ? <Link href={`/articles/${item.targetSlug}`}>{item.targetTitle || item.targetSlug}</Link> : 'no target article'}
                {item.proposedBy ? ` · by ${item.proposedBy.name}` : ''}
              </span></span>
              <span className="row-topic">{item.status}{item.outdated ? ' · outdated' : ''}{item.sourceRevisionNumber ? ` · source rev ${item.sourceRevisionNumber}` : ''}</span>
            </span>
            <span style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <button className="button button-dark" disabled={busy || !canReview} onClick={() => { setReviewing(item.id); void run(() => translationApi.reviewProposal(item.id, { decision: 'approved', reason: proposalReason.trim() }).then(async () => { setProposalReason(''); setReviewing(''); await Promise.all([proposals.mutate(), inbox.mutate()]) }), 'Translation approved.') }}>{busy && reviewing === item.id ? 'Saving…' : 'Approve'}</button>
              <button className="button button-outline" disabled={busy || !canReview} onClick={() => { setReviewing(item.id); void run(() => translationApi.reviewProposal(item.id, { decision: 'rejected', reason: proposalReason.trim() }).then(async () => { setProposalReason(''); setReviewing(''); await Promise.all([proposals.mutate(), inbox.mutate()]) }), 'Translation rejected.') }}>Reject</button>
            </span>
          </li>
        })}</ul>
      </section>}
    <Notice error={actionError} notice={notice} />
  </article>
}

// --- Entities -----------------------------------------------------------------

const ENTITY_TYPES = [
  { value: '', label: 'All types' },
  { value: 'concept', label: 'Concepts' },
  { value: 'person', label: 'People' },
  { value: 'organization', label: 'Organizations' },
  { value: 'event', label: 'Events' },
]

export function EntitiesPage() {
  const router = useRouter()
  const [type, setType] = useState('')
  const [q, setQ] = useState('')
  const [applied, setApplied] = useState({ type: '', q: '' })
  const { data, error, isLoading } = useSWR(`/api/content/entities?limit=50${applied.type ? `&type=${applied.type}` : ''}${applied.q ? `&q=${encodeURIComponent(applied.q)}` : ''}`, fetchJson<{ items: ApiEntity[]; nextCursor?: string | null }>)
  const wallet = useWalletSession()
  const currentUser = useSWR(wallet.authenticated ? ['api-mode-current-user', wallet.address] : null, getCurrentUser)
  const [showCreate, setShowCreate] = useState(false)
  const [form, setForm] = useState({ type: 'concept', name: '', description: '' })
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const [notice, setNotice] = useState('')

  const create = async () => {
    setBusy(true); setActionError('')
    try {
      const result = await entityAdminApi.create({ type: form.type, name: form.name.trim(), description: form.description.trim() || undefined })
      setShowCreate(false); setForm({ type: 'concept', name: '', description: '' })
      setNotice(`Entity "${result.entity.name}" created.`)
      router.push(`/entities/${result.entity.slug}`)
    } catch (err) { setActionError(err instanceof Error ? err.message : 'The entity could not be created.') }
    finally { setBusy(false) }
  }

  return <>
    <PageHead eyebrow="KNOWLEDGE GRAPH OF EVERYTHING" title="Entities" description="Concepts, people, organizations and events connected to published articles — the nodes between the articles."/>
    <form className="explore-controls" onSubmit={(event) => { event.preventDefault(); setApplied({ type, q: q.trim() }) }}>
      <label className="select-wrap filter-field"><span className="sr-only">Search entities</span><input value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search entities…" maxLength={200}/></label>
      <label className="select-wrap select-sort"><span className="sr-only">Entity type</span><select value={type} onChange={(event) => setType(event.target.value)}>{ENTITY_TYPES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
      <button className="button button-dark" type="submit">Search</button>
      {currentUser.data && <button className="button button-outline" type="button" onClick={() => setShowCreate((value) => !value)}>New entity</button>}
    </form>
    {showCreate && currentUser.data && <section className="dashboard-card">
      <h3>Create an entity</h3>
      <div className="explore-controls" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
        <label className="select-wrap"><span className="sr-only">Entity type</span><select value={form.type} onChange={(event) => setForm({ ...form, type: event.target.value })}>{ENTITY_TYPES.filter((item) => item.value).map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
        <input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Name (e.g. Ada Lovelace, Markdown, GNU Project)" maxLength={200}/>
        <textarea value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="Description (optional)" rows={3} maxLength={5000}/>
        <button className="button button-dark" disabled={busy || !form.name.trim()} onClick={() => void create()}>{busy ? 'Creating…' : 'Create entity'}</button>
      </div>
    </section>}
    <Notice error={actionError} notice={notice} />
    {isLoading && <p className="page-loading" role="status">Loading entities…</p>}
    {error && <p className="api-mode-notice" role="alert">{error.message}</p>}
    {data && <div className="featured-grid">{data.items.map((entity) => <article className="article-card" key={entity.id}>
      <div className="article-card-top"><span className="topic-label">{entity.type}</span><span className="row-topic">{entity.articleCount} articles</span></div>
      <h3><Link href={`/entities/${entity.slug}`}>{entity.name}</Link></h3>
      <p className="article-summary">{entity.description || 'No description yet.'}</p>
      <span>{entity.relationCount} relations{entity.createdBy ? ` · ${entity.createdBy.name}` : ''}</span>
    </article>)}</div>}
    {data && !data.items.length && <div className="empty-state"><h3>No entities found</h3><p>Entities are created by contributors and linked to articles.</p></div>}
  </>
}

export function EntityDetailPage({ slug }: { slug: string }) {
  const { data, error, isLoading } = useSWR<ApiEntityDetail>(`/api/content/entities/${encodeURIComponent(slug)}`, fetchJson<ApiEntityDetail>)
  const wallet = useWalletSession()
  const currentUser = useSWR(wallet.authenticated ? ['api-mode-current-user', wallet.address] : null, getCurrentUser)
  const [linkEntity, setLinkEntity] = useState('')
  const [linkRole, setLinkRole] = useState('mentions')
  const [linkSlug, setLinkSlug] = useState('')
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const [notice, setNotice] = useState('')

  if (isLoading) return <p className="page-loading" role="status">Loading entity…</p>
  if (error) return <p className="api-mode-notice" role="alert">{error.message}</p>
  if (!data) return <PageHead eyebrow="NOT FOUND" title="Entity not found" description="This entity is not available in the API."/>
  const { entity, relations, articles } = data
  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true); setActionError(''); setNotice('')
    try { await action(); setNotice(done); window.location.reload() }
    catch (err) { setActionError(err instanceof Error ? err.message : 'The request failed.') }
    finally { setBusy(false) }
  }
  return <article className="article-reader">
    <div className="breadcrumbs"><Link href="/entities">Entities</Link><span>/</span><span>{entity.type}</span></div>
    <PageHead eyebrow={entity.type.toUpperCase()} title={entity.name} description={entity.description || 'No description yet.'}/>
    <div className="review-summary" role="status">
      <span><b>{entity.articleCount}</b> articles</span>
      <span><b>{entity.relationCount}</b> relations</span>
      {entity.createdBy && <span>Created by {entity.createdBy.name}</span>}
    </div>
    {currentUser.data && <section className="dashboard-card">
      <h3>Link an article</h3>
      <div className="explore-controls">
        <input value={linkSlug} onChange={(event) => setLinkSlug(event.target.value)} placeholder="Article slug" maxLength={160}/>
        <label className="select-wrap"><span className="sr-only">Link role</span><select value={linkRole} onChange={(event) => setLinkRole(event.target.value)}><option value="subject">Subject</option><option value="mentions">Mentions</option><option value="related">Related</option></select></label>
        <button className="button button-dark" disabled={busy || !linkSlug.trim()} onClick={() => void run(() => entityAdminApi.linkArticleEntity(linkSlug.trim(), { entity: entity.slug, role: linkRole }), 'Article linked.')}>Link</button>
      </div>
    </section>}
    <Notice error={actionError} notice={notice} />
    <section className="sources-panel" aria-label="Linked articles">
      <h2>Linked articles</h2>
      {articles.length === 0 ? <p className="article-deck">No articles linked yet.</p> : <ul className="relation-list">{articles.map((link) => <li key={link.articleId} className="relation-item">
        <Link className="row-main" href={`/articles/${link.articleSlug}`}><b>{link.title}</b><span>{link.role}</span></Link>
        {currentUser.data && <button className="button button-quiet" disabled={busy} onClick={() => void run(() => entityAdminApi.unlinkArticleEntity(link.articleSlug, entity.slug), 'Link removed.')}>Unlink</button>}
      </li>)}</ul>}
    </section>
    <section className="sources-panel" aria-label="Entity relations">
      <h2>Relationships</h2>
      {relations.length === 0 ? <p className="article-deck">No accepted relationships yet.</p> : <ul className="relation-list">{relations.map((relation) => {
        const outgoing = relation.source.id === entity.id
        const other = outgoing ? relation.target : relation.source
        return <li key={relation.id} className="relation-item">
          <Link className="row-main" href={`/entities/${other.slug}`}><b>{other.name}</b><span>{other.type} · {relation.relationType.replaceAll('_', ' ')}</span></Link>
          <span className="row-topic">{relation.status}</span>
        </li>
      })}</ul>}
    </section>
    {currentUser.data && <section className="dashboard-card">
      <h3>Propose a relationship</h3>
      <EntityRelationForm sourceSlug={entity.slug} />
    </section>}
  </article>
}

function EntityRelationForm({ sourceSlug }: { sourceSlug: string }) {
  const [target, setTarget] = useState('')
  const [relationType, setRelationType] = useState('related')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const submit = async () => {
    setBusy(true); setMessage('')
    try {
      await entityAdminApi.proposeRelation({ source: sourceSlug, target: target.trim(), relationType })
      setMessage('Relationship proposed — an entity creator can accept or reject it.'); setTarget('')
    } catch (err) { setMessage(err instanceof Error ? err.message : 'The proposal failed.') }
    finally { setBusy(false) }
  }
  return <div className="explore-controls">
    <input value={target} onChange={(event) => setTarget(event.target.value)} placeholder="Target entity slug" maxLength={120}/>
    <label className="select-wrap"><span className="sr-only">Relationship type</span><select value={relationType} onChange={(event) => setRelationType(event.target.value)}>{['related', 'part_of', 'caused_by', 'preceded_by', 'followed_by', 'member_of', 'works_at', 'occurred_at', 'about'].map((value) => <option key={value} value={value}>{value.replaceAll('_', ' ')}</option>)}</select></label>
    <button className="button button-outline" disabled={busy || !target.trim()} onClick={() => void submit()}>{busy ? 'Proposing…' : 'Propose'}</button>
    {message && <p className="api-mode-notice" role="status">{message}</p>}
  </div>
}

// --- Knowledge gaps -----------------------------------------------------------

// Renders a 'knowledge-gaps' AI proposal: missing concepts, weak connections,
// suggested articles and prerequisites, each with its explanation and
// supporting evidence.
function gapProposalView(proposal: ApiAiProposal) {
  const output = (proposal.output || {}) as Record<string, unknown>
  const list = (value: unknown) => (Array.isArray(value) ? value : [])
  const str = (value: unknown) => (typeof value === 'string' ? value : '')
  const rec = (value: unknown) => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {})
  const scope = rec(output.scope)
  const scopeTopic = rec(scope.topic)
  const scopeLabel = str(scopeTopic.name) || str(scope.articleSlug) || 'the corpus'
  const evidence = (value: unknown) => {
    const items = list(value).map(str).filter(Boolean)
    return items.length ? <span className="article-deck">Evidence: {items.join(' · ')}</span> : null
  }
  const gapSection = (title: string, items: unknown[], render: (item: Record<string, unknown>, index: number) => ReactNode) => items.length ? <>
    <h3>{title} ({items.length})</h3>
    <ul className="relation-list">{items.map((item, index) => <li key={index} className="relation-item"><span className="row-main">{render(rec(item), index)}</span></li>)}</ul>
  </> : null
  return <div>
    <p className="article-deck">
      Scope: {scopeLabel} · {typeof scope.articleCount === 'number' ? scope.articleCount : '—'} articles assessed · mode {str(output.mode) || 'heuristic'}
    </p>
    {gapSection('Missing concepts', list(output.missingConcepts), (item) => <>
      <b>{str(item.concept) || 'Concept'}</b>
      <span>{str(item.explanation)}</span>
      {evidence(item.evidence)}
    </>)}
    {gapSection('Weak connections', list(output.weakConnections), (item) => <>
      <b><Link href={`/articles/${str(item.sourceSlug)}`}>{str(item.sourceSlug)}</Link> ↔ <Link href={`/articles/${str(item.targetSlug)}`}>{str(item.targetSlug)}</Link></b>
      <span>{str(item.explanation)}</span>
      {evidence(item.evidence)}
    </>)}
    {gapSection('Suggested articles', list(output.suggestedArticles), (item) => <>
      <b>{str(item.title)}</b>
      <span>{str(item.explanation)}</span>
      {list(item.prerequisiteSlugs).length > 0 && <span className="article-deck">Prerequisites: {list(item.prerequisiteSlugs).map(str).filter(Boolean).map((slug) => <Link key={slug} href={`/articles/${slug}`} style={{ marginRight: '0.5rem' }}>{slug}</Link>)}</span>}
      {evidence(item.evidence)}
    </>)}
    {gapSection('Prerequisite topics', list(output.prerequisites), (item) => <>
      <b>{str(item.articleSlug) ? <Link href={`/articles/${str(item.articleSlug)}`}>{str(item.title)}</Link> : str(item.title)}</b>
      <span>{[str(item.topicName), str(item.explanation)].filter(Boolean).join(' — ')}</span>
      {evidence(item.evidence)}
    </>)}
    {!list(output.missingConcepts).length && !list(output.weakConnections).length && !list(output.suggestedArticles).length && !list(output.prerequisites).length &&
      <p className="article-deck">No gap candidates were produced for this subject.</p>}
    {str(output.disclaimer) && <p className="article-deck">{str(output.disclaimer)}</p>}
  </div>
}

export function KnowledgeGapsPage() {
  const { data, error, isLoading } = useSWR<ApiKnowledgeGaps>('/api/content/knowledge-gaps?limit=100', fetchJson<ApiKnowledgeGaps>)
  const wallet = useWalletSession()
  const currentUser = useSWR(wallet.authenticated ? ['api-mode-current-user', wallet.address] : null, getCurrentUser)
  const proposals = useSWR(currentUser.data ? '/api/content/me/ai-proposals?limit=50' : null, fetchJson<{ items: ApiAiProposal[] }>)
  const [subject, setSubject] = useState('')
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const [notice, setNotice] = useState('')
  const [openProposalId, setOpenProposalId] = useState<string | null>(null)

  const gapProposals = useMemo(
    () => (proposals.data?.items || []).filter((proposal) => proposal.proposalType === 'knowledge-gaps'),
    [proposals.data],
  )

  const runAnalysis = async () => {
    const value = subject.trim()
    if (!value) { setActionError('Enter a topic name or article slug to analyze.'); return }
    setBusy(true); setActionError(''); setNotice('')
    try {
      const input = /^[a-z0-9]+(-[a-z0-9]+)*$/.test(value) && !value.includes(' ') ? { articleSlug: value } : { topic: value }
      const body = await aiProposalApi.knowledgeGapAnalysis(input)
      const mode = typeof body.proposal.output?.mode === 'string' ? ` · ${body.proposal.output.mode}` : ''
      setNotice(`Analysis stored as a reviewable proposal (${body.proposal.status}${mode}).`)
      setSubject('')
      await proposals.mutate()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'The knowledge-gap analysis could not be started.')
    } finally {
      setBusy(false)
    }
  }

  const decideProposal = async (proposal: ApiAiProposal, decision: 'accept' | 'reject' | 'withdraw') => {
    let reason: string | undefined
    if (decision === 'reject') {
      const value = window.prompt('Reason for rejecting this proposal (required):')
      if (!value) return
      reason = value
    }
    setBusy(true); setActionError(''); setNotice('')
    try {
      await aiProposalApi.decide(proposal.id, { decision, reason })
      setNotice(`Proposal ${decision === 'accept' ? 'accepted' : decision === 'reject' ? 'rejected' : 'withdrawn'}.`)
      await proposals.mutate()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'The decision could not be recorded.')
    } finally {
      setBusy(false)
    }
  }

  if (isLoading) return <p className="page-loading" role="status">Scanning for knowledge gaps…</p>
  if (error) return <p className="api-mode-notice" role="alert">{error.message}</p>
  if (!data) return null
  return <>
    <PageHead eyebrow="AI-ASSISTED EDITORIAL" title="Knowledge gaps" description="Published articles missing references, claim mappings, reviews or depth — plus model-assisted topic-gap analysis stored as reviewable proposals."/>
    <p className="article-deck">Assessed {data.assessed} published articles · heuristic detection, mode {data.mode}.</p>
    <div className="recent-list">{data.items.map((item) => <Link className="article-row" href={`/articles/${item.articleSlug}`} key={item.articleSlug}>
      <span className="row-main"><b>{item.title}</b><span>{item.summary}</span></span>
      <span className="row-topic">{item.missing.join(', ')} · {item.words} words · {item.references} refs · {item.claims} claims · score {item.score}</span>
    </Link>)}</div>
    {!data.items.length && <div className="empty-state"><h3>No gaps detected</h3><p>All assessed articles meet the baseline coverage thresholds.</p></div>}

    <section className="sources-panel" aria-label="AI knowledge-gap analysis">
      <h2>Topic-gap analysis</h2>
      <p className="article-deck">Analyze a subject for missing concepts, weak connections, suggested articles and prerequisite topics. Results are stored as reviewable proposals — nothing is published automatically.</p>
      {!currentUser.data && !currentUser.isLoading && <SignInPrompt onSignIn={signIn} />}
      {currentUser.data && <>
        <form className="explore-controls" onSubmit={(event) => { event.preventDefault(); void runAnalysis() }}>
          <label className="select-wrap field-grow"><span className="sr-only">Topic or article slug to analyze</span><input value={subject} onChange={(event) => setSubject(event.target.value)} placeholder="Topic name or article slug (e.g. astronomy, solar-system)" maxLength={160}/></label>
          <button className="button button-dark" type="submit" disabled={busy || !subject.trim()}>{busy ? 'Working…' : 'Analyze subject'}</button>
        </form>
        <Notice error={actionError} notice={notice} />
        {proposals.isLoading && <p className="page-loading" role="status">Loading proposals…</p>}
        {proposals.data && gapProposals.length === 0 && <p className="article-deck">No knowledge-gap analyses yet — run one above.</p>}
        {gapProposals.length > 0 && <ul className="ai-assist-proposals">
          {gapProposals.slice(0, 20).map((proposal) => (
            <li key={proposal.id} className="ai-assist-proposal">
              <button
                type="button"
                className="ai-assist-proposal-toggle"
                aria-expanded={openProposalId === proposal.id}
                onClick={() => setOpenProposalId(openProposalId === proposal.id ? null : proposal.id)}
              >
                <strong>knowledge-gaps</strong>
                <span className={`ai-assist-status ai-assist-status-${proposal.status}`}>{proposal.status}</span>
                <span className="ai-assist-summary">
                  {proposal.model ? `model ${proposal.model}` : 'heuristic'} · {dateLabel(proposal.createdAt)}
                  {proposal.articleSlug ? ` · ${proposal.articleSlug}` : ''}
                </span>
              </button>
              {openProposalId === proposal.id && <div className="ai-assist-proposal-detail">
                {gapProposalView(proposal)}
                {proposal.decisionReason && <p>Reason: {proposal.decisionReason}</p>}
                {proposal.status === 'proposed' && <div className="ai-assist-decisions">
                  <button type="button" className="button button-dark" disabled={busy} onClick={() => void decideProposal(proposal, 'accept')}>{busy ? 'Working…' : 'Accept'}</button>
                  <button type="button" className="button button-outline" disabled={busy} onClick={() => void decideProposal(proposal, 'reject')}>Reject</button>
                  <button type="button" className="button button-outline" disabled={busy} onClick={() => void decideProposal(proposal, 'withdraw')}>Withdraw</button>
                </div>}
              </div>}
            </li>
          ))}
        </ul>}
        {proposals.error && <p className="api-mode-notice" role="alert">{proposals.error.message}</p>}
      </>}
    </section>
  </>
}

// --- Watchlist & digest -------------------------------------------------------

export function WatchlistPage() {
  const wallet = useWalletSession()
  const currentUser = useSWR(wallet.authenticated ? ['api-mode-current-user', wallet.address] : null, getCurrentUser)
  const follows = useSWR<ApiFollows>(currentUser.data ? '/api/content/me/follows' : null, fetchJson<ApiFollows>)
  const digest = useSWR<ApiDigest>(currentUser.data ? '/api/content/me/digest' : null, fetchJson<ApiDigest>)
  const qualifications = useSWR<ApiQualifications>(currentUser.data ? '/api/content/me/reviewer-qualifications' : null, fetchJson<ApiQualifications>)
  const pendingQualifications = useSWR<ApiQualifications>(currentUser.data ? '/api/content/me/reviewer-qualifications/pending' : null, fetchJson<ApiQualifications>)
  const [topic, setTopic] = useState('')
  const [note, setNote] = useState('')
  const [rosterTopic, setRosterTopic] = useState('')
  const [revokeTarget, setRevokeTarget] = useState('')
  const [revokeReason, setRevokeReason] = useState('')
  const [decisionReason, setDecisionReason] = useState('')
  const roster = useSWR(rosterTopic.trim() ? `/api/content/me/reviewer-qualifications/topics/${encodeURIComponent(rosterTopic.trim())}` : null, fetchJson<import('@/lib/expansion-data').ApiTopicQualifications>)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const [notice, setNotice] = useState('')

  if (!currentUser.data && !currentUser.isLoading) {
    return <>
      <PageHead eyebrow="YOUR NETWORK" title="Watchlist" description="Follow articles and contributors, and receive a weekly digest of new revisions."/>
      <SignInPrompt onSignIn={signIn} />
    </>
  }
  const run = async (action: () => Promise<unknown>, done: string, refresh: () => Promise<unknown>) => {
    setBusy(true); setActionError(''); setNotice('')
    try { await action(); setNotice(done); await refresh() }
    catch (err) { setActionError(err instanceof Error ? err.message : 'The request failed.') }
    finally { setBusy(false) }
  }
  const d = digest.data
  return <>
    <PageHead eyebrow="YOUR NETWORK" title="Watchlist" description="Articles and contributors you follow, plus your weekly knowledge digest."/>
    <Notice error={actionError} notice={notice} />
    <section className="sources-panel" aria-label="Weekly digest">
      <h2>Weekly digest</h2>
      {digest.isLoading && <p className="page-loading" role="status">Loading digest…</p>}
      {d && <>
        <p className="article-deck">Week {d.week} · {d.itemCount} update{d.itemCount === 1 ? '' : 's'} since {dateLabel(d.since)}{d.alreadySentThisWeek ? ' · digest already sent this week' : ''}{!d.notificationsEnabled ? ' · digest notifications are disabled in settings' : ''}.</p>
        {d.items.length > 0 && <ul className="relation-list">{d.items.slice(0, 10).map((item) => <li key={`${item.articleSlug}-${item.revisionNumber}`} className="relation-item">
          <Link className="row-main" href={`/articles/${item.articleSlug}`}><b>{item.title}</b><span>Revision {item.revisionNumber} · {item.revisionSummary || 'update'} · via {item.via}{item.author ? ` · ${item.author.name}` : ''}</span></Link>
          <span className="row-topic">{dateLabel(item.createdAt)}</span>
        </li>)}</ul>}
        <div className="explore-controls">
          <button className="button button-dark" disabled={busy || d.itemCount === 0 || d.alreadySentThisWeek || !d.notificationsEnabled} onClick={() => void run(() => watchApi.digest(true), 'Digest sent to your notifications.', () => digest.mutate())}>{busy ? 'Sending…' : 'Send digest now'}</button>
          <Link className="button button-outline" href="/settings/notifications">Notification settings</Link>
        </div>
      </>}
    </section>
    <section className="sources-panel" aria-label="Followed articles">
      <h2>Followed articles</h2>
      {!follows.data?.articles.length && <p className="article-deck">You are not following any articles yet.</p>}
      <ul className="relation-list">{follows.data?.articles.map((item) => <li key={item.articleId} className="relation-item">
        <Link className="row-main" href={`/articles/${item.articleSlug}`}><b>{item.title}</b><span>{item.summary}</span></Link>
        <button className="button button-quiet" disabled={busy} onClick={() => void run(() => watchApi.followArticle(item.articleSlug, false), 'Unfollowed.', () => follows.mutate())}>Unfollow</button>
      </li>)}</ul>
    </section>
    <section className="sources-panel" aria-label="Followed contributors">
      <h2>Followed contributors</h2>
      {!follows.data?.contributors.length && <p className="article-deck">You are not following any contributors yet.</p>}
      <ul className="relation-list">{follows.data?.contributors.map((item) => <li key={item.contributorId} className="relation-item">
        <Link className="row-main" href={`/contributors/${item.username}`}><b>{item.name}</b><span>@{item.username}{item.bio ? ` · ${item.bio}` : ''}</span></Link>
        <button className="button button-quiet" disabled={busy} onClick={() => void run(() => watchApi.followContributor(item.username, false), 'Unfollowed.', () => follows.mutate())}>Unfollow</button>
      </li>)}</ul>
    </section>
    <section className="dashboard-card">
      <h3>Reviewer qualifications</h3>
      <p className="article-deck">Qualified reviewers can approve subject-matter reviews. Request qualification for a topic; an existing qualified reviewer decides.</p>
      {qualifications.data?.items.length ? <ul className="relation-list">{qualifications.data.items.map((item, index) => <li key={index} className="relation-item">
        <span className="row-main"><b>{item.topic?.name || 'Topic'}</b><span>{item.note || ''}</span></span>
        <span className="row-topic">{item.status}</span>
      </li>)}</ul> : <p className="article-deck">No qualification requests yet.</p>}
      <div className="explore-controls">
        <input value={topic} onChange={(event) => setTopic(event.target.value)} placeholder="Topic name or slug" maxLength={120}/>
        <input value={note} onChange={(event) => setNote(event.target.value)} placeholder="Note for reviewers (optional)" maxLength={500}/>
        <button className="button button-dark" disabled={busy || !topic.trim()} onClick={() => void run(() => watchApi.requestQualification({ topic: topic.trim(), note: note.trim() || undefined }), 'Qualification requested.', async () => { setTopic(''); setNote(''); await qualifications.mutate() })}>Request qualification</button>
      </div>
    </section>
    <section className="dashboard-card">
      <h3>Pending qualification requests</h3>
      <p className="article-deck">Approve or reject reviewer requests for topics you are qualified in. Editorial moderators can decide any request. A reason is required for every decision and is kept in the permanent audit history.</p>
      {!pendingQualifications.data?.items.length && <p className="article-deck">No pending requests you are eligible to decide.</p>}
      {pendingQualifications.data?.items.length ? <div className="explore-controls">
        <input value={decisionReason} onChange={(event) => setDecisionReason(event.target.value)} placeholder="Decision reason (required, recorded in audit history)" maxLength={500}/>
      </div> : null}
      <ul className="relation-list">{pendingQualifications.data?.items.map((item) => {
        const ref = item.contributor?.username || item.contributorId
        const topicRef = item.topic?.slug || item.topic?.name || ''
        const reasonOk = decisionReason.trim().length >= 3
        return <li key={`${item.contributorId}-${item.topicId}`} className="relation-item" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
          <span style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap' }}>
            <span className="row-main"><b>{item.contributor?.name || item.contributor?.username || item.contributorId}</b><span>{item.topic?.name || 'Topic'}{item.note ? ` · ${item.note}` : ''}</span></span>
            <span className="row-topic">{dateLabel(item.createdAt)}</span>
          </span>
          <span style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button className="button button-dark" disabled={busy || !reasonOk} onClick={() => void run(() => watchApi.decideQualification(ref, { topic: topicRef, status: 'approved', reason: decisionReason.trim() }), 'Qualification approved.', async () => { setDecisionReason(''); await pendingQualifications.mutate(); await qualifications.mutate() })}>Approve</button>
            <button className="button button-outline" disabled={busy || !reasonOk} onClick={() => void run(() => watchApi.decideQualification(ref, { topic: topicRef, status: 'rejected', reason: decisionReason.trim() }), 'Qualification rejected.', async () => { setDecisionReason(''); await pendingQualifications.mutate(); await qualifications.mutate() })}>Reject</button>
            <button className="button button-quiet" disabled={busy} onClick={() => { setRevokeTarget(ref); setRevokeReason('') }}>Revoke all</button>
          </span>
        </li>
      })}</ul>
      {revokeTarget && <div className="explore-controls" style={{ flexDirection: 'column', alignItems: 'stretch', marginTop: '0.5rem' }}>
        <p className="article-deck">Revoke every pending and approved qualification for <b>{revokeTarget}</b>. Moderator only. A reason is required and recorded in the audit history.</p>
        <input value={revokeReason} onChange={(event) => setRevokeReason(event.target.value)} placeholder="Reason (required)" maxLength={500}/>
        <div style={{ display: 'flex', gap: '0.5rem' }}>
          <button className="button button-dark" disabled={busy || revokeReason.trim().length < 3} onClick={() => void run(() => watchApi.revokeAllQualifications(revokeTarget, { reason: revokeReason.trim() }), 'Qualifications revoked.', async () => { setRevokeTarget(''); setRevokeReason(''); await pendingQualifications.mutate(); await qualifications.mutate() })}>{busy ? 'Revoking…' : 'Confirm revocation'}</button>
          <button className="button button-outline" disabled={busy} onClick={() => setRevokeTarget('')}>Cancel</button>
        </div>
      </div>}
    </section>
    <section className="dashboard-card">
      <h3>Topic reviewer roster</h3>
      <p className="article-deck">Approved reviewers for a topic, visible to moderators and fellow reviewers of that topic.</p>
      <div className="explore-controls">
        <input value={rosterTopic} onChange={(event) => setRosterTopic(event.target.value)} placeholder="Topic name or slug" maxLength={120}/>
        <button className="button button-outline" disabled={!rosterTopic.trim() || roster.isLoading} onClick={() => void roster.mutate()}>Load reviewers</button>
      </div>
      {roster.data && <>
        <p className="article-deck">{roster.data.topic.name}: {roster.data.items.length} approved reviewer{roster.data.items.length === 1 ? '' : 's'}.</p>
        <ul className="relation-list">{roster.data.items.map((item) => <li key={item.contributorId} className="relation-item">
          <Link className="row-main" href={`/contributors/${item.username}`}><b>{item.name}</b><span>@{item.username} · reputation {item.reputationScore}</span></Link>
          <span className="row-topic">since {dateLabel(item.approvedAt)}</span>
        </li>)}</ul>
      </>}
      {roster.error && <Notice error={roster.error.message} />}
    </section>
  </>
}

// --- Reading mode --------------------------------------------------------------

export function ArticleReadingPage({ slug }: { slug: string }) {
  const { data, error, isLoading } = useSWR<{ article?: ApiArticle }>(`/api/content/articles/${encodeURIComponent(slug)}`, fetchJson<{ article?: ApiArticle }>)
  const viewedRef = useRef(false)
  const [fontSize, setFontSize] = useState(18)
  const [progress, setProgress] = useState(0)
  const article = data?.article
  const wallet = useWalletSession()
  const currentUser = useSWR(wallet.authenticated ? ['api-mode-current-user', wallet.address] : null, getCurrentUser)
  const bookmarks = useSWR<SavedBookmark[]>(currentUser.data ? '/api/content/me/bookmarks' : null, getSavedBookmarks)
  const bookmark = bookmarks.data?.find((item) => item.articleSlug === slug)
  const savedProgress = bookmark?.progress ?? null
  const restoredRef = useRef(false)
  const ensuredRef = useRef(false)
  const markedReadRef = useRef(false)
  const lastPersistedRef = useRef(-1)
  const lastSentAtRef = useRef(0)
  const pendingRef = useRef<number | null>(null)
  const [notice, setNotice] = useState('')

  const scrollToProgress = (value: number) => {
    const doc = document.documentElement
    const total = doc.scrollHeight - doc.clientHeight
    window.scrollTo({ top: total > 0 ? (value / 100) * total : 0, behavior: 'smooth' })
  }

  // Persist progress to the account bookmark. Creates the bookmark first if the
  // reader has not saved the article yet, so progress is never lost.
  const persistProgress = async (value: number) => {
    if (!currentUser.data || value === lastPersistedRef.current) return
    lastPersistedRef.current = value
    try {
      if (!ensuredRef.current) {
        ensuredRef.current = true
        if (!bookmark) {
          await toggleSavedArticle(slug, false)
        }
      }
      const read = value >= 95
      const wasRead = markedReadRef.current
      await updateSavedBookmark(slug, read && !wasRead ? { progress: value, read: true } : { progress: value })
      if (read && !wasRead) {
        markedReadRef.current = true
      }
      await bookmarks.mutate()
    } catch {
      // Progress sync is best-effort; reading must never break on it.
      lastPersistedRef.current = -1
    }
  }
  const persistRef = useRef(persistProgress)
  useEffect(() => { persistRef.current = persistProgress })

  const queuePersist = (value: number) => {
    pendingRef.current = value
    const now = Date.now()
    if (now - lastSentAtRef.current < 2000 && value < 95) return
    lastSentAtRef.current = now
    void persistRef.current(value)
  }

  // Restore previous reading position once, and offer an explicit resume action.
  useEffect(() => {
    if (!article || restoredRef.current || bookmarks.isLoading) return
    restoredRef.current = true
    if (savedProgress === null || savedProgress <= 0) return
    const timer = window.setTimeout(() => {
      if (savedProgress < 100 && !bookmark?.readAt) {
        scrollToProgress(savedProgress)
        setProgress(savedProgress)
        setNotice(`Resumed at ${savedProgress}% — your place was restored.`)
      } else {
        setProgress(100)
      }
    }, 300)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [article, bookmarks.isLoading])

  // Flush pending progress when the reader leaves or hides the page.
  useEffect(() => {
    const flush = () => { if (pendingRef.current !== null) void persistRef.current(pendingRef.current) }
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush() }
    window.addEventListener('beforeunload', flush)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('beforeunload', flush)
      document.removeEventListener('visibilitychange', onVisibility)
      flush()
    }
  }, [slug])

  useEffect(() => {
    if (article && !viewedRef.current) {
      viewedRef.current = true
      void recordArticleView(slug)
    }
  }, [article, slug])

  if (isLoading) return <p className="page-loading" role="status">Loading article…</p>
  if (error) return <p className="api-mode-notice" role="alert">{error.message}</p>
  if (!article) return <PageHead eyebrow="NOT FOUND" title="Article not found" description="This article is not available in the API."/>

  const onScroll = () => {
    const doc = document.documentElement
    const total = doc.scrollHeight - doc.clientHeight
    const value = total > 0 ? Math.min(100, Math.round((window.scrollY / total) * 100)) : 0
    setProgress(value)
    pendingRef.current = value
    queuePersist(value)
  }

  return <article className="article-reader reading-mode" onScroll={onScroll}>
    <div className="reading-progress" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} aria-label="Reading progress"><span style={{ width: `${progress}%` }}/></div>
    <div className="reading-toolbar">
      <Link className="back-link" href={`/articles/${slug}`}><ArrowRight size={15} style={{ transform: 'rotate(180deg)' }} />Exit reading mode</Link>
      <div className="explore-controls">
        <SaveOfflineButton slug={slug} />
        {currentUser.data && savedProgress !== null && savedProgress > 0 && savedProgress < 100 && !bookmark?.readAt && Math.abs(progress - savedProgress) > 5
          ? <button className="button button-outline" onClick={() => { scrollToProgress(savedProgress); setNotice(`Resumed at ${savedProgress}%.`); }}>Resume at {savedProgress}%</button>
          : null}
        {currentUser.data && progress >= 95 && progress < 100
          ? <span className="row-topic">Nearly finished — progress saved</span>
          : null}
        <button className="button button-quiet" onClick={() => setFontSize((size) => Math.max(14, size - 2))} aria-label="Decrease font size">A−</button>
        <button className="button button-quiet" onClick={() => setFontSize((size) => Math.min(28, size + 2))} aria-label="Increase font size">A+</button>
      </div>
    </div>
    {notice && <p className="api-mode-notice" role="status">{notice}</p>}
    <div className="breadcrumbs"><Link href={`/topics/${article.topicSlug || ''}`}>{article.topic}</Link></div>
    <h1>{article.title}</h1>
    <p className="article-deck">{article.summary}</p>
    <p className="article-byline"><span>{article.author}</span><span>Updated {dateLabel(article.updatedAt)}</span><span>{article.readingTime} min read</span></p>
    <div className="reading-body" style={{ fontSize: `${fontSize}px` }}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSanitize]}>{article.content}</ReactMarkdown>
    </div>
    {article.references?.length ? <section className="sources-panel"><h2>References</h2><ol>{article.references.map((reference, index) => {
        const href = referenceHref(reference)
        return <li key={index}>{href ? <a href={href} rel="noreferrer">{reference}</a> : reference}</li>
      })}</ol></section> : null}
  </article>
}

// --- Article-page panels -------------------------------------------------------

export function ArticleTransparencyBadge({ slug }: { slug: string }) {
  const { data } = useSWR(`/api/content/articles/${encodeURIComponent(slug)}/transparency`, fetchJson<import('@/lib/expansion-data').ApiArticleTransparency>)
  if (!data) return null
  return <Link className={`transparency-badge ${gradeClass(data.grade)}`} href={`/articles/${slug}/transparency`} title="Transparency score — click for the breakdown">
    <ShieldCheck size={13}/> Transparency {data.grade} · {data.score}
  </Link>
}

export function ArticleFollowButton({ slug }: { slug: string }) {
  const wallet = useWalletSession()
  const currentUser = useSWR(wallet.authenticated ? ['api-mode-current-user', wallet.address] : null, getCurrentUser)
  const follows = useSWR<ApiFollows>(currentUser.data ? '/api/content/me/follows' : null, fetchJson<ApiFollows>)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const following = Boolean(follows.data?.articles.some((item) => item.articleSlug === slug))
  if (!currentUser.data) return null
  const toggle = async () => {
    setBusy(true); setError('')
    try {
      await watchApi.followArticle(slug, !following)
      await follows.mutate()
    }
    catch (err) { setError(err instanceof Error ? err.message : 'The follow could not be updated.') }
    finally { setBusy(false) }
  }
  return <>
    <button className={`button ${following ? 'button-outline' : 'button-dark'}`} disabled={busy || follows.isLoading} aria-pressed={following} onClick={() => void toggle()}>
      <BookOpen size={14}/> {following ? 'Following' : 'Follow article'}
    </button>
    {error && <span className="api-mode-notice" role="alert">{error}</span>}
  </>
}

// --- AI assists ---------------------------------------------------------------

// Proposal kinds an authenticated contributor can request against the
// published revision. Output is always a stored, reviewable proposal.
const ARTICLE_PROPOSAL_KINDS: Array<{ kind: string; label: string; needsInput?: 'language' | 'question' }> = [
  { kind: 'summary', label: 'Summary & takeaways' },
  { kind: 'quality', label: 'Editorial quality' },
  { kind: 'claims', label: 'Claim candidates' },
  { kind: 'citations', label: 'Citation suggestions' },
  { kind: 'translate', label: 'Translate', needsInput: 'language' },
  { kind: 'qa', label: 'Ask a question', needsInput: 'question' },
]

function proposalOutputView(proposal: ApiAiProposal) {
  const output = (proposal.output || {}) as Record<string, unknown>
  const list = (value: unknown) => (Array.isArray(value) ? value : [])
  const str = (value: unknown) => (typeof value === 'string' ? value : '')
  if (str(output.answer)) {
    return <div>
      <p>{str(output.answer)}</p>
      {list(output.passages).length > 0 && <ul className="relation-list">{list(output.passages).map((passage, index) => {
        const p = passage as Record<string, unknown>
        return <li key={index} className="relation-item"><span className="row-main"><span>{str(p.text)}</span><span>{str(p.heading) || 'Article'}</span></span></li>
      })}</ul>}
      <p className="article-deck">Grounded answer — review the cited passages before relying on it.</p>
    </div>
  }
  if (str(output.translation)) {
    return <div>
      <pre className="ai-assist-preview-text">{str(output.translation).slice(0, 8000)}</pre>
      {list(output.notes).map((note, index) => <p key={index} className="article-deck">{str(note)}</p>)}
    </div>
  }
  if (str(output.summary)) {
    return <div>
      <p>{str(output.summary)}</p>
      {list(output.takeaways).length > 0 && <ul className="relation-list">{list(output.takeaways).map((item, index) => <li key={index} className="relation-item"><span className="row-main"><span>{str(item)}</span></span></li>)}</ul>}
    </div>
  }
  if (typeof output.score === 'number' || list(output.issues).length > 0) {
    return <div>
      {typeof output.score === 'number' && <p className="article-deck">Score: <b>{output.score}</b></p>}
      {list(output.issues).map((issue, index) => {
        const i = issue as Record<string, unknown>
        return <p key={index} className="article-deck">[{str(i.severity) || 'info'}] {str(i.message) || str(issue)}</p>
      })}
      {list(output.suggestions).map((suggestion, index) => <p key={`s${index}`} className="article-deck">{str(suggestion)}</p>)}
    </div>
  }
  if (list(output.claims).length > 0) {
    return <ul className="relation-list">{list(output.claims).map((claim, index) => {
      const c = claim as Record<string, unknown>
      return <li key={index} className="relation-item"><span className="row-main"><span>{str(c.text) || str(c.claimText)}</span><span>{c.needsSource ? 'Needs a source — never auto-verified' : ''}</span></span></li>
    })}</ul>
  }
  if (list(output.suggestedSources).length > 0) {
    return <ul className="relation-list">{list(output.suggestedSources).map((source, index) => {
      const s = source as Record<string, unknown>
      const url = str(s.url)
      return <li key={index} className="relation-item">
        <span className="row-main"><b>{url ? <a href={url} rel="noreferrer">{str(s.title) || url}</a> : str(s.title) || 'Source'}</b><span>{[str(s.publisher), s.verified === true ? 'URL verified' : s.verified === false ? 'URL unverified' : ''].filter(Boolean).join(' · ')}</span></span>
      </li>
    })}</ul>
  }
  return <details><summary>Full structured output</summary><pre>{JSON.stringify(proposal.output || {}, null, 2).slice(0, 8000)}</pre></details>
}

export function ArticleAiPanel({ slug }: { slug: string }) {
  const [tab, setTab] = useState<'summary' | 'quality' | 'duplicates' | 'claims' | 'assistant' | 'citations' | 'proposals'>('summary')
  const [question, setQuestion] = useState('')
  const [asked, setAsked] = useState('')
  const wallet = useWalletSession()
  const currentUser = useSWR(wallet.authenticated ? ['api-mode-current-user', wallet.address] : null, getCurrentUser)
  const proposals = useSWR(currentUser.data && tab === 'proposals' ? `/api/content/me/ai-proposals?article=${encodeURIComponent(slug)}` : null, fetchJson<{ items: ApiAiProposal[] }>)
  const [proposalInput, setProposalInput] = useState('')
  const [proposalBusy, setProposalBusy] = useState('')
  const [proposalNotice, setProposalNotice] = useState('')
  const [proposalError, setProposalError] = useState('')
  const [openProposalId, setOpenProposalId] = useState<string | null>(null)
  const summary = useSWR(tab === 'summary' ? `/api/content/articles/${encodeURIComponent(slug)}/ai/summary` : null, fetchJson<import('@/lib/expansion-data').ApiAiSummary>)
  const quality = useSWR(tab === 'quality' ? `/api/content/articles/${encodeURIComponent(slug)}/ai/quality` : null, fetchJson<import('@/lib/expansion-data').ApiAiQuality>)
  const duplicates = useSWR(tab === 'duplicates' ? `/api/content/articles/${encodeURIComponent(slug)}/ai/duplicates` : null, fetchJson<import('@/lib/expansion-data').ApiAiDuplicates>)
  const claimsDetect = useSWR(tab === 'claims' ? `/api/content/articles/${encodeURIComponent(slug)}/ai/claims-detect` : null, fetchJson<import('@/lib/expansion-data').ApiAiClaimsDetect>)
  const assistant = useSWR(asked ? `/api/content/articles/${encodeURIComponent(slug)}/ai/assistant?q=${encodeURIComponent(asked)}` : null, fetchJson<import('@/lib/expansion-data').ApiAiAssistant>)
  const citations = useSWR(tab === 'citations' ? `/api/content/articles/${encodeURIComponent(slug)}/ai/citation-suggestions` : null, fetchJson<import('@/lib/expansion-data').ApiAiCitations>)

  const tabs: Array<{ key: typeof tab; label: string }> = [
    { key: 'summary', label: 'Summary' }, { key: 'quality', label: 'Quality' }, { key: 'duplicates', label: 'Duplicates' },
    { key: 'claims', label: 'Claim detection' }, { key: 'assistant', label: 'Assistant' }, { key: 'citations', label: 'Citations' },
    { key: 'proposals', label: 'AI proposals' },
  ]

  const runProposal = async (kind: string, needsInput?: 'language' | 'question') => {
    const extra: Record<string, string> = {}
    if (needsInput === 'language') {
      const lang = proposalInput.trim().toLowerCase()
      if (!/^[a-z]{2,3}(-[a-z0-9]{2,8})?$/.test(lang)) { setProposalError('Enter a language tag such as "es" or "pt-BR".'); return }
      extra.targetLanguage = lang
    }
    if (needsInput === 'question') {
      const q = proposalInput.trim()
      if (q.length < 3) { setProposalError('Enter a question of at least 3 characters.'); return }
      extra.question = q
    }
    setProposalBusy(kind); setProposalNotice(''); setProposalError('')
    try {
      const body = await aiProposalApi.createArticleProposal(slug, { kind, ...extra })
      const mode = typeof body.proposal.output?.mode === 'string' ? ` · ${body.proposal.output.mode}` : ''
      setProposalNotice(`Proposal created (${body.proposal.status}${mode}). Review it below — it is never applied automatically.`)
      setProposalInput('')
      await proposals.mutate()
    } catch (err) {
      setProposalError(err instanceof Error ? err.message : 'The AI proposal could not be created.')
    } finally {
      setProposalBusy('')
    }
  }

  const decideProposal = async (proposal: ApiAiProposal, decision: 'accept' | 'reject' | 'withdraw') => {
    let reason: string | undefined
    if (decision === 'reject') {
      const value = window.prompt('Reason for rejecting this proposal (required):')
      if (!value) return
      reason = value
    }
    setProposalBusy(proposal.id); setProposalNotice(''); setProposalError('')
    try {
      await aiProposalApi.decide(proposal.id, { decision, reason })
      setProposalNotice(`Proposal ${decision === 'accept' ? 'accepted' : decision === 'reject' ? 'rejected' : 'withdrawn'}.`)
      await proposals.mutate()
    } catch (err) {
      setProposalError(err instanceof Error ? err.message : 'The decision could not be recorded.')
    } finally {
      setProposalBusy('')
    }
  }
  const loading = (tab === 'summary' && summary.isLoading) || (tab === 'quality' && quality.isLoading) || (tab === 'duplicates' && duplicates.isLoading) || (tab === 'claims' && claimsDetect.isLoading) || (tab === 'citations' && citations.isLoading) || (tab === 'assistant' && assistant.isLoading)
  const error = (tab === 'summary' ? summary.error : tab === 'quality' ? quality.error : tab === 'duplicates' ? duplicates.error : tab === 'claims' ? claimsDetect.error : tab === 'citations' ? citations.error : assistant.error) as Error | undefined

  return <section className="sources-panel" aria-label="AI assistance">
    <h2>AI assistance</h2>
    <p className="article-deck">Deterministic, inspectable assists — extractive summaries, rule-based checks and lexical matching. The AI proposals tab stores reviewable model output for signed-in contributors. Always verify against the sources.</p>
    <nav className="history-header" aria-label="AI tools">{tabs.map((item) => <button key={item.key} className={tab === item.key ? 'button button-dark' : 'button button-outline'} onClick={() => setTab(item.key)}>{item.label}</button>)}</nav>
    {loading && <p className="page-loading" role="status">Analyzing…</p>}
    {error && <p className="api-mode-notice" role="alert">{error.message}</p>}
    {tab === 'summary' && summary.data && <div>
      <p>{summary.data.summary}</p>
      <p className="article-deck">{summary.data.disclaimer} · {summary.data.readingTime} min read · mode {summary.data.mode}</p>
    </div>}
    {tab === 'quality' && quality.data && <div>
      <div className="review-summary" role="status">
        <span><b>{quality.data.score}</b> score ({quality.data.grade})</span>
        <span><b>{quality.data.stats.words}</b> words</span>
        <span><b>{quality.data.stats.sections}</b> sections</span>
        <span><b>{quality.data.stats.references}</b> references</span>
        <span><b>{quality.data.stats.claims}</b> claims</span>
      </div>
      {quality.data.issues.length > 0 && <ul className="relation-list">{quality.data.issues.map((issue, index) => <li key={index} className="relation-item"><span className="row-main"><b>[{issue.severity}] {issue.message}</b></span></li>)}</ul>}
      {quality.data.suggestions.length > 0 && <ul className="relation-list">{quality.data.suggestions.map((suggestion, index) => <li key={index} className="relation-item"><span className="row-main"><span>{suggestion.message}</span></span></li>)}</ul>}
      {!quality.data.issues.length && !quality.data.suggestions.length && <p className="article-deck">No issues detected by the rule-based checker.</p>}
      <p className="article-deck">{quality.data.disclaimer}</p>
    </div>}
    {tab === 'duplicates' && duplicates.data && <div>
      {!duplicates.data.available
        ? <p className="article-deck">{duplicates.data.message}</p>
        : duplicates.data.items.length === 0
          ? <p className="article-deck">No similar articles found above the similarity threshold ({duplicates.data.threshold}).</p>
          : <ul className="relation-list">{duplicates.data.items.map((item) => <li key={item.articleSlug} className="relation-item">
            <Link className="row-main" href={`/articles/${item.articleSlug}`}><b>{item.title}</b><span>{item.summary}</span></Link>
            <span className="row-topic">{Math.round(item.similarity * 100)}% similar</span>
          </li>)}</ul>}
      {duplicates.data.disclaimer && <p className="article-deck">{duplicates.data.disclaimer}</p>}
    </div>}
    {tab === 'claims' && claimsDetect.data && <div>
      <p className="article-deck">{claimsDetect.data.items.length} factual-looking sentence{claimsDetect.data.items.length === 1 ? '' : 's'} without a recorded claim mapping ({claimsDetect.data.recordedClaims} already mapped, {claimsDetect.data.referenceCount} references listed).</p>
      {claimsDetect.data.items.length > 0 && <ul className="relation-list">{claimsDetect.data.items.map((item, index) => <li key={index} className="relation-item"><span className="row-main"><span>{item.text}</span></span></li>)}</ul>}
      <p className="article-deck">{claimsDetect.data.disclaimer} Record mappings on the <Link href={`/articles/${slug}/claims`}>claims page</Link>.</p>
    </div>}
    {tab === 'assistant' && <div>
      <form className="explore-controls" onSubmit={(event) => { event.preventDefault(); const value = question.trim(); if (value.length >= 3) setAsked(value) }}>
        <label className="select-wrap field-grow"><span className="sr-only">Ask a question about this article</span><input value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="Ask a question about this article…" maxLength={500}/></label>
        <button className="button button-dark" type="submit" disabled={question.trim().length < 3}>Ask</button>
      </form>
      {asked && assistant.data && <div>
        <p>{assistant.data.answer}</p>
        {assistant.data.passages.length > 0 && <ul className="relation-list">{assistant.data.passages.map((passage, index) => <li key={index} className="relation-item"><span className="row-main"><span>{passage.text}</span><span>{passage.heading || 'Article'} · relevance {passage.relevance}</span></span></li>)}</ul>}
        <p className="article-deck">{assistant.data.disclaimer}</p>
      </div>}
      {asked && assistant.error && <p className="api-mode-notice" role="alert">{assistant.error.message}</p>}
    </div>}
    {tab === 'citations' && citations.data && <div>
      {citations.data.uncitedSentences.length > 0 && <>
        <h3>Sentences that may need a citation ({citations.data.uncitedSentences.length})</h3>
        <ul className="relation-list">{citations.data.uncitedSentences.slice(0, 10).map((item, index) => <li key={index} className="relation-item"><span className="row-main"><span>{item.text}</span></span></li>)}</ul>
      </>}
      {citations.data.suggestedSources.length > 0 && <>
        <h3>Suggested sources</h3>
        <ul className="relation-list">{citations.data.suggestedSources.map((source, index) => <li key={index} className="relation-item">
          <span className="row-main"><b><a href={source.url} rel="noreferrer">{source.title || source.url}</a></b><span>{source.publisher || ''}{source.articleSlug ? ` · from ${source.articleSlug}` : ''}</span></span>
        </li>)}</ul>
      </>}
      {citations.data.uncitedSentences.length === 0 && citations.data.suggestedSources.length === 0 && <p className="article-deck">No citation gaps detected.</p>}
      <p className="article-deck">{citations.data.disclaimer}</p>
    </div>}
    {tab === 'proposals' && <div>
      {!currentUser.data && !currentUser.isLoading && <SignInPrompt onSignIn={signIn} />}
      {currentUser.data && <>
        <p className="article-deck">Generate a reviewable AI proposal against the current published revision. When a model provider is configured the output is model-generated; otherwise a deterministic baseline is stored. Proposals are pinned to the exact revision and never modify the article — suggested claims are never auto-verified.</p>
        <div className="ai-assist-actions" role="group" aria-label="AI proposal actions">
          {ARTICLE_PROPOSAL_KINDS.map(({ kind, label, needsInput }) => (
            <span key={kind} className="ai-assist-action">
              {needsInput && (
                <input
                  type="text"
                  value={proposalInput}
                  onChange={(event) => setProposalInput(event.target.value)}
                  placeholder={needsInput === 'language' ? 'Language (e.g. es)' : 'Question about this article'}
                  aria-label={needsInput === 'language' ? 'Target language' : 'Question'}
                  className="ai-assist-language"
                  maxLength={needsInput === 'language' ? 20 : 500}
                />
              )}
              <button
                type="button"
                className="button button-outline"
                disabled={proposalBusy !== '' || (!!needsInput && !proposalInput.trim())}
                onClick={() => void runProposal(kind, needsInput)}
              >
                {proposalBusy === kind ? 'Working…' : label}
              </button>
            </span>
          ))}
        </div>
        <Notice error={proposalError} notice={proposalNotice} />
        {proposals.isLoading && <p className="page-loading" role="status">Loading proposals…</p>}
        {proposals.data && proposals.data.items.length === 0 && <p className="article-deck">No AI proposals yet — generate one above.</p>}
        {proposals.data && proposals.data.items.length > 0 && <ul className="ai-assist-proposals">
          {proposals.data.items.slice(0, 20).map((proposal) => (
            <li key={proposal.id} className="ai-assist-proposal">
              <button
                type="button"
                className="ai-assist-proposal-toggle"
                aria-expanded={openProposalId === proposal.id}
                onClick={() => setOpenProposalId(openProposalId === proposal.id ? null : proposal.id)}
              >
                <strong>{proposal.proposalType}</strong>
                <span className={`ai-assist-status ai-assist-status-${proposal.status}`}>{proposal.status}</span>
                <span className="ai-assist-summary">
                  {proposal.model ? `model ${proposal.model}` : 'heuristic'} · {dateLabel(proposal.createdAt)}
                </span>
              </button>
              {openProposalId === proposal.id && <div className="ai-assist-proposal-detail">
                {proposalOutputView(proposal)}
                {proposal.decisionReason && <p>Reason: {proposal.decisionReason}</p>}
                {proposal.status === 'proposed' && <div className="ai-assist-decisions">
                  <button type="button" className="button button-dark" disabled={proposalBusy !== ''} onClick={() => void decideProposal(proposal, 'accept')}>{proposalBusy === proposal.id ? 'Working…' : 'Accept'}</button>
                  <button type="button" className="button button-outline" disabled={proposalBusy !== ''} onClick={() => void decideProposal(proposal, 'reject')}>Reject</button>
                  <button type="button" className="button button-outline" disabled={proposalBusy !== ''} onClick={() => void decideProposal(proposal, 'withdraw')}>Withdraw</button>
                </div>}
              </div>}
            </li>
          ))}
        </ul>}
        {proposals.error && <p className="api-mode-notice" role="alert">{proposals.error.message}</p>}
      </>}
    </div>}
  </section>
}
