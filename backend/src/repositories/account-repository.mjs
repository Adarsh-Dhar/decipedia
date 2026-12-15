// Private account data keyed by wallet address (content.account_* tables).

const DRAFT_COLUMNS = `
  id, title, summary, topic, tags, reference_urls as "referenceUrls",
  content, article_slug as "articleSlug", saved_at as "savedAt", updated_at as "updatedAt"
`

export async function listAccountDrafts(db, ownerAddress, { limit = 100 } = {}) {
  const result = await db.query(
    `select ${DRAFT_COLUMNS} from content.account_drafts
      where owner_address = $1 order by updated_at desc limit $2`,
    [ownerAddress, limit],
  )
  return result.rows
}

export async function upsertAccountDraft(db, ownerAddress, draft) {
  const result = await db.query(
    `insert into content.account_drafts
       (id, owner_address, title, summary, topic, tags, reference_urls, content, article_slug, saved_at, updated_at)
     values ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, now(), now())
     on conflict (id) do update set
       title = excluded.title, summary = excluded.summary, topic = excluded.topic,
       tags = excluded.tags, reference_urls = excluded.reference_urls, content = excluded.content,
       article_slug = excluded.article_slug, saved_at = excluded.saved_at, updated_at = now()
     where content.account_drafts.owner_address = excluded.owner_address
     returning ${DRAFT_COLUMNS}`,
    [
      draft.id, ownerAddress, draft.title, draft.summary, draft.topic,
      draft.tags, draft.referenceUrls, draft.content, draft.articleSlug ?? null,
    ],
  )
  return result.rows[0] || null
}

export async function deleteAccountDraft(db, ownerAddress, id) {
  const result = await db.query(
    `delete from content.account_drafts where id = $1::uuid and owner_address = $2 returning id`,
    [id, ownerAddress],
  )
  return result.rows[0] || null
}

export async function getAccountDraft(db, ownerAddress, id) {
  const result = await db.query(
    `select ${DRAFT_COLUMNS} from content.account_drafts
      where id = $1::uuid and owner_address = $2`,
    [id, ownerAddress],
  )
  return result.rows[0] || null
}

// Bookmarks joined to their article (and current revision) so clients get
// titles/status without a second lookup, plus collection and reading-state
// fields. The FK on article_slug guarantees the article row exists; `article`
// is null only if it was hidden between join and read, which cannot happen —
// kept nullable for forward safety.
const BOOKMARK_SELECT = `
  select b.article_slug as "articleSlug",
         b.collection_id as "collectionId",
         col.name as "collectionName",
         b.read_at as "readAt",
         b.progress,
         b.created_at as "savedAt",
         a.status as "articleStatus",
         rv.title as "articleTitle",
         rv.summary as "articleSummary",
         a.updated_at as "articleUpdatedAt",
         t.slug as "topicSlug",
         t.name as "topic"
    from content.account_bookmarks b
    join content.articles a on a.slug = b.article_slug
    left join content.article_revisions rv on rv.id = a.current_revision_id
    left join content.topics t on t.id = rv.topic_id
    left join content.account_bookmark_collections col on col.id = b.collection_id
`

function toBookmark(row) {
  return {
    articleSlug: row.articleSlug,
    collectionId: row.collectionId || null,
    collectionName: row.collectionName || null,
    readAt: row.readAt ? new Date(row.readAt).toISOString() : null,
    progress: row.progress ?? null,
    savedAt: row.savedAt ? new Date(row.savedAt).toISOString() : null,
    article: row.articleTitle
      ? {
          slug: row.articleSlug,
          title: row.articleTitle,
          summary: row.articleSummary || '',
          topic: row.topic || '',
          topicSlug: row.topicSlug || null,
          status: row.articleStatus || 'published',
          updatedAt: row.articleUpdatedAt ? new Date(row.articleUpdatedAt).toISOString() : null,
        }
      : null,
  }
}

export async function listAccountBookmarks(db, ownerAddress, { collectionId = null } = {}) {
  const result = await db.query(
    `${BOOKMARK_SELECT}
      where b.owner_address = $1
        and ($2::uuid is null or b.collection_id = $2::uuid)
      order by b.created_at desc`,
    [ownerAddress, collectionId],
  )
  return result.rows.map(toBookmark)
}

// Returns { inserted } so callers can distinguish a brand-new bookmark from
// re-saving an existing one (engagement analytics only count new saves).
export async function addAccountBookmark(db, ownerAddress, articleSlug, { collectionId = null } = {}) {
  const inserted = await db.query(
    `insert into content.account_bookmarks (owner_address, article_slug, collection_id) values ($1, $2, $3::uuid)
     on conflict (owner_address, article_slug) do nothing
     returning article_slug`,
    [ownerAddress, articleSlug, collectionId],
  )
  if (inserted.rows[0]) return { inserted: true }
  await db.query(
    `update content.account_bookmarks
        set collection_id = coalesce($3::uuid, collection_id)
      where owner_address = $1 and article_slug = $2`,
    [ownerAddress, articleSlug, collectionId],
  )
  return { inserted: false }
}

