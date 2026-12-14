import { normalizeWalletAddress } from './contributor-repository.mjs'

// The owner of an article is the wallet that created it. This must NOT track
// the most recent publisher: once an editor merges a reviewed revision, the
// latest confirmed intent belongs to the editor, and treating that as the
// owner would lock the real owner out of their own article.
//
// Preference order:
//   1. the confirmed 'article-create' publication intent (the actual signer);
//   2. the wallet of the contributor who authored revision 1 (articles that
//      predate publication intents, e.g. imported editorial content).
export async function getArticlePublisherWallet(db, slug, articleId) {
  const created = await db.query(
    `select expected_wallet_address as "walletAddress"
       from content.publication_intents
      where slug = $1 and kind = 'article-create' and status = 'confirmed'
      order by created_at asc
      limit 1`,
    [slug],
  )
  const fromIntent = normalizeWalletAddress(created.rows[0]?.walletAddress)
  if (fromIntent) return fromIntent

  const first = await db.query(
    `select coalesce(c.owner_address, c.wallet_address) as "walletAddress"
       from content.article_revisions rv
       join content.contributors c on c.id = rv.author_id
      where rv.article_id = $1::uuid
      order by rv.revision_number asc
      limit 1`,
    [articleId],
  )
  return normalizeWalletAddress(first.rows[0]?.walletAddress)
}
