package articles

import "strconv"

// Read/query surface. These functions are NOT crossing functions — they are
// for other realms, tests and `gnokey query` evaluation, not direct MsgCall.
// The authoritative machine-readable state view for indexers is Render(),
// which is what `abci_query?path=<realm>` returns as the realm value.

// ArticleAt returns the article for slug and whether it exists.
func ArticleAt(slug string) (Article, bool) {
	article, ok := Articles[slug]
	return article, ok
}

// ListArticleSlugs returns every published slug in sorted order.
func ListArticleSlugs() []string {
	slugs := []string{}
	for slug := range Articles {
		slugs = append(slugs, slug)
	}
	sortStrings(slugs)
	return slugs
}

// CurrentContentHash returns the content hash of the article's current
// (latest) revision, or "" when the slug is unknown.
func CurrentContentHash(slug string) string {
	article, ok := Articles[slug]
	if !ok || article.CurrentRevision == 0 {
		return ""
	}
	return article.Revisions[article.CurrentRevision-1].ContentHash
}

// ForkOriginAt returns the immutable fork-origin record for slug, if the
// article was created through ForkArticle.
func ForkOriginAt(slug string) (ForkOrigin, bool) {
	origin, ok := ForkOrigins[slug]
	return origin, ok
}

// Render produces the realm value returned by abci_query on the realm path.
// It is a JSON document containing every article's slug, owner, editors,
// current revision number and each revision's number/author/proposer/
// reviewHash/contentHash — enough for an indexer to confirm that a given
// content hash was published on-chain, by whom, and under which review
// commitment. The full revision bodies are included for transparency;
// indexers should only rely on the hash and address fields.
func Render(path string) string {
	buf := []byte(`{"articles":[`)
	slugs := ListArticleSlugs()
	for i, slug := range slugs {
		if i > 0 {
			buf = append(buf, ',')
		}
		article, _ := ArticleAt(slug)
		buf = append(buf, '{')
		buf = appendJSONStringField(buf, "slug", article.Slug)
		buf = append(buf, ',')
		buf = appendJSONStringField(buf, "author", article.Author)
		buf = append(buf, ',')
		buf = appendJSONKey(buf, "editors")
		buf = appendJSONList(buf, article.Editors)
		buf = append(buf, ',')
		buf = appendJSONKey(buf, "currentRevision")
		buf = append(buf, strconv.Itoa(article.CurrentRevision)...)
		buf = append(buf, ',')
		buf = appendJSONKey(buf, "forkOf")
		if origin, ok := ForkOrigins[article.Slug]; ok {
			buf = append(buf, '{')
			buf = appendJSONStringField(buf, "sourceSlug", origin.SourceSlug)
			buf = append(buf, ',')
			buf = appendJSONStringField(buf, "sourceContentHash", origin.SourceContentHash)
			buf = append(buf, '}')
		} else {
			buf = append(buf, "null"...)
		}
		buf = append(buf, ',')
		buf = appendJSONKey(buf, "revisions")
		buf = append(buf, '[')
		for j, rev := range article.Revisions {
			if j > 0 {
				buf = append(buf, ',')
			}
			buf = append(buf, '{')
			buf = appendJSONKey(buf, "number")
			buf = append(buf, strconv.Itoa(rev.Number)...)
			buf = append(buf, ',')
			buf = appendJSONStringField(buf, "author", rev.Author)
			buf = append(buf, ',')
			buf = appendJSONStringField(buf, "proposer", rev.Proposer)
			buf = append(buf, ',')
			buf = appendJSONStringField(buf, "reviewHash", rev.ReviewHash)
			buf = append(buf, ',')
			buf = appendJSONStringField(buf, "title", rev.Title)
			buf = append(buf, ',')
			buf = appendJSONStringField(buf, "contentHash", rev.ContentHash)
			buf = append(buf, ',')
			buf = appendJSONStringField(buf, "previousContentHash", rev.PreviousContentHash)
			buf = append(buf, ',')
			buf = appendJSONKey(buf, "tags")
			buf = appendJSONList(buf, rev.Tags)
			buf = append(buf, ',')
			buf = appendJSONKey(buf, "references")
			buf = appendJSONList(buf, rev.References)
			buf = append(buf, '}')
		}
		buf = append(buf, ']', '}')
	}
	return string(append(buf, ']', '}'))
}
