package articles

// Article state — immutable revisions grouped under a stable slug.
//
// Articles[slug].Revisions is append-only: PublishArticle never edits an
// existing revision, mirroring content.article_revisions in Postgres.
// Slugs are the article identity; revision numbers start at 1 and increment.

type Revision struct {
	Number              int
	Author              string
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
	CurrentRevision int
	Revisions       []Revision
}

var Articles = map[string]Article{}

const (
	maxSlugLength          = 160
	maxTitleLength         = 200
	maxSummaryLength       = 1000
	maxAuthorLength        = 120
	maxContentLength       = 200000
	maxRevisionsPerArticle = 10000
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

// PublishArticle creates an article or appends a new immutable revision.
// It is a crossing function: call it via MsgCall.
//
//	slug          — lowercase URL-safe article slug (a-z, 0-9, hyphens)
//	title         — revision title (required, <= 200 chars)
//	summary       — short summary (<= 1000 chars)
//	topic         — topic label recorded on the revision
//	tagsArg       — comma-separated tags; order is irrelevant to the hash
//	referencesArg — comma-separated reference URLs; order is irrelevant
//	content       — full article body in Markdown (required, <= 200k chars)
//
// The publisher is never an argument. PublishArticle requires a direct user
// call and records cur.Previous().Address() as both the article creator and
// the revision author. Only the creator may append a revision, matching the
// backend publication policy.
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

// publishArticle holds the state transition so it can be unit-tested
// without a realm context.
func publishArticle(slug, title, summary, topic, author, tagsArg, referencesArg, content string) string {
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
	if !exists {
		article = Article{Slug: slug, Author: author, CurrentRevision: 0, Revisions: []Revision{}}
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

// splitListArg and normalizeList live in hash.gno so the canonicalization
// rules stay in exactly one place.
