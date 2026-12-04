import { findTopicId, listArticles } from '../repositories/article-repository.mjs'
import { getTopicBySlug, listRelatedTopics, listTopics, listTopicsByIds } from '../repositories/topic-repository.mjs'
import { toArticleSummary, toTopic } from '../mappers.mjs'
import { notFound } from '../http.mjs'

export function createTopicService(db) {
  return {
    async list(query) {
      const { rows, nextCursor } = await listTopics(db, query)
      return { items: rows.map((row) => toTopic(row)), nextCursor }
    },

    async getBySlug(slug) {
      const row = await getTopicBySlug(db, slug)
      if (!row) return null
      const related = await listRelatedTopics(db, row.id)
      return { topic: toTopic(row), relatedTopics: related.map((r) => toTopic(r)) }
    },

    async listArticles(slug, query) {
      const topic = await getTopicBySlug(db, slug)
      if (!topic) throw notFound('The requested topic does not exist.')
      const { rows, nextCursor, total } = await listArticles(db, { ...query, topicId: topic.id })
      return { items: rows.map(toArticleSummary), nextCursor, total }
    },
  }
}
