import { decodeCursor, encodeCursor } from '../pagination/cursor.mjs'

const NOTIFICATION_SELECT = `
  select id, title, body, target_url as "targetUrl", created_at as "createdAt", created_at::text as "createdCursor", read_at as "readAt"
  from content.notifications
`

export async function listNotifications(db, userId, { unreadOnly = false, cursor: rawCursor, limit = 20 }) {
  const cursor = decodeCursor(rawCursor, 'notifications')
  const params = [userId]
  const clauses = ['recipient_user_id = $1::uuid']
  if (unreadOnly) clauses.push('read_at is null')
  if (cursor) {
    params.push(cursor.v, cursor.id)
    clauses.push(`(created_at < $${params.length - 1}::timestamptz or (created_at = $${params.length - 1}::timestamptz and id < $${params.length}::uuid))`)
  }
  params.push(limit + 1)
  const result = await db.query(
    `${NOTIFICATION_SELECT} where ${clauses.join(' and ')}
     order by created_at desc, id desc
     limit $${params.length}`,
    params,
  )
  const rows = result.rows.slice(0, limit)
  const last = rows[rows.length - 1]
  const nextCursor = result.rows.length > limit && last
    ? encodeCursor({ k: 'notifications', v: last.createdCursor, id: last.id })
    : null
  return { rows, nextCursor }
}

export async function createNotification(dbOrClient, { recipientUserId, title, body, targetUrl = null, sourceEventId = null }) {
  const result = await dbOrClient.query(
    `insert into content.notifications (recipient_user_id, title, body, target_url, source_event_id)
     values ($1::uuid, $2, $3, $4, $5::uuid)
     returning id`,
    [recipientUserId, title, body, targetUrl, sourceEventId],
  )
  return result.rows[0].id
}

export async function setNotificationRead(db, userId, notificationId, read) {
  const result = await db.query(
    `update content.notifications
        set read_at = case when $1::boolean then coalesce(read_at, now()) else null end
      where id = $2::uuid and recipient_user_id = $3::uuid
      returning id, title, body, target_url as "targetUrl", created_at as "createdAt", created_at::text as "createdCursor", read_at as "readAt"`,
    [read, notificationId, userId],
  )
  return result.rows[0] || null
}

export async function markAllNotificationsRead(db, userId) {
  const result = await db.query(
    `update content.notifications set read_at = now()
      where recipient_user_id = $1::uuid and read_at is null`,
    [userId],
  )
  return result.rowCount || 0
}
