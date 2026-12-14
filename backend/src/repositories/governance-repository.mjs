// Editorial governance: off-chain policy proposals voted on by contributors.
// Votes are final (insert-only); a proposal's outcome is computed from the
// tally once it closes.

const PROPOSAL_SELECT = `
  select
    g.id,
    g.title,
    g.body,
    g.category,
    g.author_id as "authorId",
    g.status,
    g.opens_at as "opensAt",
    g.closes_at as "closesAt",
    g.quorum,
    g.pass_threshold as "passThreshold",
    g.tally,
    g.closed_at as "closedAt",
    g.created_at as "createdAt",
    g.updated_at as "updatedAt",
    c.username as "authorUsername",
    c.name as "authorName"
  from content.governance_proposals g
  left join content.contributors c on c.id = g.author_id
`

export async function insertGovernanceProposal(db, proposal) {
  const result = await db.query(
    `insert into content.governance_proposals
       (title, body, category, author_id, opens_at, closes_at, quorum, pass_threshold)
     values ($1, $2, $3, $4::uuid, $5, $6, $7, $8)
     returning id`,
    [
      proposal.title,
      proposal.body,
      proposal.category || 'policy',
      proposal.authorId,
      proposal.opensAt || new Date(),
      proposal.closesAt,
      proposal.quorum ?? 5,
      proposal.passThreshold ?? 0.667,
    ],
  )
  return result.rows[0]
}

export async function getGovernanceProposal(db, id) {
  const result = await db.query(`${PROPOSAL_SELECT} where g.id = $1::uuid limit 1`, [id])
  return result.rows[0] || null
}

export async function listGovernanceProposals(db, { status, cursor, limit = 20 } = {}) {
  const clauses = []
  const params = []
  if (status) {
    params.push(status)
    clauses.push(`g.status = $${params.length}`)
  }
  if (cursor) {
    params.push(cursor.createdAt, cursor.id)
    clauses.push(`(g.created_at, g.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`)
  }
  params.push(limit + 1)
  const result = await db.query(
    `${PROPOSAL_SELECT}
     ${clauses.length ? `where ${clauses.join(' and ')}` : ''}
     order by g.created_at desc, g.id desc
     limit $${params.length}`,
    params,
  )
  return result.rows
}

export async function listGovernanceProposalsByAuthor(db, authorId) {
  const result = await db.query(
    `${PROPOSAL_SELECT} where g.author_id = $1::uuid order by g.created_at desc`,
    [authorId],
  )
  return result.rows
}

export async function withdrawGovernanceProposal(db, id, authorId) {
  const result = await db.query(
    `update content.governance_proposals
        set status = 'withdrawn', updated_at = now()
      where id = $1::uuid and author_id = $2::uuid and status = 'open'
      returning id`,
    [id, authorId],
  )
  return result.rows[0] || null
}

// Persists the computed outcome. Only transitions open -> passed/failed.
export async function closeGovernanceProposal(db, id, { status, tally }) {
  const result = await db.query(
    `update content.governance_proposals
        set status = $2, tally = $3::jsonb, closed_at = now(), updated_at = now()
      where id = $1::uuid and status = 'open'
      returning id`,
    [id, status, JSON.stringify(tally)],
  )
  return result.rows[0] || null
}

export async function insertGovernanceVote(db, { proposalId, voterId, choice }) {
  const result = await db.query(
    `insert into content.governance_votes (proposal_id, voter_id, choice)
     values ($1::uuid, $2::uuid, $3)
     on conflict (proposal_id, voter_id) do nothing
     returning voter_id as "voterId"`,
    [proposalId, voterId, choice],
  )
  return result.rows[0] || null
}

export async function getGovernanceVote(db, proposalId, voterId) {
  const result = await db.query(
    `select proposal_id as "proposalId", voter_id as "voterId", choice, created_at as "createdAt"
       from content.governance_votes
      where proposal_id = $1::uuid and voter_id = $2::uuid limit 1`,
    [proposalId, voterId],
  )
  return result.rows[0] || null
}

export async function tallyGovernanceVotes(db, proposalId) {
  const result = await db.query(
    `select choice, count(*)::int as count
       from content.governance_votes
      where proposal_id = $1::uuid
      group by choice`,
    [proposalId],
  )
  const tally = { for: 0, against: 0, abstain: 0, total: 0 }
  for (const row of result.rows) {
    if (row.choice === 'for') tally.for = row.count
    else if (row.choice === 'against') tally.against = row.count
    else if (row.choice === 'abstain') tally.abstain = row.count
    tally.total += row.count
  }
  return tally
}
