import { badRequest, conflict, forbidden, notFound } from '../http.mjs'
import { HttpError, iso } from '../http.mjs'
import { findContributorIdByUsername, getArticleBySlug } from '../repositories/article-repository.mjs'
import { getContributorById, getContributorByOwnerAddress } from '../repositories/contributor-repository.mjs'
import {
  getMember,
  getSnapshot,
  getWorkspace,
  getWorkspaceByArticleAndOwner,
  insertSnapshot,
  insertWorkspace,
  listMembers,
  listSnapshots,
  listWorkspacesForContributor,
  markWorkspaceClosed,
  markWorkspaceSubmitted,
  saveWorkspaceIfCurrent,
  upsertMember,
} from '../repositories/collaboration-repository.mjs'
import { insertProposalContributor } from '../repositories/proposal-repository.mjs'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function requireContributor(contributor) {
  if (!contributor) throw badRequest('Link a contributor profile before collaborating.')
  return contributor
}

function cleanString(value, field, { required = false, max = 1000 } = {}) {
  if (value === undefined || value === null) {
    if (required) throw badRequest(`${field} is required.`)
    return ''
  }
  if (typeof value !== 'string') throw badRequest(`${field} must be a string.`)
  const normalized = value.trim().normalize('NFC')
  if (required && !normalized) throw badRequest(`${field} is required.`)
  if (normalized.length > max) throw badRequest(`${field} must be ${max} characters or fewer.`)
  return normalized
}

function cleanStringList(value, field, { maxItems = 30, maxLength = 500 } = {}) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw badRequest(`${field} must be an array.`)
  if (value.length > maxItems) throw badRequest(`${field} must contain at most ${maxItems} items.`)
  const out = []
  for (const item of value) {
    if (typeof item !== 'string') throw badRequest(`${field} entries must be strings.`)
    const normalized = item.trim().normalize('NFC')
    if (!normalized) continue
    if (normalized.includes(',')) throw badRequest(`${field} entries cannot contain commas.`)
    if (normalized.length > maxLength) throw badRequest(`${field} entries must be ${maxLength} characters or fewer.`)
    out.push(normalized)
  }
  return [...new Set(out)]
}

function cleanVersion(value) {
  const version = Number(value)
  if (!Number.isInteger(version) || version < 1) throw badRequest('version must be a positive integer.')
  return version
}

function toContributorRef(username, name, address = null) {
  return username ? { username, name: name || username, address } : null
}

function toMember(row) {
  return {
    contributorId: row.contributorId,
    contributor: toContributorRef(row.username, row.name, row.ownerAddress || null),
    role: row.role,
    status: row.status,
    joinedAt: iso(row.joinedAt),
    createdAt: iso(row.createdAt),
  }
}

function toWorkspace(row, members = []) {
  return {
    id: row.id,
    articleId: row.articleId,
    articleSlug: row.articleSlug,
    baseRevisionId: row.baseRevisionId,
    baseRevisionNumber: row.baseRevisionNumber ?? null,
    ownerId: row.ownerId,
    owner: toContributorRef(row.ownerUsername, row.ownerName),
    title: row.title,
    summary: row.summary,
    topic: row.topic,
    tags: row.tags || [],
    content: row.content,
    referenceUrls: row.referenceUrls || [],
    version: row.version,
    status: row.status,
    proposalId: row.proposalId || null,
    members: members.map(toMember),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  }
}

function toSnapshot(row) {
  const snapshot = row.snapshot && typeof row.snapshot === 'object' ? row.snapshot : {}
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    version: row.version,
    editorId: row.editorId,
    editor: toContributorRef(row.editorUsername, row.editorName),
    title: snapshot.title ?? null,
    summary: snapshot.summary ?? null,
    topic: snapshot.topic ?? null,
    tags: Array.isArray(snapshot.tags) ? snapshot.tags : [],
    content: snapshot.content ?? null,
    referenceUrls: Array.isArray(snapshot.referenceUrls) ? snapshot.referenceUrls : [],
    createdAt: iso(row.createdAt),
  }
}

async function loadWorkspaceWithMembers(db, id, { includeRemoved = false } = {}) {
  const workspace = await getWorkspace(db, id)
  if (!workspace) throw notFound('The requested workspace does not exist.')
  const members = await listMembers(db, id, { includeRemoved })
  return { workspace, members }
}

// Returns the caller's accepted membership, or throws. Workspace owners are
// always members with role 'owner'.
async function requireAcceptedMember(db, workspaceId, contributorId) {
  const member = await getMember(db, workspaceId, contributorId)
  if (!member || member.status !== 'accepted') {
    throw forbidden('You are not an accepted member of this workspace.')
  }
  return member
}

async function requireOwnerMember(db, workspaceId, contributorId) {
  const member = await requireAcceptedMember(db, workspaceId, contributorId)
  if (member.role !== 'owner') throw forbidden('Only the workspace owner may perform this action.')
  return member
}

