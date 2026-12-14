// Bearer-token extraction for the developer API namespace. Wallet sessions use
// the same Authorization header but carry session tokens, not `dcp_live_`
// keys — only tokens matching the key shape are treated as API keys.

export function extractApiKeyToken(request) {
  const authorization = request?.headers?.authorization
  const match = typeof authorization === 'string' ? /^Bearer\s+(\S+)\s*$/i.exec(authorization) : null
  const token = match?.[1] || ''
  return token.startsWith('dcp_live_') ? token : null
}
