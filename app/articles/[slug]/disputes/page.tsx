import { AppShell } from '../../../app-shell'

export default async function ArticleDisputesPage({ params }: { params: Promise<{ slug: string }> }) {
  await params
  return <AppShell><p className="page-loading">Claim disputes are available when API content mode is enabled.</p></AppShell>
}
