package articles

import (
	"crypto/sha256"
	"strings"
	"unicode/utf16"
)

// Content hash — decipedia-content-hash/v1.
//
// This MUST stay byte-for-byte compatible with backend/src/content-hash.mjs:
//   canonical JSON object with fixed key order
//     {"title","summary","topic","tags","content","references"}
//   strings NFC-normalized by the caller, trimmed with CRLF/CR normalized to
//     LF (the realm does not run Unicode normalization itself; the backend
//     prepares every transaction argument in NFC form),
//   tags/references deduplicated and sorted,
//   compact JSON serialization,
//   SHA-256 over UTF-8, lowercase hex.
//
// The indexer compares this digest against content.article_revisions
// .content_hash, so any drift here silently breaks verification.

func normalizeText(value string) string {
	value = strings.ReplaceAll(value, "\r\n", "\n")
	value = strings.ReplaceAll(value, "\r", "\n")
	return strings.TrimSpace(value)
}

// utf16Less compares strings by UTF-16 code units, matching JavaScript's
// default Array.prototype.sort() ordering. This keeps Gno hashes identical
// to backend hashes for non-ASCII tags and references.
func utf16Less(a, b string) bool {
	au := utf16.Encode([]rune(a))
	bu := utf16.Encode([]rune(b))
	for i := 0; i < len(au) && i < len(bu); i++ {
		if au[i] != bu[i] {
			return au[i] < bu[i]
		}
	}
	return len(au) < len(bu)
}

// sortStrings is an insertion sort: dependency-free and correct for the
// small tag/reference lists articles carry. Ordering matches JS .sort()
// (UTF-16 code units), including non-ASCII values.
func sortStrings(values []string) {
	for i := 1; i < len(values); i++ {
		for j := i; j > 0 && utf16Less(values[j], values[j-1]); j-- {
			values[j], values[j-1] = values[j-1], values[j]
		}
	}
}

func normalizeList(values []string) []string {
	seen := map[string]bool{}
	out := []string{}
	for _, v := range values {
		n := normalizeText(v)
		if n == "" || seen[n] {
			continue
		}
		seen[n] = true
		out = append(out, n)
	}
	sortStrings(out)
	return out
}

func splitListArg(arg string) []string {
	if strings.TrimSpace(arg) == "" {
		return []string{}
	}
	return strings.Split(arg, ",")
}

// jsonEscape produces a JSON string literal (including the surrounding
// quotes) with the same escaping rules as JSON.stringify: only '"', '\' and
// control characters are escaped; non-ASCII UTF-8 passes through.
func jsonEscape(s string) string {
	out := []byte{'"'}
	const digits = "0123456789abcdef"
	for i := 0; i < len(s); i++ {
		c := s[i]
		switch c {
		case '"':
			out = append(out, '\\', '"')
		case '\\':
			out = append(out, '\\', '\\')
		case '\b':
			out = append(out, '\\', 'b')
		case '\f':
			out = append(out, '\\', 'f')
		case '\n':
			out = append(out, '\\', 'n')
		case '\r':
			out = append(out, '\\', 'r')
		case '\t':
			out = append(out, '\\', 't')
		default:
			if c < 0x20 {
				out = append(out, '\\', 'u', '0', '0', digits[c>>4], digits[c&0xf])
			} else {
				out = append(out, c)
			}
		}
	}
	out = append(out, '"')
	return string(out)
}

func appendJSONStringField(buf []byte, key, value string) []byte {
	buf = append(buf, '"')
	buf = append(buf, key...)
	buf = append(buf, '"', ':')
	return append(buf, jsonEscape(value)...)
}

func appendJSONKey(buf []byte, key string) []byte {
	buf = append(buf, '"')
	buf = append(buf, key...)
	return append(buf, '"', ':')
}

func appendJSONList(buf []byte, values []string) []byte {
	buf = append(buf, '[')
	for i, v := range values {
		if i > 0 {
			buf = append(buf, ',')
		}
		buf = append(buf, jsonEscape(v)...)
	}
	return append(buf, ']')
}

func canonicalContentJSON(title, summary, topic, content string, tags, references []string) string {
	buf := []byte{'{'}
	buf = appendJSONStringField(buf, "title", normalizeText(title))
	buf = append(buf, ',')
	buf = appendJSONStringField(buf, "summary", normalizeText(summary))
	buf = append(buf, ',')
	buf = appendJSONStringField(buf, "topic", normalizeText(topic))
	buf = append(buf, ',')
	buf = append(buf, '"', 't', 'a', 'g', 's', '"', ':')
	buf = appendJSONList(buf, normalizeList(tags))
	buf = append(buf, ',')
	buf = appendJSONStringField(buf, "content", normalizeText(content))
	buf = append(buf, ',')
	buf = append(buf, '"', 'r', 'e', 'f', 'e', 'r', 'e', 'n', 'c', 'e', 's', '"', ':')
	buf = appendJSONList(buf, normalizeList(references))
	return string(append(buf, '}'))
}

func toHexLower(b []byte) string {
	const digits = "0123456789abcdef"
	out := make([]byte, len(b)*2)
	for i, v := range b {
		out[i*2] = digits[v>>4]
		out[i*2+1] = digits[v&0xf]
	}
	return string(out)
}

// ContentHash returns the decipedia-content-hash/v1 digest for a snapshot.
func ContentHash(title, summary, topic, content string, tags, references []string) string {
	sum := sha256.Sum256([]byte(canonicalContentJSON(title, summary, topic, content, tags, references)))
	return toHexLower(sum[:])
}
