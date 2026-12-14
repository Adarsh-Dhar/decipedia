export type ApiContentPage =
  | 'home' | 'explore' | 'search' | 'topics' | 'topic' | 'contributors' | 'contributor'
  | 'activity' | 'article' | 'article-new' | 'article-edit' | 'history' | 'history-compare' | 'provenance'
  | 'reviews' | 'discussion' | 'proposals' | 'disputes' | 'collaborate' | 'forks' | 'knowledge-graph' | 'moderation'
  | 'settings-notifications' | 'settings-preferences' | 'settings-developer'
  | 'dashboard' | 'contributions' | 'saved' | 'notifications' | 'leaderboard' | 'unsupported'

export function resolveApiContentRoute(pathname: string) {
  const compareMatch = pathname.match(/^\/articles\/([^/]+)\/history\/compare$/)
  const historyMatch = pathname.match(/^\/articles\/([^/]+)\/history$/)
  const editMatch = pathname.match(/^\/articles\/([^/]+)\/edit$/)
  const reviewsMatch = pathname.match(/^\/articles\/([^/]+)\/reviews$/)
  const discussionMatch = pathname.match(/^\/articles\/([^/]+)\/discussion$/)
  const proposalsMatch = pathname.match(/^\/articles\/([^/]+)\/proposals$/)
  const disputesMatch = pathname.match(/^\/articles\/([^/]+)\/disputes$/)
  const collaborateMatch = pathname.match(/^\/articles\/([^/]+)\/collaborate$/)
  const forksMatch = pathname.match(/^\/articles\/([^/]+)\/forks$/)
  const provenanceMatch = pathname.match(/^\/articles\/([^/]+)\/provenance$/)
  const isNewArticle = pathname === '/articles/new'
  const articleMatch = isNewArticle ? null : pathname.match(/^\/articles\/([^/]+)$/)
  const topicMatch = pathname.match(/^\/topics\/([^/]+)$/)
  const contributorMatch = pathname.match(/^\/contributors\/([^/]+)$/)
  const historySlug = historyMatch?.[1] || compareMatch?.[1]
  const articleSlug = articleMatch?.[1] || reviewsMatch?.[1] || discussionMatch?.[1] || proposalsMatch?.[1] || disputesMatch?.[1] || collaborateMatch?.[1] || forksMatch?.[1] || provenanceMatch?.[1]
  const page: ApiContentPage = pathname === '/' ? 'home'
    : pathname === '/explore' ? 'explore'
    : pathname === '/search' ? 'search'
    : pathname === '/topics' ? 'topics'
    : topicMatch ? 'topic'
    : pathname === '/contributors' ? 'contributors'
    : pathname === '/leaderboard' ? 'leaderboard'
    : contributorMatch ? 'contributor'
    : pathname === '/activity' ? 'activity'
    : isNewArticle ? 'article-new'
    : compareMatch ? 'history-compare'
    : historyMatch ? 'history'
    : editMatch ? 'article-edit'
    : reviewsMatch ? 'reviews'
    : discussionMatch ? 'discussion'
    : proposalsMatch ? 'proposals'
    : disputesMatch ? 'disputes'
    : collaborateMatch ? 'collaborate'
    : forksMatch ? 'forks'
    : provenanceMatch ? 'provenance'
    : articleMatch ? 'article'
    : pathname === '/knowledge-graph' ? 'knowledge-graph'
    : pathname === '/moderation' ? 'moderation'
    : pathname === '/settings/notifications' ? 'settings-notifications'
    : pathname === '/settings/preferences' ? 'settings-preferences'
    : pathname === '/settings/developer' ? 'settings-developer'
    : pathname === '/dashboard' ? 'dashboard'
    : pathname === '/contributions' ? 'contributions'
    : pathname === '/saved' ? 'saved'
    : pathname === '/notifications' ? 'notifications'
    : 'unsupported'

  return {
    page,
    slug: topicMatch?.[1] || contributorMatch?.[1] || articleSlug || historySlug || editMatch?.[1] || '',
    articleSlug,
    historySlug,
  }
}

export function shouldUseApiContent(pathname: string) {
  return resolveApiContentRoute(pathname).page !== 'unsupported'
}
