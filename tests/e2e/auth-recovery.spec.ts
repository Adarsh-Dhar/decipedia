import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { waitForMailLink } from './helpers/mailpit'

const originalPassword = 'Decipedia-e2e-pass-1'
const updatedPassword = 'Decipedia-e2e-pass-2'

test('signup confirmation, password recovery, update, and login', async ({ page, baseURL }) => {
  const email = `e2e-${randomUUID()}@example.test`

  await page.goto('/auth/sign-up')
  await page.getByLabel('Name').fill('E2E Reader')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(originalPassword)
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByRole('status')).toContainText('confirmation link')

  const confirmationLink = await waitForMailLink(email, 'confirm')
  await page.goto(confirmationLink)
  await expect(page).toHaveURL(new URL('/', baseURL!).toString(), { timeout: 20_000 })

  await page.goto('/auth/login')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(originalPassword)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page).not.toHaveURL(/\/auth\/login/)
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible()

  await page.goto('/auth/forgot-password')
  await page.getByLabel('Email').fill(email)
  await page.getByRole('button', { name: 'Send recovery link' }).click()
  await expect(page.getByRole('status')).toContainText('recovery link')

  const recoveryLink = await waitForMailLink(email, 'reset')
  await page.goto(recoveryLink)
  await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible()
  await page.getByLabel('New password').fill(updatedPassword)
  await page.getByLabel('Confirm new password').fill(updatedPassword)
  await page.getByRole('button', { name: 'Update password' }).click()
  await expect(page).toHaveURL(/\/auth\/login\?recovered=1/)

  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(updatedPassword)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page).not.toHaveURL(/\/auth\/login/)
})
