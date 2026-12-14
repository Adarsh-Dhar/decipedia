const ENDPOINTS = [
  { method: 'GET', path: '/v1/public/articles', scope: 'read:articles', description: 'List published articles (q, topic, tag, author, sort, cursor, limit).' },
  { method: 'GET', path: '/v1/public/articles/:slug', scope: 'read:articles', description: 'Article detail including fork origin metadata.' },
  { method: 'GET', path: '/v1/public/articles/:slug/export?format=json|md|html|pdf', scope: 'export:content', description: 'Download an article export with revision, hash and transaction provenance.' },
  { method: 'GET', path: '/v1/public/articles/:slug/provenance', scope: 'read:provenance', description: 'Revision history, content-hash chain and verification records.' },
  { method: 'GET', path: '/v1/public/topics', scope: 'read:topics', description: 'List topics.' },
  { method: 'GET', path: '/v1/public/topics/:slug', scope: 'read:topics', description: 'Topic detail.' },
  { method: 'GET', path: '/v1/public/search?q=…&mode=lexical|semantic', scope: 'read:search', description: 'Search articles, topics and contributors.' },
  { method: 'GET', path: '/v1/public/knowledge-graph?article=…&depth=…', scope: 'read:articles', description: 'Article relationship graph.' },
] as const

const SCOPES = [
  ['read:articles', 'List and read articles'],
  ['read:topics', 'List and read topics'],
  ['read:search', 'Run searches'],
  ['read:provenance', 'Read provenance bundles'],
  ['export:content', 'Download article exports'],
] as const

export function ApiDocumentation() {
  return <section className="api-documentation">
    <h2>Developer API</h2>
    <p>Authenticate every request with your API key:</p>
    <pre className="api-mode-notice"><code>{`curl -H "Authorization: Bearer dcp_live_YOUR_KEY" \\
  https://YOUR_API_HOST/v1/public/articles?limit=5`}</code></pre>
    <p>Responses include <code>X-RateLimit-Limit</code>, <code>X-RateLimit-Remaining</code> and <code>X-RateLimit-Reset</code> headers. Exceeding your per-key limit returns <code>429</code> with a <code>Retry-After</code> header.</p>
    <h3>Endpoints</h3>
    <table className="api-docs-table">
      <thead><tr><th>Method</th><th>Path</th><th>Scope</th><th>Description</th></tr></thead>
      <tbody>
        {ENDPOINTS.map((endpoint) => <tr key={endpoint.path}>
          <td><code>{endpoint.method}</code></td>
          <td><code>{endpoint.path}</code></td>
          <td><code>{endpoint.scope}</code></td>
          <td>{endpoint.description}</td>
        </tr>)}
      </tbody>
    </table>
    <h3>Scopes</h3>
    <ul>{SCOPES.map(([scope, label]) => <li key={scope}><code>{scope}</code> — {label}</li>)}</ul>
    <h3>Attribution certificates</h3>
    <p>Verified revisions can be certified at <code>GET /v1/articles/:slug/revisions/:revisionId/certificate</code>. Certificates are Ed25519-signed; the public verification key is published at <code>/.well-known/decipedia-attribution-keys.json</code> and signatures can be checked via <code>POST /v1/certificates/verify</code>.</p>
  </section>
}
