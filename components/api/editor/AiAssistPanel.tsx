'use client'

import { useCallback, useEffect, useState } from 'react'

// AI assist panel: requests stored, reviewable proposals for the current
// draft. Generated output is never applied automatically — the contributor
// reviews each proposal and decides whether to use it.

type AiProposal = {
  id: string
  proposalType: string
  status: string
  provider?: string | null
  model?: string | null
  output?: Record<string, unknown>
  decisionReason?: string | null
  createdAt?: string | null
  reviewedAt?: string | null
}

const KINDS: { kind: string; label: string; needsLanguage?: boolean }[] = [
  { kind: 'summary', label: 'Summary' },
  { kind: 'structure', label: 'Outline' },
  { kind: 'improve', label: 'Improve clarity' },
  { kind: 'citations', label: 'Citation ideas' },
  { kind: 'claims', label: 'Detect claims' },
  { kind: 'quality', label: 'Quality check' },
  { kind: 'translate', label: 'Translate', needsLanguage: true },
]

async function aiFetch(path: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(`/api/content${path}`, {
    ...init,
    headers: { Accept: 'application/json', ...(init?.body ? { 'Content-Type': 'application/json' } : {}), ...(init?.headers || {}) },
    cache: 'no-store',
  })
  const body = await response.json().catch(() => null)
  if (!response.ok) throw new Error(body?.error?.message || `Request failed (${response.status}).`)
  return body
}

function outputSummary(output: Record<string, unknown> | undefined): string {
  if (!output) return ''
  if (typeof output.summary === 'string' && output.summary) return output.summary.slice(0, 240)
  if (typeof output.translation === 'string' && output.translation) return output.translation.slice(0, 240)
  if (typeof output.revisedContent === 'string' && output.revisedContent) return output.revisedContent.slice(0, 240)
  if (Array.isArray(output.suggestions) && output.suggestions.length) {
    const first = output.suggestions[0]
    return typeof first === 'string' ? first : JSON.stringify(first).slice(0, 200)
  }
  if (Array.isArray(output.items) && output.items.length) return `${output.items.length} item(s) found.`
  if (Array.isArray(output.uncitedSentences) && output.uncitedSentences.length) return `${output.uncitedSentences.length} sentence(s) may need sources.`
  if (Array.isArray(output.claims) && output.claims.length) return `${output.claims.length} claim(s) detected.`
  if (Array.isArray(output.outline) && output.outline.length) return `${output.outline.length} section(s) proposed.`
  return 'Proposal recorded — open it for full output.'
}

// Proposal kinds whose output can replace the draft's content when the
// contributor explicitly applies it — mirrors the backend allowlist.
const APPLICABLE_FIELDS = ['revisedContent', 'translation'] as const

function applicableContent(output: Record<string, unknown> | undefined): string | null {
  for (const field of APPLICABLE_FIELDS) {
    const value = output?.[field]
    if (typeof value === 'string' && value.trim()) return value
  }
  return null
}

