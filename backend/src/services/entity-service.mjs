import {
  decideEntityRelation,
  fetchEntityGraph,
  findEntityRelation,
  getEntityById,
  getEntityByName,
  getEntityBySlug,
  getEntityRelation,
  insertEntity,
  insertEntityRelation,
  linkArticleEntity,
  listArticleEntities,
  listArticlesForEntity,
  listEntities,
  listEntityRelations,
  unlinkArticleEntity,
  updateEntity,
} from '../repositories/entity-repository.mjs'
import { getArticleBySlug } from '../repositories/article-repository.mjs'
import { getContributorByOwnerAddress } from '../repositories/contributor-repository.mjs'
import { badRequest, conflict, forbidden, notFound } from '../http.mjs'
import { decodeCursor, encodeCursor } from '../pagination/cursor.mjs'
import { iso } from '../http.mjs'

const ENTITY_TYPES = new Set(['concept', 'person', 'organization', 'event'])
const ENTITY_RELATIONS = new Set([
  'related', 'part_of', 'caused_by', 'preceded_by', 'followed_by',
  'member_of', 'works_at', 'occurred_at', 'about',
])
const LINK_ROLES = new Set(['subject', 'mentions', 'related'])
const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function slugify(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120) || 'entity'
}

function cleanName(value) {
  const name = String(value || '').trim()
  if (!name || name.length > 200) throw badRequest('name must be 1-200 characters.')
  return name
}

function cleanDescription(value) {
  const description = String(value || '').trim()
  if (description.length > 5000) throw badRequest('description must be 5000 characters or fewer.')
  return description
}

function toEntity(row) {
  return {
    id: row.id,
    type: row.type,
    slug: row.slug,
    name: row.name,
    description: row.description,
    articleCount: row.articleCount ?? 0,
    relationCount: row.relationCount ?? 0,
    createdBy: row.createdByUsername ? { username: row.createdByUsername, name: row.createdByName } : null,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  }
}

function toRelation(row) {
  return {
    id: row.id,
    source: { id: row.sourceEntityId, slug: row.sourceSlug, name: row.sourceName, type: row.sourceType },
    target: { id: row.targetEntityId, slug: row.targetSlug, name: row.targetName, type: row.targetType },
    relationType: row.relationType,
    status: row.status,
    createdBy: row.createdByUsername ? { username: row.createdByUsername, name: row.createdByName } : null,
    createdAt: iso(row.createdAt),
    decidedAt: iso(row.decidedAt),
  }
}

function toLink(row) {
  return {
    articleId: row.articleId,
    articleSlug: row.articleSlug,
    title: row.title,
    entity: { id: row.entityId, slug: row.entitySlug, name: row.entityName, type: row.entityType },
    role: row.role,
    createdAt: iso(row.createdAt),
  }
}

async function resolveEntity(db, ref) {
  const raw = String(ref || '').trim()
  if (!raw) throw notFound('The requested entity does not exist.')
  if (UUID_PATTERN.test(raw)) {
    const entity = await getEntityById(db, raw)
    if (entity) return entity
  }
  return getEntityBySlug(db, raw)
}

async function requireContributor(db, ownerAddress) {
  const contributor = await getContributorByOwnerAddress(db, ownerAddress)
  if (!contributor) throw badRequest('Link a contributor profile before managing entities.')
  return contributor
}

