import { badRequest, conflict, forbidden, notFound } from '../http.mjs'
import { iso } from '../http.mjs'
import { decodeCursor, encodeCursor } from '../pagination/cursor.mjs'
import { getContributorByOwnerAddress } from '../repositories/contributor-repository.mjs'
import {
  closeGovernanceProposal,
  getGovernanceProposal,
  getGovernanceVote,
  insertGovernanceProposal,
  insertGovernanceVote,
  listGovernanceProposals,
  listGovernanceProposalsByAuthor,
  tallyGovernanceVotes,
  withdrawGovernanceProposal,
} from '../repositories/governance-repository.mjs'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CATEGORIES = new Set(['policy', 'editorial-rule', 'other'])
const CHOICES = new Set(['for', 'against', 'abstain'])
const STATUSES = new Set(['open', 'passed', 'failed', 'withdrawn'])
const MIN_VOTING_PERIOD_MS = 60 * 60 * 1000
const MAX_VOTING_PERIOD_MS = 90 * 24 * 60 * 60 * 1000

function requireContributor(contributor) {
  if (!contributor) throw badRequest('Link a contributor profile before participating in governance.')
  return contributor
}

function cleanTitle(value) {
  const title = String(value || '').trim()
  if (!title || title.length > 200) throw badRequest('title must be 1-200 characters.')
  return title
}

function cleanBody(value) {
  const body = String(value || '').trim()
  if (!body || body.length > 10000) throw badRequest('body must be 1-10000 characters.')
  return body
}

function cleanClosesAt(value) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) throw badRequest('closesAt must be a valid ISO date.')
  const now = Date.now()
  if (date.getTime() <= now + MIN_VOTING_PERIOD_MS) {
    throw badRequest('closesAt must be at least one hour in the future.')
  }
  if (date.getTime() > now + MAX_VOTING_PERIOD_MS) {
    throw badRequest('closesAt may be at most 90 days in the future.')
  }
  return date
}

function cleanInt(value, field, min, max, fallback) {
  if (value === undefined || value === null) return fallback
  const num = Number(value)
  if (!Number.isInteger(num) || num < min || num > max) {
    throw badRequest(`${field} must be an integer between ${min} and ${max}.`)
  }
  return num
}

function cleanThreshold(value) {
  if (value === undefined || value === null) return 0.667
  const num = Number(value)
  if (!Number.isFinite(num) || num <= 0.5 || num > 1) {
    throw badRequest('passThreshold must be a number greater than 0.5 and at most 1.')
  }
  return Math.round(num * 1000) / 1000
}

function toContributorRef(username, name) {
  return username ? { username, name: name || username } : null
}

// A proposal is effectively closed once closes_at passes, even before the
// close endpoint persists the outcome.
function effectiveStatus(row, tally) {
  if (row.status !== 'open') return row.status
  if (new Date(row.closesAt).getTime() <= Date.now()) {
    return computeOutcome(row, tally).status
  }
  return 'open'
}

function computeOutcome(row, tally) {
  const decided = tally.for + tally.against
  const quorumMet = tally.total >= (row.quorum ?? 5)
  const passed = quorumMet && decided > 0
    && (tally.for / decided) >= Number(row.passThreshold ?? 0.667)
  return {
    status: passed ? 'passed' : 'failed',
    quorumMet,
    decided,
    threshold: Number(row.passThreshold ?? 0.667),
  }
}

function toProposal(row, tally, viewerVote = undefined) {
  const outcome = effectiveStatus(row, tally)
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    category: row.category,
    author: toContributorRef(row.authorUsername, row.authorName),
    status: row.status === 'open' ? outcome : row.status,
    persistedStatus: row.status,
    opensAt: iso(row.opensAt),
    closesAt: iso(row.closesAt),
    quorum: row.quorum,
    passThreshold: Number(row.passThreshold ?? 0.667),
    tally: { ...tally, quorumMet: computeOutcome(row, tally).quorumMet, decided: computeOutcome(row, tally).decided, threshold: computeOutcome(row, tally).threshold },
    closedAt: iso(row.closedAt),
    viewerVote: viewerVote ?? null,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  }
}

async function withTally(db, row, voterId) {
  const tally = await tallyGovernanceVotes(db, row.id)
  let viewerVote = null
  if (voterId) {
    const vote = await getGovernanceVote(db, row.id, voterId)
    viewerVote = vote?.choice || null
  }
  return toProposal(row, tally, viewerVote)
}

async function resolveProposal(db, id) {
  const raw = String(id || '').trim()
  if (!UUID_PATTERN.test(raw)) throw notFound('The requested proposal does not exist.')
  const proposal = await getGovernanceProposal(db, raw)
  if (!proposal) throw notFound('The requested proposal does not exist.')
  return proposal
}

