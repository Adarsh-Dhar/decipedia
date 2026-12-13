import { AppShell } from '../../../app-shell'

export default async function ArticleDiscussionPage({ params }: { params: Promise<{ slug: string }> }) {
  await params
  return <AppShell><p className="page-loading">Article discussions are available when API content mode is enabled.</p></AppShell>
}
