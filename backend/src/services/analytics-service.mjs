import { createHash } from 'node:crypto'
import { getArticleBySlug } from '../repositories/article-repository.mjs'
import {
  getArticleViewStats,
  listArticleViewSeries,
  listPlatformViewStats,
  recordArticleView,
} from '../repositories/analytics-repository.mjs'
import { listRevisions } from '../repositories/revision-repository.mjs'
import { notFound } from '../http.mjs'
import { iso } from '../http.mjs'

function viewerHash(request, ownerAddress) {
  const ip = request?.headers?.['x-forwarded-for']?.split(',')[0]?.trim()
    || request?.socket?.remoteAddress
    || 'anonymous'
  const ua = request?.headers?.['user-agent'] || ''
  const secret = process.env.ANALYTICS_HASH_SECRET || 'decipedia-analytics'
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

    // Public aggregate stats for an article.
    async statsForArticle(slug, { days = 30 } = {}) {
      const article = await getArticleBySlug(db, slug)
      if (!article) throw notFound('The requested article does not exist.')
      const bounded = Math.min(Math.max(Number(days) || 30, 1), 365)
      const [stats, series, revisionPage] = await Promise.all([
        getArticleViewStats(db, article.id, { days: bounded }),
        listArticleViewSeries(db, article.id, { days: bounded }),
        listRevisions(db, article.id, { limit: 100 }),
      ])
      return {
        articleSlug: article.slug,
        days: bounded,
        totalViews: stats.total,
        recentViews: stats.recent,
        lastViewDay: stats.lastViewDay ? iso(stats.lastViewDay) : null,
        series: series.map((row) => ({ day: row.day, views: row.views })),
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
