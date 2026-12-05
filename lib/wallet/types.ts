export interface GnoWalletAccount {
  address: string
  chainId: string
}

export interface GnoPublishCall {
  chainId: string
  rpcUrl: string
  realmPath: string
  functionName: 'PublishArticle'
  args: string[]
  memo: string
}

export interface GnoPublishResult {
  transactionHash: string
  height?: string
}

export interface GnoWalletAdapter {
  isAvailable(): boolean
  connect(): Promise<GnoWalletAccount>
  getAccount(): Promise<GnoWalletAccount>
  publishArticle(call: GnoPublishCall): Promise<GnoPublishResult>
  disconnect(): Promise<void>
}
