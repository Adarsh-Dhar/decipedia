import { listActivity } from '../repositories/activity-repository.mjs'
import { toActivityEvent, toContribution } from '../mappers.mjs'
import { badRequest } from '../http.mjs'

const EVENT_TYPES = ['article-created', 'article-updated', 'revision-published']

export function createActivityService(db) {
  return {
    async list(query) {
      const { rows, nextCursor } = await listActivity(db, query)
      return { items: rows.map(toActivityEvent), nextCursor }
    },

    async listContributions(contributorId, query) {
      const { rows, nextCursor } = await listActivity(db, { ...query, actorId: contributorId })
      return { items: rows.map(toContribution), nextCursor }
    },
  }
}
