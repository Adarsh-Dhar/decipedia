import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { describe, it } from 'node:test'
import { createCommunityService } from '../src/services/community-service.mjs'
import { createLearningPathService } from '../src/services/learning-path-service.mjs'
import { createGovernanceService } from '../src/services/governance-service.mjs'

const OWNER = 'g1owner'
const OTHER_OWNER = 'g1other'

// Minimal stateful fake for the roadmap tables. Dispatches on SQL fragments;
// unknown queries fail loudly so tests stay honest.
function fakeDb(seed = {}) {
  const state = {
    contributors: seed.contributors || [
      { id: 'c-owner', username: 'owner', name: 'Owner', ownerAddress: OWNER },
      { id: 'c-other', username: 'other', name: 'Other', ownerAddress: OTHER_OWNER },
    ],
    communities: seed.communities || [],
    members: seed.members || [],
    communityArticles: seed.communityArticles || [],
    articles: seed.articles || [{ id: 'a-1', slug: 'test-article', title: 'Test Article', summary: 'Summary', tags: [], status: 'published' }],
    paths: seed.paths || [],
    pathItems: seed.pathItems || [],
    progress: seed.progress || [],
    proposals: seed.proposals || [],
    votes: seed.votes || [],
  }

  const byId = (rows, id) => rows.find((row) => row.id === id) || null
  let failOn = null

  const snapshot = () => structuredClone(state)
  const restore = (snap) => {
    for (const key of Object.keys(state)) state[key] = snap[key]
  }
  const duplicateKey = () => Object.assign(new Error('duplicate key value violates unique constraint'), { code: '23505' })

  return {
    state,
    failWith(predicate) { failOn = predicate },
    async withTransaction(callback) {
      const snap = snapshot()
      try {
        return await callback(this)
      } catch (error) {
        restore(snap)
        throw error
      }
    },
    async query(text, values = []) {
      if (failOn && failOn(text, values)) throw new Error('injected query failure')
      // contributors — check the specific lookups first: CONTRIBUTOR_SELECT
      // also selects owner_address, so the generic branch must come last.
      if (text.includes('from content.contributors') && text.includes('lower(c.username)')) {
        const row = state.contributors.find((c) => c.username === values[0])
        return { rows: row ? [row] : [] }
      }
      if (text.includes('from content.contributors') && text.includes('c.id = $1')) {
        const row = state.contributors.find((c) => c.id === values[0])
        return { rows: row ? [row] : [] }
      }
      if (text.includes('from content.contributors') && text.includes('owner_address')) {
        const row = state.contributors.find((c) => String(c.ownerAddress).toLowerCase() === String(values[0]).toLowerCase())
        return { rows: row ? [{ id: row.id, username: row.username, name: row.name, bio: null, walletAddress: row.ownerAddress, ownerAddress: row.ownerAddress }] : [] }
      }
      // topics
      if (text.includes('from content.topics')) return { rows: [] }
      // articles by slug
      if (text.includes('from content.articles a') && text.includes('a.slug')) {
        const row = state.articles.find((a) => a.slug === values[0])
        return { rows: row ? [{ ...row, revisionId: 'r-1', content: 'body', referenceUrls: [], contentHash: 'h', transactionHash: null, verificationStatus: 'verified', revisionNumber: 1, revisionSummary: '', revisionCreatedAt: new Date(), authorId: 'c-owner', topicId: null, topic: null, topicSlug: null, contributorId: 'c-owner', authorUsername: 'owner', author: 'Owner', revisions: 1, readingTime: 1, createdAt: new Date(), updatedAt: new Date(), updatedCursor: '' }] : [] }
      }
      // communities
      if (text.includes('insert into content.communities')) {
        const row = { id: randomUUID(), slug: values[0], name: values[1], description: values[2], topicId: values[3], createdById: values[4], createdAt: new Date(), memberCount: 0, articleCount: 0 }
        state.communities.push(row)
        return { rows: [{ id: row.id }] }
      }
      if (text.includes('from content.communities') && text.includes('c.id = $1')) {
        const row = byId(state.communities, values[0])
        return { rows: row ? [communityRow(row)] : [] }
      }
      if (text.includes('from content.communities') && text.includes('c.slug = $1')) {
        const row = state.communities.find((c) => c.slug === values[0])
        return { rows: row ? [communityRow(row)] : [] }
      }
      if (text.includes('from (') && text.includes('community_members m')) {
        const contributorId = values[0]
        const rows = state.members.filter((m) => m.contributorId === contributorId).map((m) => {
          const c = state.communities.find((x) => x.id === m.communityId)
          return c ? { ...communityRow(c), viewerRole: m.role } : null
        }).filter(Boolean)
        return { rows }
      }
      if (text.includes('from content.communities') && text.includes('order by c.created_at')) {
        return { rows: state.communities.map(communityRow) }
      }
      if (text.includes('from content.community_members m')) {
        const rows = state.members.filter((m) => m.communityId === values[0]).map((m) => {
          const c = state.contributors.find((x) => x.id === m.contributorId)
          return { communityId: m.communityId, contributorId: m.contributorId, role: m.role, joinedAt: m.joinedAt || new Date(), username: c?.username, name: c?.name, ownerAddress: c?.ownerAddress }
        })
        return { rows }
      }
      if (text.includes('from content.community_members') && text.includes('community_id = $1') && text.includes('contributor_id = $2')) {
        const row = state.members.find((m) => m.communityId === values[0] && m.contributorId === values[1])
        return { rows: row ? [{ communityId: row.communityId, contributorId: row.contributorId, role: row.role, joinedAt: row.joinedAt }] : [] }
      }
      if (text.includes('insert into content.community_members')) {
        const [communityId, contributorId, role] = values
        if (state.members.some((m) => m.communityId === communityId && m.contributorId === contributorId)) return { rows: [] }
        const row = { communityId, contributorId, role: role || 'member', joinedAt: new Date() }
        state.members.push(row)
        return { rows: [{ contributorId, role: row.role }] }
      }
      if (text.includes('delete from content.community_members')) {
        const index = state.members.findIndex((m) => m.communityId === values[0] && m.contributorId === values[1])
        if (index < 0) return { rows: [] }
        return { rows: [{ contributorId: state.members.splice(index, 1)[0].contributorId }] }
      }
      if (text.includes('update content.community_members set role')) {
        const row = state.members.find((m) => m.communityId === values[0] && m.contributorId === values[1])
        if (!row) return { rows: [] }
        row.role = values[2]
        return { rows: [{ contributorId: row.contributorId, role: row.role }] }
      }
      // community articles
      if (text.includes('insert into content.community_articles')) {
        const [communityId, articleId, addedById] = values
        if (state.communityArticles.some((a) => a.communityId === communityId && a.articleId === articleId)) return { rows: [] }
        state.communityArticles.push({ communityId, articleId, addedById, addedAt: new Date() })
        return { rows: [{ articleId }] }
      }
      if (text.includes('delete from content.community_articles')) {
        const index = state.communityArticles.findIndex((a) => a.communityId === values[0] && a.articleId === values[1])
        if (index < 0) return { rows: [] }
        return { rows: [{ articleId: state.communityArticles.splice(index, 1)[0].articleId }] }
      }
      if (text.includes('update content.community_articles') && text.includes('flagged_at = now()')) {
        const row = state.communityArticles.find((a) => a.communityId === values[0] && a.articleId === values[1])
        if (!row) return { rows: [] }
        row.flaggedAt = new Date(); row.flaggedById = values[2]; row.reviewedAt = null
        return { rows: [{ articleId: row.articleId }] }
      }
      if (text.includes('update content.community_articles') && text.includes('reviewed_at = now()')) {
        const row = state.communityArticles.find((a) => a.communityId === values[0] && a.articleId === values[1])
        if (!row) return { rows: [] }
        row.reviewedAt = new Date(); row.reviewedById = values[2]; row.reviewNote = values[3]; row.flaggedAt = null
        return { rows: [{ articleId: row.articleId }] }
      }
      if (text.includes('from content.community_articles')) {
        let rows = state.communityArticles.filter((a) => a.communityId === values[0])
        if (text.includes('flagged_at is not null')) rows = rows.filter((a) => a.flaggedAt)
        return { rows: rows.map((a) => curatedRow(a)) }
      }
      // learning paths
      if (text.includes('insert into content.learning_paths')) {
        const row = { id: randomUUID(), slug: values[0], title: values[1], description: values[2], authorId: values[3], status: values[4], publishedAt: values[4] === 'published' ? new Date() : null, createdAt: new Date(), updatedAt: new Date(), itemCount: 0 }
        state.paths.push(row)
        return { rows: [{ id: row.id }] }
      }
      if (text.includes('from content.learning_paths') && text.includes('p.id = $1')) {
        const row = byId(state.paths, values[0])
        return { rows: row ? [pathRow(row)] : [] }
      }
      if (text.includes('from content.learning_paths') && text.includes('p.slug = $1')) {
        const row = state.paths.find((p) => p.slug === values[0])
        return { rows: row ? [pathRow(row)] : [] }
      }
      if (text.includes('from content.learning_paths') && text.includes('p.status = $1')) {
        return { rows: state.paths.filter((p) => p.status === values[0]).map(pathRow) }
      }
      if (text.includes('from content.learning_paths') && text.includes('p.author_id = $1')) {
        return { rows: state.paths.filter((p) => p.authorId === values[0]).map(pathRow) }
      }
      if (text.includes('update content.learning_paths')) {
        const row = byId(state.paths, values[0])
        if (!row) return { rows: [] }
        if (values[1] !== null && values[1] !== undefined) row.title = values[1]
        if (values[2] !== null && values[2] !== undefined) row.description = values[2]
        if (values[3]) { row.status = values[3]; if (values[3] === 'published' && !row.publishedAt) row.publishedAt = new Date(); if (values[3] === 'draft') row.publishedAt = null }
        row.updatedAt = new Date()
        return { rows: [{ id: row.id }] }
      }
      if (text.includes('from content.learning_path_items')) {
        if (text.includes('max(position)') && text.includes('as max')) {
          const positions = state.pathItems.filter((i) => i.pathId === values[0]).map((i) => i.position)
          return { rows: [{ max: positions.length ? Math.max(...positions) : 0 }] }
        }
        if (text.includes('max(position)')) {
          const positions = state.pathItems.filter((i) => i.pathId === values[0]).map((i) => i.position)
          return { rows: [{ next: Math.max(0, ...positions) + 1 }] }
        }
        const rows = state.pathItems.filter((i) => i.pathId === values[0])
        return { rows: rows.sort((a, b) => a.position - b.position).map((i) => itemRow(i)) }
      }
      if (text.includes('insert into content.learning_path_items')) {
        const [pathId, position, articleId, note] = values
        const existing = state.pathItems.find((i) => i.pathId === pathId && i.articleId === articleId)
        if (existing) { existing.note = note || ''; return { rows: [{ position: existing.position }] } }
        if (state.pathItems.some((i) => i.pathId === pathId && i.position === position)) throw duplicateKey()
        state.pathItems.push({ pathId, position, articleId, note: note || '' })
        return { rows: [{ position }] }
      }
      if (text.includes('delete from content.learning_path_items')) {
        const index = state.pathItems.findIndex((i) => i.pathId === values[0] && i.articleId === values[1])
        if (index < 0) return { rows: [] }
        return { rows: [{ articleId: state.pathItems.splice(index, 1)[0].articleId }] }
      }
      if (text.includes('update content.learning_path_items set position = position +')) {
        const offset = values[1]
        for (const item of state.pathItems.filter((i) => i.pathId === values[0])) item.position += offset
        return { rows: [], rowCount: state.pathItems.length }
      }
      if (text.includes('update content.learning_path_items set position')) {
        const row = state.pathItems.find((i) => i.pathId === values[0] && i.articleId === values[1])
        if (row) {
          if (state.pathItems.some((i) => i !== row && i.pathId === row.pathId && i.position === values[2])) throw duplicateKey()
          row.position = values[2]
        }
        return { rows: [], rowCount: row ? 1 : 0 }
      }
      // progress
      if (text.includes('insert into content.account_path_progress')) {
        const [ownerAddress, pathId, articleId] = values
        const existing = state.progress.find((p) => p.ownerAddress === ownerAddress && p.pathId === pathId && p.articleId === articleId)
        if (existing) { existing.completedAt = new Date(); return { rows: [{ articleId, completedAt: existing.completedAt }] } }
        const row = { ownerAddress, pathId, articleId, completedAt: new Date() }
        state.progress.push(row)
        return { rows: [{ articleId, completedAt: row.completedAt }] }
      }
      if (text.includes('delete from content.account_path_progress')) {
        const index = state.progress.findIndex((p) => p.ownerAddress === values[0] && p.pathId === values[1] && p.articleId === values[2])
        if (index < 0) return { rows: [] }
        return { rows: [{ articleId: state.progress.splice(index, 1)[0].articleId }] }
      }
      if (text.includes('from content.account_path_progress')) {
        return { rows: state.progress.filter((p) => p.ownerAddress === values[0] && p.pathId === values[1]).map((p) => ({ articleId: p.articleId, completedAt: p.completedAt })) }
      }
      // governance
      if (text.includes('insert into content.governance_proposals')) {
        const row = { id: randomUUID(), title: values[0], body: values[1], category: values[2], authorId: values[3], opensAt: values[4], closesAt: values[5], quorum: values[6], passThreshold: values[7], status: 'open', tally: null, closedAt: null, createdAt: new Date(), updatedAt: new Date() }
        state.proposals.push(row)
        return { rows: [{ id: row.id }] }
      }
      if (text.includes('from content.governance_proposals') && text.includes('g.id = $1')) {
        const row = byId(state.proposals, values[0])
        return { rows: row ? [proposalRow(row)] : [] }
      }
      if (text.includes('from content.governance_proposals') && text.includes('g.author_id = $1')) {
        return { rows: state.proposals.filter((p) => p.authorId === values[0]).map(proposalRow) }
      }
      if (text.includes('from content.governance_proposals')) {
        return { rows: state.proposals.map(proposalRow) }
      }
      if (text.includes('update content.governance_proposals') && text.includes("status = 'withdrawn'")) {
        const row = state.proposals.find((p) => p.id === values[0] && p.authorId === values[1] && p.status === 'open')
        if (!row) return { rows: [] }
        row.status = 'withdrawn'; row.updatedAt = new Date()
        return { rows: [{ id: row.id }] }
      }
      if (text.includes('update content.governance_proposals') && text.includes('closed_at = now()')) {
        const row = state.proposals.find((p) => p.id === values[0] && p.status === 'open')
        if (!row) return { rows: [] }
        row.status = values[1]; row.tally = JSON.parse(values[2]); row.closedAt = new Date()
        return { rows: [{ id: row.id }] }
      }
      if (text.includes('insert into content.governance_votes')) {
        const [proposalId, voterId, choice] = values
        if (state.votes.some((v) => v.proposalId === proposalId && v.voterId === voterId)) return { rows: [] }
        state.votes.push({ proposalId, voterId, choice, createdAt: new Date() })
        return { rows: [{ voterId }] }
      }
      if (text.includes('from content.governance_votes') && text.includes('group by choice')) {
        const counts = { for: 0, against: 0, abstain: 0 }
        for (const v of state.votes.filter((v) => v.proposalId === values[0])) counts[v.choice] = (counts[v.choice] || 0) + 1
        return { rows: Object.entries(counts).filter(([, n]) => n > 0).map(([choice, count]) => ({ choice, count })) }
      }
      if (text.includes('from content.governance_votes')) {
        const row = state.votes.find((v) => v.proposalId === values[0] && v.voterId === values[1])
        return { rows: row ? [{ proposalId: row.proposalId, voterId: row.voterId, choice: row.choice, createdAt: row.createdAt }] : [] }
      }
      throw new Error(`unexpected query: ${text.slice(0, 100)}`)
    },
  }

  function communityRow(row) {
    const topic = null
    return {
      id: row.id, slug: row.slug, name: row.name, description: row.description,
      topicId: row.topicId ?? null, topicName: topic?.name ?? null, topicSlug: topic?.slug ?? null,
      createdById: row.createdById, createdAt: row.createdAt,
      createdByUsername: 'owner', createdByName: 'Owner',
      memberCount: state.members.filter((m) => m.communityId === row.id).length,
      articleCount: state.communityArticles.filter((a) => a.communityId === row.id).length,
    }
  }
  function curatedRow(a) {
    const article = state.articles.find((x) => x.id === a.articleId) || { slug: 'unknown', title: 'Unknown' }
    const adder = state.contributors.find((c) => c.id === a.addedById)
    return {
      communityId: a.communityId, articleId: a.articleId, articleSlug: article.slug,
      title: article.title, summary: article.summary || '', tags: article.tags || [],
      addedById: a.addedById, addedAt: a.addedAt,
      flaggedAt: a.flaggedAt || null, flaggedById: a.flaggedById || null,
      reviewedAt: a.reviewedAt || null, reviewedById: a.reviewedById || null, reviewNote: a.reviewNote || null,
      addedByUsername: adder?.username, addedByName: adder?.name,
    }
  }
  function pathRow(row) {
    const author = state.contributors.find((c) => c.id === row.authorId)
    return {
      id: row.id, slug: row.slug, title: row.title, description: row.description,
      authorId: row.authorId, status: row.status, publishedAt: row.publishedAt,
      createdAt: row.createdAt, updatedAt: row.updatedAt,
      authorUsername: author?.username, authorName: author?.name,
      itemCount: state.pathItems.filter((i) => i.pathId === row.id).length,
    }
  }
  function itemRow(i) {
    const article = state.articles.find((x) => x.id === i.articleId) || { slug: 'unknown', title: 'Unknown', summary: '', tags: [] }
    return { pathId: i.pathId, position: i.position, articleId: i.articleId, note: i.note, articleSlug: article.slug, title: article.title, summary: article.summary, tags: article.tags || [], articleStatus: 'published' }
  }
  function proposalRow(row) {
    const author = state.contributors.find((c) => c.id === row.authorId)
    return {
      id: row.id, title: row.title, body: row.body, category: row.category,
      authorId: row.authorId, status: row.status, opensAt: row.opensAt, closesAt: row.closesAt,
      quorum: row.quorum, passThreshold: row.passThreshold, tally: row.tally,
      closedAt: row.closedAt, createdAt: row.createdAt, updatedAt: row.updatedAt,
      authorUsername: author?.username, authorName: author?.name,
    }
  }
}

