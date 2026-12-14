import { getArticleBySlug } from '../repositories/article-repository.mjs'
import { getForkOrigin } from '../repositories/article-repository.mjs'
import { notFound, badRequest } from '../http.mjs'
import { iso } from '../http.mjs'
import { buildPdf } from '../pdf.mjs'

// Article exports for the developer API and authenticated users. Every format
// carries the same provenance block: revision number, content hash,
// transaction hash and verification status, plus the export timestamp.

const FORMATS = new Set(['json', 'md', 'html', 'pdf'])

export function exportFormat(value) {
  const format = String(value || 'json').toLowerCase()
  if (!FORMATS.has(format)) throw badRequest('format must be one of: json, md, html, pdf.')
  return format
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

function articleExportData(row, fork) {
  return {
    slug: row.slug,
    title: row.title,
    summary: row.summary || '',
    topic: row.topic || '',
    topicSlug: row.topicSlug || null,
    tags: row.tags || [],
    author: row.authorUsername
      ? { username: row.authorUsername, name: row.authorName || row.authorUsername, walletAddress: row.authorWalletAddress || null }
      : null,
    revisionNumber: row.revisionNumber ?? null,
    revisionId: row.revisionId || null,
    contentHash: row.contentHash || null,
    previousContentHash: row.previousContentHash || null,
    transactionHash: row.transactionHash || null,
    verificationStatus: row.verificationStatus || null,
    content: row.content || '',
    references: row.referenceUrls || [],
    fork: fork ? {
      sourceSlug: fork.sourceSlug,
      sourceRevisionId: fork.sourceRevisionId,
      sourceContentHash: fork.sourceContentHash,
    } : null,
    updatedAt: row.updatedAt ? iso(row.updatedAt) : null,
  }
}

function markdownLines(data) {
  const lines = [`# ${data.title}`, '']
  lines.push(`**Summary:** ${data.summary}`, '')
  lines.push(`- Slug: ${data.slug}`)
  lines.push(`- Topic: ${data.topic}`)
  if (data.author) lines.push(`- Author: @${data.author.username}${data.author.walletAddress ? ` (${data.author.walletAddress})` : ''}`)
  lines.push(`- Revision: ${data.revisionNumber ?? 'unknown'}`)
  lines.push(`- Content hash: ${data.contentHash || 'unavailable'}`)
  if (data.transactionHash) lines.push(`- Transaction: ${data.transactionHash}`)
  lines.push(`- Verification: ${data.verificationStatus || 'unverified'}`)
  if (data.fork) lines.push(`- Forked from: ${data.fork.sourceSlug} (revision content hash ${data.fork.sourceContentHash})`)
  if (data.tags.length) lines.push(`- Tags: ${data.tags.join(', ')}`)
  lines.push('', '---', '', data.content, '')
  if (data.references.length) {
    lines.push('## References', '')
    data.references.forEach((reference, index) => lines.push(`${index + 1}. ${reference}`))
    lines.push('')
  }
  return lines
}

function pdfLines(data) {
  const lines = [
    { text: data.title, size: 16, gapBefore: 10 },
    { text: data.summary, size: 10 },
    { text: '', gapBefore: 8 },
    { text: `Slug: ${data.slug} · Revision ${data.revisionNumber ?? '?'}`, size: 9 },
    { text: `Author: ${data.author ? `@${data.author.username}` : 'unknown'}`, size: 9 },
    { text: `Verification: ${data.verificationStatus || 'unverified'}`, size: 9 },
    { text: `Content hash: ${data.contentHash || 'unavailable'}`, size: 8 },
    ...(data.transactionHash ? [{ text: `Transaction: ${data.transactionHash}`, size: 8 }] : []),
    ...(data.fork ? [{ text: `Forked from: ${data.fork.sourceSlug}`, size: 8 }] : []),
    { text: '', gapBefore: 8 },
    { text: '---', size: 9 },
    ...data.content.split('\n').map((text) => ({ text: text.slice(0, 110) || ' ', size: 9 })),
  ]
  if (data.references.length) {
    lines.push({ text: '', gapBefore: 8 }, { text: 'References', size: 11 })
    data.references.forEach((reference, index) => lines.push({ text: `${index + 1}. ${reference}`, size: 9 }))
  }
  return lines
}

export function createExportService(db) {
  return {
    // Returns { format, contentType, body } — callers stream `body` raw.
    async exportArticle(slug, format) {
      const fmt = exportFormat(format)
      const row = await getArticleBySlug(db, slug)
      if (!row) throw notFound('The requested article does not exist.')
      const fork = await getForkOrigin(db, row.id)
      const data = articleExportData(row, fork)
      const exportedAt = new Date().toISOString()
      const filename = `${data.slug}-r${data.revisionNumber ?? 'latest'}`

      if (fmt === 'json') {
        return {
          format: fmt,
          contentType: 'application/json; charset=utf-8',
          filename: `${filename}.json`,
          body: JSON.stringify({ format: 'json', exportedAt, article: data }, null, 2),
        }
      }
      if (fmt === 'md') {
        return {
          format: fmt,
          contentType: 'text/markdown; charset=utf-8',
          filename: `${filename}.md`,
          body: markdownLines(data).join('\n'),
        }
      }
      if (fmt === 'html') {
        const references = data.references.length
          ? `<section><h2>References</h2><ol>${data.references.map((reference) => `<li>${escapeHtml(reference)}</li>`).join('')}</ol></section>`
          : ''
        const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(data.title)}</title>
<style>body{font-family:Georgia,serif;max-width:44rem;margin:2rem auto;padding:0 1rem;color:#1a1a1a}h1{font-size:1.8rem}code{font-size:.85em}.meta{color:#555;font-size:.9rem}pre{white-space:pre-wrap}</style>
</head><body>
<h1>${escapeHtml(data.title)}</h1>
<p class="meta">${escapeHtml(data.summary)}</p>
<p class="meta">Slug ${escapeHtml(data.slug)} · Revision ${data.revisionNumber ?? 'unknown'} ·
Author ${data.author ? `@${escapeHtml(data.author.username)}` : 'unknown'} ·
Verification ${escapeHtml(data.verificationStatus || 'unverified')} ·
Content hash <code>${escapeHtml(data.contentHash || 'unavailable')}</code>${data.transactionHash ? ` · Tx <code>${escapeHtml(data.transactionHash)}</code>` : ''}</p>
<pre>${escapeHtml(data.content)}</pre>
${references}
<p class="meta">Exported ${escapeHtml(exportedAt)} · Decipedia</p>
</body></html>`
        return { format: fmt, contentType: 'text/html; charset=utf-8', filename: `${filename}.html`, body: html }
      }
      return {
        format: fmt,
        contentType: 'application/pdf',
        filename: `${filename}.pdf`,
        body: buildPdf({ title: `Decipedia — ${data.title}`, lines: pdfLines(data) }),
      }
    },
  }
}
