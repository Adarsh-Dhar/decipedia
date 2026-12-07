import { z } from 'zod'

const optionalUrl = z.preprocess(
  (value) => typeof value === 'string' && value.trim() === '' ? undefined : value,
  z.url({ protocol: /^https?$/, error: 'URL must be a valid HTTP or HTTPS URL.' }).optional(),
)

const configSchema = z.object({
  contentMode: z.enum(['demo', 'api']),
  accountMode: z.enum(['local', 'wallet']),
  backendApiUrl: optionalUrl,
  networkLabel: z.string().trim().min(1).optional(),
  rpcUrl: optionalUrl,
  chainId: z.string().trim().min(1).optional(),
  articleRealm: z.string().trim().min(1).optional(),
  transactionDomains: z.array(z.string().trim().min(1)),
})

export function loadAppConfig(
  env: Record<string, string | undefined>,
  nodeEnv = 'development',
) {
  const configuredContentMode = env.NEXT_PUBLIC_CONTENT_MODE?.trim()
  if (nodeEnv === 'production' && !configuredContentMode) {
    throw new Error('NEXT_PUBLIC_CONTENT_MODE must be explicitly set in production.')
  }

  const result = configSchema.safeParse({
    contentMode: configuredContentMode || 'demo',
    accountMode: env.NEXT_PUBLIC_ACCOUNT_MODE?.trim() || 'wallet',
    backendApiUrl: env.BACKEND_API_URL,
    networkLabel: env.NEXT_PUBLIC_GNO_NETWORK_LABEL?.trim() || undefined,
    rpcUrl: env.NEXT_PUBLIC_GNO_RPC_URL,
    chainId: env.NEXT_PUBLIC_GNO_CHAIN_ID,
    articleRealm: env.NEXT_PUBLIC_GNO_ARTICLE_REALM,
    transactionDomains: (env.NEXT_PUBLIC_GNOCONNECT_TX_DOMAINS || '')
      .split(',')
      .map((domain) => domain.trim())
      .filter(Boolean),
  })

  if (!result.success) {
    const fields = [...new Set(result.error.issues.map((issue) => issue.path.join('.')))]
    throw new Error(`Invalid Decipedia configuration: ${fields.join(', ')}.`)
  }

  const config = result.data
  // BACKEND_API_URL is server-only (no NEXT_PUBLIC_ prefix), so it is absent
  // from client bundles — only enforce it where the API proxy runs.
  if (config.contentMode === 'api' && !config.backendApiUrl && typeof window === 'undefined') {
    throw new Error('API content mode requires BACKEND_API_URL to be configured.')
  }

  return {
    name: 'Decipedia',
    contentMode: config.contentMode,
    accountMode: config.accountMode,
    backendApiConfigured: Boolean(config.backendApiUrl),
    apiBaseUrlConfigured: Boolean(config.backendApiUrl),
    network: config.networkLabel || 'Network not configured',
    networkConfigured: Boolean(config.rpcUrl && config.chainId),
    rpcUrl: config.rpcUrl,
    chainId: config.chainId,
    articleRealm: config.articleRealm,
    transactionDomains: config.transactionDomains,
  } as const
}

export const appConfig = loadAppConfig({
  NEXT_PUBLIC_CONTENT_MODE: process.env.NEXT_PUBLIC_CONTENT_MODE,
  NEXT_PUBLIC_ACCOUNT_MODE: process.env.NEXT_PUBLIC_ACCOUNT_MODE,
  NEXT_PUBLIC_GNO_NETWORK_LABEL: process.env.NEXT_PUBLIC_GNO_NETWORK_LABEL,
  NEXT_PUBLIC_GNO_RPC_URL: process.env.NEXT_PUBLIC_GNO_RPC_URL,
  NEXT_PUBLIC_GNO_CHAIN_ID: process.env.NEXT_PUBLIC_GNO_CHAIN_ID,
  NEXT_PUBLIC_GNO_ARTICLE_REALM: process.env.NEXT_PUBLIC_GNO_ARTICLE_REALM,
  NEXT_PUBLIC_GNOCONNECT_TX_DOMAINS: process.env.NEXT_PUBLIC_GNOCONNECT_TX_DOMAINS,
  BACKEND_API_URL: process.env.BACKEND_API_URL,
}, process.env.NODE_ENV)
