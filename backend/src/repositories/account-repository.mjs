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

export async function listAccountBookmarks(db, ownerAddress) {
  const result = await db.query(
    `select article_slug as "articleSlug" from content.account_bookmarks
      where owner_address = $1 order by created_at desc`,
    [ownerAddress],
  )
  return result.rows.map((row) => row.articleSlug)
}

export async function addAccountBookmark(db, ownerAddress, articleSlug) {
  await db.query(
    `insert into content.account_bookmarks (owner_address, article_slug) values ($1, $2)
     on conflict (owner_address, article_slug) do nothing`,
    [ownerAddress, articleSlug],
  )
}

export async function removeAccountBookmark(db, ownerAddress, articleSlug) {
  await db.query(
    `delete from content.account_bookmarks where owner_address = $1 and article_slug = $2`,
    [ownerAddress, articleSlug],
  )
}

const NOTIFICATION_FLAGS = new Set([
  'notify_article_updates',
  'notify_review_activity',
  'notify_discussion_replies',
  'notify_followed_topics',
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
        notify_discussion_replies, notify_followed_topics, updated_at)
     values ($1, $2, $3, $4, $5, $6, now())
     on conflict (owner_address) do update set
       theme = excluded.theme,
       notify_article_updates = excluded.notify_article_updates,
       notify_review_activity = excluded.notify_review_activity,
       notify_discussion_replies = excluded.notify_discussion_replies,
       notify_followed_topics = excluded.notify_followed_topics,
       updated_at = now()
     returning theme,
       notify_article_updates as "notifyArticleUpdates",
       notify_review_activity as "notifyReviewActivity",
       notify_discussion_replies as "notifyDiscussionReplies",
       notify_followed_topics as "notifyFollowedTopics",
       updated_at as "updatedAt"`,
    [
      ownerAddress,
      prefs.theme,
      prefs.notifyArticleUpdates,
      prefs.notifyReviewActivity,
      prefs.notifyDiscussionReplies,
      prefs.notifyFollowedTopics,
    ],
  )
  return result.rows[0]
}