export function createCollaborationService(db, { proposals } = {}) {
  async function resolveContributorId(input) {
    if (input?.contributorId !== undefined && input?.contributorId !== null && input?.contributorId !== '') {
      const id = String(input.contributorId)
      if (!UUID_PATTERN.test(id)) throw badRequest('contributorId is invalid.')
      const contributor = await getContributorById(db, id)
      if (!contributor) throw notFound('The requested contributor does not exist.')
      return contributor.id
    }
    const username = cleanString(input?.username, 'username', { required: true, max: 80 })
    const found = await findContributorIdByUsername(db, username)
    if (!found) throw notFound('The requested contributor does not exist.')
    return found.id
  }

  return {
    // Authenticated: start a shared workspace from the article's current
    // published revision. One active workspace per owner per article.
    async createWorkspace(ownerAddress, slug) {
      const article = await getArticleBySlug(db, slug)
      if (!article || !article.revisionId) throw notFound('The requested article does not exist.')
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))

      const existing = await getWorkspaceByArticleAndOwner(db, article.id, contributor.id)
      if (existing) throw conflict('You already have an active collaboration workspace for this article.')

      const topicName = article.topic || 'General'
      const id = await insertWorkspace(db, {
        articleId: article.id,
        baseRevisionId: article.revisionId,
        ownerId: contributor.id,
        title: article.title,
        summary: article.summary || '',
        topic: topicName,
        tags: article.tags || [],
        content: article.content || '',
        referenceUrls: article.referenceUrls || article.references || [],
      })
      await upsertMember(db, { workspaceId: id, contributorId: contributor.id, role: 'owner', status: 'accepted' })
      await insertSnapshot(db, {
        workspaceId: id,
        version: 1,
        editorId: contributor.id,
        workspace: {
          title: article.title,
          summary: article.summary || '',
          topic: topicName,
          tags: article.tags || [],
          content: article.content || '',
          referenceUrls: article.referenceUrls || article.references || [],
        },
      })
      const { workspace, members } = await loadWorkspaceWithMembers(db, id)
      return { workspace: toWorkspace(workspace, members) }
    },

    async getWorkspace(ownerAddress, id) {
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      const { workspace, members } = await loadWorkspaceWithMembers(db, id)
      await requireAcceptedMember(db, id, contributor.id)
      return { workspace: toWorkspace(workspace, members) }
    },

    async listMyWorkspaces(ownerAddress) {
      const contributor = await getContributorByOwnerAddress(db, ownerAddress)
      if (!contributor) return { items: [] }
      const rows = await listWorkspacesForContributor(db, contributor.id)
      const items = []
      for (const row of rows) {
        // eslint-disable-next-line no-await-in-loop
        const members = await listMembers(db, row.id)
        items.push(toWorkspace(row, members))
      }
      return { items }
    },

    async inviteCollaborator(ownerAddress, id, input) {
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      await requireOwnerMember(db, id, contributor.id)
      const { workspace } = await loadWorkspaceWithMembers(db, id)
      if (workspace.status !== 'active') throw conflict('This workspace is no longer open for invitations.')

      const targetId = await resolveContributorId(input)
      if (targetId === contributor.id) throw badRequest('You are already the workspace owner.')
      const existing = await getMember(db, id, targetId)
      if (existing && existing.status !== 'removed') throw conflict('This contributor is already a workspace member.')

      const member = await upsertMember(db, { workspaceId: id, contributorId: targetId, role: 'editor', status: 'invited' })
      const target = await getContributorById(db, targetId)
      return { member: toMember({ ...member, username: target?.username, name: target?.name, ownerAddress: target?.ownerAddress }) }
    },

    async acceptInvitation(ownerAddress, id) {
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      const member = await getMember(db, id, contributor.id)
      if (!member || member.status === 'removed') throw notFound('No invitation exists for this workspace.')
      if (member.status === 'accepted') {
        const { workspace, members } = await loadWorkspaceWithMembers(db, id)
        return { workspace: toWorkspace(workspace, members), alreadyMember: true }
      }
      const updated = await upsertMember(db, { workspaceId: id, contributorId: contributor.id, role: member.role, status: 'accepted' })
      const { workspace, members } = await loadWorkspaceWithMembers(db, id)
      return { workspace: toWorkspace(workspace, members), member: toMember({ ...updated, username: contributor.username, name: contributor.name, ownerAddress: contributor.ownerAddress }) }
    },

    async removeCollaborator(ownerAddress, id, input) {
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      await requireOwnerMember(db, id, contributor.id)
      const targetId = await resolveContributorId(input)
      const target = await getMember(db, id, targetId)
      if (!target || target.status === 'removed') throw notFound('This contributor is not a workspace member.')
      if (target.role === 'owner') throw badRequest('The workspace owner cannot be removed.')
      await upsertMember(db, { workspaceId: id, contributorId: targetId, role: target.role, status: 'removed' })
      const { workspace, members } = await loadWorkspaceWithMembers(db, id, { includeRemoved: true })
      return { workspace: toWorkspace(workspace, members) }
    },

    // Optimistic-locking save. The submitted `version` must match the stored
    // version; a stale write is rejected with 409 and the latest workspace.
    async saveWorkspace(ownerAddress, id, input) {
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      await requireAcceptedMember(db, id, contributor.id)
      const { workspace } = await loadWorkspaceWithMembers(db, id)
      if (workspace.status !== 'active') throw conflict('This workspace is no longer editable.')

      const version = cleanVersion(input?.version)
      // Limits mirror the proposal pipeline so a saved workspace can always be
      // submitted as an edit proposal without a second round of validation.
      const title = cleanString(input?.title, 'title', { required: true, max: 160 })
      const summary = cleanString(input?.summary, 'summary', { max: 320 })
      const topic = cleanString(input?.topic, 'topic', { required: true, max: 120 })
      const tags = cleanStringList(input?.tags, 'tags', { maxItems: 30, maxLength: 80 })
      const content = cleanString(input?.content, 'content', { required: true, max: 200000 })
      const referenceUrls = cleanStringList(input?.referenceUrls ?? input?.references, 'referenceUrls', { maxItems: 30, maxLength: 500 })

      const run = typeof db.withTransaction === 'function' ? db.withTransaction.bind(db) : async (callback) => callback(db)
      const saved = await run(async (client) => {
        const updated = await saveWorkspaceIfCurrent(client, {
          id, version, title, summary, topic, tags, content, referenceUrls,
        })
        if (!updated) return null
        await insertSnapshot(client, {
          workspaceId: id,
          version: updated.version,
          editorId: contributor.id,
          workspace: { title, summary, topic, tags, content, referenceUrls },
        })
        return updated
      })

      if (!saved) {
        const latest = await getWorkspace(db, id)
        const { members } = await loadWorkspaceWithMembers(db, id)
        throw new HttpError(409, 'VERSION_CONFLICT', 'The workspace changed since you loaded it. Review the latest version and retry.', {
          version: latest?.version ?? null,
          workspace: latest ? toWorkspace(latest, members) : null,
        })
      }

      const { workspace: fresh, members } = await loadWorkspaceWithMembers(db, id)
      return { workspace: toWorkspace(fresh, members) }
    },

    async listSnapshots(ownerAddress, id) {
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      await requireAcceptedMember(db, id, contributor.id)
      const rows = await listSnapshots(db, id)
      return { items: rows.map(toSnapshot) }
    },

    async compareSnapshots(ownerAddress, id, { fromVersion, toVersion } = {}) {
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      await requireAcceptedMember(db, id, contributor.id)
      const from = cleanVersion(fromVersion)
      const to = cleanVersion(toVersion)
      const [before, after] = await Promise.all([getSnapshot(db, id, from), getSnapshot(db, id, to)])
      if (!before || !after) throw notFound('The requested snapshot does not exist.')
      return { before: toSnapshot(before), after: toSnapshot(after) }
    },

    // Converts the shared draft into an ordinary edit proposal so the existing
    // review/merge pipeline (and its on-chain attribution) applies unchanged.
    // Every accepted member is recorded as a proposal contributor and their
    // wallets are frozen into the review-bundle commitment.
    async submitWorkspace(ownerAddress, id, input = {}) {
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      await requireAcceptedMember(db, id, contributor.id)
      const { workspace, members } = await loadWorkspaceWithMembers(db, id)
      if (workspace.status !== 'active') throw conflict('This workspace has already been submitted or closed.')
      if (!workspace.content || !workspace.content.trim()) throw badRequest('The workspace content is empty.')
      if (!proposals?.create) throw new Error('The proposal service is not configured.')

      const article = await getArticleBySlug(db, workspace.articleSlug)
      if (!article || !article.revisionId) throw notFound('The requested article does not exist.')

      const rationale = cleanString(input?.rationale ?? input?.revisionSummary, 'rationale', { max: 2000 })
      const summary = workspace.summary?.trim() ? workspace.summary : (article.summary || '')
      if (!summary.trim()) throw badRequest('Add a summary to the workspace before submitting it for review.')
      const { proposal } = await proposals.create(ownerAddress, workspace.articleSlug, {
        title: workspace.title,
        summary,
        topic: workspace.topic,
        tags: workspace.tags,
        content: workspace.content,
        referenceUrls: workspace.referenceUrls,
        rationale,
      })

      const accepted = members.filter((member) => member.status === 'accepted')
      for (const member of accepted) {
        // eslint-disable-next-line no-await-in-loop
        await insertProposalContributor(db, {
          proposalId: proposal.id,
          contributorId: member.contributorId,
          role: member.contributorId === contributor.id ? 'proposer' : 'collaborator',
        })
      }
      await markWorkspaceSubmitted(db, { id, proposalId: proposal.id })

      const { workspace: submitted } = await loadWorkspaceWithMembers(db, id)
      return { workspace: toWorkspace(submitted, members), proposal }
    },

    async closeWorkspace(ownerAddress, id) {
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      await requireOwnerMember(db, id, contributor.id)
      const updated = await markWorkspaceClosed(db, id)
      if (!updated) throw conflict('This workspace cannot be closed.')
      const { workspace, members } = await loadWorkspaceWithMembers(db, id)
      return { workspace: toWorkspace(workspace, members) }
    },
  }
}