export function createGovernanceService(db) {
  async function voterFor(ownerAddress) {
    if (!ownerAddress) return null
    const contributor = await getContributorByOwnerAddress(db, ownerAddress)
    return contributor?.id || null
  }

  return {
    async list({ status, cursor: rawCursor, limit = 20 } = {}) {
      if (status && !STATUSES.has(status)) throw badRequest('status must be open, passed, failed or withdrawn.')
      const cursor = decodeCursor(rawCursor, 'governance-proposals')
      const rows = await listGovernanceProposals(db, { status, cursor, limit })
      const items = rows.slice(0, limit)
      const tallyCache = new Map()
      const out = []
      for (const row of items) {
        if (!tallyCache.has(row.id)) tallyCache.set(row.id, await tallyGovernanceVotes(db, row.id))
        out.push(toProposal(row, tallyCache.get(row.id)))
      }
      const last = items[items.length - 1]
      return {
        items: out,
        nextCursor: rows.length > limit && last
          ? encodeCursor({ k: 'governance-proposals', createdAt: last.createdAt, id: last.id })
          : null,
      }
    },

    async get(id, { ownerAddress } = {}) {
      const proposal = await resolveProposal(db, id)
      return { proposal: await withTally(db, proposal, await voterFor(ownerAddress)) }
    },

    async mine(ownerAddress) {
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      const rows = await listGovernanceProposalsByAuthor(db, contributor.id)
      const items = []
      for (const row of rows) items.push(await withTally(db, row, contributor.id))
      return { items }
    },

    async create(ownerAddress, input = {}) {
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      const title = cleanTitle(input.title)
      const body = cleanBody(input.body)
      const category = input.category === undefined ? 'policy' : String(input.category)
      if (!CATEGORIES.has(category)) throw badRequest('category must be policy, editorial-rule or other.')
      const closesAt = cleanClosesAt(input.closesAt)
      const quorum = cleanInt(input.quorum, 'quorum', 1, 100000, 5)
      const passThreshold = cleanThreshold(input.passThreshold)
      const inserted = await insertGovernanceProposal(db, {
        title, body, category, authorId: contributor.id, closesAt, quorum, passThreshold,
      })
      const proposal = await getGovernanceProposal(db, inserted.id)
      return { proposal: await withTally(db, proposal, contributor.id) }
    },

    async vote(ownerAddress, id, input = {}) {
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      const proposal = await resolveProposal(db, id)
      const choice = String(input.choice || '').trim()
      if (!CHOICES.has(choice)) throw badRequest('choice must be "for", "against" or "abstain".')
      if (proposal.status !== 'open') throw conflict('This proposal is no longer open for voting.')
      if (new Date(proposal.closesAt).getTime() <= Date.now()) {
        throw conflict('The voting period for this proposal has ended.')
      }
      const existing = await getGovernanceVote(db, proposal.id, contributor.id)
      if (existing) throw conflict('You have already voted on this proposal. Votes are final.')
      const inserted = await insertGovernanceVote(db, {
        proposalId: proposal.id, voterId: contributor.id, choice,
      })
      if (!inserted) throw conflict('You have already voted on this proposal. Votes are final.')
      const updated = await getGovernanceProposal(db, proposal.id)
      return { proposal: await withTally(db, updated, contributor.id) }
    },

    async withdraw(ownerAddress, id) {
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      const proposal = await resolveProposal(db, id)
      const withdrawn = await withdrawGovernanceProposal(db, proposal.id, contributor.id)
      if (!withdrawn) {
        if (proposal.authorId !== contributor.id) throw forbidden('Only the proposal author can withdraw it.')
        throw conflict('Only open proposals can be withdrawn.')
      }
      const updated = await getGovernanceProposal(db, proposal.id)
      return { proposal: await withTally(db, updated, contributor.id) }
    },

    // Idempotent: persists the outcome once closes_at has passed. Callable by
    // any signed-in user so no background worker is required.
    async close(id) {
      const proposal = await resolveProposal(db, id)
      if (proposal.status !== 'open') {
        return { proposal: await withTally(db, proposal, null), closed: false }
      }
      if (new Date(proposal.closesAt).getTime() > Date.now()) {
        throw conflict('The voting period for this proposal has not ended yet.')
      }
      const tally = await tallyGovernanceVotes(db, proposal.id)
      const outcome = computeOutcome(proposal, tally)
      const closed = await closeGovernanceProposal(db, proposal.id, {
        status: outcome.status,
        tally: { ...tally, ...outcome },
      })
      const updated = await getGovernanceProposal(db, proposal.id)
      return { proposal: await withTally(db, updated, null), closed: Boolean(closed) }
    },
  }
}
