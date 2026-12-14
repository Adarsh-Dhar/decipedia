'use client'

import { useState } from 'react'
import useSWR from 'swr'
import type { ApiAttributionCertificate, ApiCertificateVerifyResult } from '@/lib/api-schemas'
import { certificateResponseSchema, certificateVerifyResponseSchema } from '@/lib/api-schemas'
import { fetchJson } from '../reviews/review-inbox'
import { CertificateDownload } from './certificate-download'

const ROLE_LABEL: Record<string, string> = {
  author: 'Revision author',
  'original-author': 'Original author',
  'revision-contributor': 'Revision contributor',
  merger: 'Merger',
  reviewer: 'Reviewer',
}

export function AttributionCertificate({ slug, revisionId }: { slug: string; revisionId: string }) {
  const [open, setOpen] = useState(false)
  const certificate = useSWR<ApiAttributionCertificate>(
    open ? ['attribution-certificate', slug, revisionId] : null,
    async () => {
      const body = await fetchJson<{ certificate: ApiAttributionCertificate }>(
        `/api/content/articles/${encodeURIComponent(slug)}/revisions/${encodeURIComponent(revisionId)}/certificate`)
      return certificateResponseSchema.parse(body).certificate
    },
  )

  if (!open) {
    return <button className="button button-quiet" type="button" onClick={() => setOpen(true)}>Attribution certificate</button>
  }
  if (certificate.isLoading) return <p className="page-loading" role="status">Issuing certificate…</p>
  if (certificate.error) return <p className="api-mode-notice" role="alert">{(certificate.error as Error).message}</p>
  if (!certificate.data) return null

  const cert = certificate.data
  return <section className="attribution-certificate api-mode-notice">
    <span className="eyebrow">ATTRIBUTION CERTIFICATE</span>
    <p><code>{cert.certificateId}</code></p>
    <ul className="proposal-review-list">
      {cert.attributions.map((entry) => <li key={`${entry.role}:${entry.username}`}>
        <strong>{ROLE_LABEL[entry.role] || entry.role}:</strong> @{entry.username}
        {entry.evidence === 'offchain' && <em> — off-chain editorial evidence anchored by the review commitment</em>}
      </li>)}
    </ul>
    <p className="proposal-meta">
      Chain {cert.provenance.chainId || 'unknown'} · realm {cert.provenance.realmPath || 'unknown'}
      {cert.provenance.reviewHash ? <> · review commitment <code>{cert.provenance.reviewHash.slice(0, 12)}…</code></> : null}
      {' '}· issued {cert.issuedAt}
    </p>
    <CertificateDownload certificate={cert} />
    <CertificateVerification initial={cert} />
  </section>
}

export function CertificateVerification({ initial }: { initial?: ApiAttributionCertificate }) {
  const [text, setText] = useState(initial ? JSON.stringify(initial, null, 2) : '')
  const [result, setResult] = useState<ApiCertificateVerifyResult | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  const verify = async () => {
    if (pending) return
    setPending(true)
    setError('')
    setResult(null)
    try {
      const parsed = JSON.parse(text) as { certificate?: unknown }
      const certificate = parsed.certificate ?? parsed
      const body = await fetch('/api/content/certificates/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ certificate }),
      })
      const payload = await body.json().catch(() => null)
      if (!body.ok) throw new Error(payload?.error?.message || `Verification failed (${body.status}).`)
      setResult(certificateVerifyResponseSchema.parse(payload))
    } catch (verifyError) {
      setError(verifyError instanceof Error ? verifyError.message : 'The certificate could not be verified.')
    } finally {
      setPending(false)
    }
  }

  return <div className="certificate-verification">
    <label className="review-summary-field"><span>Verify a certificate (paste JSON)</span>
      <textarea value={text} onChange={(event) => setText(event.target.value)} rows={6} placeholder='{"schema":"decipedia-attribution-v1",…}' />
    </label>
    {error && <p className="api-mode-notice" role="alert">{error}</p>}
    {result && <div className="api-mode-notice" role="status">
      <p><strong>{result.valid ? 'Certificate verified.' : 'Certificate verification failed.'}</strong></p>
      <ul>
        {Object.entries(result.checks).map(([name, value]) => <li key={name}>{name}: {value === null ? 'n/a' : value ? 'pass' : 'FAIL'}</li>)}
      </ul>
    </div>}
    <button className="button button-outline" type="button" disabled={pending || !text.trim()} onClick={() => void verify()}>{pending ? 'Verifying…' : 'Verify certificate'}</button>
  </div>
}
