export const SESSION_COOKIE = 'deci_session'

export const sessionCookieOptions = {
  httpOnly: true,
  // Secure only when the request actually arrived over HTTPS — a Secure
  // cookie is silently dropped on plain-http deployments, which would force
  // a fresh wallet sign-in on every visit.
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
  maxAge: 7 * 24 * 60 * 60,
}

export function sessionCookieOptionsFor(request: { nextUrl: { protocol: string }; headers: Headers }) {
  const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim()
  const secure = request.nextUrl.protocol === 'https:' || forwardedProto === 'https'
  return { ...sessionCookieOptions, secure }
}
