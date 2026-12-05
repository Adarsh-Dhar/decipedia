import { expect, test } from '@playwright/test'

const apiURL = process.env.STAGING_API_URL?.trim()

test.describe('staging smoke checks', () => {
  test('frontend responds successfully', async ({ page }) => {
    const response = await page.goto('/')
    expect(response?.ok()).toBeTruthy()
  })

  test('backend health responds successfully', async ({ request, baseURL }) => {
    const healthURL = apiURL || new URL('/v1/health', baseURL).toString()
    const response = await request.get(healthURL)
    expect(response.ok()).toBeTruthy()
    expect(await response.json()).toMatchObject({ status: 'ok' })
  })
})
