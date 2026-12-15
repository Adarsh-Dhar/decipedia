import { getArticleBySlug } from '../repositories/article-repository.mjs'
import { getRevisionById } from '../repositories/revision-repository.mjs'
import { hashArticleContent } from '../content-hash.mjs'
import { getArticlePublisherWallet } from '../repositories/ownership-repository.mjs'
import {
  deleteTranslation,
  findTranslation,
  getArticleLanguage,
  insertTranslation,
  listTranslationsForArticle,
  listTranslationsPointingTo,
  setArticleLanguage,
} from '../repositories/translation-repository.mjs'
import { getContributorByOwnerAddress, normalizeWalletAddress } from '../repositories/contributor-repository.mjs'
import {
  getTranslationProposal,
  getTranslationProposalForUpdate,
  insertTranslationProposal,
  insertTranslationProposalEvent,
  listPendingTranslationProposalsForReviewer,
  listTranslationProposalEvents,
  listTranslationProposalsByProposer,
  listTranslationProposalsForSource,
  listTranslationProposalsForTarget,
  markOutdatedTranslationProposals,
  updateTranslationProposal,
} from '../repositories/translation-proposal-repository.mjs'
import { isQualifiedReviewer, listApprovedTopicIdsForContributor } from '../repositories/qualification-repository.mjs'
import { topicQualificationEnforced } from './reviewer-policy.mjs'
import { badRequest, conflict, forbidden, notFound } from '../http.mjs'
import { iso } from '../http.mjs'

const LANGUAGE_PATTERN = /^[a-z]{2,3}(-[a-zA-Z0-9]{2,8})?$/
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function cleanLanguage(value) {
  const language = String(value || '').trim().toLowerCase()
  if (!LANGUAGE_PATTERN.test(language) || language.length > 12) {
    throw badRequest('language must be a BCP-47-style tag like "en" or "pt-br" (max 12 characters).')
  }
  return language
}

function isModerator(ownerAddress) {
  const wallet = normalizeWalletAddress(ownerAddress)
  const moderators = new Set((process.env.REVIEW_MODERATOR_ADDRESSES || '').split(',').map((v) => normalizeWalletAddress(v)).filter(Boolean))
  return moderators.has(wallet)
}

function toTranslation(row, direction, { outdated = false, sourceCurrentRevisionId = null } = {}) {
  return {
    direction, // 'translation' = this article's translation; 'source' = article that translates this one
    articleId: row.articleId,
    articleSlug: row.articleSlug,
    title: row.title,
    summary: row.summary,
    language: row.language,
    basedOnRevisionId: row.basedOnRevisionId || null,
    outdated,
    sourceCurrentRevisionId,
    createdBy: row.createdByUsername ? { username: row.createdByUsername, name: row.createdByName } : null,
    createdAt: iso(row.createdAt),
  }
}

function toProposalEvent(row) {
  return {
    id: row.id,
    proposalId: row.proposalId,
    fromStatus: row.fromStatus || null,
    toStatus: row.toStatus,
    action: row.action,
    actor: row.actorUsername ? { username: row.actorUsername, name: row.actorName } : null,
    reason: row.reason || null,
    sourceRevisionId: row.sourceRevisionId || null,
    targetArticleId: row.targetArticleId || null,
    translatedContentHash: row.translatedContentHash || null,
    createdAt: iso(row.createdAt),
  }
}

function toProposal(row) {
  return {
    id: row.id,
    sourceArticleId: row.sourceArticleId,
    sourceSlug: row.sourceSlug,
    sourceTitle: row.sourceTitle,
    sourceRevisionId: row.sourceRevisionId,
    sourceRevisionNumber: row.sourceRevisionNumber ?? null,
    targetArticleId: row.targetArticleId,
    targetSlug: row.targetSlug || null,
    targetTitle: row.targetTitle || null,
    targetLanguage: row.targetLanguage,
    translatedContentHash: row.translatedContentHash || null,
    proposedBy: row.proposedByUsername ? { username: row.proposedByUsername, name: row.proposedByName } : null,
    status: row.status,
    reviewedBy: row.reviewedByUsername ? { username: row.reviewedByUsername, name: row.reviewedByName } : null,
    decisionReason: row.decisionReason || null,
    // Live outdated check: the recorded source revision no longer matches
    // the source article's current revision.
    outdated: Boolean(
      row.sourceRevisionId && row.sourceCurrentRevisionId && row.sourceRevisionId !== row.sourceCurrentRevisionId,
    ),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    reviewedAt: iso(row.reviewedAt),
  }
}

