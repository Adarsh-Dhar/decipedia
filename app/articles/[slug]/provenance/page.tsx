import { AppShell } from '../../../app-shell'

export default async function ArticleProvenancePage({ params }: { params: Promise<{ slug: string }> }) {
  await params
  return <AppShell><p className="page-loading">Article provenance is available when API content mode is enabled.</p></AppShell>
}