export function createEntityService(db) {
  return {
    async list({ type, q, cursor: rawCursor, limit = 20 } = {}) {
      if (type && !ENTITY_TYPES.has(type)) {
        throw badRequest(`type must be one of: ${[...ENTITY_TYPES].join(', ')}.`)
      }
      const cursor = decodeCursor(rawCursor, 'entities')
      const rows = await listEntities(db, { type, q, cursor, limit })
      const items = rows.slice(0, limit)
      const last = items[items.length - 1]
      return {
        items: items.map(toEntity),
        nextCursor: rows.length > limit && last
          ? encodeCursor({ k: 'entities', createdAt: last.createdAt, id: last.id })
          : null,
      }
    },

    async get(slug) {
      const entity = await resolveEntity(db, slug)
      if (!entity) throw notFound('The requested entity does not exist.')
      const [relations, articles] = await Promise.all([
        listEntityRelations(db, entity.id, { status: 'accepted' }),
        listArticlesForEntity(db, entity.id),
      ])
      return {
        entity: toEntity(entity),
        relations: relations.map(toRelation),
        articles: articles.map(toLink),
      }
    },

    async create(ownerAddress, input = {}) {
      const contributor = await requireContributor(db, ownerAddress)
      const type = String(input.type || '')
      if (!ENTITY_TYPES.has(type)) {
        throw badRequest(`type must be one of: ${[...ENTITY_TYPES].join(', ')}.`)
      }
      const name = cleanName(input.name)
      let slug = String(input.slug || '').trim().toLowerCase()
      if (slug) {
        if (slug.length > 120 || !SLUG_PATTERN.test(slug)) {
          throw badRequest('slug must be lowercase letters, numbers and hyphens (max 120 characters).')
        }
      } else {
        slug = slugify(name)
      }
      const description = cleanDescription(input.description)
      const existing = await getEntityBySlug(db, slug)
      if (existing) throw conflict('An entity with this slug already exists.')
      const dupe = await getEntityByName(db, { type, name })
      if (dupe) throw conflict(`A ${type} named "${name}" already exists.`)
      const id = await insertEntity(db, { type, slug, name, description, createdById: contributor.id })
      const entity = await getEntityById(db, id)
      return { entity: toEntity(entity) }
    },

    async update(ownerAddress, slug, input = {}) {
      const contributor = await requireContributor(db, ownerAddress)
      const entity = await resolveEntity(db, slug)
      if (!entity) throw notFound('The requested entity does not exist.')
      if (entity.createdById !== contributor.id) {
        throw forbidden('Only the entity creator can edit it.')
      }
      const name = input.name !== undefined ? cleanName(input.name) : undefined
      const description = input.description !== undefined ? cleanDescription(input.description) : undefined
      await updateEntity(db, { id: entity.id, name, description })
      return { entity: toEntity(await getEntityById(db, entity.id)) }
    },

    async proposeRelation(ownerAddress, input = {}) {
      const contributor = await requireContributor(db, ownerAddress)
      const source = await resolveEntity(db, input.source)
      if (!source) throw notFound('The source entity does not exist.')
      const target = await resolveEntity(db, input.target)
      if (!target) throw notFound('The target entity does not exist.')
      if (source.id === target.id) throw badRequest('An entity cannot relate to itself.')
      const relationType = String(input.relationType || '')
      if (!ENTITY_RELATIONS.has(relationType)) {
        throw badRequest(`relationType must be one of: ${[...ENTITY_RELATIONS].join(', ')}.`)
      }
      const duplicate = await findEntityRelation(db, {
        sourceEntityId: source.id, targetEntityId: target.id, relationType,
      })
      if (duplicate) throw conflict('This relationship already exists or is awaiting review.')
      const id = await insertEntityRelation(db, {
        sourceEntityId: source.id, targetEntityId: target.id, relationType,
        createdById: contributor.id,
      })
      return { relation: toRelation(await getEntityRelation(db, id)) }
    },

    // Creator of either endpoint entity accepts or rejects a proposal.
    async decideRelation(ownerAddress, rawId, input = {}) {
      if (!UUID_PATTERN.test(String(rawId))) throw notFound('The requested relation does not exist.')
      const relation = await getEntityRelation(db, rawId)
      if (!relation) throw notFound('The requested relation does not exist.')
      if (relation.status !== 'proposed') throw conflict('This relationship has already been decided.')
      const decision = input.status
      if (decision !== 'accepted' && decision !== 'rejected') {
        throw badRequest('status must be accepted or rejected.')
      }
      const contributor = await requireContributor(db, ownerAddress)
      // Only the creators of either endpoint entity may decide the proposal.
      const [sourceEntity, targetEntity] = await Promise.all([
        getEntityById(db, relation.sourceEntityId), getEntityById(db, relation.targetEntityId),
      ])
      const allowed = sourceEntity?.createdById === contributor.id
        || targetEntity?.createdById === contributor.id
      if (!allowed) throw forbidden('Only an entity creator can decide this relationship.')
      const decided = await decideEntityRelation(db, { id: relation.id, status: decision, decidedById: contributor.id })
      if (!decided) throw conflict('This relationship has already been decided.')
      return { relation: toRelation(await getEntityRelation(db, relation.id)) }
    },

    // Link an article to an entity (or unlink with unlink: true).
    async linkArticle(ownerAddress, articleSlug, input = {}) {
      const contributor = await requireContributor(db, ownerAddress)
      const article = await getArticleBySlug(db, articleSlug)
      if (!article) throw notFound('The requested article does not exist.')
      const entity = await resolveEntity(db, input.entity || input.entitySlug)
      if (!entity) throw notFound('The requested entity does not exist.')
      if (input.unlink === true) {
        const removed = await unlinkArticleEntity(db, { articleId: article.id, entityId: entity.id })
        if (!removed) throw notFound('That article is not linked to this entity.')
        return { articleSlug: article.slug, entitySlug: entity.slug, linked: false }
      }
      const role = String(input.role || 'mentions')
      if (!LINK_ROLES.has(role)) throw badRequest(`role must be one of: ${[...LINK_ROLES].join(', ')}.`)
      await linkArticleEntity(db, { articleId: article.id, entityId: entity.id, role, createdById: contributor.id })
      return { articleSlug: article.slug, entitySlug: entity.slug, role, linked: true }
    },

    async articleEntities(slug) {
      const article = await getArticleBySlug(db, slug)
      if (!article) throw notFound('The requested article does not exist.')
      const rows = await listArticleEntities(db, article.id)
      return { items: rows.map(toLink) }
    },

    // Authenticated: entities created by the caller.
    async mine(ownerAddress) {
      const contributor = await requireContributor(db, ownerAddress)
      const rows = await listEntities(db, { q: undefined, cursor: undefined, limit: 200 })
      const items = rows.filter((row) => row.createdById === contributor.id).map(toEntity)
      return { items }
    },

    // Knowledge graph expansion: entities, accepted relations and article links.
    async graph({ limit = 100 } = {}) {
      const bounded = Math.min(Math.max(Number(limit) || 100, 1), 500)
      const data = await fetchEntityGraph(db, { limit: bounded })
      return {
        nodes: data.entities.map((row) => ({
          id: `entity:${row.id}`, kind: 'entity', type: row.type,
          slug: row.slug, name: row.name, description: row.description,
        })),
        edges: data.relations.map((row) => ({
          id: row.id, kind: 'entity-relation', relationType: row.relationType, status: row.status,
          source: `entity:${row.sourceEntityId}`, target: `entity:${row.targetEntityId}`,
        })),
        links: data.links.map((row) => ({
          articleSlug: row.articleSlug, title: row.title,
          entity: `entity:${row.entityId}`, role: row.role,
        })),
      }
    },
  }
}
