// Metadata lookups for scholarly reference identifiers (DOI, ISBN).
//
// Runs inside the reference-checker worker (and on-demand re-checks). Each
// lookup is best-effort: failures return nulls rather than failing the
// reachability check that produced the identifier.

const TIMEOUT_MS = 8_000
const MAX_BODY_BYTES = 256 * 1024

async function fetchJson(url, { fetchImpl = fetch } = {}) {
  const response = await fetchImpl(url, {
    headers: { accept: 'application/json', 'user-agent': 'DecipediaReferenceChecker/1.0' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    redirect: 'follow',
  })
  if (!response.ok) return null
  const text = await response.text()
  if (text.length > MAX_BODY_BYTES) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function firstString(value) {
  if (Array.isArray(value)) return typeof value[0] === 'string' ? value[0] : null
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

// Crossref works API: returns { title, publisher, publishedDate }.
async function lookupDoi(doi, { fetchImpl } = {}) {
  const data = await fetchJson(`https://api.crossref.org/works/${encodeURIComponent(doi)}`, { fetchImpl })
  const message = data?.message
  if (!message || typeof message !== 'object') return null
  const publishedParts = message.published?.['date-parts']?.[0]
    || message['published-print']?.['date-parts']?.[0]
    || message['published-online']?.['date-parts']?.[0]
  const publishedDate = Array.isArray(publishedParts) && publishedParts.length
    ? publishedParts.filter((part) => Number.isInteger(part)).join('-')
    : null
  return {
    title: firstString(message.title),
    publisher: firstString(message['container-title']) || firstString(message.publisher),
    publishedDate: publishedDate || null,
  }
}

// Open Library ISBN API: returns { title, publisher, publishedDate }.
async function lookupIsbn(isbn, { fetchImpl } = {}) {
  const data = await fetchJson(`https://openlibrary.org/isbn/${encodeURIComponent(isbn)}.json`, { fetchImpl })
  if (!data || typeof data !== 'object') return null
  return {
    title: firstString(data.title),
    publisher: firstString(data.publishers),
    publishedDate: firstString(data.publish_date),
  }
}

// Best-effort metadata for an extracted identifier. Returns an object with
// title/publisher/publishedDate keys (any may be null), or null when the
// lookup itself failed.
export async function fetchReferenceMetadata(identifier, { fetchImpl } = {}) {
  if (!identifier?.type || !identifier?.value) return null
  try {
    const result = identifier.type === 'doi'
      ? await lookupDoi(identifier.value, { fetchImpl })
      : identifier.type === 'isbn'
        ? await lookupIsbn(identifier.value, { fetchImpl })
        : null
    if (!result) return null
    return {
      title: result.title ? String(result.title).slice(0, 300) : null,
      publisher: result.publisher ? String(result.publisher).slice(0, 200) : null,
      publishedDate: result.publishedDate ? String(result.publishedDate).slice(0, 40) : null,
    }
  } catch {
    return null
  }
}
