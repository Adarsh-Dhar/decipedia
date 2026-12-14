# Forks and merge proposals

Decipedia supports forking an article into a new, independent article and proposing merges back to the original. This article describes how the two flows work and where they differ.

## Forking

A fork copies an article's current revision into a new slug with its own revision history. The fork records its origin — the source article and the source revision's content hash — so readers can always trace where the text came from. Forks are ordinary articles afterwards: they can be revised, discussed, and verified through the same pipeline as any other publication.

On-chain, forking is a `ForkArticle` call on the realm. The realm validates that the referenced source revision exists and records the fork relationship, which the indexer later confirms like any other transaction.

## Merge proposals

When a fork (or any article) should contribute back to its source, the contributor submits a merge proposal containing the proposed content. The original article's author — or an editor the owner explicitly granted merge rights to via `GrantEditor` — reviews the proposal and can accept or reject it.

Accepted merges publish through `PublishReviewedRevision`, which carries the proposer's address and a review hash attesting that review happened. Rejected proposals remain visible in the proposal history so the decision is auditable.

## Why the split matters

Forking is unilateral: anyone can branch an article without permission, because the copy is clearly attributed. Merging is consensual: only the source's author or designated editors can fold changes back. This keeps the commons open to experimentation while protecting the integrity of established articles.
