import type { GnoPublishCall, GnoPublishResult, GnoWalletAccount, GnoWalletAdapter } from './types'

function adena() {
  if (typeof window === 'undefined') return undefined
  return window.adena
}

function assertAdena() {
  const wallet = adena()
  if (!wallet) throw new Error('Adena wallet is not installed.')
  return wallet
}

export class AdenaWalletAdapter implements GnoWalletAdapter {
  isAvailable(): boolean {
    return typeof window !== 'undefined' && Boolean(window.adena)
  }

  async connect(): Promise<GnoWalletAccount> {
    const wallet = assertAdena()
    const chainId = process.env.NEXT_PUBLIC_GNO_CHAIN_ID
    const rpcUrl = process.env.NEXT_PUBLIC_GNO_RPC_URL
    if (chainId && rpcUrl) {
      await ensureAdenaNetwork({ chainId, rpcUrl, chainName: process.env.NEXT_PUBLIC_GNO_NETWORK_LABEL || 'Decipedia Local' })
    }
    const connection = await wallet.AddEstablish('Decipedia', chainId ? [chainId] : undefined)
    if (connection.code !== 0 && connection.type !== 'ALREADY_CONNECTED') {
      throw new Error(connection.message || 'Adena could not connect to Decipedia.')
    }
    return this.getAccount()
  }

  async getAccount(): Promise<GnoWalletAccount> {
    const wallet = assertAdena()
    const response = await wallet.GetAccount()
    const address = response.data?.address
    const chainId = response.data?.chainId
    if (response.code !== 0 || !address || !chainId) {
      throw new Error(response.message || 'Could not retrieve the Adena account.')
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
  const response = await wallet.AddNetwork(options)
  if (response.code !== 0 && response.type !== 'ALREADY_EXISTS') {
    throw new Error(response.message || 'Adena could not add the Decipedia network.')
  }
}