// Returns the updated bookmark plus its pre-update progress so callers can
// detect transitions (e.g. reading progress first reaching 100%).
export async function updateAccountBookmark(db, ownerAddress, articleSlug, { collectionId, read, progress } = {}) {
  const sets = []
  const params = [ownerAddress, articleSlug]
  if (collectionId !== undefined) {
    params.push(collectionId)
    sets.push(`collection_id = $${params.length}::uuid`)
  }
  if (read === true) sets.push('read_at = coalesce(read_at, now())')
  if (read === false) sets.push('read_at = null')
  if (progress !== undefined && progress !== null) {
    params.push(progress)
    sets.push(`progress = $${params.length}`)
  }
  if (!sets.length) return null
  const result = await db.query(
    `with prev as (
       select progress from content.account_bookmarks
        where owner_address = $1 and article_slug = $2
     ), upd as (
       update content.account_bookmarks set ${sets.join(', ')}
        where owner_address = $1 and article_slug = $2
        returning article_slug
     )
     select upd.article_slug, prev.progress as "previousProgress"
       from upd left join prev on true`,
    params,
  )
  return result.rows[0] || null
}

export async function removeAccountBookmark(db, ownerAddress, articleSlug) {
  await db.query(
    `delete from content.account_bookmarks where owner_address = $1 and article_slug = $2`,
    [ownerAddress, articleSlug],
  )
}

// --- Reading progress -------------------------------------------------------
// Account-level reading state, independent of bookmarks: progress syncs for
// any article the reader opened (including offline-only saves that were
// never bookmarked). Returns the pre-update progress so callers can detect
// transitions such as first reaching 100%.

export async function upsertAccountReadingProgress(db, ownerAddress, articleSlug, { progress, read } = {}) {
  const result = await db.query(
    `with prev as (
       select progress from content.account_reading_progress
        where owner_address = $1 and article_slug = $2
     ), upd as (
       insert into content.account_reading_progress
         (owner_address, article_slug, progress, read_at, updated_at)
       values ($1, $2, $3, case when $4::boolean then now() else null end, now())
       on conflict (owner_address, article_slug) do update set
         progress = excluded.progress,
         read_at = case
           when $4::boolean then coalesce(content.account_reading_progress.read_at, now())
           when excluded.progress >= 100 then coalesce(content.account_reading_progress.read_at, now())
           else content.account_reading_progress.read_at
         end,
         updated_at = now()
       returning article_slug, progress
     )
     select upd.article_slug, upd.progress, prev.progress as "previousProgress"
       from upd left join prev on true`,
    [ownerAddress, articleSlug, progress, read === true],
  )
  return result.rows[0] || null
}

export async function listAccountReadingProgress(db, ownerAddress, { limit = 200 } = {}) {
  const result = await db.query(
    `select article_slug as "articleSlug", progress, read_at as "readAt", updated_at as "updatedAt"
       from content.account_reading_progress
      where owner_address = $1
      order by updated_at desc
      limit $2`,
    [ownerAddress, limit],
  )
  return result.rows
}

// --- Bookmark collections ---------------------------------------------------

const COLLECTION_SELECT = `
  select c.id, c.name, c.description, c.share_token as "shareToken",
         c.created_at as "createdAt", c.updated_at as "updatedAt",
         (select count(*)::int from content.account_bookmarks b
           where b.collection_id = c.id) as "articleCount"
    from content.account_bookmark_collections c
`

export async function listAccountBookmarkCollections(db, ownerAddress) {
  const result = await db.query(
    `${COLLECTION_SELECT} where c.owner_address = $1 order by c.created_at desc`,
    [ownerAddress],
  )
  return result.rows
}

export async function createAccountBookmarkCollection(db, ownerAddress, { name, description, shareToken }) {
  const result = await db.query(
    `insert into content.account_bookmark_collections (owner_address, name, description, share_token)
     values ($1, $2, $3, $4)
     returning id, name, description, share_token as "shareToken", created_at as "createdAt", updated_at as "updatedAt", 0 as "articleCount"`,
    [ownerAddress, name, description || '', shareToken || null],
  )
  return result.rows[0]
}

export async function updateAccountBookmarkCollection(db, ownerAddress, id, { name, description, shared }) {
  const result = await db.query(
    `update content.account_bookmark_collections
        set name = coalesce($3, name),
            description = coalesce($4, description),
            share_token = case when $5::boolean is null then share_token
                               when $5::boolean then coalesce(share_token, gen_random_uuid()::text)
                               else null end,
            updated_at = now()
      where id = $1::uuid and owner_address = $2
      returning id, name, description, share_token as "shareToken", created_at as "createdAt", updated_at as "updatedAt"`,
    [id, ownerAddress, name ?? null, description ?? null, shared ?? null],
  )
  return result.rows[0] || null
}

