export * from './types'
export { AdenaWalletAdapter, ensureAdenaNetwork } from './adena'

import { AdenaWalletAdapter } from './adena'
import type { GnoWalletAdapter } from './types'

export function getWalletAdapter(): GnoWalletAdapter {
  return new AdenaWalletAdapter()
}
