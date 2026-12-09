package articles

import "testing"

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
