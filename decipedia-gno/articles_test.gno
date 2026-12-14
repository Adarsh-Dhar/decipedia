package articles

import (
	"strconv"
	"strings"
	"testing"
)

func TestPublishArticleCreatesRevision(t *testing.T) {
	Articles = map[string]Article{}
	hash := publishArticle("test-article", "Test Title", "Summary", "Topic", "g1author", "a,b", "https://example.com", "# Hello\n\nBody.")
	if len(hash) != 64 {
		t.Fatalf("expected 64-char hex hash, got %q", hash)
	}
	article, ok := ArticleAt("test-article")
	if !ok {
		t.Fatal("article not found after publish")
	}
	if article.CurrentRevision != 1 || len(article.Revisions) != 1 {
		t.Fatalf("expected 1 revision, got %d", len(article.Revisions))
	}
	if article.Revisions[0].ContentHash != hash {
		t.Fatal("stored hash does not match returned hash")
	}
	if article.Revisions[0].PreviousContentHash != "" {
		t.Fatal("first revision must not have a previous hash")
	}
}

func TestPublishArticleAppendsAndIsIdempotent(t *testing.T) {
	Articles = map[string]Article{}
	publishArticle("idem", "T", "S", "Topic", "g1a", "", "", "v1")
	publishArticle("idem", "T", "S", "Topic", "g1a", "", "", "v2")
	publishArticle("idem", "T", "S", "Topic", "g1a", "", "", "v2")
	article, _ := ArticleAt("idem")
	if len(article.Revisions) != 2 {
		t.Fatalf("expected 2 revisions (identical content must not append), got %d", len(article.Revisions))
	}
	if article.Revisions[1].PreviousContentHash != article.Revisions[0].ContentHash {
		t.Fatal("revision chain broken")
	}
}

func TestContentHashStableAcrossTagOrder(t *testing.T) {
	h1 := ContentHash("T", "S", "Topic", "C", []string{"b", "a"}, []string{"y", "x"})
	h2 := ContentHash("T", "S", "Topic", "C", []string{"a", "b"}, []string{"x", "y"})
	if h1 != h2 {
		t.Fatal("tag/reference order must not change the hash")
	}
	if h1 != "3ba45eb2ee2ed0cbebb64dbda7920e08ea8383e6659c5d23d53c766080d29880" {
		t.Fatalf("hash does not match the backend canonicalization: %q", h1)
	}
}

func TestContentHashMatchesBackendVectors(t *testing.T) {
	cases := []struct {
		name       string
		title      string
		summary    string
		topic      string
		tags       []string
		content    string
		references []string
		want       string
	}{
		{"ascii", "Hello", "Summary", "Cryptography", []string{"b", "a"}, "Line one\r\nLine two", []string{"https://b.example", "https://a.example"}, "c788bce2ecef866b2c016c6f0c7e56e6459cf17105c2c1cab422c226cf6fb32c"},
		{"unicode", "Café", "Résumé", "Cryptography", []string{"😀", "é", "z", "é"}, "Line one\rLine two — naïve 😀", []string{"https://é.example", "https://a.example", "https://é.example"}, "369b6b1319c04c2e61557180792f4f4aa009f105c9cbe07aef85b5d103886980"},
		{"duplicates", " T ", " S ", " Topic ", []string{" b ", "a", "a", ""}, " C ", []string{" x ", "y", "x", ""}, "3ba45eb2ee2ed0cbebb64dbda7920e08ea8383e6659c5d23d53c766080d29880"},
	}
	for _, tc := range cases {
		if got := ContentHash(tc.title, tc.summary, tc.topic, tc.content, tc.tags, tc.references); got != tc.want {
			t.Fatalf("%s: got %s want %s", tc.name, got, tc.want)
		}
	}
}

