import { createHash } from 'node:crypto'

// Shared helpers for DB-backed backend tests. Lives outside backend/test so
// `node --test` does not treat it as a test file.

const BECH32 = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'

// Deterministic, valid-looking Gno wallet address for a fixture name. Each
// test file passes a unique name so parallel test processes never collide.
export function makeWallet(name) {
  const digest = createHash('sha256').update(String(name), 'utf8').digest()
  let body = ''
  for (let i = 0; i < 38; i += 1) body += BECH32[digest[i % digest.length] % 32]
  return `g1${body}`
}

export async function ensureTopic(db, slug, name) {
  const result = await db.query(
    `insert into content.topics (slug, name, description) values ($1, $2, 'Test topic.')
     on conflict (slug) do update set name = excluded.name returning id`,
    [slug, name],
  )
  return result.rows[0].id
}

async function tableExists(client, name) {
  const result = await client.query(`select to_regclass($1) as t`, [name])
  return Boolean(result.rows[0]?.t)
}

// Removes every row created by a test file. `prefix` is the unique slug and
// username prefix used by that file ("pubtest" -> slugs "pubtest-*").
// Revisions are immutable, so the guard trigger is bypassed for this session
// only (session_replication_role) — never table-wide — which keeps parallel
// test processes from racing on ALTER TABLE.
export async function cleanupFixtures(pool, prefix) {
  const client = await pool.connect()
  const like = `${prefix}-%`
  try {
    await client.query('begin')
    await client.query(`set local session_replication_role = replica`)
    const optional = async (table, sql, params = []) => {
      if (await tableExists(client, table)) await client.query(sql, params)
    }
    await optional('content.proposal_reviews', `delete from content.proposal_reviews where proposal_id in (select id from content.edit_proposals where article_id in (select id from content.articles where slug like $1))`, [like])
    await optional('content.claim_disputes', `delete from content.claim_disputes where article_id in (select id from content.articles where slug like $1)`, [like])
    await optional('content.source_checks', `delete from content.source_checks where revision_id in (select id from content.article_revisions where article_id in (select id from content.articles where slug like $1))`, [like])
    await optional('content.revision_attributions', `delete from content.revision_attributions where revision_id in (select id from content.article_revisions where article_id in (select id from content.articles where slug like $1))`, [like])
    await optional('content.article_forks', `delete from content.article_forks where fork_article_id in (select id from content.articles where slug like $1) or source_article_id in (select id from content.articles where slug like $1)`, [like])
    await optional('content.article_retractions', `delete from content.article_retractions where article_id in (select id from content.articles where slug like $1)`, [like])
    await optional('content.article_embeddings', `delete from content.article_embeddings where article_id in (select id from content.articles where slug like $1)`, [like])
    await optional('content.collaboration_snapshots', `delete from content.collaboration_snapshots where workspace_id in (select id from content.collaboration_workspaces where article_id in (select id from content.articles where slug like $1))`, [like])
    await optional('content.collaboration_members', `delete from content.collaboration_members where workspace_id in (select id from content.collaboration_workspaces where article_id in (select id from content.articles where slug like $1))`, [like])
    await optional('content.collaboration_workspaces', `delete from content.collaboration_workspaces where article_id in (select id from content.articles where slug like $1)`, [like])
    await optional('content.proposal_contributors', `delete from content.proposal_contributors where proposal_id in (select id from content.edit_proposals where article_id in (select id from content.articles where slug like $1))`, [like])
    await optional('content.revision_contributors', `delete from content.revision_contributors where revision_id in (select id from content.article_revisions where article_id in (select id from content.articles where slug like $1))`, [like])
    await optional('content.edit_proposals', `delete from content.edit_proposals where article_id in (select id from content.articles where slug like $1)`, [like])
    await client.query(`delete from content.notifications where recipient_address in (select owner_address from content.contributors where username like $1 and owner_address is not null)`, [like])
    await client.query(`delete from content.publication_intents where slug like $1 or contributor_id in (select id from content.contributors where username like $1)`, [like])
    await client.query(`delete from content.search_documents where resource_id in (select id from content.articles where slug like $1)`, [like])
    await client.query(`delete from content.activity_events where article_id in (select id from content.articles where slug like $1)`, [like])
    await client.query(`delete from content.article_revisions where article_id in (select id from content.articles where slug like $1)`, [like])
    await client.query(`delete from content.articles where slug like $1`, [like])
    await client.query(`delete from content.contributors where username like $1`, [like])
    await client.query(`delete from content.topics where slug like $1`, [like])
    await client.query('commit')
  } catch (error) {
    await client.query('rollback').catch(() => {})
    throw error
  } finally {
    client.release()
  }
}
