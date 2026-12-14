import { AppShell } from '../../../app-shell'

export default async function ArticleProposalsPage({ params }: { params: Promise<{ slug: string }> }) {
  await params
  return <AppShell><p className="page-loading">Edit proposals are available when API content mode is enabled.</p></AppShell>
}
