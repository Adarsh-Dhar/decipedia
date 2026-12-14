// API key persistence. Only the SHA-256 hash of a key is ever stored; the
// raw `dcp_live_…` value is shown to the user exactly once at creation.

export async function insertApiKey(db, key) {
  const result = await db.query(
    `insert into content.api_keys
       (owner_address, name, key_prefix, key_hash, scopes, rate_limit_per_minute, expires_at)
     values ($1, $2, $3, $4, $5, $6, $7)
     returning id, owner_address as "ownerAddress", name, key_prefix as "keyPrefix",
               scopes, rate_limit_per_minute as "rateLimitPerMinute",
               expires_at as "expiresAt", created_at as "createdAt", last_used_at as "lastUsedAt"`,
    [key.ownerAddress, key.name, key.keyPrefix, key.keyHash, key.scopes, key.rateLimitPerMinute, key.expiresAt || null],
  )
  return result.rows[0]
}

export async function listApiKeys(db, ownerAddress) {
  const result = await db.query(
    `select id, owner_address as "ownerAddress", name, key_prefix as "keyPrefix",
            scopes, rate_limit_per_minute as "rateLimitPerMinute",
            expires_at as "expiresAt", created_at as "createdAt",
            last_used_at as "lastUsedAt", revoked_at as "revokedAt"
       from content.api_keys
      where owner_address = $1
      order by created_at desc`,
    [ownerAddress],
  )
  return result.rows
}

export async function getApiKeyById(db, id, ownerAddress) {
  const result = await db.query(
    `select id, owner_address as "ownerAddress", name, key_prefix as "keyPrefix",
            scopes, rate_limit_per_minute as "rateLimitPerMinute",
            expires_at as "expiresAt", created_at as "createdAt",
            last_used_at as "lastUsedAt", revoked_at as "revokedAt"
       from content.api_keys
      where id = $1::uuid and owner_address = $2 limit 1`,
    [id, ownerAddress],
  )
  return result.rows[0] || null
}

export async function revokeApiKey(db, id, ownerAddress) {
  const result = await db.query(
    `update content.api_keys set revoked_at = now()
      where id = $1::uuid and owner_address = $2 and revoked_at is null
      returning id`,
    [id, ownerAddress],
  )
  return result.rows[0] || null
}

export async function getApiKeyByHash(db, keyHash) {
  const result = await db.query(
    `select id, owner_address as "ownerAddress", name, key_prefix as "keyPrefix",
            key_hash as "keyHash", scopes, rate_limit_per_minute as "rateLimitPerMinute",
            expires_at as "expiresAt", created_at as "createdAt",
            last_used_at as "lastUsedAt", revoked_at as "revokedAt"
       from content.api_keys
      where key_hash = $1 limit 1`,
    [keyHash],
  )
  return result.rows[0] || null
}

export async function touchApiKeyLastUsed(db, id) {
  await db.query(`update content.api_keys set last_used_at = now() where id = $1::uuid`, [id])
}

// Fixed-window rate limit: atomically increments the counter for the current
// window, creating the row on first hit. Returns the post-increment count.
export async function hitApiKeyWindow(db, keyId, windowStart, limit) {
  const result = await db.query(
    `insert into content.api_key_windows (key_id, window_start, request_count)
     values ($1::uuid, $2, 1)
     on conflict (key_id, window_start)
     do update set request_count = content.api_key_windows.request_count + 1
     returning request_count`,
    [keyId, windowStart],
  )
  const count = result.rows[0]?.request_count ?? limit + 1
  // Opportunistic cleanup of stale windows keeps the table small.
  if (count === 1) {
    await db.query(`delete from content.api_key_windows where window_start < $1`, [windowStart])
  }
  return count
}
