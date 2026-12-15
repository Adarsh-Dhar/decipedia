import { badRequest, notFound, parseLimit, readJsonBody, serviceUnavailable } from '../http.mjs'

const USERNAME_PATTERN = /^[a-zA-Z0-9_.-]{1,80}$/

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function match(method, segments) {
  if (segments[0] !== 'me') return null
  if (method === 'GET' && segments.length === 1) return { name: 'current' }
  if (method === 'POST' && segments[1] === 'logout' && segments.length === 2) return { name: 'logout' }
  if (method === 'GET' && segments[1] === 'contributions' && segments.length === 2) return { name: 'contributions' }
  if (method === 'GET' && segments[1] === 'notifications' && segments.length === 2) return { name: 'notifications' }
  if (method === 'PATCH' && segments[1] === 'notifications' && segments.length === 3) {
    return { name: 'markNotification', notificationId: segments[2] }
  }
  if (method === 'POST' && segments[1] === 'notifications' && segments[2] === 'read-all' && segments.length === 3) {
    return { name: 'markAllNotifications' }
  }
  if (method === 'POST' && segments[1] === 'contributor-link' && segments.length === 2) {
    return { name: 'linkContributor' }
  }
  if (method === 'POST' && segments[1] === 'contributor' && segments.length === 2) {
    return { name: 'createContributor' }
  }
  if (method === 'GET' && segments[1] === 'profile' && segments.length === 2) return { name: 'getProfile' }
  if (method === 'PATCH' && segments[1] === 'profile' && segments.length === 2) return { name: 'updateProfile' }
  if (method === 'GET' && segments[1] === 'drafts' && segments.length === 2) return { name: 'listDrafts' }
  if (method === 'PUT' && segments[1] === 'drafts' && segments.length === 3) {
    return { name: 'saveDraft', draftId: segments[2] }
  }
  if (method === 'DELETE' && segments[1] === 'drafts' && segments.length === 3) {
    return { name: 'deleteDraft', draftId: segments[2] }
  }
  if (method === 'GET' && segments[1] === 'bookmarks' && segments.length === 2) return { name: 'listBookmarks' }
  if (method === 'GET' && segments[1] === 'bookmarks' && segments[2] === 'export' && segments.length === 3) {
    return { name: 'exportBookmarks' }
  }
  if (method === 'PUT' && segments[1] === 'bookmarks' && segments.length === 2) return { name: 'addBookmark' }
  if (method === 'PATCH' && segments[1] === 'bookmarks' && segments.length === 3) {
    return { name: 'updateBookmark', articleSlug: segments[2] }
  }
  if (method === 'DELETE' && segments[1] === 'bookmarks' && segments.length === 3) {
    return { name: 'removeBookmark', articleSlug: segments[2] }
  }
  if (segments[1] === 'reading-progress' && segments.length === 2) {
    if (method === 'GET') return { name: 'listReadingProgress' }
    if (method === 'PUT') return { name: 'updateReadingProgress' }
  }
  if (method === 'GET' && segments[1] === 'bookmark-collections' && segments.length === 2) {
    return { name: 'listBookmarkCollections' }
  }
  if (method === 'POST' && segments[1] === 'bookmark-collections' && segments.length === 2) {
    return { name: 'createBookmarkCollection' }
  }
  if (method === 'PATCH' && segments[1] === 'bookmark-collections' && segments.length === 3) {
    return { name: 'updateBookmarkCollection', collectionId: segments[2] }
  }
  if (method === 'DELETE' && segments[1] === 'bookmark-collections' && segments.length === 3) {
    return { name: 'deleteBookmarkCollection', collectionId: segments[2] }
  }
  if (method === 'GET' && segments[1] === 'followed-topics' && segments.length === 2) {
    return { name: 'listTopicFollows' }
  }
  if (method === 'PUT' && segments[1] === 'followed-topics' && segments.length === 3) {
    return { name: 'followTopic', topicSlug: segments[2] }
  }
  if (method === 'POST' && segments[1] === 'drafts' && segments[3] === 'check-references' && segments.length === 4) {
    return { name: 'checkDraftReferences', draftId: segments[2] }
  }
  if (method === 'POST' && segments[1] === 'articles' && segments[3] === 'sources' && segments[4] === 'recheck' && segments.length === 5) {
    return { name: 'recheckArticleSources', slug: segments[2] }
  }
  if (method === 'GET' && segments[1] === 'api-keys' && segments.length === 2) return { name: 'listApiKeys' }
  if (method === 'POST' && segments[1] === 'api-keys' && segments.length === 2) return { name: 'createApiKey' }
  if (method === 'DELETE' && segments[1] === 'api-keys' && segments.length === 3) {
    return { name: 'revokeApiKey', keyId: segments[2] }
  }
  if (method === 'GET' && segments[1] === 'preferences' && segments.length === 2) return { name: 'getPreferences' }
  if (method === 'PUT' && segments[1] === 'preferences' && segments.length === 2) return { name: 'setPreferences' }
  if (method === 'GET' && segments[1] === 'review-requests' && segments.length === 2) return { name: 'listReviewRequests' }
  if (method === 'POST' && segments[1] === 'articles' && segments[3] === 'review-requests' && segments.length === 4) {
    return { name: 'requestReview', slug: segments[2] }
  }
  if (method === 'POST' && segments[1] === 'review-requests' && segments[3] === 'reviews' && segments.length === 4) {
    return { name: 'submitReview', requestId: segments[2] }
  }
  if (method === 'POST' && segments[1] === 'articles' && segments[3] === 'discussions' && segments.length === 4) {
    return { name: 'createDiscussion', slug: segments[2] }
  }
  if (method === 'DELETE' && segments[1] === 'discussions' && segments.length === 3) {
    return { name: 'deleteDiscussion', discussionId: segments[2] }
  }
  if (method === 'POST' && segments[1] === 'discussions' && segments[3] === 'reports' && segments.length === 4) {
    return { name: 'reportDiscussion', discussionId: segments[2] }
  }
  if (method === 'GET' && segments[1] === 'moderation' && segments[2] === 'reports' && segments.length === 3) {
    return { name: 'listModerationReports' }
  }
  if (method === 'POST' && segments[1] === 'discussions' && segments[3] === 'moderation' && segments.length === 4) {
    return { name: 'moderateDiscussion', discussionId: segments[2] }
  }
  if (method === 'POST' && segments[1] === 'discussion-reports' && segments[3] === 'resolve' && segments.length === 4) {
    return { name: 'resolveDiscussionReport', reportId: segments[2] }
  }
  if (method === 'POST' && segments[1] === 'discussion-reports' && segments[3] === 'dismiss' && segments.length === 4) {
    return { name: 'dismissDiscussionReport', reportId: segments[2] }
  }
  if (method === 'POST' && segments[1] === 'articles' && segments[3] === 'relations' && segments.length === 4) {
    return { name: 'proposeRelation', slug: segments[2] }
  }
  if (method === 'GET' && segments[1] === 'articles' && segments[3] === 'relations' && segments.length === 4) {
    return { name: 'listArticleRelations', slug: segments[2] }
  }
  if (method === 'PATCH' && segments[1] === 'relations' && segments.length === 3) {
    return { name: 'decideRelation', relationId: segments[2] }
  }
  if (method === 'GET' && segments[1] === 'proposals' && segments.length === 2) return { name: 'listProposals' }
  if (method === 'GET' && segments[1] === 'proposal-reviews' && segments.length === 2) return { name: 'listProposalReviews' }
  if (method === 'GET' && segments[1] === 'disputes' && segments.length === 2) return { name: 'listDisputes' }
  if (method === 'POST' && segments[1] === 'articles' && segments[3] === 'collaborations' && segments.length === 4) {
    return { name: 'createCollaboration', slug: segments[2] }
  }
  if (method === 'GET' && segments[1] === 'collaborations' && segments.length === 2) {
    return { name: 'listCollaborations' }
  }
  if (segments[1] === 'collaborations' && segments.length === 3) {
    if (method === 'GET') return { name: 'getCollaboration', id: segments[2] }
    if (method === 'PATCH') return { name: 'saveCollaboration', id: segments[2] }
  }
  if (segments[1] === 'collaborations' && segments.length === 4) {
    const action = segments[3]
    if (method === 'POST' && action === 'invitations') return { name: 'inviteCollaborator', id: segments[2] }
    if (method === 'POST' && action === 'join') return { name: 'joinCollaboration', id: segments[2] }
    if (method === 'GET' && action === 'snapshots') return { name: 'listSnapshots', id: segments[2] }
    if (method === 'POST' && action === 'submit') return { name: 'submitCollaboration', id: segments[2] }
    if (method === 'POST' && action === 'close') return { name: 'closeCollaboration', id: segments[2] }
  }
  if (method === 'DELETE' && segments[1] === 'collaborations' && segments[3] === 'members' && segments.length === 5) {
    return { name: 'removeCollaborator', id: segments[2], contributorId: segments[4] }
  }
  if (method === 'POST' && segments[1] === 'articles' && segments[3] === 'proposals' && segments.length === 4) {
    return { name: 'createProposal', slug: segments[2] }
  }
  if (method === 'POST' && segments[1] === 'proposals' && segments[3] === 'reviews' && segments.length === 4) {
    return { name: 'submitProposalReview', proposalId: segments[2] }
  }
  if (method === 'POST' && segments[1] === 'proposals' && segments[3] === 'withdraw' && segments.length === 4) {
    return { name: 'withdrawProposal', proposalId: segments[2] }
  }
  if (method === 'POST' && segments[1] === 'proposals' && segments[3] === 'merge' && segments.length === 4) {
    return { name: 'mergeProposal', proposalId: segments[2] }
  }
  if (method === 'POST' && segments[1] === 'articles' && segments[3] === 'disputes' && segments.length === 4) {
    return { name: 'reportDispute', slug: segments[2] }
  }
  if (method === 'POST' && segments[1] === 'disputes' && segments[3] === 'withdraw' && segments.length === 4) {
    return { name: 'withdrawDispute', disputeId: segments[2] }
  }
  if (method === 'POST' && segments[1] === 'disputes' && segments[3] === 'resolve' && segments.length === 4) {
    return { name: 'resolveDispute', disputeId: segments[2] }
  }
  if (method === 'POST' && segments[1] === 'articles' && segments[3] === 'retractions' && segments.length === 4) {
    return { name: 'retractArticle', slug: segments[2] }
  }
  if (method === 'POST' && segments[1] === 'retractions' && segments[3] === 'withdraw' && segments.length === 4) {
    return { name: 'withdrawRetraction', retractionId: segments[2] }
  }
  if (segments[1] === 'communities' && segments.length === 2) {
    if (method === 'GET') return { name: 'listMyCommunities' }
    if (method === 'POST') return { name: 'createCommunity' }
  }
  if (segments[1] === 'communities' && segments.length >= 3) {
    const communityRef = segments[2]
    if (segments.length === 3) {
      if (method === 'GET') return { name: 'getMyCommunity', communityRef }
    }
    if (segments.length === 4) {
      const action = segments[3]
      if (method === 'POST' && action === 'join') return { name: 'joinCommunity', communityRef }
      if (method === 'POST' && action === 'leave') return { name: 'leaveCommunity', communityRef }
      if (method === 'GET' && action === 'review-queue') return { name: 'communityReviewQueue', communityRef }
      if (method === 'GET' && action === 'members') return { name: 'communityMembers', communityRef }
      if (method === 'POST' && action === 'articles') return { name: 'addCommunityArticle', communityRef }
    }
    if (segments.length === 5 && segments[3] === 'members' && method === 'PATCH') {
      return { name: 'setCommunityMemberRole', communityRef, memberRef: segments[4] }
    }
    if (segments.length === 5 && segments[3] === 'members' && method === 'DELETE') {
      return { name: 'removeCommunityMember', communityRef, memberRef: segments[4] }
    }
    if (segments.length === 5 && segments[3] === 'articles' && method === 'DELETE') {
      return { name: 'removeCommunityArticle', communityRef, articleSlug: segments[4] }
    }
    if (segments.length === 6 && segments[3] === 'articles' && segments[5] === 'review-flag' && method === 'POST') {
      return { name: 'flagCommunityArticle', communityRef, articleSlug: segments[4] }
    }
    if (segments.length === 6 && segments[3] === 'articles' && segments[5] === 'review' && method === 'POST') {
      return { name: 'reviewCommunityArticle', communityRef, articleSlug: segments[4] }
    }
  }
  if (segments[1] === 'learning-paths' && segments.length === 2) {
    if (method === 'GET') return { name: 'listMyLearningPaths' }
    if (method === 'POST') return { name: 'createLearningPath' }
  }
  if (segments[1] === 'learning-paths' && segments.length >= 3) {
    const pathRef = segments[2]
    if (segments.length === 3) {
      if (method === 'GET') return { name: 'getMyLearningPath', pathRef }
      if (method === 'PATCH') return { name: 'updateLearningPath', pathRef }
    }
    if (segments.length === 4 && segments[3] === 'items') {
      if (method === 'POST') return { name: 'addLearningPathItem', pathRef }
      if (method === 'PATCH') return { name: 'reorderLearningPathItems', pathRef }
    }
    if (segments.length === 5 && segments[3] === 'items' && method === 'DELETE') {
      return { name: 'removeLearningPathItem', pathRef, articleSlug: segments[4] }
    }
    if (segments.length === 5 && segments[3] === 'progress' && method === 'POST') {
      return { name: 'completeLearningPathItem', pathRef, articleSlug: segments[4] }
    }
    if (segments.length === 5 && segments[3] === 'progress' && method === 'DELETE') {
      return { name: 'uncompleteLearningPathItem', pathRef, articleSlug: segments[4] }
    }
  }
  if (segments[1] === 'governance' && segments[2] === 'proposals' && segments.length === 3) {
    if (method === 'GET') return { name: 'listMyGovernanceProposals' }
    if (method === 'POST') return { name: 'createGovernanceProposal' }
  }
  if (segments[1] === 'governance' && segments[2] === 'proposals' && segments.length === 4) {
    if (method === 'GET') return { name: 'getMyGovernanceProposal', proposalId: segments[3] }
  }
  if (segments[1] === 'governance' && segments[2] === 'proposals' && segments.length === 5) {
    const proposalId = segments[3]
    const action = segments[4]
    if (method === 'POST' && action === 'votes') return { name: 'voteGovernanceProposal', proposalId }
    if (method === 'POST' && action === 'withdraw') return { name: 'withdrawGovernanceProposal', proposalId }
    if (method === 'POST' && action === 'close') return { name: 'closeGovernanceProposal', proposalId }
  }
  // Watchlists: article and contributor follows.
  if (segments[1] === 'follows' && segments.length === 2 && method === 'GET') {
    return { name: 'listFollows' }
  }
  if (segments[1] === 'follows' && segments[2] === 'articles' && segments.length === 4) {
    if (method === 'PUT') return { name: 'followArticle', articleSlug: decodeURIComponent(segments[3]) }
    if (method === 'DELETE') return { name: 'unfollowArticle', articleSlug: decodeURIComponent(segments[3]) }
  }
  if (segments[1] === 'follows' && segments[2] === 'contributors' && segments.length === 4) {
    if (method === 'PUT') return { name: 'followContributor', contributorRef: decodeURIComponent(segments[3]) }
    if (method === 'DELETE') return { name: 'unfollowContributor', contributorRef: decodeURIComponent(segments[3]) }
  }
  if (segments[1] === 'digest' && segments.length === 2) {
    if (method === 'GET') return { name: 'getDigest' }
    if (method === 'POST') return { name: 'sendDigest' }
  }
  // Reviewer qualifications.
  if (segments[1] === 'reviewer-qualifications' && segments.length === 2) {
    if (method === 'GET') return { name: 'listQualifications' }
    if (method === 'POST') return { name: 'requestQualification' }
  }
  if (segments[1] === 'reviewer-qualifications' && segments[2] === 'pending' && segments.length === 3 && method === 'GET') {
    return { name: 'pendingQualifications' }
  }
  if (segments[1] === 'reviewer-qualifications' && segments[2] === 'history' && segments.length === 3 && method === 'GET') {
    return { name: 'qualificationHistory' }
  }
  if (segments[1] === 'reviewer-qualifications' && segments[2] === 'topics' && segments.length === 4 && method === 'GET') {
    return { name: 'topicQualifications', topicRef: segments[3] }
  }
  if (segments[1] === 'reviewer-qualifications' && segments.length === 4 && segments[3] === 'revoke-all' && method === 'POST') {
    return { name: 'revokeAllQualifications', contributorRef: segments[2] }
  }
  if (segments[1] === 'reviewer-qualifications' && segments[2] === 'decisions' && segments.length === 4 && method === 'POST') {
    return { name: 'decideQualification', contributorRef: decodeURIComponent(segments[3]) }
  }
  // Claims.
  if (segments[1] === 'claims' && segments.length === 2 && method === 'GET') return { name: 'listMyClaims' }
  if (segments[1] === 'claims' && segments.length === 3 && method === 'DELETE') {
    return { name: 'deleteClaim', claimId: segments[2] }
  }
  if (segments[1] === 'claims' && segments.length === 4 && segments[3] === 'decide' && method === 'POST') {
    return { name: 'decideClaim', claimId: segments[2] }
  }
  if (segments[1] === 'claims' && segments.length === 4 && segments[3] === 'source-assessments' && method === 'POST') {
    return { name: 'assessClaimSource', claimId: segments[2] }
  }
  if (segments[1] === 'claims' && segments.length === 4 && segments[3] === 'source-quality' && method === 'POST') {
    return { name: 'assessClaimSourceQuality', claimId: segments[2] }
  }
  if (segments[1] === 'articles' && segments[3] === 'claims' && segments.length === 4 && method === 'POST') {
    return { name: 'createClaim', slug: segments[2] }
  }
  // Article-scoped AI proposals.
  if (segments[1] === 'articles' && segments[3] === 'ai' && segments.length === 5 && method === 'POST') {
    return { name: 'articleAiProposal', slug: segments[2], kind: segments[4] }
  }
  // Knowledge entities.
  if (segments[1] === 'entities' && segments.length === 2) {
    if (method === 'GET') return { name: 'listMyEntities' }
    if (method === 'POST') return { name: 'createEntity' }
  }
  if (segments[1] === 'entities' && segments.length === 3) {
    if (method === 'PATCH') return { name: 'updateEntity', entitySlug: segments[2] }
  }
  if (segments[1] === 'entity-relations' && segments.length === 2 && method === 'POST') {
    return { name: 'proposeEntityRelation' }
  }
  if (segments[1] === 'entity-relations' && segments.length === 4 && segments[3] === 'decide' && method === 'POST') {
    return { name: 'decideEntityRelation', relationId: segments[2] }
  }
  if (segments[1] === 'articles' && segments[3] === 'entities' && segments.length === 4) {
    if (method === 'GET') return { name: 'articleEntities', slug: segments[2] }
    if (method === 'POST') return { name: 'linkArticleEntity', slug: segments[2] }
    if (method === 'DELETE') return { name: 'unlinkArticleEntity', slug: segments[2] }
  }
  // Translations.
  if (segments[1] === 'articles' && segments[3] === 'translations' && segments.length === 4) {
    if (method === 'POST') return { name: 'linkTranslation', slug: segments[2] }
    if (method === 'DELETE') return { name: 'unlinkTranslation', slug: segments[2] }
  }
  if (segments[1] === 'articles' && segments[3] === 'language' && segments.length === 4 && method === 'PUT') {
    return { name: 'setArticleLanguage', slug: segments[2] }
  }
  if (segments[1] === 'articles' && segments[3] === 'translation-proposals' && segments.length === 4 && method === 'POST') {
    return { name: 'createTranslationProposal', slug: segments[2] }
  }
  if (segments[1] === 'translation-proposals' && segments.length === 2 && method === 'GET') {
    return { name: 'listTranslationProposals' }
  }
  if (segments[1] === 'translation-proposals' && segments[2] === 'inbox' && segments.length === 3 && method === 'GET') {
    return { name: 'translationProposalInbox' }
  }
  if (segments[1] === 'translation-proposals' && segments.length === 4) {
    const action = segments[3]
    if (method === 'POST' && action === 'submit') return { name: 'submitTranslationProposal', proposalId: segments[2] }
    if (method === 'POST' && action === 'review') return { name: 'reviewTranslationProposal', proposalId: segments[2] }
    if (method === 'POST' && action === 'withdraw') return { name: 'withdrawTranslationProposal', proposalId: segments[2] }
  }
  // Archive.
  if (segments[1] === 'articles' && segments[3] === 'archive' && segments.length === 4 && method === 'POST') {
    return { name: 'archiveArticle', slug: segments[2] }
  }
  // AI assists on drafts.
  if (segments[1] === 'drafts' && segments[3] === 'citation-suggestions' && segments.length === 4 && method === 'POST') {
    return { name: 'draftCitationSuggestions', draftId: segments[2] }
  }
  if (segments[1] === 'drafts' && segments[3] === 'ai' && segments.length === 5 && method === 'POST') {
    return { name: 'draftAiProposal', draftId: segments[2], kind: segments[4] }
  }
  if (segments[1] === 'knowledge-gaps' && segments.length === 2 && method === 'POST') {
    return { name: 'knowledgeGapAnalysis' }
  }
  if (segments[1] === 'ai-proposals' && segments.length === 2 && method === 'GET') {
    return { name: 'listAiProposals' }
  }
  if (segments[1] === 'ai-proposals' && segments[3] === 'decision' && segments.length === 4 && method === 'POST') {
    return { name: 'decideAiProposal', proposalId: segments[2] }
  }
  return null
}

