import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createCollaborationService } from '../src/services/collaboration-service.mjs'
import { HttpError } from '../src/http.mjs'

// Unit tests for collaborative workspaces. The fake db mimics the repository
// queries the service issues, including the compare-and-swap save: the
// workspace row only updates when the submitted version still matches.

const OWNER = 'g1owner'
const EDITOR = 'g1editor'
const OWNER_CONTRIBUTOR = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const EDITOR_CONTRIBUTOR = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const ARTICLE_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const REVISION_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'

const ARTICLE = {
  id: ARTICLE_ID,
  slug: 'test-article',
  revisionId: REVISION_ID,
  title: 'Test article',
  summary: 'A summary',
  topic: 'Technology',
  tags: ['gno'],
  content: '# Hello\n\nOriginal body.',
  referenceUrls: ['https://example.com'],
}

function contributorRow(address) {
  if (address === OWNER) return { id: OWNER_CONTRIBUTOR, username: 'owner', name: 'Owner', ownerAddress: OWNER }
  if (address === EDITOR) return { id: EDITOR_CONTRIBUTOR, username: 'editor', name: 'Editor', ownerAddress: EDITOR }
  return null
}

function createFakeDb() {
  const state = {
    workspace: null,
    members: [],
    snapshots: [],
    proposalContributors: [],
  }

  const workspaceRow = () => state.workspace && {
    id: state.workspace.id,
    articleId: ARTICLE_ID,
    articleSlug: ARTICLE.slug,
    baseRevisionId: REVISION_ID,
    baseRevisionNumber: 3,
    ownerId: OWNER_CONTRIBUTOR,
    ownerUsername: 'owner',
    ownerName: 'Owner',
    title: state.workspace.title,
    summary: state.workspace.summary,
    topic: state.workspace.topic,
    tags: state.workspace.tags,
    content: state.workspace.content,
    referenceUrls: state.workspace.referenceUrls,
    version: state.workspace.version,
    status: state.workspace.status,
    proposalId: state.workspace.proposalId,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
  }

  const memberRows = (workspaceId, includeRemoved = false) => state.members
    .filter((member) => member.workspaceId === workspaceId && (includeRemoved || member.status !== 'removed'))
    .map((member) => ({
      ...member,
      username: member.contributorId === OWNER_CONTRIBUTOR ? 'owner' : 'editor',
      name: member.contributorId === OWNER_CONTRIBUTOR ? 'Owner' : 'Editor',
      ownerAddress: member.contributorId === OWNER_CONTRIBUTOR ? OWNER : EDITOR,
    }))

  async function exec(text, values = []) {
    if (text.includes('lower(owner_address)')) {
      return { rows: [contributorRow(String(values[0]).toLowerCase())].filter(Boolean) }
    }
    if (text.includes('lower(username)')) {
      const wanted = String(values[0]).toLowerCase()
      const match = wanted === 'owner' ? contributorRow(OWNER) : wanted === 'editor' ? contributorRow(EDITOR) : null
      return { rows: match ? [{ id: match.id, is_public: true, owner_address: match.ownerAddress }] : [] }
    }
    if (text.includes('and c.id = $1::uuid')) {
      const match = values[0] === OWNER_CONTRIBUTOR ? contributorRow(OWNER) : values[0] === EDITOR_CONTRIBUTOR ? contributorRow(EDITOR) : null
      return { rows: match ? [{ ...match, ownerAddress: match.ownerAddress, articles: 0, revisions: 0, contributions: 0, verifiedArticles: 0, verifiedRevisions: 0, reviewsReceived: 0, approvalsGiven: 0, reviewsGiven: 0, consensusMatches: 0, discussionContributions: 0, reputationScore: 0 }] : [] }
    }
    if (text.includes('and a.slug = $1')) return { rows: [ARTICLE] }
    if (text.includes('insert into content.collaboration_workspaces')) {
      state.workspace = {
        id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
        title: values[3], summary: values[4], topic: values[5],
        tags: values[6], content: values[7], referenceUrls: values[8],
        version: 1, status: 'active', proposalId: null,
      }
      return { rows: [{ id: state.workspace.id }] }
    }
    if (text.includes('w.article_id = $1::uuid and w.owner_id')) return { rows: [] }
    if (text.includes('update content.collaboration_workspaces') && text.includes('version = version + 1')) {
      if (!state.workspace || state.workspace.version !== values[7] || state.workspace.status !== 'active') return { rows: [] }
      state.workspace = {
        ...state.workspace,
        title: values[1], summary: values[2], topic: values[3],
        tags: values[4], content: values[5], referenceUrls: values[6],
        version: state.workspace.version + 1,
      }
      return { rows: [{ id: state.workspace.id, version: state.workspace.version, updatedAt: new Date() }] }
    }
    if (text.includes("set status = 'submitted'")) {
      if (state.workspace?.status !== 'active') return { rows: [] }
      state.workspace.status = 'submitted'
      state.workspace.proposalId = values[1]
      return { rows: [{ id: state.workspace.id, status: 'submitted' }] }
    }
    if (text.includes("set status = 'closed'")) {
      if (!state.workspace || !['active', 'submitted'].includes(state.workspace.status)) return { rows: [] }
      state.workspace.status = 'closed'
      return { rows: [{ id: state.workspace.id, status: 'closed' }] }
    }
    if (text.includes('insert into content.collaboration_members')) {
      const [workspaceId, contributorId, role, status] = values
      const existing = state.members.find((member) => member.workspaceId === workspaceId && member.contributorId === contributorId)
      if (existing) {
        existing.role = role
        existing.status = status
        if (status === 'accepted' && !existing.joinedAt) existing.joinedAt = new Date()
        return { rows: [{ workspaceId, contributorId, role, status, joinedAt: existing.joinedAt }] }
      }
      const member = { workspaceId, contributorId, role, status, joinedAt: status === 'accepted' ? new Date() : null, createdAt: new Date() }
      state.members.push(member)
      return { rows: [member] }
    }
    if (text.includes('insert into content.collaboration_snapshots')) {
      state.snapshots.push({ workspaceId: values[0], version: values[1], editorId: values[2], snapshot: JSON.parse(values[3]) })
      return { rows: [{ id: `snap-${state.snapshots.length}` }] }
    }
    if (text.includes('insert into content.proposal_contributors')) {
      state.proposalContributors.push({ proposalId: values[0], contributorId: values[1], role: values[2] })
      return { rows: [] }
    }
    if (text.includes('from content.collaboration_members m')) {
      if (text.includes('m.contributor_id = $2::uuid')) {
        const row = memberRows(values[0]).find((member) => member.contributorId === values[1])
        return { rows: row ? [row] : [] }
      }
      if (text.includes('where contributor_id = $1::uuid')) {
        const ids = new Set(state.members.filter((member) => member.contributorId === values[0] && member.status === 'accepted').map((member) => member.workspaceId))
        return { rows: state.workspace && ids.has(state.workspace.id) ? [workspaceRow()] : [] }
      }
      const includeRemoved = !text.includes("m.status <> 'removed'")
      return { rows: memberRows(values[0], includeRemoved) }
    }
    if (text.includes('from content.collaboration_workspaces w')) {
      return { rows: workspaceRow() && values[0] === state.workspace.id ? [workspaceRow()] : [] }
    }
    if (text.includes('from content.collaboration_snapshots s')) {
      const rows = state.snapshots
        .filter((snapshot) => snapshot.workspaceId === values[0] && (!text.includes('s.version = $2') || snapshot.version === values[1]))
        .map((snapshot, index) => ({
          id: `snap-${index + 1}`,
          workspaceId: snapshot.workspaceId,
          version: snapshot.version,
          editorId: snapshot.editorId,
          snapshot: snapshot.snapshot,
          createdAt: new Date('2026-01-02T00:00:00Z'),
          editorUsername: snapshot.editorId === OWNER_CONTRIBUTOR ? 'owner' : 'editor',
          editorName: snapshot.editorId === OWNER_CONTRIBUTOR ? 'Owner' : 'Editor',
        }))
      return { rows: text.includes('order by s.version desc') ? rows.reverse() : rows }
    }
    throw new Error(`unexpected query: ${text}`)
  }

  return {
    state,
    async query(text, values) { return exec(text, values) },
    async withTransaction(callback) { return callback({ query: exec }) },
  }
}

