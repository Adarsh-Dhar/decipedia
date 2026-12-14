'use client'

import type { ApiAttributionCertificate } from '@/lib/api-schemas'
import { buildCertificatePdf } from './certificate-pdf'

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}

function certificateLines(certificate: ApiAttributionCertificate) {
  const lines = [
    { text: 'Decipedia Attribution Certificate', size: 16, gapBefore: 10 },
    { text: `Certificate ID: ${certificate.certificateId}`, size: 8 },
    { text: '', gapBefore: 8 },
    { text: `Article: ${certificate.article.title} (${certificate.article.slug})`, size: 11 },
    { text: `Revision ${certificate.revision.number} · content hash ${certificate.revision.contentHash}`, size: 9 },
    { text: certificate.revision.transactionHash ? `Transaction: ${certificate.revision.transactionHash}` : 'Transaction: none', size: 9 },
    { text: '', gapBefore: 8 },
    { text: 'Attributions', size: 12, gapBefore: 6 },
    ...certificate.attributions.map((entry) => ({
      text: `• ${entry.role}: @${entry.username}${entry.evidence === 'offchain' ? ' (off-chain editorial evidence)' : ''}`,
      size: 10,
    })),
    { text: '', gapBefore: 8 },
    { text: `Chain: ${certificate.provenance.chainId || 'unknown'} · realm: ${certificate.provenance.realmPath || 'unknown'}`, size: 9 },
    { text: certificate.provenance.reviewHash ? `Review commitment: ${certificate.provenance.reviewHash}` : 'Review commitment: none', size: 8 },
    { text: '', gapBefore: 8 },
    { text: `Issued: ${certificate.issuedAt}`, size: 9 },
    { text: `Signature: ${certificate.signature.algorithm} key ${certificate.signature.keyId}`, size: 8 },
    { text: 'Verify at /.well-known/decipedia-attribution-keys.json', size: 8 },
  ]
  return lines
}

export function CertificateDownload({ certificate }: { certificate: ApiAttributionCertificate }) {
  const base = `decipedia-certificate-${certificate.article.slug}-r${certificate.revision.number}`

  const downloadJson = () => {
    download(new Blob([JSON.stringify(certificate, null, 2)], { type: 'application/json' }), `${base}.json`)
  }

  const downloadPdf = () => {
    download(buildCertificatePdf({ title: 'Decipedia Attribution Certificate', lines: certificateLines(certificate) }), `${base}.pdf`)
  }

  return <div className="certificate-download">
    <button className="button button-outline" type="button" onClick={downloadJson}>Download JSON</button>
    <button className="button button-outline" type="button" onClick={downloadPdf}>Download PDF</button>
  </div>
}
