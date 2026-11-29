import { expect } from '@playwright/test'

const mailpitUrl = process.env.MAILPIT_URL ?? 'http://127.0.0.1:54324'

type MailSummary = {
  ID: string
  To?: Array<{ Address?: string }>
}

type MailDetail = {
  Text?: string
  HTML?: string
}

export async function waitForMailLink(email: string, subjectFragment: string) {
  let link: string | undefined

  await expect.poll(async () => {
    const response = await fetch(`${mailpitUrl}/api/v1/messages?limit=50`)
    if (!response.ok) throw new Error(`Mailpit returned HTTP ${response.status}`)
    const payload = await response.json() as { messages?: MailSummary[] }
    const summaries = payload.messages ?? []

    for (const summary of summaries) {
      if (!summary.To?.some((recipient) => recipient.Address?.toLowerCase() === email.toLowerCase())) continue
      const detailResponse = await fetch(`${mailpitUrl}/api/v1/message/${encodeURIComponent(summary.ID)}`)
      if (!detailResponse.ok) continue
      const detail = await detailResponse.json() as MailDetail
      const body = `${detail.HTML ?? ''}\n${detail.Text ?? ''}`
      if (!body.toLowerCase().includes(subjectFragment.toLowerCase())) continue

      const href = body.match(/href=["']([^"']+)["']/i)?.[1]
      const rawUrl = href ?? body.match(/https?:\/\/[^\s<>"']+/)?.[0]
      if (rawUrl) {
        link = rawUrl.replaceAll('&amp;', '&').replaceAll('&#x3D;', '=').replaceAll('&quot;', '"')
        return link
      }
    }

    return undefined
  }, { timeout: 30_000, intervals: [250, 500, 1_000] }).toBeTruthy()

  return link!
}
