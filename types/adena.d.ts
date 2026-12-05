export {}

declare global {
  interface Window {
    adena?: {
      AddEstablish(
        name: string,
        chainIds?: string | string[],
      ): Promise<{
        code: number
        status: string
        type: string
        message: string
        data: unknown
      }>

      AddNetwork(options: {
        chainId: string
        rpcUrl: string
        chainName: string
      }): Promise<{
        code: number
        status: string
        type?: string
        message?: string
        data: unknown
      }>

      GetAccount(): Promise<{
        code: number
        status: string
        type?: string
        message?: string
        data?: {
          address?: string
          chainId?: string
          coins?: string
          sequence?: string
        } | null
      }>

      DoContract(
        request: {
          messages: Array<{
            type: '/vm.m_call'
            value: {
              caller: string
              send: string
              pkg_path: string
              func: string
              args: string[]
            }
          }>
          memo?: string
          networkInfo?: {
            chainId: string
            rpcUrl: string
          }
        },
        options?: {
          withNotification?: boolean
          isVisibleResult?: boolean
        },
      ): Promise<{
        code: number
        status: string
        type?: string
        message?: string
        data?: {
          hash?: string
          height?: string
          checkTx?: unknown
          deliverTx?: unknown
        } | null
      }>
    }
  }
}
