import { createHash, randomBytes } from 'node:crypto'
import { getArticleBySlug } from '../repositories/article-repository.mjs'
import {
  getArticleEngagementStats,
  getArticleViewStats,
  listArticleEngagementSeries,
  listArticleViewSeries,
  listPlatformViewStats,
  recordArticleView,
  recordEngagementEvent,
} from '../repositories/analytics-repository.mjs'
import { listRevisions } from '../repositories/revision-repository.mjs'
import { badRequest, notFound } from '../http.mjs'
import { iso } from '../http.mjs'

// Per-process salt used when ANALYTICS_HASH_SECRET is not configured, so no
// hardcoded secret ships in the codebase. Viewer hashes remain stable within
// a process lifetime, which is sufficient for daily deduplication.
const PROCESS_SALT = randomBytes(16).toString('hex')

const ENGAGEMENT_EVENTS = new Set([
  'save', 'completion', 'follow', 'discussion', 'proposal', 'accepted-correction', 'revision',
])

// Server-side engagement recording for trusted backend operations
// (discussion posts, proposals, accepted corrections, published revisions).
// The actor key is the contributor's owner address or contributor id; the
// same per-day deduplication rules apply as for client-submitted events, so
// repeated actions cannot inflate counters.
export async function recordEngagementForActor(db, { articleId, event, actorKey }) {
  if (!articleId || !ENGAGEMENT_EVENTS.has(event)) return false
  const secret = process.env.ANALYTICS_HASH_SECRET || PROCESS_SALT
  const viewerHash = createHash('sha256')
    .update(`${secret}|${actorKey || ''}|server|`)
    .digest('hex')
    .slice(0, 32)
  return recordEngagementEvent(db, { articleId, event, viewerHash })
}

function viewerHash(request, ownerAddress) {
  // x-forwarded-for is only trusted when the deployment explicitly says the
  // proxy chain is trusted; otherwise the socket address is used.
  const trustProxy = process.env.TRUST_PROXY === '1' || process.env.ANALYTICS_TRUST_PROXY === '1'
  const ip = (trustProxy ? request?.headers?.['x-forwarded-for']?.split(',')[0]?.trim() : null)
    || request?.socket?.remoteAddress
    || 'anonymous'
  const ua = request?.headers?.['user-agent'] || ''
  const secret = process.env.ANALYTICS_HASH_SECRET || PROCESS_SALT
  return createHash('sha256').update(`${secret}|${ownerAddress || ''}|${ip}|${ua}`).digest('hex').slice(0, 32)
}

export function createAnalyticsService(db) {
  return {
    // Public: record one view (deduplicated per viewer per day).
    async recordView(slug, { request, ownerAddress } = {}) {
      const article = await getArticleBySlug(db, slug)
      if (!article) throw notFound('The requested article does not exist.')
      const counted = await recordArticleView(db, {
        articleId: article.id,
        viewerHash: viewerHash(request, ownerAddress),
      })
      return { articleSlug: article.slug, counted }
    },

    // Public: record one aggregate engagement event (deduplicated per viewer
    // per day per event type).
    async recordEngagement(slug, { event, request, ownerAddress } = {}) {
      const article = await getArticleBySlug(db, slug)
      if (!article) throw notFound('The requested article does not exist.')
      const name = String(event || '')
      if (!ENGAGEMENT_EVENTS.has(name)) {
        throw badRequest(`event must be one of: ${[...ENGAGEMENT_EVENTS].join(', ')}.`)
      }
      const counted = await recordEngagementEvent(db, {
        articleId: article.id,
        event: name,
        viewerHash: viewerHash(request, ownerAddress),
      })
      return { articleSlug: article.slug, event: name, counted }
    },

    // Public aggregate stats for an article.
    async statsForArticle(slug, { days = 30 } = {}) {
      const article = await getArticleBySlug(db, slug)
      if (!article) throw notFound('The requested article does not exist.')
      const bounded = Math.min(Math.max(Number(days) || 30, 1), 365)
      const [stats, series, engagementStats, engagementSeries, revisionPage] = await Promise.all([
        getArticleViewStats(db, article.id, { days: bounded }),
        listArticleViewSeries(db, article.id, { days: bounded }),
        getArticleEngagementStats(db, article.id, { days: bounded }),
        listArticleEngagementSeries(db, article.id, { days: bounded }),
        listRevisions(db, article.id, { limit: 100 }),
      ])
      return {
        articleSlug: article.slug,
        days: bounded,
        totalViews: stats.total,
        recentViews: stats.recent,
        lastViewDay: stats.lastViewDay ? iso(stats.lastViewDay) : null,
        series: series.map((row) => ({ day: row.day, views: row.views })),
        engagement: {
          totals: {
            saves: engagementStats.saves || 0,
            completions: engagementStats.completions || 0,
            follows: engagementStats.follows || 0,
            discussions: engagementStats.discussions || 0,
            proposals: engagementStats.proposals || 0,
            acceptedCorrections: engagementStats.acceptedCorrections || 0,
            revisionEvents: engagementStats.revisionEvents || 0,
          },
          series: engagementSeries,
        },
        revisionCount: revisionPage.rows.length || null,
      }
    },

    // Platform-level view leaderboard (public aggregates only).
    async platformStats({ days = 30, limit = 20 } = {}) {
      const boundedDays = Math.min(Math.max(Number(days) || 30, 1), 365)
      const boundedLimit = Math.min(Math.max(Number(limit) || 20, 1), 100)
      const items = await listPlatformViewStats(db, { days: boundedDays, limit: boundedLimit })
      return {
        days: boundedDays,
        items: items.map((row) => ({ articleSlug: row.articleSlug, title: row.title, views: row.views })),
      }
    },
  }
}
