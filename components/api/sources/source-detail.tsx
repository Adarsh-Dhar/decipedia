'use client'

import type { ApiSourceCheck } from '@/lib/api-schemas'
import { SourceStatusBadge } from './source-status-badge'

export function SourceDetail({ source }: { source: ApiSourceCheck }) {
  return <div className="source-detail">
    <div className="source-detail-head">
      <a href={source.url} target="_blank" rel="noreferrer noopener">{source.url}</a>
      <SourceStatusBadge status={source.status} />
    </div>
    <dl className="source-meta">
      {(source.identifierType || source.title || source.publisher) && <div><dt>Source</dt><dd>
        {source.identifierType === 'doi' && source.identifier ? `DOI ${source.identifier}` : ''}
        {source.identifierType === 'isbn' && source.identifier ? `ISBN ${source.identifier}` : ''}
        {source.title ? ` ${source.title}` : ''}
        {source.publisher ? ` (${source.publisher}${source.publishedDate ? `, ${source.publishedDate}` : ''})` : ''}
      </dd></div>}
      {source.httpStatus !== null && <div><dt>HTTP status</dt><dd>{source.httpStatus}</dd></div>}
      {source.finalUrl && <div><dt>Redirects to</dt><dd><a href={source.finalUrl} target="_blank" rel="noreferrer noopener">{source.finalUrl}</a></dd></div>}
      {source.checkedAt && <div><dt>Checked</dt><dd>{new Date(source.checkedAt).toLocaleString()}</dd></div>}
      {source.errorCode && <div><dt>Error</dt><dd><code>{source.errorCode}</code></dd></div>}
      {source.contentChanged && <div><dt>Content</dt><dd>Changed since previous check</dd></div>}
    </dl>
  </div>
}
