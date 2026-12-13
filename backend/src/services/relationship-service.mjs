import {
  decideRelation,
  fetchGraphNeighborhood,
  findRelation,
  getRelation,
  insertRelation,
  listProposedRelationsForArticle,
  listRelationsForArticle,
} from '../repositories/relationship-repository.mjs'
import { getArticleBySlug, getArticleRowById } from '../repositories/article-repository.mjs'
import { getContributorByOwnerAddress } from '../repositories/contributor-repository.mjs'
import { badRequest, conflict, forbidden, notFound } from '../http.mjs'
import { iso } from '../http.mjs'

const RELATION_TYPES = new Set(['related', 'prerequisite', 'builds_on', 'extends', 'contradicts'])
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function toRelation(row) {
  return {
    id: row.id,
    sourceArticleId: row.sourceArticleId,
    targetArticleId: row.targetArticleId,
    sourceSlug: row.sourceSlug,
    targetSlug: row.targetSlug,
    relationType: row.relationType,
    status: row.status,
    createdAt: iso(row.createdAt),
    decidedAt: iso(row.decidedAt),
  }
}

async function articleIdForSlug(db, slug) {
  const article = await getArticleBySlug(db, slug)
  if (!article) throw notFound('The requested article does not exist.')
  return article
}

export function createRelationshipService(db) {
  return {
    async listForArticle(slug) {
      const article = await articleIdForSlug(db, slug)
      const rows = await listRelationsForArticle(db, article.id, { status: 'accepted' })
      return { items: rows.map(toRelation) }
    },

    // Authenticated: accepted relations plus any proposals the caller may
    // decide (they authored one side of the proposed relation).
    async listForArticleOwner(ownerAddress, slug) {
      const article = await articleIdForSlug(db, slug)
      const contributor = await getContributorByOwnerAddress(db, ownerAddress)
      const accepted = await listRelationsForArticle(db, article.id, { status: 'accepted' })
      let proposed = []
      if (contributor) {
        const rows = await listProposedRelationsForArticle(db, article.id)
        proposed = rows.filter((row) => row.sourceAuthorId === contributor.id || row.targetAuthorId === contributor.id)
      }
      return { items: [...accepted, ...proposed].map(toRelation) }
    },

    // Authenticated: propose a relationship from this article to another.
    async propose(ownerAddress, slug, input) {
      const source = await articleIdForSlug(db, slug)
      const contributor = await getContributorByOwnerAddress(db, ownerAddress)
      if (!contributor) throw badRequest('Link a contributor profile before proposing relationships.')

      const targetSlug = typeof input?.targetSlug === 'string' ? input.targetSlug.trim() : ''
      if (!targetSlug) throw badRequest('targetSlug is required.')
      const target = await getArticleBySlug(db, targetSlug)
      if (!target) throw notFound('The target article does not exist.')
      if (target.id === source.id) throw badRequest('An article cannot relate to itself.')

      const relationType = typeof input?.relationType === 'string' ? input.relationType : ''
      if (!RELATION_TYPES.has(relationType)) {
        throw badRequest(`relationType must be one of: ${[...RELATION_TYPES].join(', ')}.`)
      }

      const duplicate = await findRelation(db, {
        sourceArticleId: source.id,
        targetArticleId: target.id,
        relationType,
        statuses: ['proposed', 'accepted'],
      })
      if (duplicate) throw conflict('This relationship already exists or is awaiting review.')

      const id = await insertRelation(db, {
        sourceArticleId: source.id,
        targetArticleId: target.id,
        relationType,
        createdBy: contributor.id,
        proposerAddress: ownerAddress,
      })
      const row = await getRelation(db, id)
      return { relation: toRelation(row) }
    },

    // Authenticated: an author of either article accepts or rejects a
    // proposed relationship.
    async decide(ownerAddress, rawId, input) {
      if (!UUID_PATTERN.test(rawId)) throw notFound('The requested relation does not exist.')
      const relation = await getRelation(db, rawId)
      if (!relation) throw notFound('The requested relation does not exist.')
      if (relation.status !== 'proposed') throw conflict('This relationship has already been decided.')

      const decision = input?.status
      if (decision !== 'accepted' && decision !== 'rejected') {
        throw badRequest('status must be accepted or rejected.')
      }

      const contributor = await getContributorByOwnerAddress(db, ownerAddress)
      const isAuthor = contributor && (contributor.id === relation.sourceAuthorId || contributor.id === relation.targetAuthorId)
      // The proposer may withdraw by rejecting only if they are an author;
      // otherwise only connected-article authors may decide.
      if (!isAuthor) throw forbidden('Only an author of a connected article can decide this relationship.')

      const decided = await decideRelation(db, { id: relation.id, status: decision, decidedBy: contributor.id })
      if (!decided) throw conflict('This relationship has already been decided.')
      const row = await getRelation(db, relation.id)
      return { relation: toRelation(row) }
    },

    // Public: bounded graph neighborhood around an article (or the whole
    // graph's most-connected seed when no article is given).
    async graph({ articleSlug, depth = 1, limit = 50 } = {}) {
      const boundedDepth = Math.min(Math.max(Number(depth) || 1, 1), 3)
      const maxNodes = Math.min(Math.max(Number(limit) || 50, 1), 200)
      let article = null
      if (articleSlug) {
        article = await getArticleBySlug(db, articleSlug)
        if (!article) throw notFound('The requested article does not exist.')
      } else {
        const seed = await db.query(
          `select rel.source_article_id as id, count(*)::int as degree
             from content.article_relations rel where rel.status = 'accepted'
            group by rel.source_article_id order by degree desc limit 1`,
        )
        if (!seed.rows[0]) return { nodes: [], edges: [], center: null }
        article = await getArticleRowById(db, seed.rows[0].id)
        if (!article) return { nodes: [], edges: [], center: null }
      }
      const neighborhood = await fetchGraphNeighborhood(db, { articleId: article.id, depth: boundedDepth, maxNodes })
      return { ...neighborhood, center: { id: article.id, slug: article.slug, title: article.title } }
    },
  }
}
