import { AppShell } from '../../../app-shell'

export default async function ArticleReviewsPage({ params }: { params: Promise<{ slug: string }> }) {
  await params
  return <AppShell><p className="page-loading">Article reviews are available when API content mode is enabled.</p></AppShell>
}
