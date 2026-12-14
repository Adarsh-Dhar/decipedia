import { iso } from './http.mjs'

function str(value, fallback = '') {
  return value === null || value === undefined ? fallback : String(value)
}

function nullable(value) {
  return value === null || value === undefined || value === '' ? null : value
}

export function toArticleSummary(row) {
  return {
    id: str(row.id),
    slug: str(row.slug),
    title: str(row.title),
    summary: str(row.summary),
    topic: str(row.topic),
    topicSlug: nullable(row.topicSlug),
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    author: str(row.author, 'Unknown'),
    authorUsername: nullable(row.authorUsername),
    language: nullable(row.language) || 'en',
    updatedAt: iso(row.updatedAt) || new Date(0).toISOString(),
    readingTime: Math.max(1, Number(row.readingTime) || 1),
    revisions: Math.max(1, Number(row.revisions) || 1),
    verificationStatus: row.verificationStatus || 'unverified',
    contentHash: nullable(row.contentHash),
  }
}

export function toArticleDetail(row) {
  return {
    ...toArticleSummary(row),
    createdAt: iso(row.createdAt),
    content: str(row.content),
    references: Array.isArray(row.referenceUrls) ? row.referenceUrls.map(String) : [],
    transactionHash: nullable(row.transactionHash),
  }
}

export function toTopic(row, articleCount) {
  return {
    slug: str(row.slug),
    name: str(row.name),
    description: str(row.description),
    articleCount: articleCount === undefined ? Number(row.articleCount) || 0 : articleCount,
    icon: nullable(row.icon),
  }
}

export function toContributor(row) {
  const hasStats = row.verifiedArticles !== undefined || row.verified_articles !== undefined
  const reputation = !hasStats
    ? null
    : {
        verifiedArticles: Number(row.verifiedArticles ?? row.verified_articles) || 0,
        verifiedRevisions: Number(row.verifiedRevisions ?? row.verified_revisions) || 0,
        reviewsReceived: Number(row.reviewsReceived ?? row.reviews_received) || 0,
        approvalsGiven: Number(row.approvalsGiven ?? row.approvals_given) || 0,
        reviewsGiven: Number(row.reviewsGiven ?? row.reviews_given) || 0,
        consensusMatches: Number(row.consensusMatches ?? row.consensus_matches) || 0,
        discussionContributions: Number(row.discussionContributions ?? row.discussion_contributions) || 0,
        score: Number(row.reputationScore ?? row.reputation_score) || 0,
        // Explained score: weights mirror REPUTATION_SCORE_SQL in
        // contributor-repository.mjs; the decay half-life is 180 days.
        scoreBreakdown: {
          verifiedArticles: Number(row.verifiedArticles ?? row.verified_articles) || 0,
          reviewsReceived: Number(row.reviewsReceived ?? row.reviews_received) || 0,
          approvalsGiven: Number(row.approvalsGiven ?? row.approvals_given) || 0,
          discussionContributions: Number(row.discussionContributions ?? row.discussion_contributions) || 0,
          decayHalfLifeDays: 180,
        },
      }
  return {
    username: str(row.username),
    name: str(row.name),
    bio: nullable(row.bio),
    articles: Number(row.articles) || 0,
    revisions: Number(row.revisions) || 0,
    reputation,
    avatarUrl: nullable(row.avatarUrl),
    walletAddress: nullable(row.walletAddress),
    joinedAt: iso(row.joinedAt),
    websiteUrl: nullable(row.websiteUrl),
  }
}

export function toRevisionSummary(row) {
  return {
    id: str(row.id),
    articleId: str(row.articleId),
    articleSlug: nullable(row.articleSlug) || undefined,
    number: Number(row.revisionNumber),
    author: str(row.author, 'Unknown'),
    authorUsername: nullable(row.authorUsername),
    authorWalletAddress: nullable(row.authorWalletAddress),
    createdAt: iso(row.revisionCreatedAt) || new Date(0).toISOString(),
    summary: str(row.revisionSummary),
    contentHash: str(row.contentHash),
    previousContentHash: nullable(row.previousContentHash),
    transactionHash: nullable(row.transactionHash),
    verificationStatus: row.verificationStatus || 'unverified',
  }
}

export function toRevisionDetail(row) {
  const topicName = str(row.topic)
  return {
    ...toRevisionSummary(row),
    content: str(row.content),
    snapshot: {
      title: str(row.title),
      summary: str(row.summary),
      topic: topicName,
      tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
      content: str(row.content),
      references: Array.isArray(row.referenceUrls) ? row.referenceUrls.map(String) : [],
    },
  }
}

export function toActivityEvent(row) {
  return {
    id: str(row.id),
    type: row.type,
    actor: str(row.actor, 'Unknown'),
    actorUsername: nullable(row.actorUsername),
    articleSlug: str(row.articleSlug),
    createdAt: iso(row.createdAt) || new Date(0).toISOString(),
    summary: str(row.summary),
    transactionHash: nullable(row.transactionHash),
    verificationStatus: row.verificationStatus || 'unverified',
  }
}

export function toNotification(row) {
  return {
    id: str(row.id),
    title: str(row.title),
    body: str(row.body),
    createdAt: iso(row.createdAt) || new Date(0).toISOString(),
    readAt: iso(row.readAt),
    targetUrl: nullable(row.targetUrl),
  }
}

export function toContribution(row) {
  return {
    id: str(row.id),
    type: row.type,
    articleSlug: str(row.articleSlug),
    createdAt: iso(row.createdAt) || new Date(0).toISOString(),
    summary: str(row.summary),
    revisionId: nullable(row.revisionId),
  }
}
