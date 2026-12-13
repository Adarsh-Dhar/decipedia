import { expect, test } from '@playwright/test'
import { isApiContentMode } from './helpers/mode'
import { createCommunityFixture, type CommunityFixture } from './helpers/session'

// Source-health display in API content mode. Seeds an article whose current
// revision shares one reference URL with a superseded revision that has a
// different check result, plus a historical-only URL — the panel must show
// current-revision results and never leak historical ones.

const API_MODE = isApiContentMode()

const SLUG = 'e2e-sources'
const SHARED_URL = 'https://e2e-shared.example/x'
const NEW_URL = 'https://e2e-new.example/2'
const OLD_URL = 'https://e2e-old.example/1'

let fixture: CommunityFixture

async function seed(client: CommunityFixture['pool']) {
  const cleanup = [
    `delete from content.reference_checks where revision_id in (select id from content.article_revisions where article_id in (select id from content.articles where slug = '${SLUG}'))`,
    `delete from content.article_revisions where article_id in (select id from content.articles where slug = '${SLUG}')`,
    `delete from content.articles where slug = '${SLUG}'`,
    `delete from content.contributors where username like 'e2e-src-%'`,
    `delete from content.topics where slug like 'e2e-src-%'`,
  ]
  for (const statement of cleanup) await client.query(statement)

  const topic = await client.query(
    `insert into content.topics (slug, name) values ('e2e-src-topic', 'E2E Sources') returning id`,
  )
  const contributor = await client.query(
    `insert into content.contributors (username, name, owner_address, wallet_address, is_public)
     values ('e2e-src-author', 'E2E Src Author', 'g1sourcesauthor', 'g1sourcesauthor', true) returning id`,
  )
  const article = await client.query(
    `insert into content.articles (slug, status) values ($1, 'published') returning id`, [SLUG],
  )
  const articleId = article.rows[0].id as string
  const mkRevision = async (number: number, references: string[]) => {
    const revision = await client.query(
      `insert into content.article_revisions
         (article_id, revision_number, author_id, title, summary, topic_id, tags, content, reference_urls, revision_summary, verification_status)
       values ($1, $2, $3, $4, $5, $6, '{}', $7, $8, 'E2E seed', 'verified')
       returning id`,
      [articleId, number, contributor.rows[0].id, `Source Article v${number}`, 'Sources.', topic.rows[0].id,
        `# v${number}\n\nBody.`, references],
    )
    return revision.rows[0].id as string
  }
  // Superseded revision: the shared URL was broken there, and it had an
  // extra historical-only URL. Neither result may surface on the article.
  const rev1 = await mkRevision(1, [SHARED_URL, OLD_URL])
  // Current revision: shared URL is now reachable; the new URL is unchecked.
  const rev2 = await mkRevision(2, [SHARED_URL, NEW_URL])
  await client.query(`update content.articles set current_revision_id = $1 where id = $2`, [rev2, articleId])

  const check = (revisionId: string, url: string, status: string, httpStatus: number | null, errorCode: string | null = null) =>
    client.query(
      `insert into content.reference_checks (revision_id, url, status, http_status, checked_at, error_code)
       values ($1::uuid, $2, $3, $4, now(), $5)`,
      [revisionId, url, status, httpStatus, errorCode],
    )
  await check(rev1, SHARED_URL, 'broken', 404, 'http_404')
  await check(rev1, OLD_URL, 'reachable', 200)
  await check(rev2, SHARED_URL, 'reachable', 200)
  // NEW_URL intentionally has no check row -> must render as unchecked.
}

test.describe('source health', () => {
  test.skip(!API_MODE, 'requires API content mode')
  test.describe.configure({ mode: 'serial', timeout: 90_000 })

  test.beforeAll(async () => {
    fixture = await createCommunityFixture()
    await seed(fixture.pool)
    const base = process.env.PLAYWRIGHT_BASE_URL?.trim() || 'http://127.0.0.1:3100'
    await fetch(`${base}/articles/${SLUG}`).catch(() => undefined)
  })

  test.afterAll(async () => {
    if (fixture) await fixture.destroy()
  })

  test('shows current-revision check results and hides historical ones', async ({ page }) => {
    await page.goto(`/articles/${SLUG}`)
    const panel = page.locator('.sources-panel')
    await expect(panel.getByRole('heading', { name: 'References and source health' })).toBeVisible({ timeout: 30_000 })

    // Current revision results: shared URL reachable (HTTP 200), new URL unchecked.
    const shared = panel.locator('.source-detail', { hasText: SHARED_URL })
    await expect(shared.getByText('Reachable', { exact: true })).toBeVisible()
    await expect(shared.getByText('200', { exact: true })).toBeVisible()
    const fresh = panel.locator('.source-detail', { hasText: NEW_URL })
    await expect(fresh.getByText('Not checked yet', { exact: true })).toBeVisible()

    // Counts reflect only the current revision: 1 reachable, 1 unchecked.
    await expect(panel.locator('.source-counts')).toContainText('1 reachable')
    await expect(panel.locator('.source-counts')).toContainText('1 unchecked')

    // Historical results must not leak: the old URL and its 'broken' result
    // from the superseded revision are absent, and the shared URL shows the
    // current 'reachable' result rather than the historical 'broken' one.
    await expect(panel.getByText(OLD_URL)).toHaveCount(0)
    await expect(panel.getByText('Broken', { exact: true })).toHaveCount(0)
    await expect(panel.getByText('http_404')).toHaveCount(0)
  })
})