describe('community service', () => {
  it('creates a community and makes the creator a steward', async () => {
    const db = fakeDb()
    const service = createCommunityService(db)
    const { community } = await service.create(OWNER, { name: 'Open Science', description: 'Testing' })
    assert.equal(community.slug, 'open-science')
    assert.equal(community.viewerRole, 'creator')
    assert.equal(db.state.members.length, 1)
    assert.equal(db.state.members[0].role, 'steward')
  })

  it('rejects creation without a contributor profile', async () => {
    const db = fakeDb({ contributors: [] })
    const service = createCommunityService(db)
    await assert.rejects(() => service.create(OWNER, { name: 'Nope' }), /contributor profile/)
  })

  it('lets members join and stewards curate articles', async () => {
    const db = fakeDb()
    const service = createCommunityService(db)
    const { community } = await service.create(OWNER, { name: 'Curators' })
    await service.join(OTHER_OWNER, community.slug)
    const detail = await service.getBySlug(community.slug)
    assert.equal(detail.community.memberCount, 2)

    // Non-steward cannot curate.
    await assert.rejects(() => service.addArticle(OTHER_OWNER, community.slug, { articleSlug: 'test-article' }), /stewards/)

    // Steward curates, member flags, steward reviews.
    const added = await service.addArticle(OWNER, community.slug, { articleSlug: 'test-article' })
    assert.equal(added.added, true)
    await service.flagForReview(OTHER_OWNER, community.slug, 'test-article')
    const queue = await service.reviewQueue(OWNER, community.slug)
    assert.equal(queue.items.length, 1)
    await service.reviewArticle(OWNER, community.slug, 'test-article', { note: 'Looks good' })
    const after = await service.getBySlug(community.slug)
    assert.equal(after.community.articleCount, 1)
    const queueAfter = await service.reviewQueue(OWNER, community.slug)
    assert.equal(queueAfter.items.length, 0)
  })

  it('restricts member role changes to stewards', async () => {
    const db = fakeDb({
      contributors: [
        { id: 'c-owner', username: 'owner', name: 'Owner', ownerAddress: OWNER },
        { id: 'c-other', username: 'other', name: 'Other', ownerAddress: OTHER_OWNER },
        { id: 'c-third', username: 'third', name: 'Third', ownerAddress: 'g1third' },
        { id: 'c-fourth', username: 'fourth', name: 'Fourth', ownerAddress: 'g1fourth' },
      ],
    })
    const service = createCommunityService(db)
    const { community } = await service.create(OWNER, { name: 'Roleplay' })
    await service.join(OTHER_OWNER, community.slug)
    await service.join('g1third', community.slug)
    await service.join('g1fourth', community.slug)

    // A regular member cannot promote themselves.
    await assert.rejects(
      () => service.setMemberRole(OTHER_OWNER, community.slug, 'other', 'steward'),
      /stewards/,
    )
    // A regular member cannot promote or demote anyone else.
    await assert.rejects(
      () => service.setMemberRole(OTHER_OWNER, community.slug, 'third', 'steward'),
      /stewards/,
    )
    await assert.rejects(
      () => service.setMemberRole(OTHER_OWNER, community.slug, 'fourth', 'member'),
      /stewards/,
    )

    // The creator (steward) promotes two members to steward.
    await service.setMemberRole(OWNER, community.slug, 'third', 'steward')
    await service.setMemberRole(OWNER, community.slug, 'fourth', 'steward')

    // A steward can demote another steward.
    const demoted = await service.setMemberRole('g1third', community.slug, 'fourth', 'member')
    assert.equal(demoted.member.role, 'member')
    const members = await service.members(community.slug)
    assert.equal(members.items.find((m) => m.contributor.username === 'fourth').role, 'member')
    assert.equal(members.items.find((m) => m.contributor.username === 'third').role, 'steward')
  })

  it('does not expose wallet addresses on public community endpoints', async () => {
    const db = fakeDb()
    const service = createCommunityService(db)
    const { community } = await service.create(OWNER, { name: 'Private Members' })
    await service.join(OTHER_OWNER, community.slug)

    const detail = await service.getBySlug(community.slug)
    const members = await service.members(community.slug)
    for (const payload of [detail, members]) {
      const serialized = JSON.stringify(payload)
      assert.ok(!serialized.includes('ownerAddress'), 'response must not contain ownerAddress')
      assert.ok(!serialized.includes(OWNER), 'response must not contain a wallet address')
      assert.ok(!serialized.includes(OTHER_OWNER), 'response must not contain a wallet address')
    }
    assert.equal(detail.stewards.length, 1)
    assert.equal(members.items.length, 2)
  })
})

