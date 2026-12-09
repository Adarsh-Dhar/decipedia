export function createSessionStore(db) {
  return {
    async isActive(sessionId, address) {
      const result = await db.query(
        `select 1 from content.auth_sessions
          where id = $1 and address = $2 and revoked_at is null and expires_at > now()`,
        [sessionId, address])
      return result.rows.length > 0
    },
  }
}
