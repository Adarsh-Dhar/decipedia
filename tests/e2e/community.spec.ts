import { expect, test } from '@playwright/test'
import { isApiContentMode } from './helpers/mode'
import { createCommunityFixture, e2eWallet, type CommunityFixture } from './helpers/session'

// Authenticated community workflows in API content mode. Sessions are real
// backend session tokens backed by content.auth_sessions rows; community
// fixtures are seeded directly into the e2e database.

const API_MODE = isApiContentMode()

const AUTHOR = e2eWallet('e')
const AUTHOR_B = e2eWallet('a')
const REVIEWER = e2eWallet('f')
const COMMENTER = e2eWallet('c')
const MODERATOR = e2eWallet('d')

const SLUG_A = 'e2e-article-a'
const SLUG_B = 'e2e-article-b'
const TITLE_A = 'E2E Article A'
const TITLE_B = 'E2E Article B'

let fixture: CommunityFixture

async function seed(client: CommunityFixture['pool']) {
  const cleanup = [
    `delete from content.discussion_moderation_actions where discussion_id in (select id from content.article_discussions where article_id in (select id from content.articles where slug like 'e2e-%'))`,
    `delete from content.discussion_reports where discussion_id in (select id from content.article_discussions where article_id in (select id from content.articles where slug like 'e2e-%'))`,
    `delete from content.article_discussions where article_id in (select id from content.articles where slug like 'e2e-%')`,
    `delete from content.article_relations where source_article_id in (select id from content.articles where slug like 'e2e-%') or target_article_id in (select id from content.articles where slug like 'e2e-%')`,
    `delete from content.article_reviews where request_id in (select id from content.article_review_requests where article_id in (select id from content.articles where slug like 'e2e-%'))`,
    `delete from content.article_review_requests where article_id in (select id from content.articles where slug like 'e2e-%')`,
    `delete from content.notifications where recipient_address ~ '^g1[e-facd]{38}$'`,
    `delete from content.account_preferences where owner_address ~ '^g1[e-facd]{38}$'`,
    `delete from content.moderators where owner_address ~ '^g1[e-facd]{38}$'`,
  ]
  for (const statement of cleanup) await client.query(statement)
  // session_replication_role is per-connection: hold one client for the
  // revision delete so the setting cannot leak or land on another session.
  const revisionClient = await client.connect()
  try {
    await revisionClient.query(`set session_replication_role = 'replica'`)
    await revisionClient.query(`delete from content.article_revisions where article_id in (select id from content.articles where slug like 'e2e-%')`)
  } finally {
    await revisionClient.query(`set session_replication_role = 'origin'`).catch(() => undefined)
    revisionClient.release()
  }
  await client.query(`delete from content.articles where slug like 'e2e-%'`)
  await client.query(`delete from content.contributors where username like 'e2e-%'`)
  await client.query(`delete from content.topics where slug like 'e2e-%'`)

  const topic = await client.query(
    `insert into content.topics (slug, name) values ('e2e-community', 'E2E Community') returning id`,
  )
  const mkContributor = async (username: string, owner: string) => {
    const result = await client.query(
      `insert into content.contributors (username, name, owner_address, wallet_address, is_public)
       values ($1, $2, $3, $3, true) returning id`,
      [username, username, owner],
    )
    return result.rows[0].id as string
  }
  const authorId = await mkContributor('e2e-author', AUTHOR)
  const authorBId = await mkContributor('e2e-author-b', AUTHOR_B)
  await mkContributor('e2e-reviewer', REVIEWER)
  await mkContributor('e2e-commenter', COMMENTER)
  await mkContributor('e2e-moderator', MODERATOR)
  await client.query(`insert into content.moderators (owner_address) values ($1)`, [MODERATOR])

  const mkArticle = async (slug: string, title: string, authorContributorId: string) => {
    const article = await client.query(
      `insert into content.articles (slug, status) values ($1, 'published') returning id`, [slug],
    )
    const articleId = article.rows[0].id as string
    const revision = await client.query(
      `insert into content.article_revisions
         (article_id, revision_number, author_id, title, summary, topic_id, tags, content, reference_urls, revision_summary, verification_status)
       values ($1, 1, $2, $3, $4, $5, '{}', $6, '{}', 'E2E seed', 'unverified')
       returning id`,
      [articleId, authorContributorId, title, `${title} summary.`, topic.rows[0].id, `# ${title}\n\nBody.`],
    )
    await client.query(`update content.articles set current_revision_id = $1 where id = $2`, [revision.rows[0].id, articleId])
  }
  await mkArticle(SLUG_A, TITLE_A, authorId)
  await mkArticle(SLUG_B, TITLE_B, authorBId)
}

