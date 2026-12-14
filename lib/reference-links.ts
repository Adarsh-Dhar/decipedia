// Maps a stored article reference to a safe absolute href for rendering.
// References may be http(s) URLs or scholarly identifiers (DOI/ISBN) in the
// forms the backend accepts; identifiers resolve through their public
// resolver so every reference is clickable. Returns null for anything else
// so callers can render plain text instead of a broken link.
export function referenceHref(reference: string): string | null {
  const text = String(reference || '').trim()
  if (!text) return null
  if (/^https?:\/\//i.test(text)) {
    try {
      const url = new URL(text)
      return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
    } catch {
      return null
    }
  }
  const doi = text.match(/^(?:doi:\s*)?(10\.\d{4,9}\/\S+)$/i)
    || text.match(/^(?:dx\.)?doi\.org\/(10\.\d{4,9}\/\S+)$/i)
  if (doi) {
    const value = decodeURIComponent(doi[1]).replace(/[.,;)\]]+$/, '')
    return `https://doi.org/${value}`
  }
  const isbn = text.match(/^isbn:\s*(\S+)$/i)
    || text.match(/^(?:www\.)?isbn\.org\/(?:isbn\/)?(\S+)$/i)
  if (isbn) {
    const cleaned = isbn[1].replace(/[^0-9Xx]/g, '').toUpperCase()
    if (cleaned.length === 10 || cleaned.length === 13) return `https://openlibrary.org/isbn/${cleaned}`
  }
  return null
}
