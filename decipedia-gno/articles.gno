package articles

// Article state — immutable revisions grouped under a stable slug.
//
// Articles[slug].Revisions is append-only: publishing never edits an existing
// revision, mirroring content.article_revisions in Postgres. Slugs are the
// article identity; revision numbers start at 1 and increment.
//
// Authorization model:
//   - Article.Author is the owner: the address that created the article.
//   - Article.Editors are addresses the owner explicitly granted merge rights.
//   - PublishArticle (owner only) is the original, unreviewed publication path.
//   - PublishReviewedRevision (owner or editor) records the proposer of a
//     community edit and a commitment (ReviewHash) to the off-chain review
//     bundle that approved it. The realm stores only the commitment; the
//     reviews themselves live in the Decipedia database.
//
// State transitions live in pure helpers (publishRevision, grantEditor,
// revokeEditor) so they can be unit-tested without a realm context. The
// crossing entrypoints are in entrypoints.gno.

type Revision struct {
	Number              int
	Author              string // the signer that published this revision
	Proposer            string // content author for reviewed revisions; "" otherwise
	ReviewHash          string // sha256 commitment to the review bundle; "" otherwise
	Title               string
	Summary             string
	Topic               string
	Tags                []string
	Content             string
	References          []string
	ContentHash         string
	PreviousContentHash string
}

type Article struct {
	Slug            string
	Author          string
	Editors         []string
	CurrentRevision int
	Revisions       []Revision
}

// ForkOrigin is the immutable record of where a forked article came from:
// the source article's slug and the content hash of the exact source
// revision the fork was seeded from. Keyed by the fork's slug in
// ForkOrigins; articles that were not forked have no entry.
type ForkOrigin struct {
	SourceSlug        string
	SourceContentHash string
}

var Articles = map[string]Article{}
var ForkOrigins = map[string]ForkOrigin{}

const (
	maxSlugLength          = 160
	maxTitleLength         = 200
	maxSummaryLength       = 1000
	maxAuthorLength        = 120
	maxContentLength       = 200000
	maxRevisionsPerArticle = 10000
	maxEditorsPerArticle   = 20
	reviewHashLength       = 64
	addressLength          = 40
)

func validSlug(slug string) bool {
	if len(slug) == 0 || len(slug) > maxSlugLength {
		return false
	}
	for i := 0; i < len(slug); i++ {
		c := slug[i]
		if !(c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '-') {
			return false
		}
	}
	return slug[0] != '-' && slug[len(slug)-1] != '-'
}

// validAddress accepts the bech32 form of a Gno address (g1 + 38 chars).
func validAddress(addr string) bool {
	if len(addr) != addressLength || addr[0] != 'g' || addr[1] != '1' {
		return false
	}
	for i := 2; i < len(addr); i++ {
		c := addr[i]
		if !(c >= 'a' && c <= 'z' || c >= '0' && c <= '9') {
			return false
		}
	}
	return true
}

// validReviewHash requires 64 lowercase hex characters (a SHA-256 digest).
func validReviewHash(hash string) bool {
	if len(hash) != reviewHashLength {
		return false
	}
	for i := 0; i < len(hash); i++ {
		c := hash[i]
		if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'f') {
			return false
		}
	}
	return true
}

func validLoginNonce(nonce string) bool {
	return len(nonce) >= 16 && len(nonce) <= 128
}

func isEditor(article Article, addr string) bool {
	for _, editor := range article.Editors {
		if editor == addr {
			return true
		}
	}
	return false
}

// IsEditor reports whether addr holds merge rights on the article.
func IsEditor(slug, addr string) bool {
	article, ok := Articles[slug]
	return ok && isEditor(article, addr)
}

// publishArticle is the original owner-only publication path. It holds the
// state transition so it can be unit-tested without a realm context.
func publishArticle(slug, title, summary, topic, author, tagsArg, referencesArg, content string) string {
	return publishRevision(slug, title, summary, topic, author, tagsArg, referencesArg, content, "", "", false)
}

// publishReviewed appends a revision on behalf of a reviewed proposal. The
// author must be the owner or an editor and the article must already exist.
func publishReviewed(slug, title, summary, topic, author, tagsArg, referencesArg, content, proposer, reviewHash string) string {
	proposer = normalizeText(proposer)
	if proposer == "" || len(proposer) > maxAuthorLength {
		panic("PublishReviewedRevision: proposer is required and must be <= 120 chars")
	}
	if !validReviewHash(reviewHash) {
		panic("PublishReviewedRevision: reviewHash must be 64 lowercase hex characters")
	}
	return publishRevision(slug, title, summary, topic, author, tagsArg, referencesArg, content, proposer, reviewHash, true)
}

