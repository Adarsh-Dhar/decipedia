'use client'

// Minimal IndexedDB wrapper for offline article storage. Only public
// published article content is ever stored here — never credentials,
// tokens, drafts or private account data.

export type OfflineArticle = {
  slug: string
  title: string
  summary: string
  topic: string
  author: string
  content: string
  references: string[]
  readingTime?: number
  updatedAt: string | null
  savedAt: string
}

const DB_NAME = 'decipedia-offline'
const DB_VERSION = 1
const STORE = 'articles'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available in this browser.'))
      return
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'slug' })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error || new Error('Could not open offline storage.'))
  })
}

function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then((db) => new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(STORE, mode)
    const request = run(transaction.objectStore(STORE))
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error || new Error('Offline storage request failed.'))
    transaction.oncomplete = () => db.close()
    transaction.onerror = () => { db.close(); reject(transaction.error || new Error('Offline storage transaction failed.')) }
  }))
}

export async function saveOfflineArticle(article: Omit<OfflineArticle, 'savedAt'>): Promise<void> {
  const record: OfflineArticle = { ...article, savedAt: new Date().toISOString() }
  await tx('readwrite', (store) => store.put(record))
}

export async function removeOfflineArticle(slug: string): Promise<void> {
  await tx('readwrite', (store) => store.delete(slug))
}

export async function getOfflineArticle(slug: string): Promise<OfflineArticle | null> {
  const record = await tx<OfflineArticle | undefined>('readonly', (store) => store.get(slug))
  return record || null
}

export async function listOfflineArticles(): Promise<OfflineArticle[]> {
  const records = await tx<OfflineArticle[]>('readonly', (store) => store.getAll() as IDBRequest<OfflineArticle[]>)
  return (records || []).sort((a, b) => (b.savedAt || '').localeCompare(a.savedAt || ''))
}

export function offlineStorageAvailable(): boolean {
  return typeof indexedDB !== 'undefined'
}