export function createTranslationService(db) {
  async function resolveArticle(slug) {
    const article = await getArticleBySlug(db, slug)
    if (!article) throw notFound('The requested article does not exist.')
    return article
  }

  async function resolveTarget(slug) {
    const article = await getArticleBySlug(db, String(slug || '').trim())
    if (!article) throw notFound('The target article does not exist.')
    return article
  }

  // Language tags, translation links and unlinking all mutate article
  // metadata, so they require permission to modify the article: the
  // publisher wallet owner, an editorial moderator, or the author of the
  // article's current revision.
  async function assertCanManageArticle(ownerAddress, article) {
    const publisherWallet = await getArticlePublisherWallet(db, article.slug, article.id)
    const callerWallet = normalizeWalletAddress(ownerAddress)
    if (callerWallet && callerWallet === normalizeWalletAddress(publisherWallet)) return
    if (isModerator(ownerAddress)) return
    const contributor = await getContributorByOwnerAddress(db, ownerAddress)
    if (contributor && article.revisionId) {
      const revision = await getRevisionById(db, article.id, article.revisionId)
      if (revision?.authorId === contributor.id) return
    }
    throw forbidden('Only the article owner, an editor or a moderator can change translations and language.')
  }

  return {
    // Public: translations of this article plus articles that translate it.
    // Each entry reports whether the source article has moved past the
    // revision the link was based on (outdated translation detection).
    async listForArticle(slug) {
      const article = await resolveArticle(slug)
      const [language, translations, sources] = await Promise.all([
        getArticleLanguage(db, article.id),
        listTranslationsForArticle(db, article.id),
        listTranslationsPointingTo(db, article.id),
      ])
      return {
        articleSlug: article.slug,
        language: language || 'en',
        currentRevisionId: article.revisionId,
        translations: translations.map((row) => toTranslation(row, 'translation', {
          // For rows where this article is the source, outdated means this
          // article's current revision differs from the linked baseline.
          outdated: Boolean(row.basedOnRevisionId && article.revisionId && row.basedOnRevisionId !== article.revisionId),
          sourceCurrentRevisionId: article.revisionId,
        })),
        translatedBy: sources.map((row) => toTranslation(row, 'source', {
          outdated: Boolean(row.basedOnRevisionId && row.sourceCurrentRevisionId && row.basedOnRevisionId !== row.sourceCurrentRevisionId),
          sourceCurrentRevisionId: row.sourceCurrentRevisionId || null,
        })),
      }
    },

    // Authenticated: set the article's language tag. Requires permission to
    // modify the article (owner, editor or moderator).
    async setLanguage(ownerAddress, slug, input = {}) {
      const article = await resolveArticle(slug)
      await assertCanManageArticle(ownerAddress, article)
      const language = cleanLanguage(input.language)
      await setArticleLanguage(db, article.id, language)
      return { articleSlug: article.slug, language }
    },

    // Authenticated: link two articles as translations of each other. The
    // caller must be able to modify the article named by `slug` (recorded
    // as the source side of the link); the link snapshots that article's
    // current revision so later source edits flag the translation outdated.
    async link(ownerAddress, slug, input = {}) {
      const article = await resolveArticle(slug)
      const target = await resolveTarget(input.translationSlug || input.targetSlug)
      if (target.id === article.id) throw badRequest('An article cannot be its own translation.')
      await assertCanManageArticle(ownerAddress, article)
      const contributor = await getContributorByOwnerAddress(db, ownerAddress)
      if (!contributor) throw badRequest('Link a contributor profile before linking translations.')
      const existing = await findTranslation(db, { articleId: article.id, translationArticleId: target.id })
      if (existing) throw conflict('These articles are already linked as translations.')
      const language = cleanLanguage(input.language || (await getArticleLanguage(db, target.id)) || 'en')
      const inserted = await insertTranslation(db, {
        articleId: article.id,
        translationArticleId: target.id,
        language,
        createdById: contributor.id,
        basedOnRevisionId: article.revisionId || null,
      })
      if (!inserted) throw conflict('These articles are already linked as translations.')
      return {
        articleSlug: article.slug,
        translationSlug: target.slug,
        language,
        linked: true,
      }
    },

    // Authenticated: remove a translation link (either direction). Requires
    // permission to modify the article named by `slug`.
    async unlink(ownerAddress, slug, input = {}) {
      const article = await resolveArticle(slug)
      await assertCanManageArticle(ownerAddress, article)
      const target = await resolveTarget(input.translationSlug || input.targetSlug)
      const contributor = await getContributorByOwnerAddress(db, ownerAddress)
      if (!contributor) throw badRequest('Link a contributor profile before unlinking translations.')
      // Try both directions; the link is symmetric for readers.
      let removed = await deleteTranslation(db, { articleId: article.id, translationArticleId: target.id })
      if (!removed) {
        removed = await deleteTranslation(db, { articleId: target.id, translationArticleId: article.id })
      }
      if (!removed) throw notFound('These articles are not linked as translations.')
      return { articleSlug: article.slug, translationSlug: target.slug, linked: false }
    },

    // --- Translation proposals -------------------------------------------

    // Authenticated: create a translation proposal draft against the
    // source article's current revision. When `targetArticleSlug` names an
    // existing article, the caller must be authorized to publish it.
    async createProposal(ownerAddress, slug, input = {}) {
      const article = await resolveArticle(slug)
      const contributor = await getContributorByOwnerAddress(db, ownerAddress)
      if (!contributor) throw badRequest('Link a contributor profile before proposing translations.')
      const targetLanguage = cleanLanguage(input.targetLanguage || input.language)
      let targetArticleId = null
      if (input.targetArticleSlug) {
        const target = await resolveTarget(input.targetArticleSlug)
        if (target.id === article.id) throw badRequest('An article cannot translate itself.')
        await assertCanManageArticle(ownerAddress, target)
        targetArticleId = target.id
      }
      const translatedContentHash = String(input.translatedContentHash || '').trim() || null
      if (translatedContentHash && !/^[0-9a-f]{64}$/i.test(translatedContentHash)) {
        throw badRequest('translatedContentHash must be a sha256 hex digest.')
      }
      // Proposal row and its 'created' audit event commit together.
      const id = await db.withTransaction(async (tx) => {
        const proposalId = await insertTranslationProposal(tx, {
          sourceArticleId: article.id,
          sourceRevisionId: article.revisionId || null,
          targetArticleId,
          targetLanguage,
          translatedContentHash,
          proposedById: contributor.id,
          status: 'draft',
        })
        await insertTranslationProposalEvent(tx, {
          proposalId,
          fromStatus: null,
          toStatus: 'draft',
          actorId: contributor.id,
          action: 'created',
          sourceRevisionId: article.revisionId || null,
          targetArticleId,
          translatedContentHash,
        })
        return proposalId
      })
      const proposal = await getTranslationProposal(db, id)
      return { proposal: toProposal(proposal) }
    },

    // Authenticated: the proposer submits a draft (or refreshes an outdated
    // proposal) for review.
    async submitProposal(ownerAddress, rawProposalId, input = {}) {
      const proposal = await getTranslationProposal(db, rawProposalId)
      if (!proposal) throw notFound('The requested translation proposal does not exist.')
      const contributor = await getContributorByOwnerAddress(db, ownerAddress)
      if (!contributor || contributor.id !== proposal.proposedById) {
        throw forbidden('Only the proposer may submit this translation proposal.')
      }
      if (!['draft', 'outdated', 'rejected'].includes(proposal.status)) {
        throw conflict(`This proposal cannot be submitted from status '${proposal.status}'.`)
      }
      // A proposal can only enter review with a concrete target: the
      // translated article it will become and the hash of its translated
      // content. `targetArticleSlug` attaches (or corrects) the target at
      // submit time; the proposer must be able to manage that article.
      let targetArticleId = proposal.targetArticleId
      const targetSlugInput = String(input.targetArticleSlug || input.targetSlug || '').trim()
      if (targetSlugInput) {
        const target = await resolveTarget(targetSlugInput)
        const source = await getArticleBySlug(db, proposal.sourceSlug)
        if (source && target.id === source.id) throw badRequest('An article cannot translate itself.')
        await assertCanManageArticle(ownerAddress, target)
        targetArticleId = target.id
      }
      if (!targetArticleId) {
        throw badRequest('Attach a target translated article before submitting this proposal for review.')
      }
      const translatedContentHash = input.translatedContentHash !== undefined
        ? String(input.translatedContentHash || '').trim() || null
        : proposal.translatedContentHash
      if (translatedContentHash && !/^[0-9a-f]{64}$/i.test(translatedContentHash)) {
        throw badRequest('translatedContentHash must be a sha256 hex digest.')
      }
      if (!translatedContentHash) {
        throw badRequest('A translatedContentHash of the target article\'s content is required before review.')
      }
      // Resubmission re-binds to the source article's current revision and
      // records the new content hash in one update; the audit event commits
      // in the same transaction so history can never diverge from state.
      const source = await getArticleBySlug(db, proposal.sourceSlug)
      await db.withTransaction(async (tx) => {
        const locked = await getTranslationProposalForUpdate(tx, proposal.id)
        if (!locked || !['draft', 'outdated', 'rejected'].includes(locked.status)) {
          throw conflict(`This proposal cannot be submitted from status '${locked?.status}'.`)
        }
        await tx.query(
          `update content.translation_proposals
              set status = 'pending_review', decision_reason = null,
                  target_article_id = $2::uuid,
                  translated_content_hash = coalesce($3, translated_content_hash),
                  source_revision_id = $4::uuid, updated_at = now()
            where id = $1::uuid`,
          [proposal.id, targetArticleId, translatedContentHash, source?.revisionId || null],
        )
        await insertTranslationProposalEvent(tx, {
          proposalId: proposal.id,
          fromStatus: locked.status,
          toStatus: 'pending_review',
          actorId: contributor.id,
          action: locked.status === 'draft' ? 'submitted' : 'resubmitted',
          sourceRevisionId: source?.revisionId || null,
          targetArticleId,
          translatedContentHash,
        })
      })
      const fresh = await getTranslationProposal(db, proposal.id)
      return { proposal: toProposal(fresh) }
    },

    // Authenticated: the proposer withdraws a live proposal.
    async withdrawProposal(ownerAddress, rawProposalId) {
      const proposal = await getTranslationProposal(db, rawProposalId)
      if (!proposal) throw notFound('The requested translation proposal does not exist.')
      const contributor = await getContributorByOwnerAddress(db, ownerAddress)
      if (!contributor || contributor.id !== proposal.proposedById) {
        throw forbidden('Only the proposer may withdraw this translation proposal.')
      }
      if (['approved', 'rejected', 'withdrawn'].includes(proposal.status)) {
        throw conflict(`This proposal cannot be withdrawn from status '${proposal.status}'.`)
      }
      await db.withTransaction(async (tx) => {
        const locked = await getTranslationProposalForUpdate(tx, proposal.id)
        if (!locked || ['approved', 'rejected', 'withdrawn'].includes(locked.status)) {
          throw conflict(`This proposal cannot be withdrawn from status '${locked?.status}'.`)
        }
        await updateTranslationProposal(tx, proposal.id, { status: 'withdrawn', decisionReason: null })
        await insertTranslationProposalEvent(tx, {
          proposalId: proposal.id,
          fromStatus: locked.status,
          toStatus: 'withdrawn',
          actorId: contributor.id,
          action: 'withdrawn',
          sourceRevisionId: locked.sourceRevisionId,
          targetArticleId: locked.targetArticleId,
          translatedContentHash: locked.translatedContentHash,
        })
      })
      const fresh = await getTranslationProposal(db, proposal.id)
      return { proposal: toProposal(fresh) }
    },

    // Authenticated: approve or reject a pending proposal. Reviewers cannot
    // review their own proposals; the reviewer must be able to manage the
    // source article, be an editorial moderator, or hold a reviewer
    // qualification for the source revision's topic.
    async reviewProposal(ownerAddress, rawProposalId, input = {}) {
      const decision = String(input.decision || input.status || '')
      if (decision !== 'approved' && decision !== 'rejected') {
        throw badRequest("decision must be 'approved' or 'rejected'.")
      }
      const reason = String(input.reason || '').trim().normalize('NFC')
      if (reason.length < 3 || reason.length > 2000) {
        throw badRequest('reason is required (3-2000 characters) for every translation decision.')
      }
      const proposal = await getTranslationProposal(db, rawProposalId)
      if (!proposal) throw notFound('The requested translation proposal does not exist.')
      const contributor = await getContributorByOwnerAddress(db, ownerAddress)
      if (!contributor) throw badRequest('Link a contributor profile before reviewing translations.')
      if (contributor.id === proposal.proposedById) {
        throw forbidden('You cannot review your own translation proposal.')
      }

      const source = await getArticleBySlug(db, proposal.sourceSlug)
      if (!source) throw notFound('The source article does not exist.')

      // Authorization: source article manager (owner/editor/moderator via
      // assertCanManageArticle semantics), editorial moderator, or a
      // topic-qualified reviewer.
      let authorized = false
      try {
        await assertCanManageArticle(ownerAddress, source)
        authorized = true
      } catch {
        authorized = false
      }
      if (!authorized) {
        if (!topicQualificationEnforced()) {
          authorized = true
        } else {
          const revision = proposal.sourceRevisionId
            ? await getRevisionById(db, source.id, proposal.sourceRevisionId)
            : null
          const topicId = revision?.topicId || null
          authorized = await isQualifiedReviewer(db, contributor.id, topicId).catch(() => false)
        }
      }
      if (!authorized) {
        throw forbidden('Only the source author, an editorial reviewer or a moderator can review translations.')
      }

      // Approval requires a concrete, verifiable target: a target article
      // whose current revision content matches the recorded translation
      // hash, in the proposal's target language. The authoritative checks
      // run inside the approval transaction under row locks — anything
      // verified here outside the lock could change before commit.
      if (decision === 'approved') {
        if (!proposal.targetArticleId || !proposal.targetSlug) {
          throw conflict('This proposal has no target article and cannot be approved.')
        }
        if (!proposal.translatedContentHash) {
          throw conflict('This proposal has no translated content hash and cannot be approved.')
        }
      }

      const fresh = await db.withTransaction(async (tx) => {
        const locked = await getTranslationProposalForUpdate(tx, proposal.id)
        if (!locked || locked.status !== 'pending_review') {
          throw conflict('This proposal is no longer pending review.')
        }
        if (locked.targetArticleId !== proposal.targetArticleId
            || locked.translatedContentHash !== proposal.translatedContentHash) {
          throw conflict('This proposal changed while it was under review. Reload and review it again.')
        }

        let sourceCurrentRevisionId = null
        let targetLanguage = null
        if (decision === 'approved') {
          // Lock the proposal (done above), then the source and target
          // article rows, and re-verify everything under the locks: the
          // source revision the proposal was reviewed against, the target
          // article's current revision content hash, and its language. A
          // revision published between review and approval can never slip
          // through — the whole decision commits or rolls back together.
          const articleRows = await tx.query(
            `select id, current_revision_id as "currentRevisionId", language
               from content.articles
              where id = any($1::uuid[])
              order by id
              for update`,
            [[locked.sourceArticleId, locked.targetArticleId]],
          )
          const sourceRow = articleRows.rows.find((row) => row.id === locked.sourceArticleId)
          const targetRow = articleRows.rows.find((row) => row.id === locked.targetArticleId)
          if (!sourceRow) throw notFound('The source article does not exist.')
          if (!targetRow) throw notFound('The target article does not exist.')
          sourceCurrentRevisionId = sourceRow.currentRevisionId || null
          targetLanguage = targetRow.language || null

          if (locked.sourceRevisionId && sourceCurrentRevisionId
              && locked.sourceRevisionId !== sourceCurrentRevisionId) {
            throw conflict('The source article has changed since this proposal was submitted. The proposal must be resubmitted for review.')
          }
          if (targetLanguage && targetLanguage !== locked.targetLanguage) {
            throw conflict(`The target article's language is '${targetLanguage}', not '${locked.targetLanguage}'.`)
          }
          if (!targetRow.currentRevisionId) {
            throw conflict('The target article has no published revision to verify against.')
          }
          const revision = await tx.query(
            `select r.content_hash as "contentHash", r.title, r.summary, r.content,
                    r.tags, r.reference_urls as "referenceUrls", t.name as "topicName"
               from content.article_revisions r
               left join content.topics t on t.id = r.topic_id
              where r.id = $1::uuid limit 1`,
            [targetRow.currentRevisionId],
          )
          const targetRevision = revision.rows[0] || null
          if (!targetRevision) throw conflict('The target article has no published revision to verify against.')
          const expectedHash = targetRevision.contentHash
            || hashArticleContent({
              title: targetRevision.title,
              summary: targetRevision.summary,
              topic: targetRevision.topicName,
              tags: targetRevision.tags,
              content: targetRevision.content,
              references: targetRevision.referenceUrls,
            })
          if (String(expectedHash).toLowerCase() !== String(locked.translatedContentHash).toLowerCase()) {
            throw conflict('The target article content does not match the recorded translation hash. Update the translation and resubmit the proposal.')
          }
        }
        await updateTranslationProposal(tx, proposal.id, {
          status: decision,
          reviewedById: contributor.id,
          decisionReason: reason,
        })
        await insertTranslationProposalEvent(tx, {
          proposalId: proposal.id,
          fromStatus: locked.status,
          toStatus: decision,
          actorId: contributor.id,
          action: decision,
          reason,
          sourceRevisionId: locked.sourceRevisionId,
          targetArticleId: locked.targetArticleId,
          translatedContentHash: locked.translatedContentHash,
        })
        // Approval records the relationship: link the target article as a
        // translation of the source, bound to the translated source revision,
        // and stamp the target's language when it was never set.
        if (decision === 'approved' && locked.targetArticleId) {
          if (!targetLanguage) {
            await setArticleLanguage(tx, locked.targetArticleId, locked.targetLanguage)
          }
          await insertTranslation(tx, {
            articleId: locked.sourceArticleId,
            translationArticleId: locked.targetArticleId,
            language: locked.targetLanguage,
            createdById: contributor.id,
            basedOnRevisionId: locked.sourceRevisionId || sourceCurrentRevisionId || null,
          })
        }
        return locked
      })

      const updated = await getTranslationProposal(db, proposal.id)
      return { proposal: toProposal(updated) }
    },

    async approveProposal(ownerAddress, proposalId, input = {}) {
      return this.reviewProposal(ownerAddress, proposalId, { ...input, decision: 'approved' })
    },

    async rejectProposal(ownerAddress, proposalId, input = {}) {
      return this.reviewProposal(ownerAddress, proposalId, { ...input, decision: 'rejected' })
    },

    // Authenticated: proposals the contributor submitted.
    async listMyProposals(ownerAddress) {
      const contributor = await getContributorByOwnerAddress(db, ownerAddress)
      if (!contributor) return { items: [] }
      const rows = await listTranslationProposalsByProposer(db, contributor.id)
      return { items: rows.map(toProposal) }
    },

    // Authenticated: pending proposals the contributor may actually review.
    // The inbox is filtered by reviewer permissions: moderators see every
    // pending proposal; everyone else sees proposals whose source topic
    // they hold an approved qualification for, or whose source article they
    // can manage (publisher wallet or current-revision author).
    async listProposalInbox(ownerAddress) {
      const contributor = await getContributorByOwnerAddress(db, ownerAddress)
      if (!contributor) return { items: [] }
      const rows = await listPendingTranslationProposalsForReviewer(db, contributor.id)
      if (!rows.length) return { items: [] }
      if (isModerator(ownerAddress) || !topicQualificationEnforced()) {
        return { items: rows.map(toProposal) }
      }
      const topicIds = new Set(await listApprovedTopicIdsForContributor(db, contributor.id))
      const callerWallet = normalizeWalletAddress(ownerAddress)
      const manageCache = new Map()
      const canManageSource = async (row) => {
        if (row.sourceAuthorId && String(row.sourceAuthorId) === String(contributor.id)) return true
        if (!manageCache.has(row.sourceArticleId)) {
          const wallet = await getArticlePublisherWallet(db, row.sourceSlug, row.sourceArticleId)
          manageCache.set(row.sourceArticleId, Boolean(callerWallet && callerWallet === normalizeWalletAddress(wallet)))
        }
        return manageCache.get(row.sourceArticleId)
      }
      const visible = []
      for (const row of rows) {
        if ((row.sourceTopicId && topicIds.has(row.sourceTopicId)) || await canManageSource(row)) {
          visible.push(row)
        }
      }
      return { items: visible.map(toProposal) }
    },

    // Public: full proposal history for an article (as source or target),
    // with live outdated flags. Refreshes stored outdated statuses first.
    async proposalHistory(slug) {
      const article = await resolveArticle(slug)
      await markOutdatedTranslationProposals(db, article.id).catch(() => 0)
      const [asSource, asTarget] = await Promise.all([
        listTranslationProposalsForSource(db, article.id),
        listTranslationProposalsForTarget(db, article.id),
      ])
      const seen = new Set()
      const rows = []
      for (const row of [...asSource, ...asTarget]) {
        if (seen.has(row.id)) continue
        seen.add(row.id)
        rows.push(row)
      }
      const events = await listTranslationProposalEvents(db, rows.map((row) => row.id))
      const eventsByProposal = new Map()
      for (const event of events) {
        const list = eventsByProposal.get(event.proposalId) || []
        list.push(toProposalEvent(event))
        eventsByProposal.set(event.proposalId, list)
      }
      const items = rows
        .map((row) => ({ ...toProposal(row), events: eventsByProposal.get(row.id) || [] }))
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      return { articleSlug: article.slug, items }
    },
  }
}
