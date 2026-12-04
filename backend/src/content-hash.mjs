import { createHash } from 'node:crypto'

// Canonical content hash — versioned rule v1.
//
// The canonical representation is a JSON object with a fixed key order:
//   { title, summary, topic, tags, content, references }
//
// Normalization rules (v1):
//   - Strings are NFC-normalized and trimmed; internal whitespace is preserved.
//   - Line endings are normalized to LF (\n) before hashing.
//   - Tags and references are sorted lexicographically (UTF-16 code unit order)
//     and deduplicated, so ordering does not change the hash.
//   - The object is serialized with JSON.stringify (no extra whitespace).
//   - The digest is SHA-256 over the UTF-8 bytes, lowercase hex.
//
// IMPORTANT: This hash identifies content; it does NOT prove on-chain
// verification. A matching Gno realm must implement this exact canonicalization
// before publication hashes can be cross-checked.
export const CONTENT_HASH_VERSION = 'decipedia-content-hash/v1'

function normalizeText(value) {
  return String(value ?? '')
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .trim()
}

function normalizeList(value) {
  if (!Array.isArray(value)) return []
  return [...new Set(value.map((item) => normalizeText(item)).filter(Boolean))].sort()
}

export function canonicalizeArticleContent({ title, summary, topic, tags, content, references }) {
  return {
    title: normalizeText(title),
    summary: normalizeText(summary),
    topic: normalizeText(topic),
    tags: normalizeList(tags),
    content: normalizeText(content),
    references: normalizeList(references),
  }
}

export function hashArticleContent(input) {
  const canonical = canonicalizeArticleContent(input)
  const serialized = JSON.stringify(canonical)
  return createHash('sha256').update(serialized, 'utf8').digest('hex')
}
