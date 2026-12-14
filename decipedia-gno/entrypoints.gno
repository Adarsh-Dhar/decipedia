package articles

// Crossing entrypoints (callable via MsgCall). Each requires a direct user
// call; the acting address is always derived from the call context and is
// never an argument.

// PublishArticle creates an article or appends a new immutable revision.
//
//	slug          — lowercase URL-safe article slug (a-z, 0-9, hyphens)
//	title         — revision title (required, <= 200 chars)
//	summary       — short summary (<= 1000 chars)
//	topic         — topic label recorded on the revision
//	tagsArg       — comma-separated tags; order is irrelevant to the hash
//	referencesArg — comma-separated reference URLs; order is irrelevant
//	content       — full article body in Markdown (required, <= 200k chars)
//
// The publisher is never an argument. PublishArticle records
// cur.Previous().Address() as both the article creator and the revision
// author. Only the creator may append a revision through this function.
//
// Returns the decipedia-content-hash/v1 content hash of the resulting
// current revision. If the submitted snapshot hashes identically to the
// latest revision, no new revision is appended (idempotent republish).
//
// Failure is represented by a panic: the transaction reverts and no state
// is written.
func PublishArticle(cur realm, slug, title, summary, topic, tagsArg, referencesArg, content string) string {
	if !cur.IsCurrent() {
		panic("PublishArticle: invalid realm context")
	}
	caller := cur.Previous()
	if !caller.IsUserCall() {
		panic("PublishArticle: direct user call required")
	}
	return publishArticle(slug, title, summary, topic, caller.Address().String(), tagsArg, referencesArg, content)
}

// PublishReviewedRevision appends a revision that was proposed and reviewed
// off-chain. The caller must be the article owner or a granted editor.
//
//	proposer   — address of the contributor who authored the change
//	reviewHash — SHA-256 (64 lowercase hex) of the canonical review bundle
//	             stored by the Decipedia backend; recorded as a commitment
//
// The remaining arguments are identical to PublishArticle.
func PublishReviewedRevision(cur realm, slug, title, summary, topic, tagsArg, referencesArg, content, proposer, reviewHash string) string {
	if !cur.IsCurrent() {
		panic("PublishReviewedRevision: invalid realm context")
	}
	caller := cur.Previous()
	if !caller.IsUserCall() {
		panic("PublishReviewedRevision: direct user call required")
	}
	if !validAddress(proposer) {
		panic("PublishReviewedRevision: proposer must be a valid address")
	}
	return publishReviewed(slug, title, summary, topic, caller.Address().String(), tagsArg, referencesArg, content, proposer, reviewHash)
}

// GrantEditor lets the article owner grant merge rights to another address.
func GrantEditor(cur realm, slug, editor string) string {
	if !cur.IsCurrent() {
		panic("GrantEditor: invalid realm context")
	}
	caller := cur.Previous()
	if !caller.IsUserCall() {
		panic("GrantEditor: direct user call required")
	}
	if !validAddress(editor) {
		panic("GrantEditor: editor must be a valid address")
	}
	grantEditor(slug, caller.Address().String(), editor)
	return editor
}

// RevokeEditor lets the article owner remove an editor's merge rights.
func RevokeEditor(cur realm, slug, editor string) string {
	if !cur.IsCurrent() {
		panic("RevokeEditor: invalid realm context")
	}
	caller := cur.Previous()
	if !caller.IsUserCall() {
		panic("RevokeEditor: direct user call required")
	}
	revokeEditor(slug, caller.Address().String(), editor)
	return editor
}