test.describe('community workflows', () => {
  test.skip(!API_MODE, 'requires API content mode')
  test.describe.configure({ mode: 'serial', timeout: 90_000 })

  test.beforeAll(async () => {
    fixture = await createCommunityFixture()
    await seed(fixture.pool)
    // Warm the dev server: first-hit route compilation can exceed a test
    // timeout on a cold .next cache.
    const base = process.env.PLAYWRIGHT_BASE_URL?.trim() || 'http://127.0.0.1:3100'
    for (const path of [`/articles/${SLUG_A}/reviews`, `/articles/${SLUG_A}/discussion`, `/articles/${SLUG_A}`, '/moderation', '/knowledge-graph', '/settings/notifications']) {
      await fetch(`${base}${path}`).catch(() => undefined)
    }
  })

  test.afterAll(async () => {
    if (fixture) await fixture.destroy()
  })

  test('article review request and submission', async ({ browser }) => {
    // A contributor who did not author the current revision cannot request a
    // review or occupy the article's open review request.
    const nonAuthorContext = await browser.newContext()
    await fixture.login(nonAuthorContext, AUTHOR_B)
    const nonAuthorPage = await nonAuthorContext.newPage()
    await nonAuthorPage.goto(`/articles/${SLUG_A}/reviews`)
    await nonAuthorPage.getByRole('button', { name: 'Request a review' }).click()
    await expect(nonAuthorPage.getByText('Only the author of the current revision can request a review.')).toBeVisible({ timeout: 15_000 })
    await nonAuthorContext.close()

    const authorContext = await browser.newContext()
    await fixture.login(authorContext, AUTHOR)
    const authorPage = await authorContext.newPage()
    await authorPage.goto(`/articles/${SLUG_A}/reviews`)
    await authorPage.getByRole('button', { name: 'Request a review' }).click()
    await expect(authorPage.getByText('Review requested.')).toBeVisible({ timeout: 15_000 })
    await authorContext.close()

    const reviewerContext = await browser.newContext()
    await fixture.login(reviewerContext, REVIEWER)
    const reviewerPage = await reviewerContext.newPage()
    await reviewerPage.goto(`/articles/${SLUG_A}/reviews`)
    const summaryField = reviewerPage.locator('textarea[placeholder*="feedback"]')
    await expect(summaryField).toBeVisible({ timeout: 15_000 })
    await summaryField.fill('E2E review: accurate and well sourced.')
    await reviewerPage.getByRole('button', { name: 'Submit review' }).click()
    // The submitted review renders both in the request card and the review
    // inbox card; assert on the first visible copy.
    await expect(reviewerPage.getByText('E2E review: accurate and well sourced.').first()).toBeVisible({ timeout: 15_000 })
    await reviewerContext.close()
  })

  test('discussion reply, report, and moderator actions', async ({ browser }) => {
    const commenterContext = await browser.newContext()
    await fixture.login(commenterContext, COMMENTER)
    const commenterPage = await commenterContext.newPage()
    await commenterPage.goto(`/articles/${SLUG_A}/discussion`)
    await commenterPage.locator('#discussion-body').fill('E2E comment awaiting moderation.')
    await commenterPage.getByRole('button', { name: 'Post comment' }).click()
    const comment = commenterPage.locator('.discussion-comment', { hasText: 'E2E comment awaiting moderation.' })
    await expect(comment).toBeVisible({ timeout: 15_000 })

    await comment.getByRole('button', { name: 'Reply' }).click()
    await commenterPage.getByPlaceholder('Write a reply…').fill('E2E reply to the comment.')
    await commenterPage.getByRole('button', { name: 'Post reply' }).click()
    await expect(commenterPage.getByText('E2E reply to the comment.')).toBeVisible({ timeout: 15_000 })
    await commenterContext.close()

    const reporterContext = await browser.newContext()
    await fixture.login(reporterContext, COMMENTER)
    const reporterPage = await reporterContext.newPage()
    await reporterPage.goto(`/articles/${SLUG_A}/discussion`)
    const reported = reporterPage.locator('.discussion-comment', { hasText: 'E2E comment awaiting moderation.' })
    await expect(reported).toBeVisible({ timeout: 15_000 })
    await reported.getByRole('button', { name: 'Report' }).click()
    await reporterPage.getByRole('button', { name: 'Submit report' }).click()
    await expect(reporterPage.locator('.report-dialog')).toHaveCount(0, { timeout: 15_000 })
    await reporterContext.close()

    const moderatorContext = await browser.newContext()
    await fixture.login(moderatorContext, MODERATOR)
    const moderatorPage = await moderatorContext.newPage()
    await moderatorPage.goto('/moderation')
    const inboxItem = moderatorPage.locator('.review-inbox-item', { hasText: 'E2E comment awaiting moderation.' })
    await expect(inboxItem).toBeVisible({ timeout: 15_000 })
    await inboxItem.getByRole('button', { name: 'Hide comment' }).click()
    await expect(moderatorPage.getByText('Done.')).toBeVisible({ timeout: 15_000 })

    // Hidden comments disappear from the public discussion.
    const publicContext = await browser.newContext()
    const publicPage = await publicContext.newPage()
    await publicPage.goto(`/articles/${SLUG_A}/discussion`)
    await expect(publicPage.getByText('E2E comment awaiting moderation.')).toHaveCount(0, { timeout: 15_000 })
    await publicContext.close()

    // Restore the comment and resolve the report.
    await expect(inboxItem.getByRole('button', { name: 'Restore comment' })).toBeVisible({ timeout: 15_000 })
    await inboxItem.getByRole('button', { name: 'Restore comment' }).click()
    await expect(moderatorPage.getByText('Done.')).toBeVisible({ timeout: 15_000 })
    await expect(inboxItem.getByRole('button', { name: 'Resolve report' })).toBeVisible({ timeout: 15_000 })
    await inboxItem.getByRole('button', { name: 'Resolve report' }).click()
    await expect(moderatorPage.getByText('Done.')).toBeVisible({ timeout: 15_000 })
    await moderatorContext.close()

    const verifyContext = await browser.newContext()
    const verifyPage = await verifyContext.newPage()
    await verifyPage.goto(`/articles/${SLUG_A}/discussion`)
    await expect(verifyPage.getByText('E2E comment awaiting moderation.')).toBeVisible({ timeout: 15_000 })
    await verifyContext.close()
  })

  test('relationship proposal, approval, and knowledge graph', async ({ browser }) => {
    const proposerContext = await browser.newContext()
    await fixture.login(proposerContext, COMMENTER)
    const proposerPage = await proposerContext.newPage()
    await proposerPage.goto(`/articles/${SLUG_A}`)
    await proposerPage.getByPlaceholder('Target article slug').fill(SLUG_B)
    await proposerPage.getByRole('button', { name: 'Propose' }).click()
    await expect(proposerPage.getByText('Relationship proposed.')).toBeVisible({ timeout: 15_000 })
    await proposerContext.close()

    const authorBContext = await browser.newContext()
    await fixture.login(authorBContext, AUTHOR_B)
    const authorBPage = await authorBContext.newPage()
    await authorBPage.goto(`/articles/${SLUG_A}`)
    const proposal = authorBPage.locator('.relation-item', { hasText: SLUG_B })
    await expect(proposal.getByRole('button', { name: 'Accept' })).toBeVisible({ timeout: 15_000 })
    await proposal.getByRole('button', { name: 'Accept' }).click()
    await expect(authorBPage.locator('.relation-item', { hasText: `${SLUG_B}` }).first()).toBeVisible({ timeout: 15_000 })
    await authorBContext.close()

    const graphContext = await browser.newContext()
    const graphPage = await graphContext.newPage()
    await graphPage.goto(`/knowledge-graph?article=${SLUG_A}`)
    await expect(graphPage.getByText(TITLE_B)).toBeVisible({ timeout: 15_000 })
    await graphContext.close()
  })

  test('notification settings toggles persist', async ({ browser }) => {
    const context = await browser.newContext()
    await fixture.login(context, COMMENTER)
    const page = await context.newPage()
    await page.goto('/settings/notifications')
    await expect(page.getByRole('heading', { name: 'Notification settings' })).toBeVisible({ timeout: 15_000 })
    // The inactive followed-topics control is not shown until topic
    // following exists.
    await expect(page.getByText('Followed topics')).toHaveCount(0)

    const articleUpdates = page.locator('.setting-row', { hasText: 'Article updates' }).getByRole('button')
    await expect(articleUpdates).toHaveText('On')
    await articleUpdates.click()
    await expect(page.getByText('Preferences saved.')).toBeVisible({ timeout: 15_000 })
    await expect(articleUpdates).toHaveText('Off')
    await context.close()
  })
})