describe('learning path service', () => {
  it('creates a draft, adds items and tracks progress', async () => {
    const db = fakeDb()
    const service = createLearningPathService(db)
    const { path } = await service.create(OWNER, { title: 'Intro to Gno' })
    assert.equal(path.slug, 'intro-to-gno')
    assert.equal(path.status, 'draft')

    // Drafts are not publicly listed.
    const pub = await service.list()
    assert.equal(pub.items.length, 0)

    // Author adds an article and publishes.
    await service.addItem(OWNER, path.slug, { articleSlug: 'test-article', note: 'Start here' })
    await service.update(OWNER, path.slug, { status: 'published' })
    const published = await service.getBySlug(path.slug)
    assert.equal(published.path.status, 'published')
    assert.equal(published.path.items.length, 1)

    // Non-author cannot edit.
    await assert.rejects(() => service.addItem(OTHER_OWNER, path.slug, { articleSlug: 'test-article' }), /author/)

    // Reader marks progress.
    const withProgress = await service.markComplete(OTHER_OWNER, path.slug, 'test-article')
    assert.equal(withProgress.path.progress.completed, 1)
    const cleared = await service.markComplete(OTHER_OWNER, path.slug, 'test-article', { completed: false })
    assert.equal(cleared.path.progress.completed, 0)
  })

  it('reorders multiple articles without position collisions', async () => {
    const db = fakeDb({
      articles: [
        { id: 'a-1', slug: 'article-one', title: 'One', summary: '', tags: [], status: 'published' },
        { id: 'a-2', slug: 'article-two', title: 'Two', summary: '', tags: [], status: 'published' },
        { id: 'a-3', slug: 'article-three', title: 'Three', summary: '', tags: [], status: 'published' },
      ],
    })
    const service = createLearningPathService(db)
    const { path } = await service.create(OWNER, { title: 'Ordered Path' })
    for (const slug of ['article-one', 'article-two', 'article-three']) {
      await service.addItem(OWNER, path.slug, { articleSlug: slug })
    }

    const before = await service.getBySlug(path.slug, { ownerAddress: OWNER })
    assert.deepEqual(before.path.items.map((i) => i.articleSlug), ['article-one', 'article-two', 'article-three'])

    // Swap the first two, then reverse the whole path.
    await service.reorder(OWNER, path.slug, { articleSlugs: ['article-two', 'article-one', 'article-three'] })
    let current = await service.getBySlug(path.slug, { ownerAddress: OWNER })
    assert.deepEqual(current.path.items.map((i) => i.articleSlug), ['article-two', 'article-one', 'article-three'])
    assert.deepEqual(current.path.items.map((i) => i.position), [1, 2, 3])

    await service.reorder(OWNER, path.slug, { articleSlugs: ['article-three', 'article-one', 'article-two'] })
    current = await service.getBySlug(path.slug, { ownerAddress: OWNER })
    assert.deepEqual(current.path.items.map((i) => i.articleSlug), ['article-three', 'article-one', 'article-two'])
    assert.deepEqual(current.path.items.map((i) => i.position), [1, 2, 3])
  })

  it('rejects duplicate and missing slugs when reordering', async () => {
    const db = fakeDb({
      articles: [
        { id: 'a-1', slug: 'article-one', title: 'One', summary: '', tags: [], status: 'published' },
        { id: 'a-2', slug: 'article-two', title: 'Two', summary: '', tags: [], status: 'published' },
      ],
    })
    const service = createLearningPathService(db)
    const { path } = await service.create(OWNER, { title: 'Guarded Path' })
    await service.addItem(OWNER, path.slug, { articleSlug: 'article-one' })
    await service.addItem(OWNER, path.slug, { articleSlug: 'article-two' })

    await assert.rejects(
      () => service.reorder(OWNER, path.slug, { articleSlugs: ['article-one', 'article-one'] }),
      /duplicates/,
    )
    await assert.rejects(
      () => service.reorder(OWNER, path.slug, { articleSlugs: ['article-one'] }),
      /every article/,
    )
    await assert.rejects(
      () => service.reorder(OWNER, path.slug, { articleSlugs: ['article-one', 'not-in-path'] }),
      /not part of this learning path/,
    )

    const after = await service.getBySlug(path.slug, { ownerAddress: OWNER })
    assert.deepEqual(after.path.items.map((i) => i.articleSlug), ['article-one', 'article-two'])
  })

  it('rolls back a failed reorder and keeps the original order', async () => {
    const db = fakeDb({
      articles: [
        { id: 'a-1', slug: 'article-one', title: 'One', summary: '', tags: [], status: 'published' },
        { id: 'a-2', slug: 'article-two', title: 'Two', summary: '', tags: [], status: 'published' },
        { id: 'a-3', slug: 'article-three', title: 'Three', summary: '', tags: [], status: 'published' },
      ],
    })
    const service = createLearningPathService(db)
    const { path } = await service.create(OWNER, { title: 'Rollback Path' })
    for (const slug of ['article-one', 'article-two', 'article-three']) {
      await service.addItem(OWNER, path.slug, { articleSlug: slug })
    }

    // Fail the second per-item position update, mid-transaction.
    let updates = 0
    db.failWith((text) => text.includes('set position = $3') && ++updates === 2)
    await assert.rejects(
      () => service.reorder(OWNER, path.slug, { articleSlugs: ['article-three', 'article-two', 'article-one'] }),
      /injected query failure/,
    )
    db.failWith(null)

    const after = await service.getBySlug(path.slug, { ownerAddress: OWNER })
    assert.deepEqual(after.path.items.map((i) => i.articleSlug), ['article-one', 'article-two', 'article-three'])
    assert.deepEqual(after.path.items.map((i) => i.position), [1, 2, 3])
  })
})

