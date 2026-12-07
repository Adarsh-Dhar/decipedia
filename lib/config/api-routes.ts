export type ApiContentPage =
  | 'home' | 'explore' | 'search' | 'topics' | 'topic' | 'contributors' | 'contributor'
  | 'activity' | 'article' | 'article-new' | 'article-edit' | 'history' | 'history-compare'
  | 'dashboard' | 'contributions' | 'saved' | 'notifications' | 'leaderboard' | 'unsupported'

export function resolveApiContentRoute(pathname: string) {
  const compareMatch = pathname.match(/^\/articles\/([^/]+)\/history\/compare$/)
  const historyMatch = pathname.match(/^\/articles\/([^/]+)\/history$/)
  const editMatch = pathname.match(/^\/articles\/([^/]+)\/edit$/)
  const isNewArticle = pathname === '/articles/new'
  const articleMatch = isNewArticle ? null : pathname.match(/^\/articles\/([^/]+)$/)
  const topicMatch = pathname.match(/^\/topics\/([^/]+)$/)
  const contributorMatch = pathname.match(/^\/contributors\/([^/]+)$/)
  const historySlug = historyMatch?.[1] || compareMatch?.[1]
  const articleSlug = articleMatch?.[1]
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
    : articleMatch ? 'article'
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
