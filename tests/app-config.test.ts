import { describe, expect, it } from 'vitest'
import { loadAppConfig } from '../lib/app-config'

describe('loadAppConfig', () => {
  it('defaults to demo content and wallet accounts', () => {
    const config = loadAppConfig({}, 'development')

    expect(config.contentMode).toBe('demo')
    expect(config.accountMode).toBe('wallet')
    expect(config.network).toBe('Network not configured')
    expect(config.networkConfigured).toBe(false)
  })

  it('requires an explicit content mode in production', () => {
    expect(() => loadAppConfig({}, 'production')).toThrow('NEXT_PUBLIC_CONTENT_MODE must be explicitly set in production.')
  })

  it('rejects unknown content and account modes', () => {
    expect(() => loadAppConfig({ NEXT_PUBLIC_CONTENT_MODE: 'staging' }, 'development'))
      .toThrow('Invalid Decipedia configuration: contentMode.')
    expect(() => loadAppConfig({ NEXT_PUBLIC_ACCOUNT_MODE: 'remote' }, 'development'))
      .toThrow('Invalid Decipedia configuration: accountMode.')
  })

  it('supports wallet accounts independently from API configuration', () => {
    const config = loadAppConfig({
      NEXT_PUBLIC_CONTENT_MODE: 'demo',
      NEXT_PUBLIC_ACCOUNT_MODE: 'wallet',
      BACKEND_API_URL: 'https://api.example.test',
      NEXT_PUBLIC_GNO_NETWORK_LABEL: 'Gno Testnet',
      NEXT_PUBLIC_GNO_RPC_URL: 'https://rpc.example.test',
      NEXT_PUBLIC_GNO_CHAIN_ID: 'gno-test-1',
      NEXT_PUBLIC_GNO_ARTICLE_REALM: 'gno.land/r/example/decipedia',
      NEXT_PUBLIC_GNOCONNECT_TX_DOMAINS: 'gno.land, gnoscan.io',
    }, 'development')

    expect(config.contentMode).toBe('demo')
    expect(config.accountMode).toBe('wallet')
    expect(config.backendApiConfigured).toBe(true)
    expect(config.apiBaseUrlConfigured).toBe(true)
    expect(config.network).toBe('Gno Testnet')
    expect(config.networkConfigured).toBe(true)
    expect(config.transactionDomains).toEqual(['gno.land', 'gnoscan.io'])
  })

  it('requires BACKEND_API_URL for API content mode', () => {
    expect(() => loadAppConfig({ NEXT_PUBLIC_CONTENT_MODE: 'api' }, 'development'))
      .toThrow('API content mode requires BACKEND_API_URL to be configured.')
    expect(loadAppConfig({
      NEXT_PUBLIC_CONTENT_MODE: 'api',
      BACKEND_API_URL: 'https://api.example.test',
    }, 'development').contentMode).toBe('api')
  })

  it('rejects malformed and non-HTTP URLs', () => {
    expect(() => loadAppConfig({ BACKEND_API_URL: 'not-a-url' }, 'development'))
      .toThrow('Invalid Decipedia configuration: backendApiUrl.')
    expect(() => loadAppConfig({ BACKEND_API_URL: 'ftp://api.example.test' }, 'development'))
      .toThrow('Invalid Decipedia configuration: backendApiUrl.')
  })
})