func TestLoginNonceLengthBounds(t *testing.T) {
	if validLoginNonce("0123456789abcdef") != true {
		t.Fatal("16-char nonce must be accepted")
	}
	if validLoginNonce(string(make([]byte, 128))) != true {
		t.Fatal("128-char nonce must be accepted")
	}
	for _, nonce := range []string{"", "short", string(make([]byte, 15)), string(make([]byte, 129))} {
		if validLoginNonce(nonce) {
			t.Fatalf("nonce of length %d must be rejected", len(nonce))
		}
	}
}

func TestPublishArticleRejectsNonAuthorRevision(t *testing.T) {
	Articles = map[string]Article{}
	publishArticle("owned", "T", "S", "Topic", "g1owner", "", "", "v1")
	defer func() {
		if recover() == nil {
			t.Fatal("expected non-author revision to panic")
		}
	}()
	publishArticle("owned", "T", "S", "Topic", "g1intruder", "", "", "v2")
}

var (
	ownerAddr    = "g1" + strings.Repeat("a", 38)
	editorAddr   = "g1" + strings.Repeat("b", 38)
	proposerAddr = "g1" + strings.Repeat("c", 38)
	strangerAddr = "g1" + strings.Repeat("d", 38)
)

var goodReviewHash = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

func seedOwned(t *testing.T, slug string) {
	t.Helper()
	Articles = map[string]Article{}
	publishArticle(slug, "T", "S", "Topic", ownerAddr, "", "", "v1")
}

func expectPanic(t *testing.T, name string, fn func()) {
	t.Helper()
	defer func() {
		if recover() == nil {
			t.Fatalf("%s: expected panic", name)
		}
	}()
	fn()
}

func TestOwnerPublishUnchangedByReviewFields(t *testing.T) {
	seedOwned(t, "plain")
	article, _ := ArticleAt("plain")
	rev := article.Revisions[0]
	if rev.Proposer != "" || rev.ReviewHash != "" {
		t.Fatal("owner-only publication must not record proposer or review hash")
	}
	if len(article.Editors) != 0 {
		t.Fatal("new article must start with no editors")
	}
}

func TestGrantAndRevokeEditor(t *testing.T) {
	seedOwned(t, "grant")
	grantEditor("grant", ownerAddr, editorAddr)
	grantEditor("grant", ownerAddr, editorAddr) // idempotent
	article, _ := ArticleAt("grant")
	if len(article.Editors) != 1 || !IsEditor("grant", editorAddr) {
		t.Fatalf("expected exactly one editor, got %v", article.Editors)
	}
	revokeEditor("grant", ownerAddr, editorAddr)
	revokeEditor("grant", ownerAddr, strangerAddr) // no-op
	if IsEditor("grant", editorAddr) {
		t.Fatal("editor should have been revoked")
	}
}

func TestOnlyOwnerManagesEditors(t *testing.T) {
	seedOwned(t, "guard")
	expectPanic(t, "stranger grant", func() { grantEditor("guard", strangerAddr, editorAddr) })
	expectPanic(t, "editor grants editor", func() {
		grantEditor("guard", ownerAddr, editorAddr)
		grantEditor("guard", editorAddr, strangerAddr)
	})
	expectPanic(t, "stranger revoke", func() { revokeEditor("guard", strangerAddr, editorAddr) })
	expectPanic(t, "grant owner", func() { grantEditor("guard", ownerAddr, ownerAddr) })
	expectPanic(t, "unknown article", func() { grantEditor("missing", ownerAddr, editorAddr) })
}

func TestEditorLimit(t *testing.T) {
	seedOwned(t, "limit")
	for i := 0; i < maxEditorsPerArticle; i++ {
		grantEditor("limit", ownerAddr, "g1editor"+strconv.Itoa(i))
	}
	expectPanic(t, "over limit", func() { grantEditor("limit", ownerAddr, "g1onetoomany") })
}

