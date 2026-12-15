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

export type ReadingProgress = {
  slug: string
  progress: number
  updatedAt: string
}

const DB_NAME = 'decipedia-offline'
const DB_VERSION = 2
const STORE = 'articles'
const PROGRESS_STORE = 'reading-progress'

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
      if (!db.objectStoreNames.contains(PROGRESS_STORE)) {
        db.createObjectStore(PROGRESS_STORE, { keyPath: 'slug' })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error || new Error('Could not open offline storage.'))
  })
}

// A transaction only resolves once it has fully completed — an individual
// request's success does not mean earlier writes in the same transaction
// are durable. Aborts and errors reject the promise.
function tx<T>(mode: IDBTransactionMode, storeName: string, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then((db) => new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(storeName, mode)
    let result: T
    const request = run(transaction.objectStore(storeName))
    request.onsuccess = () => { result = request.result }
    transaction.oncomplete = () => { db.close(); resolve(result) }
    transaction.onabort = () => { db.close(); reject(transaction.error || new Error('Offline storage transaction aborted.')) }
    transaction.onerror = () => { db.close(); reject(transaction.error || new Error('Offline storage transaction failed.')) }
  }))
}

export async function saveOfflineArticle(article: Omit<OfflineArticle, 'savedAt'>): Promise<void> {
  const record: OfflineArticle = { ...article, savedAt: new Date().toISOString() }
  await tx('readwrite', STORE, (store) => store.put(record))
}

export async function removeOfflineArticle(slug: string): Promise<void> {
  await tx('readwrite', STORE, (store) => store.delete(slug))
}

export async function getOfflineArticle(slug: string): Promise<OfflineArticle | null> {
  const record = await tx<OfflineArticle | undefined>('readonly', STORE, (store) => store.get(slug))
  return record || null
}

export async function listOfflineArticles(): Promise<OfflineArticle[]> {
  const records = await tx<OfflineArticle[]>('readonly', STORE, (store) => store.getAll() as IDBRequest<OfflineArticle[]>)
  return (records || []).sort((a, b) => (b.savedAt || '').localeCompare(a.savedAt || ''))
}

// Reading progress recorded while offline. Entries stay queued in
// IndexedDB until they can be synced to the account's bookmarks.
export async function saveReadingProgress(slug: string, progress: number): Promise<void> {
  const clamped = Math.max(0, Math.min(100, Math.round(progress)))
  await tx('readwrite', PROGRESS_STORE, (store) => store.put({ slug, progress: clamped, updatedAt: new Date().toISOString() }))
}

export async function listReadingProgress(): Promise<ReadingProgress[]> {
  const records = await tx<ReadingProgress[]>('readonly', PROGRESS_STORE, (store) => store.getAll() as IDBRequest<ReadingProgress[]>)
  return records || []
}

export async function clearReadingProgress(slug: string): Promise<void> {
  await tx('readwrite', PROGRESS_STORE, (store) => store.delete(slug))
}

export function offlineStorageAvailable(): boolean {
  return typeof indexedDB !== 'undefined'
}
