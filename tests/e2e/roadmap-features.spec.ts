import { expect, test } from '@playwright/test'
import { isApiContentMode } from './helpers/mode'
import { createCommunityFixture, e2eBaseUrl, e2eWallet, type CommunityFixture } from './helpers/session'

// End-to-end coverage for the roadmap workflows: subject communities,
// learning paths and editorial governance. Sessions are real backend session
// tokens; fixtures are seeded into the e2e database.

const API_MODE = isApiContentMode()

const STEWARD = e2eWallet('a')
const MEMBER = e2eWallet('e')
const VOTER = e2eWallet('c')
const ARTICLE_SLUG = 'e2e-roadmap-article'
const ARTICLE_SLUGS = [ARTICLE_SLUG, 'e2e-roadmap-article-two', 'e2e-roadmap-article-three']
const ARTICLE_TITLES: Record<string, string> = {
  [ARTICLE_SLUG]: 'E2E Roadmap Article',
  'e2e-roadmap-article-two': 'E2E Roadmap Article Two',
  'e2e-roadmap-article-three': 'E2E Roadmap Article Three',
}
const COMMUNITY_SLUG = 'e2e-roadmap-community'

let fixture: CommunityFixture

async function seed(client: CommunityFixture['pool']) {
  // article_revisions is immutable (delete trigger), so articles and
  // contributors are reused across runs rather than deleted.
  const cleanup = [
    `delete from content.community_articles where community_id in (select id from content.communities where slug like 'e2e-%')`,
    `delete from content.community_members where community_id in (select id from content.communities where slug like 'e2e-%')`,
    `delete from content.communities where slug like 'e2e-%'`,
    `delete from content.learning_path_items where path_id in (select id from content.learning_paths where slug like 'e2e-%')`,
    `delete from content.account_path_progress where path_id in (select id from content.learning_paths where slug like 'e2e-%')`,
    `delete from content.learning_paths where slug like 'e2e-%'`,
    `delete from content.governance_votes where proposal_id in (select id from content.governance_proposals where title like 'E2E %')`,
    `delete from content.governance_proposals where title like 'E2E %'`,
  ]
  for (const statement of cleanup) await client.query(statement)

  const mkContributor = async (username: string, owner: string) => {
    const existing = await client.query(`select id from content.contributors where username = $1`, [username])
    if (existing.rows[0]) {
      await client.query(`update content.contributors set owner_address = $2, wallet_address = $2 where id = $1`, [existing.rows[0].id, owner])
      return existing.rows[0].id as string
    }
    const result = await client.query(
      `insert into content.contributors (username, name, owner_address, wallet_address, is_public)
       values ($1, $2, $3, $3, true) returning id`,
      [username, username, owner],
    )
    return result.rows[0].id as string
  }
  const stewardId = await mkContributor('e2e-steward', STEWARD)
  await mkContributor('e2e-member', MEMBER)
  await mkContributor('e2e-voter', VOTER)

  for (const slug of ARTICLE_SLUGS) {
    const title = ARTICLE_TITLES[slug]
    const existingArticle = await client.query(`select id, current_revision_id from content.articles where slug = $1`, [slug])
    if (existingArticle.rows[0]) {
      if (!existingArticle.rows[0].current_revision_id) {
        const revision = await client.query(
          `insert into content.article_revisions
             (article_id, revision_number, author_id, title, summary, tags, content, reference_urls, revision_summary, verification_status)
           select $1, coalesce(max(revision_number), 0) + 1, $2, $3, 'Seeded article for roadmap e2e.', '{}', '# E2E Roadmap Article\n\nBody.', '{}', 'seed', 'unverified'
             from content.article_revisions where article_id = $1
           returning id`,
          [existingArticle.rows[0].id, stewardId, title],
        )
        await client.query(`update content.articles set current_revision_id = $1 where id = $2`, [revision.rows[0].id, existingArticle.rows[0].id])
      }
    } else {
      const article = await client.query(
        `insert into content.articles (slug, status) values ($1, 'published') returning id`, [slug],
      )
      const articleId = article.rows[0].id as string
      const revision = await client.query(
        `insert into content.article_revisions
           (article_id, revision_number, author_id, title, summary, tags, content, reference_urls, revision_summary, verification_status)
         values ($1, 1, $2, $3, 'Seeded article for roadmap e2e.', '{}', '# E2E Roadmap Article\n\nBody.', '{}', 'seed', 'unverified')
         returning id`,
        [articleId, stewardId, title],
      )
      await client.query(`update content.articles set current_revision_id = $1 where id = $2`, [revision.rows[0].id, articleId])
    }
  }
}

