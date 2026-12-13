import { describe, expect, it } from 'vitest'
import { resolveApiContentRoute, shouldUseApiContent } from '../lib/config/api-routes'

describe('API content route resolution', () => {
  it.each([
    ['/', 'home'], ['/explore', 'explore'], ['/search', 'search'], ['/topics', 'topics'],
    ['/topics/security', 'topic'], ['/contributors', 'contributors'], ['/contributors/alice', 'contributor'],
    ['/activity', 'activity'], ['/articles/new', 'article-new'], ['/articles/alice/edit', 'article-edit'],
    ['/articles/alice/history', 'history'], ['/articles/alice/history/compare', 'history-compare'],
    ['/articles/alice', 'article'], ['/dashboard', 'dashboard'], ['/contributions', 'contributions'],
    ['/saved', 'saved'], ['/notifications', 'notifications'], ['/leaderboard', 'leaderboard'],
    ['/articles/alice/reviews', 'reviews'], ['/articles/alice/discussion', 'discussion'],
    ['/knowledge-graph', 'knowledge-graph'], ['/settings/notifications', 'settings-notifications'],
    ['/settings/preferences', 'settings-preferences'],
  ] as const)('resolves %s to %s', (path, expected) => {
    expect(resolveApiContentRoute(path).page).toBe(expected)
    expect(shouldUseApiContent(path)).toBe(true)
  })

  it('does not mistake new, edit, or comparison paths for article details', () => {
    expect(resolveApiContentRoute('/articles/new')).toMatchObject({ page: 'article-new', articleSlug: undefined })
    expect(resolveApiContentRoute('/articles/example/edit')).toMatchObject({ page: 'article-edit', articleSlug: undefined, slug: 'example' })
    expect(resolveApiContentRoute('/articles/example/history/compare')).toMatchObject({ page: 'history-compare', historySlug: 'example', articleSlug: undefined })
  })

  it('keeps static settings, about, and auth pages out of API content', () => {
    for (const path of ['/about', '/settings', '/settings/profile', '/settings/wallet', '/auth/login']) {
      expect(shouldUseApiContent(path)).toBe(false)
    }
  })
})
