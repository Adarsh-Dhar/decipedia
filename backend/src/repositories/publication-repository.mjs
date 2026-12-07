const PUBLICATION_SELECT = `
  select
    p.id,
    p.owner_address as "ownerAddress",
    p.contributor_id as "contributorId",
    p.kind,
    p.slug,
    p.snapshot,
    p.content_hash as "contentHash",
    p.expected_wallet_address as "expectedWalletAddress",
    p.expected_revision_number as "expectedRevisionNumber",
    p.chain_id as "chainId",
    p.realm_path as "realmPath",
    p.status,
    p.transaction_hash as "transactionHash",
    p.article_id as "articleId",
    p.revision_id as "revisionId",
    p.idempotency_key as "idempotencyKey",
    p.expires_at as "expiresAt",
    p.failure_reason as "failureReason",
    p.created_at as "createdAt",
    p.updated_at as "updatedAt"
  from content.publication_intents p
`

export async function createPublicationIntent(db, intent) {
  const result = await db.query(
    `insert into content.publication_intents
       (owner_address, contributor_id, kind, slug, snapshot, content_hash,
        expected_wallet_address, expected_revision_number, chain_id, realm_path,
        status, idempotency_key, expires_at)
     values ($1, $2::uuid, $3, $4, $5::jsonb, $6, $7, $8, $9, $10, 'awaiting-wallet', $11, $12)
     returning
       id, owner_address as "ownerAddress", contributor_id as "contributorId", kind, slug,
       snapshot, content_hash as "contentHash", expected_wallet_address as "expectedWalletAddress",
       expected_revision_number as "expectedRevisionNumber", chain_id as "chainId",
       realm_path as "realmPath", status, transaction_hash as "transactionHash",
       article_id as "articleId", revision_id as "revisionId",
       idempotency_key as "idempotencyKey", expires_at as "expiresAt",
       failure_reason as "failureReason", created_at as "createdAt", updated_at as "updatedAt"`,
    [
      intent.ownerUserId,
      intent.contributorId,
      intent.kind,
      intent.slug,
      JSON.stringify(intent.snapshot),
      intent.contentHash,
      intent.expectedWalletAddress,
      intent.expectedRevisionNumber ?? null,
      intent.chainId,
      intent.realmPath,
      intent.idempotencyKey,
      intent.expiresAt,
    ],
  )
  return result.rows[0]
}

export async function getPublicationIntentById(db, id) {
  const result = await db.query(`${PUBLICATION_SELECT} where p.id = $1::uuid limit 1`, [id])
  return result.rows[0] || null
}

export async function getOwnedPublicationIntent(db, { id, ownerUserId }) {
  const result = await db.query(`${PUBLICATION_SELECT} where p.id = $1::uuid and p.owner_address = $2 limit 1`, [id, ownerUserId])
  return result.rows[0] || null
}

export async function findPublicationIntentByIdempotencyKey(db, { ownerUserId, idempotencyKey }) {
  const result = await db.query(
    `${PUBLICATION_SELECT} where p.owner_address = $1 and p.idempotency_key = $2 limit 1`,
    [ownerUserId, idempotencyKey],
  )
  return result.rows[0] || null
}

// Refreshes the signer bound to an in-flight intent. Used when the owner's
// contributor wallet changes between prepare calls; the idempotency key is
// unique forever, so the row is updated in place rather than replaced.
export async function updatePublicationIntentExpectedWallet(db, { id, ownerUserId, expectedWalletAddress }) {
  const result = await db.query(
    `update content.publication_intents
        set expected_wallet_address = $3, updated_at = now()
      where id = $1::uuid
        and owner_address = $2
        and status = 'awaiting-wallet'
        and expires_at > now()
      returning
        id, owner_address as "ownerAddress", contributor_id as "contributorId", kind, slug,
        snapshot, content_hash as "contentHash", expected_wallet_address as "expectedWalletAddress",
        expected_revision_number as "expectedRevisionNumber", chain_id as "chainId",
        realm_path as "realmPath", status, transaction_hash as "transactionHash",
        article_id as "articleId", revision_id as "revisionId",
        idempotency_key as "idempotencyKey", expires_at as "expiresAt",
        failure_reason as "failureReason", created_at as "createdAt", updated_at as "updatedAt"`,
    [id, ownerUserId, expectedWalletAddress],
  )
  return result.rows[0] || null
}

export async function submitPublicationIntent(db, { id, ownerUserId, chainId, transactionHash }) {
  const result = await db.query(
    `update content.publication_intents
        set status = 'submitted', transaction_hash = $4, failure_reason = null,
            expires_at = now() + interval '24 hours', updated_at = now()
      where id = $1::uuid
        and owner_address = $2
        and chain_id = $3
        and status = 'awaiting-wallet'
        and expires_at > now()
        and transaction_hash is null
      returning
        id, owner_address as "ownerAddress", contributor_id as "contributorId", kind, slug,
        snapshot, content_hash as "contentHash", expected_wallet_address as "expectedWalletAddress",
        expected_revision_number as "expectedRevisionNumber", chain_id as "chainId",
        realm_path as "realmPath", status, transaction_hash as "transactionHash",
        article_id as "articleId", revision_id as "revisionId",
        idempotency_key as "idempotencyKey", expires_at as "expiresAt",
        failure_reason as "failureReason", created_at as "createdAt", updated_at as "updatedAt"`,
    [id, ownerUserId, chainId, transactionHash],
  )
  return result.rows[0] || null
}

export async function listSubmittedPublicationIntents(db, { limit = 25 } = {}) {
  const result = await db.query(
    `${PUBLICATION_SELECT}
      where p.status in ('submitted', 'indexing')
        and p.transaction_hash is not null
      order by p.updated_at asc, p.created_at asc
      limit $1`,
    [limit],
  )
  return result.rows
}

export async function markPublicationIntentIndexing(db, id) {
  await db.query(
    `update content.publication_intents set status = 'indexing', updated_at = now()
      where id = $1::uuid and status in ('submitted', 'indexing')`,
    [id],
  )
}

export async function markPublicationIntentConfirmed(db, { id, articleId, revisionId }) {
  const result = await db.query(
    `update content.publication_intents
        set status = 'confirmed', article_id = $2::uuid, revision_id = $3::uuid,
            failure_reason = null, updated_at = now()
      where id = $1::uuid and status <> 'confirmed'
      returning id`,
    [id, articleId, revisionId],
  )
  return result.rows[0] || null
}

export async function markPublicationIntentFailed(db, { id, reason }) {
  await db.query(
    `update content.publication_intents
        set status = 'failed', failure_reason = $2, updated_at = now()
      where id = $1::uuid and status <> 'confirmed'`,
    [id, String(reason || 'verification failed').slice(0, 500)],
  )
}

export async function markPublicationIntentExpired(db, id) {
  await db.query(
    `update content.publication_intents
        set status = 'expired', failure_reason = coalesce(failure_reason, 'publication intent expired'), updated_at = now()
      where id = $1::uuid and status in ('awaiting-wallet', 'submitted', 'indexing') and expires_at <= now()`,
    [id],
  )
}