func TestReviewedRevisionRecordsProposerAndCommitment(t *testing.T) {
	seedOwned(t, "reviewed")
	grantEditor("reviewed", ownerAddr, editorAddr)
	hash := publishReviewed("reviewed", "T", "S", "Topic", editorAddr, "", "", "v2 by proposal", proposerAddr, goodReviewHash)
	article, _ := ArticleAt("reviewed")
	if len(article.Revisions) != 2 || article.CurrentRevision != 2 {
		t.Fatalf("expected revision 2, got %d revisions", len(article.Revisions))
	}
	rev := article.Revisions[1]
	if rev.Author != editorAddr || rev.Proposer != proposerAddr || rev.ReviewHash != goodReviewHash {
		t.Fatalf("attribution not recorded: %+v", rev)
	}
	if rev.ContentHash != hash || rev.PreviousContentHash != article.Revisions[0].ContentHash {
		t.Fatal("revision chain broken")
	}
	if article.Author != ownerAddr {
		t.Fatal("a reviewed publish must never change the article owner")
	}
}

func TestOwnerMayPublishReviewedRevisionWithoutBeingEditor(t *testing.T) {
	seedOwned(t, "ownermerge")
	publishReviewed("ownermerge", "T", "S", "Topic", ownerAddr, "", "", "v2", proposerAddr, goodReviewHash)
	article, _ := ArticleAt("ownermerge")
	if article.Revisions[1].Author != ownerAddr {
		t.Fatal("owner merge should be attributed to the owner as signer")
	}
}

func TestReviewedRevisionAuthorization(t *testing.T) {
	seedOwned(t, "authz")
	expectPanic(t, "stranger", func() {
		publishReviewed("authz", "T", "S", "Topic", strangerAddr, "", "", "v2", proposerAddr, goodReviewHash)
	})
	grantEditor("authz", ownerAddr, editorAddr)
	revokeEditor("authz", ownerAddr, editorAddr)
	expectPanic(t, "revoked editor", func() {
		publishReviewed("authz", "T", "S", "Topic", editorAddr, "", "", "v2", proposerAddr, goodReviewHash)
	})
	expectPanic(t, "unknown article", func() {
		publishReviewed("nope", "T", "S", "Topic", ownerAddr, "", "", "v2", proposerAddr, goodReviewHash)
	})
}

func TestReviewedRevisionValidatesCommitment(t *testing.T) {
	seedOwned(t, "commit")
	for _, bad := range []string{"", "abc", strings.Repeat("A", 64), strings.Repeat("g", 64), goodReviewHash + "0"} {
		bad := bad
		expectPanic(t, "bad review hash "+bad, func() {
			publishReviewed("commit", "T", "S", "Topic", ownerAddr, "", "", "v2", proposerAddr, bad)
		})
	}
	expectPanic(t, "empty proposer", func() {
		publishReviewed("commit", "T", "S", "Topic", ownerAddr, "", "", "v2", "  ", goodReviewHash)
	})
}

func TestOriginalPublishPathStillOwnerOnly(t *testing.T) {
	seedOwned(t, "legacy")
	grantEditor("legacy", ownerAddr, editorAddr)
	expectPanic(t, "editor via PublishArticle path", func() {
		publishArticle("legacy", "T", "S", "Topic", editorAddr, "", "", "sneaky")
	})
}

func TestAddressAndHashValidators(t *testing.T) {
	if !validAddress(ownerAddr) {
		t.Fatal("40-char g1 address must be valid")
	}
	for _, bad := range []string{"", "g1short", "x1" + strings.Repeat("a", 38), "g1" + strings.Repeat("A", 38), "g1" + strings.Repeat("a", 39)} {
		if validAddress(bad) {
			t.Fatalf("address %q must be rejected", bad)
		}
	}
	if !validReviewHash(goodReviewHash) || validReviewHash(strings.ToUpper(goodReviewHash)) {
		t.Fatal("review hash validator must require lowercase hex")
	}
}