function uuidParam(raw) {
  let id
  try { id = decodeURIComponent(raw) } catch { throw notFound('The requested resource does not exist.') }
  if (!UUID_PATTERN.test(id)) throw notFound('The requested resource does not exist.')
  return id
}

export async function handle(ctx, matched) {
  const { services, searchParams, identity } = ctx
  const userId = identity.userId
  const ownerAddress = identity.walletAddress || identity.userId

  if (matched.name === 'logout') {
    if (!ctx.services?.auth) throw serviceUnavailable('Wallet login is not configured.')
    if (ctx.identity.sessionId) await ctx.services.auth.revokeSession(ctx.identity.sessionId)
    return { status: 200, body: { ok: true } }
  }

  if (matched.name === 'contributions') {
    const contributor = await services.contributors.getByOwnerAddress(ownerAddress)
    if (!contributor) return { status: 200, body: { items: [], nextCursor: null, total: 0 } }
    return {
      status: 200,
      body: await services.activity.listContributions(contributor.id, {
        cursor: ctx.searchParams.get('cursor') || undefined,
        limit: parseLimit(searchParams),
      }),
    }
  }

  if (matched.name === 'notifications') {
    const unreadRaw = searchParams.get('unreadOnly')
    const unreadOnly = unreadRaw === 'true' || unreadRaw === '1'
    return {
      status: 200,
      body: await services.notifications.list(ownerAddress, {
        unreadOnly,
        cursor: searchParams.get('cursor') || undefined,
        limit: parseLimit(searchParams),
      }),
    }
  }

  if (matched.name === 'markNotification') {
    const body = await readJsonBody(ctx.request)
    if (typeof body.read !== 'boolean') throw badRequest('read must be a boolean.')
    return {
      status: 200,
      body: await services.notifications.markRead(ownerAddress, uuidParam(matched.notificationId), body.read),
    }
  }

  if (matched.name === 'linkContributor') {
    const body = await readJsonBody(ctx.request)
    const username = typeof body.username === 'string' ? body.username.trim() : ''
    if (!USERNAME_PATTERN.test(username)) throw badRequest('username is invalid.')
    if (typeof body.claimToken !== 'string') throw badRequest('claimToken is required.')
    return {
      status: 200,
      body: await services.contributors.linkToWallet({ walletAddress: ownerAddress, username, claimToken: body.claimToken }),
    }
  }

  if (matched.name === 'createContributor') {
    const body = await readJsonBody(ctx.request)
    return {
      status: 201,
      body: await services.contributors.createProfile({
        ownerAddress: ownerAddress,
        username: body.username,
        name: body.name,
        bio: body.bio,
      }),
    }
  }

  if (matched.name === 'getProfile') {
    const contributor = await services.contributors.getProfile(ownerAddress)
    return { status: 200, body: { contributor: contributor || null } }
  }

  if (matched.name === 'updateProfile') {
    const body = await readJsonBody(ctx.request)
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    const bio = typeof body.bio === 'string' ? body.bio.trim() : ''
    if (!name || name.length > 80) throw badRequest('name is required and must be 80 characters or fewer.')
    if (bio.length > 500) throw badRequest('bio must be 500 characters or fewer.')
    return {
      status: 200,
      body: await services.contributors.updateProfile({ ownerAddress, name, bio }),
    }
  }

  if (matched.name === 'listDrafts') {
    return { status: 200, body: await services.account.listDrafts(ownerAddress) }
  }

  if (matched.name === 'saveDraft') {
    const body = await readJsonBody(ctx.request, 1_000_000)
    return { status: 200, body: await services.account.saveDraft(ownerAddress, matched.draftId, body) }
  }

  if (matched.name === 'deleteDraft') {
    return { status: 200, body: await services.account.deleteDraft(ownerAddress, matched.draftId) }
  }

  if (matched.name === 'listBookmarks') {
    return { status: 200, body: await services.account.listBookmarks(ownerAddress) }
  }

  if (matched.name === 'exportBookmarks') {
    const format = searchParams.get('format') || 'json'
    const collectionId = searchParams.get('collectionId') || null
    const result = await services.account.exportBookmarks(ownerAddress, format, { collectionId })
    if (result.contentType && result.content !== undefined) {
      return {
        status: 200,
        raw: {
          contentType: result.contentType,
          content: result.content,
          ...(result.contentType === 'application/pdf' ? { filename: 'decipedia-saved-articles.pdf' } : {}),
        },
      }
    }
    const { format: _format, contentType: _ct, ...body } = result
    return { status: 200, body }
  }

  if (matched.name === 'addBookmark') {
    const body = await readJsonBody(ctx.request)
    return { status: 200, body: await services.account.addBookmark(ownerAddress, body) }
  }

  if (matched.name === 'updateBookmark') {
    const body = await readJsonBody(ctx.request)
    return { status: 200, body: await services.account.updateBookmark(ownerAddress, matched.articleSlug, body) }
  }

  if (matched.name === 'removeBookmark') {
    return { status: 200, body: await services.account.removeBookmark(ownerAddress, matched.articleSlug) }
  }

  if (matched.name === 'listReadingProgress') {
    return { status: 200, body: await services.account.listReadingProgress(ownerAddress) }
  }

  if (matched.name === 'updateReadingProgress') {
    const body = await readJsonBody(ctx.request)
    return { status: 200, body: await services.account.updateReadingProgress(ownerAddress, body) }
  }

  if (matched.name === 'listBookmarkCollections') {
    return { status: 200, body: await services.account.listBookmarkCollections(ownerAddress) }
  }

  if (matched.name === 'createBookmarkCollection') {
    const body = await readJsonBody(ctx.request)
    return { status: 201, body: await services.account.createBookmarkCollection(ownerAddress, body) }
  }

  if (matched.name === 'updateBookmarkCollection') {
    const body = await readJsonBody(ctx.request)
    return { status: 200, body: await services.account.updateBookmarkCollection(ownerAddress, matched.collectionId, body) }
  }

  if (matched.name === 'deleteBookmarkCollection') {
    return { status: 200, body: await services.account.deleteBookmarkCollection(ownerAddress, matched.collectionId) }
  }

  if (matched.name === 'listTopicFollows') {
    return { status: 200, body: await services.account.listTopicFollows(ownerAddress) }
  }

  if (matched.name === 'followTopic') {
    const body = await readJsonBody(ctx.request)
    if (typeof body.following !== 'boolean') throw badRequest('following must be a boolean.')
    return { status: 200, body: await services.account.followTopic(ownerAddress, matched.topicSlug, body.following) }
  }

  if (matched.name === 'checkDraftReferences') {
    return { status: 200, body: await services.references.checkDraftReferences(ownerAddress, matched.draftId) }
  }

  if (matched.name === 'recheckArticleSources') {
    return { status: 200, body: await services.references.recheckArticle(ownerAddress, decodeURIComponent(matched.slug)) }
  }

  if (matched.name === 'listApiKeys') {
    return { status: 200, body: await services.apiKeys.listKeys(ownerAddress) }
  }

  if (matched.name === 'createApiKey') {
    const body = await readJsonBody(ctx.request)
    const result = await services.apiKeys.createKey(ownerAddress, body || {})
    return { status: 201, body: result }
  }

  if (matched.name === 'revokeApiKey') {
    return { status: 200, body: await services.apiKeys.revokeKey(ownerAddress, matched.keyId) }
  }

  if (matched.name === 'getPreferences') {
    return { status: 200, body: await services.account.getPreferences(ownerAddress) }
  }

  if (matched.name === 'setPreferences') {
    const body = await readJsonBody(ctx.request)
    return { status: 200, body: await services.account.setPreferences(ownerAddress, body) }
  }

  if (matched.name === 'listReviewRequests') {
    return { status: 200, body: await services.reviews.listInbox(ownerAddress) }
  }

  if (matched.name === 'requestReview') {
    return { status: 201, body: await services.reviews.requestReview(ownerAddress, decodeURIComponent(matched.slug)) }
  }

  if (matched.name === 'submitReview') {
    const body = await readJsonBody(ctx.request)
    return {
      status: 201,
      body: await services.reviews.submitReview(ownerAddress, uuidParam(matched.requestId), body),
    }
  }

  if (matched.name === 'createDiscussion') {
    const body = await readJsonBody(ctx.request)
    return { status: 201, body: await services.discussions.create(ownerAddress, decodeURIComponent(matched.slug), body) }
  }

  if (matched.name === 'deleteDiscussion') {
    return { status: 200, body: await services.discussions.remove(ownerAddress, matched.discussionId) }
  }

  if (matched.name === 'reportDiscussion') {
    const body = await readJsonBody(ctx.request)
    return { status: 201, body: await services.discussions.report(ownerAddress, matched.discussionId, body) }
  }

  if (matched.name === 'listModerationReports') {
    return {
      status: 200,
      body: await services.discussions.listReports(ownerAddress, {
        status: searchParams.get('status') || 'open',
        limit: parseLimit(searchParams, 50, 200),
      }),
    }
  }

  if (matched.name === 'moderateDiscussion') {
    const body = await readJsonBody(ctx.request)
    return { status: 200, body: await services.discussions.moderateDiscussion(ownerAddress, matched.discussionId, body) }
  }

  if (matched.name === 'resolveDiscussionReport') {
    const body = await readJsonBody(ctx.request)
    return { status: 200, body: await services.discussions.resolveReport(ownerAddress, matched.reportId, body) }
  }

  if (matched.name === 'dismissDiscussionReport') {
    const body = await readJsonBody(ctx.request)
    return { status: 200, body: await services.discussions.dismissReport(ownerAddress, matched.reportId, body) }
  }

  if (matched.name === 'proposeRelation') {
    const body = await readJsonBody(ctx.request)
    return { status: 201, body: await services.relationships.propose(ownerAddress, decodeURIComponent(matched.slug), body) }
  }

  if (matched.name === 'listArticleRelations') {
    return { status: 200, body: await services.relationships.listForArticleOwner(ownerAddress, decodeURIComponent(matched.slug)) }
  }

  if (matched.name === 'decideRelation') {
    const body = await readJsonBody(ctx.request)
    return { status: 200, body: await services.relationships.decide(ownerAddress, matched.relationId, body) }
  }

  if (matched.name === 'createCollaboration') {
    return { status: 201, body: await services.collaborations.createWorkspace(ownerAddress, decodeURIComponent(matched.slug)) }
  }

  if (matched.name === 'listCollaborations') {
    return { status: 200, body: await services.collaborations.listMyWorkspaces(ownerAddress) }
  }

  if (matched.name === 'getCollaboration') {
    return { status: 200, body: await services.collaborations.getWorkspace(ownerAddress, uuidParam(matched.id)) }
  }

  if (matched.name === 'saveCollaboration') {
    const body = await readJsonBody(ctx.request, 1_000_000)
    return { status: 200, body: await services.collaborations.saveWorkspace(ownerAddress, uuidParam(matched.id), body) }
  }

  if (matched.name === 'inviteCollaborator') {
    const body = await readJsonBody(ctx.request)
    return { status: 201, body: await services.collaborations.inviteCollaborator(ownerAddress, uuidParam(matched.id), body) }
  }

  if (matched.name === 'joinCollaboration') {
    return { status: 200, body: await services.collaborations.acceptInvitation(ownerAddress, uuidParam(matched.id)) }
  }

  if (matched.name === 'removeCollaborator') {
    return { status: 200, body: await services.collaborations.removeCollaborator(ownerAddress, uuidParam(matched.id), { contributorId: matched.contributorId }) }
  }

  if (matched.name === 'listSnapshots') {
    const fromVersion = searchParams.get('from')
    const toVersion = searchParams.get('to')
    if (fromVersion !== null || toVersion !== null) {
      return {
        status: 200,
        body: await services.collaborations.compareSnapshots(ownerAddress, uuidParam(matched.id), { fromVersion, toVersion }),
      }
    }
    return { status: 200, body: await services.collaborations.listSnapshots(ownerAddress, uuidParam(matched.id)) }
  }

  if (matched.name === 'submitCollaboration') {
    const body = await readJsonBody(ctx.request)
    return { status: 201, body: await services.collaborations.submitWorkspace(ownerAddress, uuidParam(matched.id), body) }
  }

  if (matched.name === 'closeCollaboration') {
    return { status: 200, body: await services.collaborations.closeWorkspace(ownerAddress, uuidParam(matched.id)) }
  }

  if (matched.name === 'listProposals') {
    return { status: 200, body: await services.proposals.listMine(ownerAddress) }
  }

  if (matched.name === 'listProposalReviews') {
    return { status: 200, body: await services.proposals.listInbox(ownerAddress) }
  }

  if (matched.name === 'listDisputes') {
    return { status: 200, body: await services.disputes.listMine(ownerAddress) }
  }

  if (matched.name === 'createProposal') {
    const body = await readJsonBody(ctx.request, 1_000_000)
    return { status: 201, body: await services.proposals.create(ownerAddress, decodeURIComponent(matched.slug), body) }
  }

  if (matched.name === 'submitProposalReview') {
    const body = await readJsonBody(ctx.request)
    return {
      status: 201,
      body: await services.proposals.submitReview(ownerAddress, uuidParam(matched.proposalId), body),
    }
  }

  if (matched.name === 'withdrawProposal') {
    return { status: 200, body: await services.proposals.withdraw(ownerAddress, uuidParam(matched.proposalId)) }
  }

  if (matched.name === 'mergeProposal') {
    const body = await readJsonBody(ctx.request)
    if (!services.publications) throw serviceUnavailable('On-chain publication is not configured.')
    return {
      status: 201,
      body: await services.publications.prepare({
        userId,
        input: {
          kind: 'proposal-merge',
          proposalId: uuidParam(matched.proposalId),
          walletAddress: body?.walletAddress,
          revisionSummary: typeof body?.revisionSummary === 'string' ? body.revisionSummary : undefined,
          idempotencyKey: body?.idempotencyKey,
        },
      }),
    }
  }

  if (matched.name === 'reportDispute') {
    const body = await readJsonBody(ctx.request)
    return { status: 201, body: await services.disputes.report(ownerAddress, decodeURIComponent(matched.slug), body) }
  }

  if (matched.name === 'withdrawDispute') {
    return { status: 200, body: await services.disputes.withdrawDispute(ownerAddress, uuidParam(matched.disputeId)) }
  }

  if (matched.name === 'resolveDispute') {
    const body = await readJsonBody(ctx.request)
    return { status: 200, body: await services.disputes.resolve(ownerAddress, uuidParam(matched.disputeId), body) }
  }

  if (matched.name === 'retractArticle') {
    const body = await readJsonBody(ctx.request)
    return { status: 201, body: await services.disputes.retract(ownerAddress, decodeURIComponent(matched.slug), body) }
  }

  if (matched.name === 'withdrawRetraction') {
    return { status: 200, body: await services.disputes.withdrawRetraction(ownerAddress, uuidParam(matched.retractionId)) }
  }

  // --- Subject communities -------------------------------------------------
  if (matched.name === 'listMyCommunities') {
    return { status: 200, body: await services.communities.mine(ownerAddress) }
  }
  if (matched.name === 'createCommunity') {
    const body = await readJsonBody(ctx.request)
    return { status: 201, body: await services.communities.create(ownerAddress, body) }
  }
  if (matched.name === 'getMyCommunity') {
    return { status: 200, body: await services.communities.getBySlug(matched.communityRef, { ownerAddress }) }
  }
  if (matched.name === 'joinCommunity') {
    return { status: 200, body: await services.communities.join(ownerAddress, matched.communityRef) }
  }
  if (matched.name === 'leaveCommunity') {
    return { status: 200, body: await services.communities.leave(ownerAddress, matched.communityRef) }
  }
  if (matched.name === 'communityReviewQueue') {
    return { status: 200, body: await services.communities.reviewQueue(ownerAddress, matched.communityRef) }
  }
  if (matched.name === 'communityMembers') {
    return { status: 200, body: await services.communities.members(matched.communityRef) }
  }
  if (matched.name === 'setCommunityMemberRole') {
    const body = await readJsonBody(ctx.request)
    return {
      status: 200,
      body: await services.communities.setMemberRole(ownerAddress, matched.communityRef, matched.memberRef, body?.role),
    }
  }
  if (matched.name === 'removeCommunityMember') {
    return { status: 200, body: await services.communities.removeMember(ownerAddress, matched.communityRef, matched.memberRef) }
  }
  if (matched.name === 'addCommunityArticle') {
    const body = await readJsonBody(ctx.request)
    return { status: 201, body: await services.communities.addArticle(ownerAddress, matched.communityRef, body) }
  }
  if (matched.name === 'removeCommunityArticle') {
    return { status: 200, body: await services.communities.removeArticle(ownerAddress, matched.communityRef, decodeURIComponent(matched.articleSlug)) }
  }
  if (matched.name === 'flagCommunityArticle') {
    return { status: 200, body: await services.communities.flagForReview(ownerAddress, matched.communityRef, decodeURIComponent(matched.articleSlug)) }
  }
  if (matched.name === 'reviewCommunityArticle') {
    const body = await readJsonBody(ctx.request)
    return { status: 200, body: await services.communities.reviewArticle(ownerAddress, matched.communityRef, decodeURIComponent(matched.articleSlug), body) }
  }

  // --- Learning paths ------------------------------------------------------
  if (matched.name === 'listMyLearningPaths') {
    return { status: 200, body: await services.learningPaths.mine(ownerAddress) }
  }
  if (matched.name === 'createLearningPath') {
    const body = await readJsonBody(ctx.request)
    return { status: 201, body: await services.learningPaths.create(ownerAddress, body) }
  }
  if (matched.name === 'getMyLearningPath') {
    return { status: 200, body: await services.learningPaths.getBySlug(matched.pathRef, { ownerAddress }) }
  }
  if (matched.name === 'updateLearningPath') {
    const body = await readJsonBody(ctx.request)
    return { status: 200, body: await services.learningPaths.update(ownerAddress, matched.pathRef, body) }
  }
  if (matched.name === 'addLearningPathItem') {
    const body = await readJsonBody(ctx.request)
    return { status: 201, body: await services.learningPaths.addItem(ownerAddress, matched.pathRef, body) }
  }
  if (matched.name === 'reorderLearningPathItems') {
    const body = await readJsonBody(ctx.request)
    return { status: 200, body: await services.learningPaths.reorder(ownerAddress, matched.pathRef, body) }
  }
  if (matched.name === 'removeLearningPathItem') {
    return { status: 200, body: await services.learningPaths.removeItem(ownerAddress, matched.pathRef, decodeURIComponent(matched.articleSlug)) }
  }
  if (matched.name === 'completeLearningPathItem') {
    const body = await readJsonBody(ctx.request)
    return {
      status: 200,
      body: await services.learningPaths.markComplete(ownerAddress, matched.pathRef, decodeURIComponent(matched.articleSlug), {
        completed: body?.completed !== false,
      }),
    }
  }
  if (matched.name === 'uncompleteLearningPathItem') {
    return {
      status: 200,
      body: await services.learningPaths.markComplete(ownerAddress, matched.pathRef, decodeURIComponent(matched.articleSlug), { completed: false }),
    }
  }

  // --- Editorial governance ------------------------------------------------
  if (matched.name === 'listMyGovernanceProposals') {
    return { status: 200, body: await services.governance.mine(ownerAddress) }
  }
  if (matched.name === 'createGovernanceProposal') {
    const body = await readJsonBody(ctx.request)
    return { status: 201, body: await services.governance.create(ownerAddress, body) }
  }
  if (matched.name === 'getMyGovernanceProposal') {
    return { status: 200, body: await services.governance.get(matched.proposalId, { ownerAddress }) }
  }
  if (matched.name === 'voteGovernanceProposal') {
    const body = await readJsonBody(ctx.request)
    return { status: 201, body: await services.governance.vote(ownerAddress, uuidParam(matched.proposalId), body) }
  }
  if (matched.name === 'withdrawGovernanceProposal') {
    return { status: 200, body: await services.governance.withdraw(ownerAddress, uuidParam(matched.proposalId)) }
  }
  if (matched.name === 'closeGovernanceProposal') {
    return { status: 200, body: await services.governance.close(uuidParam(matched.proposalId)) }
  }

  // --- Watchlists ----------------------------------------------------------
  if (matched.name === 'listFollows') {
    const [articles, contributors] = await Promise.all([
      services.follows.listArticleFollows(ownerAddress),
      services.follows.listContributorFollows(ownerAddress),
    ])
    return { status: 200, body: { articles: articles.items, contributors: contributors.items } }
  }
  if (matched.name === 'followArticle') {
    return { status: 200, body: await services.follows.followArticle(ownerAddress, decodeURIComponent(matched.articleSlug), true) }
  }
  if (matched.name === 'unfollowArticle') {
    return { status: 200, body: await services.follows.followArticle(ownerAddress, decodeURIComponent(matched.articleSlug), false) }
  }
  if (matched.name === 'followContributor') {
    return { status: 200, body: await services.follows.followContributor(ownerAddress, decodeURIComponent(matched.contributorRef), true) }
  }
  if (matched.name === 'unfollowContributor') {
    return { status: 200, body: await services.follows.followContributor(ownerAddress, decodeURIComponent(matched.contributorRef), false) }
  }
  if (matched.name === 'getDigest') {
    return { status: 200, body: await services.follows.digest(ownerAddress, { send: false }) }
  }
  if (matched.name === 'sendDigest') {
    const body = await readJsonBody(ctx.request).catch(() => ({}))
    return { status: 200, body: await services.follows.digest(ownerAddress, { send: body?.send === true }) }
  }

  // --- Reviewer qualifications ----------------------------------------------
  if (matched.name === 'listQualifications') {
    return { status: 200, body: await services.qualifications.mine(ownerAddress) }
  }
  if (matched.name === 'requestQualification') {
    const body = await readJsonBody(ctx.request)
    return { status: 201, body: await services.qualifications.request(ownerAddress, body) }
  }
  if (matched.name === 'decideQualification') {
    const body = await readJsonBody(ctx.request)
    return { status: 200, body: await services.qualifications.decide(ownerAddress, decodeURIComponent(matched.contributorRef), body) }
  }
  if (matched.name === 'pendingQualifications') {
    return { status: 200, body: await services.qualifications.pending(ownerAddress, { limit: parseLimit(searchParams) }) }
  }
  if (matched.name === 'qualificationHistory') {
    const ref = searchParams.get('contributor') || undefined
    return { status: 200, body: await services.qualifications.history(ownerAddress, ref) }
  }
  if (matched.name === 'topicQualifications') {
    return { status: 200, body: await services.qualifications.reviewersForTopic(ownerAddress, decodeURIComponent(matched.topicRef)) }
  }
  if (matched.name === 'revokeAllQualifications') {
    const body = await readJsonBody(ctx.request)
    return { status: 200, body: await services.qualifications.revokeAll(ownerAddress, decodeURIComponent(matched.contributorRef), body) }
  }

  // --- Claims ---------------------------------------------------------------
  if (matched.name === 'listMyClaims') {
    const contributor = await services.contributors.getByOwnerAddress(ownerAddress)
    if (!contributor) return { status: 200, body: { items: [] } }
    return { status: 200, body: await services.claims.listMine(contributor.id) }
  }
  if (matched.name === 'createClaim') {
    const body = await readJsonBody(ctx.request)
    return { status: 201, body: await services.claims.create(ownerAddress, decodeURIComponent(matched.slug), body) }
  }
  if (matched.name === 'deleteClaim') {
    return { status: 200, body: await services.claims.remove(ownerAddress, matched.claimId) }
  }
  if (matched.name === 'decideClaim') {
    const body = await readJsonBody(ctx.request)
    return { status: 200, body: await services.claims.decide(ownerAddress, matched.claimId, body) }
  }
  if (matched.name === 'assessClaimSource') {
    const body = await readJsonBody(ctx.request)
    return { status: 201, body: await services.claims.assessSource(ownerAddress, matched.claimId, body) }
  }
  if (matched.name === 'assessClaimSourceQuality') {
    const body = await readJsonBody(ctx.request)
    return { status: 201, body: await services.claims.assessSourceQuality(ownerAddress, matched.claimId, body) }
  }

  // --- Knowledge entities ---------------------------------------------------
  if (matched.name === 'listMyEntities') {
    return { status: 200, body: await services.entities.mine(ownerAddress) }
  }
  if (matched.name === 'createEntity') {
    const body = await readJsonBody(ctx.request)
    return { status: 201, body: await services.entities.create(ownerAddress, body) }
  }
  if (matched.name === 'updateEntity') {
    const body = await readJsonBody(ctx.request)
    return { status: 200, body: await services.entities.update(ownerAddress, decodeURIComponent(matched.entitySlug), body) }
  }
  if (matched.name === 'proposeEntityRelation') {
    const body = await readJsonBody(ctx.request)
    return { status: 201, body: await services.entities.proposeRelation(ownerAddress, body) }
  }
  if (matched.name === 'decideEntityRelation') {
    const body = await readJsonBody(ctx.request)
    return { status: 200, body: await services.entities.decideRelation(ownerAddress, matched.relationId, body) }
  }
  if (matched.name === 'articleEntities') {
    return { status: 200, body: await services.entities.articleEntities(decodeURIComponent(matched.slug)) }
  }
  if (matched.name === 'linkArticleEntity') {
    const body = await readJsonBody(ctx.request)
    return { status: 200, body: await services.entities.linkArticle(ownerAddress, decodeURIComponent(matched.slug), body) }
  }
  if (matched.name === 'unlinkArticleEntity') {
    const body = await readJsonBody(ctx.request)
    return { status: 200, body: await services.entities.linkArticle(ownerAddress, decodeURIComponent(matched.slug), { ...body, unlink: true }) }
  }

  // --- Translations ---------------------------------------------------------
  if (matched.name === 'linkTranslation') {
    const body = await readJsonBody(ctx.request)
    return { status: 200, body: await services.translations.link(ownerAddress, decodeURIComponent(matched.slug), body) }
  }
  if (matched.name === 'unlinkTranslation') {
    const body = await readJsonBody(ctx.request)
    return { status: 200, body: await services.translations.unlink(ownerAddress, decodeURIComponent(matched.slug), body) }
  }
  if (matched.name === 'setArticleLanguage') {
    const body = await readJsonBody(ctx.request)
    return { status: 200, body: await services.translations.setLanguage(ownerAddress, decodeURIComponent(matched.slug), body) }
  }

  // --- Translation proposals --------------------------------------------------
  if (matched.name === 'createTranslationProposal') {
    const body = await readJsonBody(ctx.request)
    return { status: 201, body: await services.translations.createProposal(ownerAddress, decodeURIComponent(matched.slug), body) }
  }
  if (matched.name === 'listTranslationProposals') {
    return { status: 200, body: await services.translations.listMyProposals(ownerAddress) }
  }
  if (matched.name === 'translationProposalInbox') {
    return { status: 200, body: await services.translations.listProposalInbox(ownerAddress) }
  }
  if (matched.name === 'submitTranslationProposal') {
    const body = await readJsonBody(ctx.request).catch(() => ({}))
    return { status: 200, body: await services.translations.submitProposal(ownerAddress, matched.proposalId, body) }
  }
  if (matched.name === 'reviewTranslationProposal') {
    const body = await readJsonBody(ctx.request)
    return { status: 200, body: await services.translations.reviewProposal(ownerAddress, matched.proposalId, body) }
  }
  if (matched.name === 'withdrawTranslationProposal') {
    return { status: 200, body: await services.translations.withdrawProposal(ownerAddress, matched.proposalId) }
  }

  // --- Archive --------------------------------------------------------------
  if (matched.name === 'archiveArticle') {
    const body = await readJsonBody(ctx.request).catch(() => ({}))
    return { status: 200, body: await services.archive.archiveArticle(ownerAddress, decodeURIComponent(matched.slug), body) }
  }

  // --- AI assists -----------------------------------------------------------
  if (matched.name === 'draftCitationSuggestions') {
    const body = await readJsonBody(ctx.request, 512 * 1024)
    const text = typeof body?.text === 'string' ? body.text : ''
    return { status: 200, body: await services.ai.citationSuggestions(null, { text, limit: 20 }) }
  }
  if (matched.name === 'draftAiProposal') {
    const body = await readJsonBody(ctx.request, 512 * 1024).catch(() => ({}))
    return { status: 200, body: await services.ai.proposeDraftAssist(ownerAddress, matched.draftId, { kind: matched.kind, ...body }) }
  }
  if (matched.name === 'articleAiProposal') {
    const body = await readJsonBody(ctx.request, 512 * 1024).catch(() => ({}))
    return { status: 200, body: await services.ai.proposeArticleAssist(ownerAddress, matched.slug, { kind: matched.kind, ...body }) }
  }
  if (matched.name === 'knowledgeGapAnalysis') {
    const body = await readJsonBody(ctx.request, 64 * 1024).catch(() => ({}))
    return { status: 200, body: await services.ai.analyzeKnowledgeGaps(ownerAddress, body) }
  }
  if (matched.name === 'listAiProposals') {
    const articleSlug = typeof searchParams.get('article') === 'string' ? searchParams.get('article').slice(0, 160) : null
    return { status: 200, body: await services.ai.listMyAiProposals(ownerAddress, { articleSlug }) }
  }
  if (matched.name === 'decideAiProposal') {
    const body = await readJsonBody(ctx.request)
    return { status: 200, body: await services.ai.decideAiProposal(ownerAddress, matched.proposalId, body) }
  }

  return { status: 200, body: await services.notifications.markAllRead(ownerAddress) }
}
