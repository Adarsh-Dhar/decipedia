export type ApiContentPage =
  | 'home' | 'explore' | 'search' | 'topics' | 'topic' | 'contributors' | 'contributor'
  | 'activity' | 'article' | 'article-new' | 'article-edit' | 'history' | 'history-compare' | 'provenance'
  | 'reviews' | 'discussion' | 'proposals' | 'disputes' | 'collaborate' | 'forks' | 'knowledge-graph' | 'moderation'
  | 'communities' | 'community' | 'learning-paths' | 'learning-path' | 'governance' | 'governance-proposal'
  | 'settings-notifications' | 'settings-preferences' | 'settings-developer'
  | 'dashboard' | 'contributions' | 'saved' | 'notifications' | 'leaderboard' | 'unsupported'
  | 'transparency' | 'knowledge-gaps' | 'entities' | 'entity' | 'watchlist'
  | 'article-claims' | 'article-transparency' | 'article-analytics' | 'article-archive' | 'article-translations' | 'article-read'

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
  const claimsMatch = pathname.match(/^\/articles\/([^/]+)\/claims$/)
  const articleTransparencyMatch = pathname.match(/^\/articles\/([^/]+)\/transparency$/)
  const articleAnalyticsMatch = pathname.match(/^\/articles\/([^/]+)\/analytics$/)
  const articleArchiveMatch = pathname.match(/^\/articles\/([^/]+)\/archive$/)
  const articleTranslationsMatch = pathname.match(/^\/articles\/([^/]+)\/translations$/)
  const articleReadMatch = pathname.match(/^\/articles\/([^/]+)\/read$/)
  const entityMatch = pathname.match(/^\/entities\/([^/]+)$/)
  const isNewArticle = pathname === '/articles/new'
  const articleMatch = isNewArticle ? null : pathname.match(/^\/articles\/([^/]+)$/)
  const topicMatch = pathname.match(/^\/topics\/([^/]+)$/)
  const contributorMatch = pathname.match(/^\/contributors\/([^/]+)$/)
  const communityMatch = pathname.match(/^\/communities\/([^/]+)$/)
  const learningPathMatch = pathname.match(/^\/learning-paths\/([^/]+)$/)
  const governanceProposalMatch = pathname.match(/^\/governance\/([^/]+)$/)
  const historySlug = historyMatch?.[1] || compareMatch?.[1]
  const articleSlug = articleMatch?.[1] || reviewsMatch?.[1] || discussionMatch?.[1] || proposalsMatch?.[1] || disputesMatch?.[1] || collaborateMatch?.[1] || forksMatch?.[1] || provenanceMatch?.[1] || claimsMatch?.[1] || articleTransparencyMatch?.[1] || articleAnalyticsMatch?.[1] || articleArchiveMatch?.[1] || articleTranslationsMatch?.[1] || articleReadMatch?.[1]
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
    : claimsMatch ? 'article-claims'
    : articleTransparencyMatch ? 'article-transparency'
    : articleAnalyticsMatch ? 'article-analytics'
    : articleArchiveMatch ? 'article-archive'
    : articleTranslationsMatch ? 'article-translations'
    : articleReadMatch ? 'article-read'
    : articleMatch ? 'article'
    : pathname === '/communities' ? 'communities'
    : communityMatch ? 'community'
    : pathname === '/learning-paths' ? 'learning-paths'
    : learningPathMatch ? 'learning-path'
    : pathname === '/governance' ? 'governance'
    : governanceProposalMatch ? 'governance-proposal'
    : pathname === '/knowledge-graph' ? 'knowledge-graph'
    : pathname === '/moderation' ? 'moderation'
    : pathname === '/transparency' ? 'transparency'
    : pathname === '/knowledge-gaps' ? 'knowledge-gaps'
    : pathname === '/entities' ? 'entities'
    : entityMatch ? 'entity'
    : pathname === '/watchlist' ? 'watchlist'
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
    slug: topicMatch?.[1] || contributorMatch?.[1] || communityMatch?.[1] || learningPathMatch?.[1] || governanceProposalMatch?.[1] || entityMatch?.[1] || articleSlug || historySlug || editMatch?.[1] || '',
    articleSlug,
    historySlug,
  }
}

export function shouldUseApiContent(pathname: string) {
  return resolveApiContentRoute(pathname).page !== 'unsupported'
}