func TestRenderIncludesEditorsAndCommitments(t *testing.T) {
	seedOwned(t, "render")
	grantEditor("render", ownerAddr, editorAddr)
	publishReviewed("render", "T", "S", "Topic", editorAddr, "", "", "v2", proposerAddr, goodReviewHash)
	out := Render("")
	for _, want := range []string{`"editors":["` + editorAddr + `"]`, `"proposer":"` + proposerAddr + `"`, `"reviewHash":"` + goodReviewHash + `"`, `"author":"` + ownerAddr + `"`} {
		if !strings.Contains(out, want) {
			t.Fatalf("Render output missing %s in %s", want, out)
		}
	}
}

func resetForkState(t *testing.T) {
	t.Helper()
	Articles = map[string]Article{}
	ForkOrigins = map[string]ForkOrigin{}
}

func TestForkArticleCreatesOwnedArticleWithOrigin(t *testing.T) {
	resetForkState(t)
	publishArticle("source", "Source", "S", "Topic", ownerAddr, "a,b", "", "v1")
	source, _ := ArticleAt("source")
	sourceHash := source.Revisions[0].ContentHash

	forkHash := forkArticle("forked", "source", sourceHash, "Fork", "FS", "Topic", proposerAddr, "c", "", "fork body")
	if forkHash == "" {
		t.Fatal("forkArticle must return the new content hash")
	}

	fork, ok := ArticleAt("forked")
	if !ok {
		t.Fatal("fork article must exist")
	}
	if fork.Author != proposerAddr {
		t.Fatalf("fork owner must be the forker, got %s", fork.Author)
	}
	if fork.CurrentRevision != 1 || len(fork.Revisions) != 1 {
		t.Fatal("fork must start at revision 1")
	}
	if fork.Revisions[0].Author != proposerAddr || fork.Revisions[0].ContentHash != forkHash {
		t.Fatal("fork revision 1 must be authored by the forker with the returned hash")
	}

	origin, ok := ForkOriginAt("forked")
	if !ok || origin.SourceSlug != "source" || origin.SourceContentHash != sourceHash {
		t.Fatalf("fork origin must record source slug and revision hash, got %+v", origin)
	}
}

func TestForkArticleRejectsInvalidInputs(t *testing.T) {
	resetForkState(t)
	publishArticle("source", "Source", "S", "Topic", ownerAddr, "", "", "v1")
	source, _ := ArticleAt("source")
	sourceHash := source.Revisions[0].ContentHash

	expectPanic(t, "existing slug", func() {
		forkArticle("source", "source", sourceHash, "F", "FS", "Topic", proposerAddr, "", "", "body")
	})
	expectPanic(t, "missing source", func() {
		forkArticle("fork-a", "missing", sourceHash, "F", "FS", "Topic", proposerAddr, "", "", "body")
	})
	expectPanic(t, "wrong revision hash", func() {
		forkArticle("fork-b", "source", goodReviewHash, "F", "FS", "Topic", proposerAddr, "", "", "body")
	})
	expectPanic(t, "bad hash format", func() {
		forkArticle("fork-c", "source", "nothex", "F", "FS", "Topic", proposerAddr, "", "", "body")
	})
	expectPanic(t, "empty content", func() {
		forkArticle("fork-d", "source", sourceHash, "F", "FS", "Topic", proposerAddr, "", "", "")
	})
	if _, exists := Articles["fork-a"]; exists {
		t.Fatal("failed fork must not create an article")
	}
}

func TestRenderIncludesForkOrigin(t *testing.T) {
	resetForkState(t)
	publishArticle("source", "Source", "S", "Topic", ownerAddr, "", "", "v1")
	source, _ := ArticleAt("source")
	sourceHash := source.Revisions[0].ContentHash
	forkArticle("forked", "source", sourceHash, "Fork", "FS", "Topic", proposerAddr, "", "", "fork body")

	out := Render("")
	for _, want := range []string{`"sourceSlug":"source"`, `"sourceContentHash":"` + sourceHash + `"`} {
		if !strings.Contains(out, want) {
			t.Fatalf("Render output missing %s in %s", want, out)
		}
	}
}