function createService(db, proposals) {
  return createCollaborationService(db, { proposals })
}

const stubProposals = {
  calls: [],
  async create(ownerAddress, slug, input) {
    this.calls.push({ ownerAddress, slug, input })
    return { proposal: { id: 'ffffffff-ffff-4fff-8fff-ffffffffffff', articleSlug: slug } }
  },
}

describe('collaboration service', () => {
  it('creates a workspace seeded from the current revision with an owner member and snapshot', async () => {
    const db = createFakeDb()
    const service = createService(db, stubProposals)
    const { workspace } = await service.createWorkspace(OWNER, 'test-article')
    assert.equal(workspace.articleSlug, 'test-article')
    assert.equal(workspace.version, 1)
    assert.equal(workspace.status, 'active')
    assert.equal(workspace.content, ARTICLE.content)
    assert.equal(workspace.members.length, 1)
    assert.equal(workspace.members[0].role, 'owner')
    assert.equal(workspace.members[0].status, 'accepted')
    assert.equal(db.state.snapshots.length, 1)
    assert.equal(db.state.snapshots[0].version, 1)
  })

  it('saves changes with optimistic locking and records a snapshot per version', async () => {
    const db = createFakeDb()
    const service = createService(db, stubProposals)
    await service.createWorkspace(OWNER, 'test-article')

    const { workspace } = await service.saveWorkspace(OWNER, db.state.workspace.id, {
      version: 1,
      title: 'Updated title',
      summary: 'Updated summary',
      topic: 'Technology',
      tags: ['gno', 'collaboration'],
      content: '# Hello\n\nEdited body.',
      referenceUrls: ['https://example.com'],
    })
    assert.equal(workspace.version, 2)
    assert.equal(workspace.title, 'Updated title')
    assert.equal(db.state.snapshots.length, 2)
    assert.equal(db.state.snapshots[1].version, 2)
    assert.equal(db.state.snapshots[1].snapshot.content, '# Hello\n\nEdited body.')
  })

  it('rejects a stale save with 409 and the latest version', async () => {
    const db = createFakeDb()
    const service = createService(db, stubProposals)
    await service.createWorkspace(OWNER, 'test-article')
    await service.saveWorkspace(OWNER, db.state.workspace.id, {
      version: 1, title: 'First', summary: '', topic: 'Technology', tags: [], content: 'v2', referenceUrls: [],
    })

    await assert.rejects(
      service.saveWorkspace(OWNER, db.state.workspace.id, {
        version: 1, title: 'Stale', summary: '', topic: 'Technology', tags: [], content: 'stale', referenceUrls: [],
      }),
      (error) => {
        assert.ok(error instanceof HttpError)
        assert.equal(error.status, 409)
        assert.equal(error.details?.version, 2)
        return true
      },
    )
    // The stale write must not have overwritten the newer content.
    assert.equal(db.state.workspace.content, 'v2')
    assert.equal(db.state.workspace.version, 2)
  })

  it('lets an invited editor join and save after the owner', async () => {
    const db = createFakeDb()
    const service = createService(db, stubProposals)
    await service.createWorkspace(OWNER, 'test-article')
    const workspaceId = db.state.workspace.id

    await service.inviteCollaborator(OWNER, workspaceId, { username: 'editor' })
    const invited = db.state.members.find((member) => member.contributorId === EDITOR_CONTRIBUTOR)
    assert.equal(invited.status, 'invited')

    // An invited (not yet accepted) member cannot save.
    await assert.rejects(
      service.saveWorkspace(EDITOR, workspaceId, { version: 1, title: 'T', topic: 'Technology', content: 'nope' }),
      (error) => error.status === 403,
    )

    await service.acceptInvitation(EDITOR, workspaceId)
    const { workspace } = await service.saveWorkspace(EDITOR, workspaceId, {
      version: 1, title: 'T', summary: '', topic: 'Technology', tags: [], content: 'editor body', referenceUrls: [],
    })
    assert.equal(workspace.version, 2)
    assert.equal(db.state.snapshots.at(-1).editorId, EDITOR_CONTRIBUTOR)
  })

  it('submits the workspace as a proposal and credits every accepted member', async () => {
    const db = createFakeDb()
    const proposals = { calls: [], async create(ownerAddress, slug, input) { this.calls.push({ ownerAddress, slug, input }); return { proposal: { id: 'ffffffff-ffff-4fff-8fff-ffffffffffff', articleSlug: slug } } } }
    const service = createService(db, proposals)
    await service.createWorkspace(OWNER, 'test-article')
    const workspaceId = db.state.workspace.id
    await service.inviteCollaborator(OWNER, workspaceId, { username: 'editor' })
    await service.acceptInvitation(EDITOR, workspaceId)
    await service.saveWorkspace(EDITOR, workspaceId, {
      version: 1, title: 'Collaborative edit', summary: 'Together', topic: 'Technology', tags: [], content: 'shared body', referenceUrls: [],
    })

    const { workspace, proposal } = await service.submitWorkspace(OWNER, workspaceId, { rationale: 'community effort' })
    assert.equal(proposal.id, 'ffffffff-ffff-4fff-8fff-ffffffffffff')
    assert.equal(workspace.status, 'submitted')
    assert.equal(proposals.calls.length, 1)
    assert.equal(proposals.calls[0].input.content, 'shared body')
    assert.equal(db.state.proposalContributors.length, 2)
    assert.deepEqual(
      db.state.proposalContributors.map((row) => row.role).sort(),
      ['collaborator', 'proposer'],
    )

    // A submitted workspace can no longer be saved or resubmitted.
    await assert.rejects(
      service.saveWorkspace(OWNER, workspaceId, { version: 2, title: 'T', topic: 'Technology', content: 'x' }),
      (error) => error.status === 409,
    )
  })

  it('rejects non-members and missing workspaces', async () => {
    const db = createFakeDb()
    const service = createService(db, stubProposals)
    await service.createWorkspace(OWNER, 'test-article')
    const workspaceId = db.state.workspace.id

    await assert.rejects(service.getWorkspace(EDITOR, workspaceId), (error) => error.status === 403)
    await assert.rejects(
      service.getWorkspace(OWNER, '99999999-9999-4999-8999-999999999999'),
      (error) => error.status === 404,
    )
  })
})
