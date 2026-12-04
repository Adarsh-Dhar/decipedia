import { searchContent } from '../repositories/search-repository.mjs'

export function createSearchService(db) {
  return {
    async query(params) {
      return searchContent(db, params)
    },
  }
}
