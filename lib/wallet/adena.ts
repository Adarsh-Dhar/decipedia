import type { GnoPublishCall, GnoPublishResult, GnoWalletAccount, GnoWalletAdapter } from './types'
import { appConfig } from '@/lib/app-config'

function adena() {
  if (typeof window === 'undefined') return undefined
  return window.adena
}

function assertAdena() {
  const wallet = adena()
  if (!wallet) throw new Error('Adena wallet is not installed.')
  return wallet
}

function isAlreadyConfigured(response: { type?: string; message?: string }) {
  const type = String(response.type || '').toUpperCase()
  const message = String(response.message || '').toLowerCase()
  return type.includes('ALREADY') || type.includes('EXIST') || /already|exists|previously added/.test(message)
}

function walletDebug(stage: string, details: Record<string, unknown>) {
  console.info(`[Adena] ${stage}`, details)
}

function responseError(operation: string, response: { code?: number; status?: string; type?: string; message?: string }) {
  const detail = [response.type, response.message, `code=${response.code}`, response.status].filter(Boolean).join('; ')
  return new Error(`Adena ${operation} failed: ${detail || 'unknown wallet response'}`)
}

export class AdenaWalletAdapter implements GnoWalletAdapter {
  isAvailable(): boolean {
    return typeof window !== 'undefined' && Boolean(window.adena)
  }

  async connect(): Promise<GnoWalletAccount> {
    const wallet = assertAdena()
    const chainId = appConfig.chainId
    const rpcUrl = appConfig.rpcUrl
    const startedAt = performance.now()
    walletDebug('connect:start', { chainId, rpcUrl, network: appConfig.network })
    // Establish the dApp/domain connection before any network or account call.
    // Adena returns NOT_CONNECTED when AddNetwork is requested first.
    walletDebug('connect:AddEstablish:request', { site: 'Decipedia' })
    let connection
    try {
      connection = await wallet.AddEstablish('Decipedia')
    } catch (error) {
      walletDebug('connect:AddEstablish:throw', { elapsedMs: Math.round(performance.now() - startedAt), error: String(error) })
      throw new Error(`Adena AddEstablish failed: ${error instanceof Error ? error.message : String(error)}`)
    }
    walletDebug('connect:AddEstablish:response', { elapsedMs: Math.round(performance.now() - startedAt), code: connection.code, status: connection.status, type: connection.type, message: connection.message })
    if (connection.code !== 0 && !isAlreadyConfigured(connection)) {
      throw responseError('AddEstablish', connection)
    }

    // When Local/dev is already selected in Adena, do not re-register it on
    // every connect. Adena validates the RPC during AddNetwork and can time
    // out on a healthy loopback node even though the selected network works.
    const selectedAccount = await this.getAccount()
    walletDebug('connect:selected-account', { elapsedMs: Math.round(performance.now() - startedAt), address: selectedAccount.address, chainId: selectedAccount.chainId })
    if (!chainId || selectedAccount.chainId === chainId) return selectedAccount

    if (chainId && rpcUrl) {
      await ensureAdenaNetwork({ chainId, rpcUrl, chainName: appConfig.network === 'Network not configured' ? 'Decipedia Local' : appConfig.network })
    }
    walletDebug('connect:complete', { elapsedMs: Math.round(performance.now() - startedAt) })
    return this.getAccount()
  }

  async getAccount(): Promise<GnoWalletAccount> {
    const wallet = assertAdena()
    walletDebug('GetAccount:request', {})
    let response
    try {
      response = await wallet.GetAccount()
    } catch (error) {
      walletDebug('GetAccount:throw', { error: String(error) })
      throw new Error(`Adena GetAccount failed: ${error instanceof Error ? error.message : String(error)}`)
    }
    walletDebug('GetAccount:response', { code: response.code, status: response.status, type: response.type, message: response.message, chainId: response.data?.chainId })
    const address = response.data?.address
    const chainId = response.data?.chainId
    if (response.code !== 0 || !address || !chainId) {
      throw responseError('GetAccount', response)
    }
    return { address, chainId }
  }

  async publishArticle(call: GnoPublishCall): Promise<GnoPublishResult> {
    const wallet = assertAdena()
    const account = await this.getAccount()
    if (account.chainId !== call.chainId) {
      throw new Error(`Wrong network. Expected ${call.chainId}, got ${account.chainId}.`)
    }

    const response = await wallet.DoContract({
      messages: [
        {
          type: '/vm.m_call',
          value: {
            caller: account.address,
            send: '',
            pkg_path: call.realmPath,
            func: call.functionName,
            args: call.args,
          },
        },
      ],
      memo: call.memo,
      networkInfo: {
        chainId: call.chainId,
        rpcUrl: call.rpcUrl,
      },
    }, { withNotification: true, isVisibleResult: true })

    const hash = response.data?.hash
    if (response.code !== 0 || response.status !== 'success' || !hash) {
      throw new Error(response.message || 'The transaction was not submitted.')
    }
    return { transactionHash: hash, height: response.data?.height }
  }

  async disconnect(): Promise<void> {
    // Adena owns the wallet session; Decipedia only clears local UI state.
  }
}

export async function ensureAdenaNetwork(options: { chainId: string; rpcUrl: string; chainName: string }) {
  const wallet = assertAdena()
  walletDebug('AddNetwork:request', options)
  try {
    const response = await wallet.AddNetwork(options)
    walletDebug('AddNetwork:response', { code: response.code, status: response.status, type: response.type, message: response.message })
    if (response.code !== 0 && !isAlreadyConfigured(response)) {
      throw responseError('AddNetwork', response)
    }
  } catch (error) {
    walletDebug('AddNetwork:throw', { error: String(error) })
    if (error instanceof Error && /already|exists|previously added/i.test(error.message)) return
    throw new Error(`Adena AddNetwork failed: ${error instanceof Error ? error.message : String(error)}`)
  }
}
