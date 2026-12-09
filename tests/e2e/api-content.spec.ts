import { expect, test } from '@playwright/test'
import { isApiContentMode } from './helpers/mode'

// API content mode e2e: requires NEXT_PUBLIC_CONTENT_MODE=api in .env.e2e (or
// E2E_CONTENT_MODE=api), which makes Playwright boot the Node backend against
// local Supabase Postgres and the Next.js dev server against it. Content comes
// from content-import/.

const API_MODE = isApiContentMode()

const ARTICLE_SLUG = 'how-decipedia-publishes-knowledge'
const ARTICLE_TITLE = 'How Decipedia publishes knowledge'

test.describe('API content mode', () => {
  test.skip(!API_MODE, 'requires API content mode (NEXT_PUBLIC_CONTENT_MODE=api or E2E_CONTENT_MODE=api)')

  test('home page lists articles served by the content API', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByRole('heading', { name: ARTICLE_TITLE })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('link', { name: 'Getting Started', exact: true })).toBeVisible()
  })

  test('article detail renders real revision content', async ({ page }) => {
    await page.goto(`/articles/${ARTICLE_SLUG}`)
    await expect(page.getByRole('heading', { name: ARTICLE_TITLE }).first()).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('immutable revisions', { exact: false }).first()).toBeVisible()
    await expect(page.getByText('unverified', { exact: false }).first()).toBeVisible()
  })

  test('topics directory and topic detail come from the API', async ({ page }) => {
    await page.goto('/topics')
    await expect(page.getByRole('link', { name: /Getting Started/ })).toBeVisible({ timeout: 30_000 })
    await page.goto('/topics/getting-started')
    await expect(page.getByRole('heading', { name: 'Getting Started' })).toBeVisible()
    await expect(page.getByRole('link', { name: ARTICLE_TITLE })).toBeVisible()
  })

  test('contributors directory lists the imported contributor', async ({ page }) => {
    await page.goto('/contributors')
    await expect(page.getByRole('link', { name: /Decipedia Editorial/ })).toBeVisible({ timeout: 30_000 })
  })

  test('global search returns API results', async ({ page }) => {
    await page.goto('/search?q=decipedia')
    await expect(page.getByRole('link', { name: ARTICLE_TITLE })).toBeVisible({ timeout: 30_000 })
  })

  test('article history shows the imported revision', async ({ page }) => {
    await page.goto(`/articles/${ARTICLE_SLUG}/history`)
    await expect(page.getByText('Initial editorial publication')).toBeVisible({ timeout: 30_000 })
  })

  test('API page headings do not push content down the viewport', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    for (const route of ['/topics', '/contributors']) {
      await page.goto(route)
      const intro = page.locator('main > .page-intro').first()
      const search = page.locator('main > form.explore-search').first()
      await expect(search).toBeVisible({ timeout: 30_000 })
      const introBox = await intro.boundingBox()
      const searchBox = await search.boundingBox()
      expect(introBox).not.toBeNull()
      expect(searchBox).not.toBeNull()
      expect(introBox!.height).toBeLessThan(260)
      expect(searchBox!.y - (introBox!.y + introBox!.height)).toBeLessThan(40)
    }
  })

  test('backend health endpoint is reachable through the app proxy', async ({ request }) => {
    const response = await request.get('/api/content/status')
    expect(response.ok()).toBeTruthy()
    const body = await response.json()
    expect(body.configured).toBe(true)
    expect(body.healthy).toBe(true)
  })

  test('private account routes require the session cookie', async ({ request }) => {
    const response = await request.get('/api/content/me/drafts')
    expect(response.status()).toBe(401)
  })
})
