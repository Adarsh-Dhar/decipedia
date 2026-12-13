import { Clock3, ShieldCheck, XCircle } from 'lucide-react'

// On-chain verification state for indexed content. 'verified' means the
// chain indexer independently confirmed the publication transaction and
// realm state; 'unverified' covers imported/editorial content.
export function VerificationBadge({ status }: { status?: string | null }) {
  if (!status) return null
  if (status === 'verified') return <span className="verification-badge is-verified"><ShieldCheck size={12} aria-hidden="true" />Verified on-chain</span>
  if (status === 'failed') return <span className="verification-badge is-failed"><XCircle size={12} aria-hidden="true" />Verification failed</span>
  if (status === 'pending') return <span className="verification-badge is-pending"><Clock3 size={12} aria-hidden="true" />Verification pending</span>
  return <span className="verification-badge"><Clock3 size={12} aria-hidden="true" />{status === 'unverified' ? 'Unverified' : status}</span>
}
