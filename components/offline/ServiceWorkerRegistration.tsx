'use client'

import { useEffect } from 'react'

// Registers the offline service worker. The worker only caches public
// article content and static assets — never authenticated responses.
export function ServiceWorkerRegistration() {
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
    if (process.env.NODE_ENV !== 'production') return
    navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(() => {
      // Offline support is progressive; registration failure is non-fatal.
    })
  }, [])
  return null
}
