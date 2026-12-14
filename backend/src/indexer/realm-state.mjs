// Helpers for reading the realm's Render() JSON. Kept in one place so the
// transaction verifier and the proposal service interpret realm state the
// same way.

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null
}

export function parseRealmState(rendered) {
  if (rendered == null) return null
  if (typeof rendered === 'string') {
    try { return asObject(JSON.parse(rendered)) } catch { return null }
  }
  return asObject(rendered)
}

export function findArticleState(state, slug) {
  const parsed = parseRealmState(state)
  if (!parsed || !Array.isArray(parsed.articles)) return null
  return parsed.articles.find((item) => item?.slug === slug) || null
}

export function articleEditors(article) {
  if (!article || !Array.isArray(article.editors)) return []
  return article.editors.map((editor) => String(editor).trim().toLowerCase()).filter(Boolean)
}
