import 'server-only'

const hits = new Map<string, number[]>()

export function rateLimit(key: string, { windowMs, max }: { windowMs: number; max: number }): boolean {
  const now = Date.now()
  const recent = (hits.get(key) ?? []).filter((t) => t > now - windowMs)
  if (recent.length >= max) { hits.set(key, recent); return false }
  recent.push(now)
  hits.set(key, recent)
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => t > now - windowMs)) hits.delete(k)
  return true
}

export function clientKey(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  return forwarded || request.headers.get('x-real-ip') || 'unknown'
}
