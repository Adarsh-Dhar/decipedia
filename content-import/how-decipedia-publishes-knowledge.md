# How Decipedia publishes knowledge

Decipedia is a knowledge commons where articles are stored as immutable revisions. This article explains the pipeline that takes a draft to a published, verifiable record.

## From draft to revision

Every published article is composed of one or more **revisions**. Each revision is a complete snapshot: title, summary, topic, tags, full Markdown content, and references. Revisions are never edited after publication — a change creates a new revision, and earlier snapshots remain available for comparison.

Each revision carries a **content hash** computed from a canonical serialization of its snapshot. The hash gives the content a stable fingerprint, which is what makes later comparison and verification possible.

## Verification states

A revision can be `unverified`, `pending`, `verified`, or `failed`. A content hash alone does not prove anything about a blockchain: verification requires an independent indexer to confirm that a matching transaction was included in the expected realm. Until that evidence exists, content is honestly labeled as unverified.

## What this means for readers

When you read an article, the revision history shows exactly what changed and when. If a revision is marked verified, the interface is asserting that a chain transaction matching its content hash has been independently confirmed — not merely submitted.
