export interface GnoWalletAccount {
  address: string
  chainId: string
}

export interface GnoPublishCall {
  chainId: string
  rpcUrl: string
  realmPath: string
  functionName: 'PublishArticle' | 'PublishReviewedRevision' | 'ForkArticle'
  args: string[]
  memo: string
}

export interface GnoPublishResult {
  transactionHash: string
  height?: string
}

export interface GnoLoginCall {
  chainId: string
  rpcUrl: string
  realmPath: string
  nonce: string
}

export interface GnoWalletAdapter {
  isAvailable(): boolean
  connect(): Promise<GnoWalletAccount>
  getAccount(): Promise<GnoWalletAccount>
  publishArticle(call: GnoPublishCall): Promise<GnoPublishResult>
  attestLogin(call: GnoLoginCall): Promise<{ transactionHash: string }>
  disconnect(): Promise<void>
}
