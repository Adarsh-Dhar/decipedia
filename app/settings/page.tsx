import { AppShell } from '../app-shell'
import { SimpleView } from '../decipedia-app'

export default function SettingsPage() {
  return <AppShell><SimpleView path="/settings/profile" /></AppShell>
}