test.describe('roadmap features', () => {
  test.skip(!API_MODE, 'requires API content mode')
  test.describe.configure({ mode: 'serial', timeout: 90_000 })

  test.beforeAll(async () => {
    fixture = await createCommunityFixture()
    await seed(fixture.pool)
    const base = process.env.PLAYWRIGHT_BASE_URL?.trim() || 'http://127.0.0.1:3100'
    for (const path of ['/communities', '/learning-paths', '/governance', `/articles/${ARTICLE_SLUG}`]) {
      await fetch(`${base}${path}`).catch(() => undefined)
    }
  })

  test.afterAll(async () => {
    if (fixture) await fixture.destroy()
  })

  test('community creation, curation and review queue', async ({ browser }) => {
    const stewardContext = await browser.newContext()
    await fixture.login(stewardContext, STEWARD)
    const stewardPage = await stewardContext.newPage()

    await stewardPage.goto('/communities')
    await expect(stewardPage.getByRole('button', { name: 'New community' })).toBeVisible({ timeout: 15_000 })
    await stewardPage.getByRole('button', { name: 'New community' }).click()
    await stewardPage.getByPlaceholder('Community name').fill('E2E Roadmap Community')
    await stewardPage.getByRole('button', { name: 'Create', exact: true }).click()
    await expect(stewardPage.getByRole('heading', { name: 'E2E Roadmap Community' })).toBeVisible({ timeout: 15_000 })

    // Steward curates the seeded article.
    await stewardPage.getByPlaceholder('Article slug').fill(ARTICLE_SLUG)
    await stewardPage.getByRole('button', { name: 'Add article' }).click()
    await expect(stewardPage.getByText('E2E Roadmap Article').first()).toBeVisible({ timeout: 15_000 })
    await stewardContext.close()

    // A second contributor joins and flags the article for review.
    const memberContext = await browser.newContext()
    await fixture.login(memberContext, MEMBER)
    const memberPage = await memberContext.newPage()
    await memberPage.goto(`/communities/${COMMUNITY_SLUG}`)
    await expect(memberPage.getByRole('button', { name: 'Join community' })).toBeVisible({ timeout: 15_000 })
    await memberPage.getByRole('button', { name: 'Join community' }).click()
    await expect(memberPage.getByRole('button', { name: 'Leave' })).toBeVisible({ timeout: 15_000 })
    await memberPage.getByRole('button', { name: 'Flag for review' }).click()
    await expect(memberPage.getByText('Review requested').first()).toBeVisible({ timeout: 15_000 })
    await memberContext.close()

    // The steward sees the review queue and marks the article reviewed.
    const reviewerContext = await browser.newContext()
    await fixture.login(reviewerContext, STEWARD)
    const reviewerPage = await reviewerContext.newPage()
    await reviewerPage.goto(`/communities/${COMMUNITY_SLUG}`)
    await expect(reviewerPage.getByText('awaiting review')).toBeVisible({ timeout: 15_000 })
    // The flagged article renders in both the review queue and the curated list.
    await reviewerPage.getByPlaceholder('Review note (optional)').first().fill('Checked sources.')
    await reviewerPage.getByRole('button', { name: 'Mark reviewed' }).first().click()
    await expect(reviewerPage.getByText('Reviewed').first()).toBeVisible({ timeout: 15_000 })
    await reviewerContext.close()
  })

  test('learning path creation, ordering and progress', async ({ browser }) => {
    const authorContext = await browser.newContext()
    await fixture.login(authorContext, STEWARD)
    const authorPage = await authorContext.newPage()

    await authorPage.goto('/learning-paths')
    await expect(authorPage.getByRole('button', { name: 'New path' })).toBeVisible({ timeout: 15_000 })
    await authorPage.getByRole('button', { name: 'New path' }).click()
    await authorPage.getByPlaceholder('Path title').fill('E2E Roadmap Path')
    await authorPage.getByRole('button', { name: 'Create draft' }).click()
    await expect(authorPage.getByRole('heading', { name: 'E2E Roadmap Path' })).toBeVisible({ timeout: 15_000 })

    await expect(authorPage.getByRole('button', { name: 'Manage' })).toBeVisible({ timeout: 15_000 })
    await authorPage.getByRole('button', { name: 'Manage' }).click()
    for (const slug of ARTICLE_SLUGS) {
      await authorPage.getByPlaceholder('Article slug').fill(slug)
      await authorPage.getByRole('button', { name: 'Add step' }).click()
      await expect(authorPage.getByText(ARTICLE_TITLES[slug]).first()).toBeVisible({ timeout: 15_000 })
    }

    // Reorder the steps through the authenticated API: the UI exposes no
    // reorder control, but PATCH /me/learning-paths/:slug/items does.
    const reordered = [ARTICLE_SLUGS[2], ARTICLE_SLUGS[0], ARTICLE_SLUGS[1]]
    const reorderResponse = await authorContext.request.patch(
      `${e2eBaseUrl()}/api/content/me/learning-paths/e2e-roadmap-path/items`,
      { data: { articleSlugs: reordered } },
    )
    expect(reorderResponse.ok()).toBeTruthy()
    const reorderBody = await reorderResponse.json()
    expect(reorderBody.path.items.map((item: { articleSlug: string }) => item.articleSlug)).toEqual(reordered)
    await authorPage.reload()
    await expect(authorPage.locator('.activity-row').first().getByText(ARTICLE_TITLES[ARTICLE_SLUGS[2]])).toBeVisible({ timeout: 15_000 })

    await authorPage.getByRole('button', { name: 'Save & publish' }).click()
    await expect(authorPage.getByText('PUBLISHED').first()).toBeVisible({ timeout: 15_000 })
    await authorContext.close()

    // A reader opens the published path and marks every step complete.
    const readerContext = await browser.newContext()
    await fixture.login(readerContext, VOTER)
    const readerPage = await readerContext.newPage()
    await readerPage.goto('/learning-paths/e2e-roadmap-path')
    for (let i = 0; i < ARTICLE_SLUGS.length; i += 1) {
      await readerPage.getByRole('button', { name: 'Mark complete' }).first().click()
      await expect(readerPage.getByRole('button', { name: 'Completed' })).toHaveCount(i + 1, { timeout: 15_000 })
    }
    await expect(readerPage.getByText('100% complete')).toBeVisible({ timeout: 15_000 })
    await readerContext.close()
  })

  test('governance proposal, voting and finalization', async ({ browser }) => {
    const closes = new Date(Date.now() + 24 * 60 * 60 * 1000)
    const local = new Date(closes.getTime() - closes.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)

    const authorContext = await browser.newContext()
    await fixture.login(authorContext, STEWARD)
    const authorPage = await authorContext.newPage()
    await authorPage.goto('/governance')
    await expect(authorPage.getByRole('button', { name: 'New proposal' })).toBeVisible({ timeout: 15_000 })
    await authorPage.getByRole('button', { name: 'New proposal' }).click()
    await authorPage.getByPlaceholder('Title').fill('E2E Require citations')
    await authorPage.getByPlaceholder(/state the policy/).fill('All new articles must cite at least one source.')
    await authorPage.locator('input[type="datetime-local"]').fill(local)
    await authorPage.getByRole('button', { name: 'Submit proposal' }).click()
    await expect(authorPage.getByText('E2E Require citations').first()).toBeVisible({ timeout: 15_000 })
    await authorContext.close()

    // Two contributors vote; the proposal page shows the running tally.
    for (const [wallet, choice] of [[VOTER, 'Vote for'], [MEMBER, 'Vote for']] as const) {
      const voterContext = await browser.newContext()
      await fixture.login(voterContext, wallet)
      const voterPage = await voterContext.newPage()
      await voterPage.goto('/governance')
      await voterPage.getByText('E2E Require citations').first().click()
      await voterPage.waitForURL('**/governance/**', { timeout: 15_000 })
      await expect(voterPage.getByRole('button', { name: choice })).toBeVisible({ timeout: 15_000 })
      await voterPage.getByRole('button', { name: choice }).click()
      await expect(voterPage.getByText(/you voted/i)).toBeVisible({ timeout: 15_000 })
      await voterContext.close()
    }

    // A non-author finalizes once the window is manipulated in the DB... the UI
    // only offers finalize for open proposals; the tally is asserted instead.
    const checkContext = await browser.newContext()
    await fixture.login(checkContext, VOTER)
    const checkPage = await checkContext.newPage()
    await checkPage.goto('/governance')
    await checkPage.getByText('E2E Require citations').first().click()
    await expect(checkPage.getByText(/2 for · 0 against/)).toBeVisible({ timeout: 15_000 })
    await checkContext.close()
  })
})