func publishRevision(slug, title, summary, topic, author, tagsArg, referencesArg, content, proposer, reviewHash string, reviewed bool) string {
	slug = normalizeText(slug)
	title = normalizeText(title)
	summary = normalizeText(summary)
	topic = normalizeText(topic)
	author = normalizeText(author)
	content = normalizeText(content)

	if !validSlug(slug) {
		panic("PublishArticle: slug must be 1-160 chars of lowercase letters, digits and hyphens")
	}
	if title == "" || len(title) > maxTitleLength {
		panic("PublishArticle: title is required and must be <= 200 chars")
	}
	if len(summary) > maxSummaryLength {
		panic("PublishArticle: summary must be <= 1000 chars")
	}
	if author == "" || len(author) > maxAuthorLength {
		panic("PublishArticle: author is required and must be <= 120 chars")
	}
	if content == "" || len(content) > maxContentLength {
		panic("PublishArticle: content is required and must be <= 200000 chars")
	}

	tags := normalizeList(splitListArg(tagsArg))
	references := normalizeList(splitListArg(referencesArg))
	newHash := ContentHash(title, summary, topic, content, tags, references)

	article, exists := Articles[slug]
	if reviewed {
		if !exists {
			panic("PublishReviewedRevision: article does not exist")
		}
		if article.Author != author && !isEditor(article, author) {
			panic("PublishReviewedRevision: only the owner or an editor may publish reviewed revisions")
		}
	} else if !exists {
		article = Article{Slug: slug, Author: author, Editors: []string{}, CurrentRevision: 0, Revisions: []Revision{}}
	} else if article.Author != author {
		panic("PublishArticle: only the original author may publish revisions")
	}
	if len(article.Revisions) >= maxRevisionsPerArticle {
		panic("PublishArticle: article revision limit reached")
	}

	previousHash := ""
	if n := len(article.Revisions); n > 0 {
		latest := article.Revisions[n-1]
		if latest.ContentHash == newHash {
			Articles[slug] = article
			return newHash
		}
		previousHash = latest.ContentHash
	}

	revision := Revision{
		Number:              len(article.Revisions) + 1,
		Author:              author,
		Proposer:            proposer,
		ReviewHash:          reviewHash,
		Title:               title,
		Summary:             summary,
		Topic:               topic,
		Tags:                tags,
		Content:             content,
		References:          references,
		ContentHash:         newHash,
		PreviousContentHash: previousHash,
	}
	article.Revisions = append(article.Revisions, revision)
	article.CurrentRevision = revision.Number
	Articles[slug] = article
	return newHash
}

// forkArticle creates a brand-new article owned by `author` (always the
// transaction caller — never an argument), seeded from `sourceSlug`'s
// revision whose content hash is `sourceContentHash`. The fork's revision 1
// carries its own content hash; the origin is recorded immutably in
// ForkOrigins so indexers can prove the fork relationship on-chain rather
// than trusting a database row.
func forkArticle(slug, sourceSlug, sourceContentHash, title, summary, topic, author, tagsArg, referencesArg, content string) string {
	slug = normalizeText(slug)
	sourceSlug = normalizeText(sourceSlug)
	sourceContentHash = normalizeText(sourceContentHash)
	title = normalizeText(title)
	summary = normalizeText(summary)
	topic = normalizeText(topic)
	author = normalizeText(author)
	content = normalizeText(content)

	if !validSlug(slug) {
		panic("ForkArticle: slug must be 1-160 chars of lowercase letters, digits and hyphens")
	}
	if _, exists := Articles[slug]; exists {
		panic("ForkArticle: article slug already exists")
	}
	if !validReviewHash(sourceContentHash) {
		panic("ForkArticle: sourceContentHash must be 64 lowercase hex characters")
	}
	source, exists := Articles[sourceSlug]
	if !exists {
		panic("ForkArticle: source article does not exist")
	}
	sourceFound := false
	for _, rev := range source.Revisions {
		if rev.ContentHash == sourceContentHash {
			sourceFound = true
			break
		}
	}
	if !sourceFound {
		panic("ForkArticle: source revision does not exist")
	}
	if title == "" || len(title) > maxTitleLength {
		panic("ForkArticle: title is required and must be <= 200 chars")
	}
	if len(summary) > maxSummaryLength {
		panic("ForkArticle: summary must be <= 1000 chars")
	}
	if author == "" || len(author) > maxAuthorLength {
		panic("ForkArticle: author is required and must be <= 120 chars")
	}
	if content == "" || len(content) > maxContentLength {
		panic("ForkArticle: content is required and must be <= 200000 chars")
	}

	tags := normalizeList(splitListArg(tagsArg))
	references := normalizeList(splitListArg(referencesArg))
	newHash := ContentHash(title, summary, topic, content, tags, references)

	article := Article{
		Slug:            slug,
		Author:          author,
		Editors:         []string{},
		CurrentRevision: 1,
		Revisions: []Revision{{
			Number:              1,
			Author:              author,
			Title:               title,
			Summary:             summary,
			Topic:               topic,
			Tags:                tags,
			Content:             content,
			References:          references,
			ContentHash:         newHash,
			PreviousContentHash: "",
		}},
	}
	Articles[slug] = article
	ForkOrigins[slug] = ForkOrigin{SourceSlug: sourceSlug, SourceContentHash: sourceContentHash}
	return newHash
}

// grantEditor lets the owner add an editor. Granting twice is a no-op.
func grantEditor(slug, owner, editor string) {
	article, ok := Articles[slug]
	if !ok {
		panic("GrantEditor: article does not exist")
	}
	if article.Author != owner {
		panic("GrantEditor: only the owner may grant editors")
	}
	if editor == article.Author {
		panic("GrantEditor: the owner already has full rights")
	}
	if isEditor(article, editor) {
		return
	}
	if len(article.Editors) >= maxEditorsPerArticle {
		panic("GrantEditor: editor limit reached")
	}
	article.Editors = append(article.Editors, editor)
	Articles[slug] = article
}

// revokeEditor removes an editor. Revoking a non-editor is a no-op.
func revokeEditor(slug, owner, editor string) {
	article, ok := Articles[slug]
	if !ok {
		panic("RevokeEditor: article does not exist")
	}
	if article.Author != owner {
		panic("RevokeEditor: only the owner may revoke editors")
	}
	kept := []string{}
	for _, existing := range article.Editors {
		if existing != editor {
			kept = append(kept, existing)
		}
	}
	article.Editors = kept
	Articles[slug] = article
}
