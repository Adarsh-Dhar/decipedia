package articles

import "testing"

func TestPublishArticleCreatesRevision(t *testing.T) {
	Articles = map[string]Article{}
	hash := publishArticle( "test-article", "Test Title", "Summary", "Topic", "g1author", "a,b", "https://example.com", "# Hello\n\nBody.")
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
	publishArticle( "idem", "T", "S", "Topic", "g1a", "", "", "v1")
	publishArticle( "idem", "T", "S", "Topic", "g1a", "", "", "v2")
	publishArticle( "idem", "T", "S", "Topic", "g1a", "", "", "v2")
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