describe('governance service', () => {
  it('runs a proposal through vote and close', async () => {
    const db = fakeDb()
    const service = createGovernanceService(db)
    const closesAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString()
    const { proposal } = await service.create(OWNER, {
      title: 'Require two reviews', body: 'All articles need two approvals.',
      closesAt, quorum: 2, passThreshold: 0.6,
    })
    assert.equal(proposal.status, 'open')

    await service.vote(OTHER_OWNER, proposal.id, { choice: 'for' })
    const voted = await service.get(proposal.id, { ownerAddress: OWNER })
    assert.equal(voted.proposal.tally.total, 1)

    // Author cannot vote twice; other user can vote too.
    await assert.rejects(() => service.vote(OTHER_OWNER, proposal.id, { choice: 'against' }), /already voted/)
    await service.vote(OWNER, proposal.id, { choice: 'for' })

    // Cannot close early.
    await assert.rejects(() => service.close(proposal.id), /not ended/)

    // Force the close time into the past.
    db.state.proposals[0].closesAt = new Date(Date.now() - 1000)
    const closed = await service.close(proposal.id)
    assert.equal(closed.closed, true)
    assert.equal(closed.proposal.status, 'passed')
    assert.equal(closed.proposal.tally.for, 2)
  })

  it('fails a proposal that misses quorum', async () => {
    const db = fakeDb()
    const service = createGovernanceService(db)
    const closesAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString()
    const { proposal } = await service.create(OWNER, { title: 'X', body: 'Y', closesAt, quorum: 5 })
    await service.vote(OTHER_OWNER, proposal.id, { choice: 'for' })
    db.state.proposals[0].closesAt = new Date(Date.now() - 1000)
    const closed = await service.close(proposal.id)
    assert.equal(closed.proposal.status, 'failed')
    assert.equal(closed.proposal.tally.quorumMet, false)
  })

  it('rejects votes after the deadline and enforces the pass threshold', async () => {
    const db = fakeDb({
      contributors: [
        { id: 'c-owner', username: 'owner', name: 'Owner', ownerAddress: OWNER },
        { id: 'c-other', username: 'other', name: 'Other', ownerAddress: OTHER_OWNER },
        { id: 'c-third', username: 'third', name: 'Third', ownerAddress: 'g1third' },
      ],
    })
    const service = createGovernanceService(db)
    const closesAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString()

    // Quorum met but support below the threshold fails the proposal.
    const { proposal } = await service.create(OWNER, {
      title: 'Contested rule', body: 'A rule that splits the community.',
      closesAt, quorum: 2, passThreshold: 0.8,
    })
    await service.vote(OWNER, proposal.id, { choice: 'for' })
    await service.vote(OTHER_OWNER, proposal.id, { choice: 'against' })
    db.state.proposals[0].closesAt = new Date(Date.now() - 1000)

    // Voting is closed once the deadline passes, even before close() runs.
    await assert.rejects(
      () => service.vote('g1third', proposal.id, { choice: 'for' }),
      /voting period|no longer open/,
    )

    const closed = await service.close(proposal.id)
    assert.equal(closed.closed, true)
    assert.equal(closed.proposal.status, 'failed')
    assert.equal(closed.proposal.tally.quorumMet, true)
    assert.equal(closed.proposal.tally.decided, 2)
  })
})
