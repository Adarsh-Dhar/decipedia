import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { waitForMailLink } from './helpers/mailpit'
import { isApiContentMode } from './helpers/mode'

// These flows exercise the demo-mode editor and local account UI; they are
// skipped when the suite runs in API content mode.
const DEMO_MODE_ONLY = isApiContentMode()

const originalPassword = 'Decipedia-e2e-pass-1'
const updatedPassword = 'Decipedia-e2e-pass-2'

async function signUp(page: Page, email: string, password: string, name: string) {
  await page.goto('/auth/sign-up')
  await page.getByLabel('Name').fill(name)
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByRole('status')).toContainText('confirmation link', { timeout: 30_000 })

  const confirmationLink = await waitForMailLink(email, 'confirm')
  await page.goto(confirmationLink)
  await expect(page).toHaveURL(/\/$/, { timeout: 20_000 })
}

async function signIn(page: Page, email: string, password: string) {
  await page.goto('/auth/login')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page).not.toHaveURL(/\/auth\/login/)
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
}

async function signOut(page: Page) {
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible()
}

test('signup confirmation, password recovery, update, and login', async ({ page }) => {
  test.skip(DEMO_MODE_ONLY, 'requires demo content mode')
  test.setTimeout(120_000)
  const email = `e2e-${randomUUID()}@example.test`

  await signUp(page, email, originalPassword, 'E2E Reader')

  await signIn(page, email, originalPassword)
  await signOut(page)

  await page.goto('/auth/forgot-password')
  await page.getByLabel('Email').fill(email)
  await page.getByRole('button', { name: 'Send recovery link' }).click()
  await expect(page.getByRole('status')).toContainText('recovery link', { timeout: 30_000 })

  const recoveryLink = await waitForMailLink(email, 'reset')
  await page.goto(recoveryLink)
  await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible()
  await page.getByRole('textbox', { name: 'New password', exact: true }).fill(updatedPassword)
  await page.getByRole('textbox', { name: 'Confirm new password', exact: true }).fill(updatedPassword)
  await page.getByRole('button', { name: 'Update password' }).click()
  await expect(page).toHaveURL(/\/auth\/login\?recovered=1/)

  await signIn(page, email, updatedPassword)

  // Profile persistence
  await page.goto('/settings/profile')
  await expect(page.getByRole('button', { name: 'Save profile' })).toBeVisible()
  await page.getByLabel('Display name').fill('E2E Test Contributor')
  await page.getByLabel('About you').fill('Testing Supabase profile persistence.')
  await page.getByRole('button', { name: 'Save profile' }).click()
  await expect(page.getByRole('status')).toContainText('Profile saved to your account.')

  await page.reload()
  await expect(page.getByLabel('Display name')).toHaveValue('E2E Test Contributor')

  // Draft creation and persistence
  await page.goto('/articles/new')
  await expect(page.getByText('Ready to draft')).toBeVisible()
  await page.getByPlaceholder('Give your article a clear title').fill('E2E Supabase Draft')
  await page.getByLabel('Article summary').fill('Testing persistent account drafts.')
  await page.getByLabel('Article content in Markdown').fill('This draft should remain available after reloading.')
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByText('Draft saved to your account.')).toBeVisible()

  await page.reload()
  await expect(page.getByPlaceholder('Give your article a clear title')).toHaveValue('E2E Supabase Draft')

  // Bookmark persistence
  await page.goto('/articles/understanding-zero-knowledge-proofs')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Saved', exact: true })).toBeVisible()

  await page.goto('/saved')
  await expect(page.getByRole('link', { name: 'Understanding zero-knowledge proofs' })).toBeVisible()

  // Preference persistence
  await page.goto('/settings/preferences')
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  await page.getByRole('button', { name: 'Toggle theme' }).click()
  await expect(page.getByText('Appearance preference saved to your account.')).toBeVisible()
})

test('account drafts and bookmarks are isolated between users', async ({ page }) => {
  test.skip(DEMO_MODE_ONLY, 'requires demo content mode')
  test.setTimeout(120_000)
  const userA = `e2e-a-${randomUUID()}@example.test`
  const userB = `e2e-b-${randomUUID()}@example.test`
  const password = 'Decipedia-e2e-pass-1'

  // User A signs up, confirms, and signs in.
  await signUp(page, userA, password, 'E2E User A')
  await signIn(page, userA, password)

  // User A saves a private draft and records its editor URL.
  await page.goto('/articles/new')
  await expect(page.getByText('Ready to draft')).toBeVisible()
  await page.getByPlaceholder('Give your article a clear title').fill('User A private draft')
  await page.getByLabel('Article summary').fill('Draft that belongs to user A.')
  await page.getByLabel('Article content in Markdown').fill('Private content of user A.')
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByText('Draft saved to your account.')).toBeVisible()
  const draftUrl = page.url()
  expect(draftUrl).toContain('draft=')

  // User A saves a bookmark.
  await page.goto('/articles/understanding-zero-knowledge-proofs')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Saved', exact: true })).toBeVisible()
  await signOut(page)

  // User B signs up, confirms, and signs in.
  await signUp(page, userB, password, 'E2E User B')
  await signIn(page, userB, password)

  // User B cannot load user A's draft, even with its direct URL.
  const draftsResponse = page.waitForResponse(
    (response) => response.url().includes('/rest/v1/drafts') && response.request().method() === 'GET',
    { timeout: 20_000 },
  )
  await page.goto(draftUrl)
  await draftsResponse
  await expect(page.getByPlaceholder('Give your article a clear title')).toHaveValue('')
  await expect(page.getByLabel('Article summary')).toHaveValue('')
  await expect(page.getByLabel('Article content in Markdown')).toHaveValue('')

  // User B's saved list does not contain user A's bookmark.
  const bookmarksResponse = page.waitForResponse(
    (response) => response.url().includes('/rest/v1/bookmarks') && response.request().method() === 'GET',
    { timeout: 20_000 },
  )
  await page.goto('/saved')
  await bookmarksResponse
  await expect(page.getByText('No saved articles yet')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Understanding zero-knowledge proofs' })).toHaveCount(0)
})
