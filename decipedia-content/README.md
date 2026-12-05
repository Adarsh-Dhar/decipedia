# Decipedia editorial content corpus.

Fill this folder with genuinely approved content, then import with:

```bash
DATABASE_URL=... node backend/scripts/import-content.mjs ./decipedia-content
```

## Required files

- `manifest.json` — contributors, topics and article entries. Shape:

  ```json
  {
    "contributors": [
      { "username": "author-name", "name": "Author Name", "bio": "...", "avatarUrl": "https://...", "walletAddress": "g1...", "websiteUrl": "https://..." }
    ],
    "topics": [
      { "slug": "topic-slug", "name": "Topic Name", "description": "...", "icon": "..." }
    ],
    "articles": [
      {
        "slug": "article-slug",
        "title": "Article Title",
        "summary": "One-line summary.",
        "topic": "topic-slug",
        "tags": ["Tag"],
        "author": "author-name",
        "contentFile": "articles/article-slug.md",
        "references": ["https://source.example/article"],
        "revisionSummary": "Initial editorial publication"
      }
    ]
  }
  ```

  The importer rejects `verificationStatus` and `transactionHash` fields on
  purpose — editorial imports are always `unverified`.
- `articles/*.md` — full Markdown bodies referenced by `contentFile`.
- `editorial-provenance.csv` — one row per article documenting source,
  license, permission and reviewer. The importer does not consume this file;
  it exists for editorial audit.

Do NOT commit real claim tokens or private contributor data here.
