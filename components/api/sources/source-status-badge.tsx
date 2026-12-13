'use client'

import type { ApiSourceCheck } from '@/lib/api-schemas'

const STATUS_LABELS: Record<ApiSourceCheck['status'], string> = {
  pending: 'Not checked yet',
  reachable: 'Reachable',
  redirected: 'Redirected',
  broken: 'Broken',
  blocked: 'Blocked',
}

export function SourceStatusBadge({ status }: { status: ApiSourceCheck['status'] }) {
  return <span className={`source-badge source-badge-${status}`}>{STATUS_LABELS[status]}</span>
}