export function AiAssistPanel({ draftId, getContent, onApplied }: {
  draftId: string
  getContent: () => string
  onApplied?: (content: string) => void
}) {
  const [proposals, setProposals] = useState<AiProposal[]>([])
  const [busy, setBusy] = useState('')
  const [notice, setNotice] = useState('')
  const [language, setLanguage] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      const body = await aiFetch('/me/ai-proposals') as { items?: AiProposal[] }
      setProposals(body.items || [])
    } catch {
      setProposals([])
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => void refresh(), 0)
    return () => window.clearTimeout(timer)
  }, [refresh])

  const run = async (kind: string) => {
    setBusy(kind)
    setNotice('')
    try {
      const body = await aiFetch(`/me/drafts/${encodeURIComponent(draftId)}/ai/${encodeURIComponent(kind)}`, {
        method: 'POST',
        body: JSON.stringify({
          text: getContent(),
          ...(kind === 'translate' ? { targetLanguage: language.trim() } : {}),
        }),
      }) as { proposal?: AiProposal }
      setNotice(body.proposal ? `Proposal created (${body.proposal.status}). Review it below before using it.` : 'Proposal created.')
      await refresh()
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'The AI assist could not be completed.')
    } finally {
      setBusy('')
    }
  }

  const decide = async (proposal: AiProposal, decision: 'accept' | 'reject' | 'withdraw' | 'apply', reason?: string) => {
    setBusy(proposal.id)
    setNotice('')
    try {
      const body = await aiFetch(`/me/ai-proposals/${encodeURIComponent(proposal.id)}/decision`, {
        method: 'POST',
        body: JSON.stringify({ decision, reason }),
      }) as { content?: string }
      if (decision === 'apply' && typeof body.content === 'string' && onApplied) {
        onApplied(body.content)
        setNotice('Applied to the draft. Review the changes and save the draft when ready.')
      }
      await refresh()
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'The decision could not be recorded.')
    } finally {
      setBusy('')
    }
  }

  return (
    <section className="ai-assist-panel" aria-labelledby="ai-assist-heading">
      <h2 id="ai-assist-heading">AI assist</h2>
      <p className="ai-assist-note">
        AI suggestions are stored as proposals for your review — they never modify the draft or publish automatically.
        Save your draft before running an assist.
      </p>
      <div className="ai-assist-actions" role="group" aria-label="AI assist actions">
        {KINDS.map(({ kind, label, needsLanguage }) => (
          <span key={kind} className="ai-assist-action">
            {needsLanguage && (
              <input
                type="text"
                value={language}
                onChange={(event) => setLanguage(event.target.value)}
                placeholder="Language (e.g. es)"
                aria-label="Target language"
                className="ai-assist-language"
              />
            )}
            <button
              type="button"
              className="button button-outline"
              disabled={busy !== '' || (needsLanguage && !language.trim())}
              onClick={() => void run(kind)}
            >
              {busy === kind ? 'Working…' : label}
            </button>
          </span>
        ))}
      </div>
      {notice && <p role="status" className="ai-assist-notice">{notice}</p>}
      {proposals.length > 0 && (
        <ul className="ai-assist-proposals">
          {proposals.slice(0, 20).map((proposal) => (
            <li key={proposal.id} className="ai-assist-proposal">
              <button
                type="button"
                className="ai-assist-proposal-toggle"
                aria-expanded={openId === proposal.id}
                onClick={() => setOpenId(openId === proposal.id ? null : proposal.id)}
              >
                <strong>{proposal.proposalType}</strong>
                <span className={`ai-assist-status ai-assist-status-${proposal.status}`}>{proposal.status}</span>
                <span className="ai-assist-summary">{outputSummary(proposal.output)}</span>
              </button>
              {openId === proposal.id && (
                <div className="ai-assist-proposal-detail">
                  {(() => {
                    const applied = applicableContent(proposal.output)
                    return applied ? (
                      <div className="ai-assist-preview" aria-label="Generated content preview">
                        <h3>Generated content preview</h3>
                        <pre className="ai-assist-preview-text">{applied.slice(0, 8000)}</pre>
                        {applied.length > 8000 && <p>Preview truncated — the full content is applied to the draft.</p>}
                      </div>
                    ) : null
                  })()}
                  <details>
                    <summary>Full structured output</summary>
                    <pre>{JSON.stringify(proposal.output || {}, null, 2).slice(0, 8000)}</pre>
                  </details>
                  {proposal.decisionReason && <p>Reason: {proposal.decisionReason}</p>}
                  {proposal.status === 'proposed' && (
                    <div className="ai-assist-decisions">
                      {applicableContent(proposal.output) && (
                        <button
                          type="button"
                          className="button button-dark"
                          disabled={busy !== ''}
                          onClick={() => {
                            if (window.confirm('Replace the current draft content with this generated content?')) {
                              void decide(proposal, 'apply')
                            }
                          }}
                        >
                          {busy === proposal.id ? 'Applying…' : 'Apply to draft'}
                        </button>
                      )}
                      <button type="button" className="button button-outline" disabled={busy !== ''} onClick={() => void decide(proposal, 'accept')}>Accept</button>
                      <button type="button" className="button button-outline" disabled={busy !== ''} onClick={() => {
                        const reason = window.prompt('Reason for rejecting this proposal (required):')
                        if (reason) void decide(proposal, 'reject', reason)
                      }}>Reject</button>
                      <button type="button" className="button button-outline" disabled={busy !== ''} onClick={() => void decide(proposal, 'withdraw')}>Withdraw</button>
                    </div>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
