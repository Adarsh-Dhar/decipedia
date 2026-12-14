# Article revisions and content hashes

Every Decipedia article is a chain of revisions, and every revision is fingerprinted by a content hash. This article explains what the hash covers and why the canonical form matters.

## What goes into the hash

The `decipedia-content-hash/v1` scheme serializes the revision snapshot in a fixed order: slug, title, summary, topic, tags (sorted), content, references (sorted), and author. Serialization is deterministic — the same logical revision always produces the same hash regardless of key ordering or whitespace in the source document.

Because the hash is computed over the *canonical* form, two revisions with identical visible content but different formatting details still hash identically. That property is what lets the indexer compare a stored revision against on-chain state without trusting either side's serialization.

## Why immutability matters

Revisions are append-only. Correcting an article means publishing revision N+1; it never means editing revision N. This gives readers a complete audit trail: they can diff any two revisions, see exactly when wording changed, and trace a claim back to the snapshot where it first appeared.

## Verification, not trust

A content hash is a commitment, not a proof. The chain indexer independently queries the Gno realm, recomputes the expected hash for each pending revision, and only then marks the revision `verified`. If the realm's stored hash does not match, the revision is marked `failed` rather than silently retried forever.
