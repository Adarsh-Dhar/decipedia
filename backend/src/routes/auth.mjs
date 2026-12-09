import { forbidden, readJsonBody, serviceUnavailable } from '../http.mjs'

export function match(method, segments) {
  if (segments[0] !== 'auth' || method !== 'POST' || segments.length !== 2) return null
  if (segments[1] === 'challenge') return { name: 'challenge' }
  if (segments[1] === 'verify') return { name: 'verify' }
  return null
}

export async function handle(ctx, matched) {
  if (!ctx.services.auth) throw serviceUnavailable('Wallet login is not configured.')
  if (!ctx.services.auth.isInternalCaller(ctx.request.headers['x-internal-key'])) {
    throw forbidden('Direct access to this endpoint is not allowed.')
  }
  const body = await readJsonBody(ctx.request)
  if (matched.name === 'challenge') {
    return { status: 201, body: await ctx.services.auth.createChallenge({ address: body?.address }) }
  }
  return {
    status: 200,
    body: await ctx.services.auth.verify({
      address: body?.address, nonce: body?.nonce, secret: body?.secret, transactionHash: body?.transactionHash,
    }),
  }
}
