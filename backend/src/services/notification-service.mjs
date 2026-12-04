import {
  createNotification,
  listNotifications,
  markAllNotificationsRead,
  setNotificationRead,
} from '../repositories/notification-repository.mjs'
import { toNotification } from '../mappers.mjs'
import { notFound } from '../http.mjs'

export function createNotificationService(db) {
  return {
    async list(userId, query) {
      const { rows, nextCursor } = await listNotifications(db, userId, query)
      return { items: rows.map(toNotification), nextCursor }
    },

    async markRead(userId, notificationId, read) {
      const row = await setNotificationRead(db, userId, notificationId, read)
      if (!row) throw notFound('The requested notification does not exist.')
      return { notification: toNotification(row) }
    },

    async markAllRead(userId) {
      const updatedCount = await markAllNotificationsRead(db, userId)
      return { updatedCount }
    },

    async notify(params) {
      await createNotification(db, params)
    },
  }
}