export async function deleteAccountBookmarkCollection(db, ownerAddress, id) {
  const result = await db.query(
    `delete from content.account_bookmark_collections where id = $1::uuid and owner_address = $2 returning id`,
    [id, ownerAddress],
  )
  return result.rows[0] || null
}

// Public share view: collection metadata plus its articles. Never selects
// owner_address.
export async function getSharedBookmarkCollection(db, shareToken) {
  const collection = await db.query(
    `select c.id, c.name, c.description, c.created_at as "createdAt"
       from content.account_bookmark_collections c
      where c.share_token = $1 limit 1`,
    [shareToken],
  )
  if (!collection.rows[0]) return null
  const items = await db.query(
    `${BOOKMARK_SELECT}
      where b.collection_id = $1::uuid order by b.created_at desc`,
    [collection.rows[0].id],
  )
  return { ...collection.rows[0], items: items.rows.map(toBookmark) }
}

// --- Topic follows ----------------------------------------------------------

export async function listAccountTopicFollows(db, ownerAddress) {
  const result = await db.query(
    `select t.id as "topicId", t.slug as "topicSlug", t.name as "topicName",
            f.created_at as "followedAt"
       from content.account_topic_follows f
       join content.topics t on t.id = f.topic_id
      where f.owner_address = $1 order by f.created_at desc`,
    [ownerAddress],
  )
  return result.rows
}

export async function followAccountTopic(db, ownerAddress, topicId) {
  await db.query(
    `insert into content.account_topic_follows (owner_address, topic_id) values ($1, $2::uuid)
     on conflict (owner_address, topic_id) do nothing`,
    [ownerAddress, topicId],
  )
}

export async function unfollowAccountTopic(db, ownerAddress, topicId) {
  await db.query(
    `delete from content.account_topic_follows where owner_address = $1 and topic_id = $2::uuid`,
    [ownerAddress, topicId],
  )
}

// Wallet addresses following a topic (used by the indexing pipeline to
// notify on new publications).
export async function listTopicFollowerAddresses(dbOrClient, topicId) {
  const result = await dbOrClient.query(
    `select owner_address as "ownerAddress" from content.account_topic_follows where topic_id = $1::uuid`,
    [topicId],
  )
  return result.rows.map((row) => row.ownerAddress)
}

const NOTIFICATION_FLAGS = new Set([
  'notify_article_updates',
  'notify_review_activity',
  'notify_discussion_replies',
  'notify_followed_topics',
  'notify_source_health',
  'notify_digest',
])

export async function notificationEnabled(db, ownerAddress, flag) {
  if (!NOTIFICATION_FLAGS.has(flag)) return true
  const result = await db.query(
    `select ${flag} as enabled from content.account_preferences where owner_address = $1`,
    [ownerAddress],
  )
  // Missing preference row means defaults apply: notifications stay on.
  return result.rows[0]?.enabled !== false
}

export async function getAccountPreferences(db, ownerAddress) {
  const result = await db.query(
    `select theme, notify_article_updates as "notifyArticleUpdates",
            notify_review_activity as "notifyReviewActivity",
            notify_discussion_replies as "notifyDiscussionReplies",
            notify_followed_topics as "notifyFollowedTopics",
            notify_source_health as "notifySourceHealth",
            notify_digest as "notifyDigest",
            updated_at as "updatedAt"
       from content.account_preferences where owner_address = $1`,
    [ownerAddress],
  )
  return result.rows[0] || null
}

export async function setAccountPreferences(db, ownerAddress, prefs) {
  const result = await db.query(
    `insert into content.account_preferences
       (owner_address, theme, notify_article_updates, notify_review_activity,
        notify_discussion_replies, notify_followed_topics, notify_source_health,
        notify_digest, updated_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, now())
     on conflict (owner_address) do update set
       theme = excluded.theme,
       notify_article_updates = excluded.notify_article_updates,
       notify_review_activity = excluded.notify_review_activity,
       notify_discussion_replies = excluded.notify_discussion_replies,
       notify_followed_topics = excluded.notify_followed_topics,
       notify_source_health = excluded.notify_source_health,
       notify_digest = excluded.notify_digest,
       updated_at = now()
     returning theme,
       notify_article_updates as "notifyArticleUpdates",
       notify_review_activity as "notifyReviewActivity",
       notify_discussion_replies as "notifyDiscussionReplies",
       notify_followed_topics as "notifyFollowedTopics",
       notify_source_health as "notifySourceHealth",
       notify_digest as "notifyDigest",
       updated_at as "updatedAt"`,
    [
      ownerAddress,
      prefs.theme,
      prefs.notifyArticleUpdates,
      prefs.notifyReviewActivity,
      prefs.notifyDiscussionReplies,
      prefs.notifyFollowedTopics,
      prefs.notifySourceHealth,
      prefs.notifyDigest ?? true,
    ],
  )
  return result.rows[0]
}
