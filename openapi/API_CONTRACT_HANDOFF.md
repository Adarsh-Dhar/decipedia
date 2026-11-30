# Decipedia API contract handoff

## Status

**Approved for frontend integration; not an existing or verified backend API.**

This OpenAPI document was created from the uploaded Decipedia frontend source. The frontend archive did not contain an OpenAPI document, a staging API URL, or HTTP repository implementations. Its README explicitly stated that the API schema and authentication contract had not yet been agreed.

Use `../openapi/openapi.yaml` as a proposal for the backend team to review. Do not configure production clients against the placeholder server.

## What this contract covers

- Public article listing and retrieval
- Global search across articles, topics and contributors
- Topic directory and topic article lists
- Contributor directory, profiles, authored articles and public activity
- Article revision history, historical snapshots and comparison
- Public activity feed
- Authenticated backend identity and contributions
- Authenticated in-app notifications
- A proposed publication preparation/submission/status workflow

## What remains owned by Supabase in the current frontend architecture

Unless the product team changes the ownership model, keep these account records in Supabase:

- Authentication and sessions
- Private user profiles/account preferences
- Drafts
- Bookmarks
- Reading preferences

The content API should not duplicate these resources by default.

## Required backend-owner decisions

Before generating frontend HTTP repositories, the backend owner must approve:

1. Actual staging and production base URLs.
2. API versioning policy.
3. Whether Supabase access tokens are accepted as Bearer JWTs, and how the backend validates issuer, signature, audience, expiry and subject.
4. Error response format and request ID policy.
5. Cursor pagination semantics.
6. Article sort and filtering behavior.
7. Topic identifier conventions.
8. Public contributor data/privacy policy.
9. Revision ID, article ID and historical content retrieval semantics.
10. Ownership and generation of notifications.
11. Article body storage location and content canonicalization/hash algorithm.
12. Publication preparation/submission/indexing workflow.
13. Actual deployed Gno realm path, exported functions, message/argument formats, chain ID and RPC endpoint.

## Publication workflow proposal

The spec deliberately avoids inventing Gno realm function names or transaction arguments. It proposes:

1. Authenticated frontend calls `POST /v1/publications/prepare` with the proposed article/revision content.
2. Backend validates content, stores pending content as appropriate, computes the canonical content hash and prepares an opaque GnoConnect transaction link using the actual realm specification.
3. User reviews and approves the transaction in a supported wallet.
4. Frontend submits the resulting transaction hash to `POST /v1/publications/{publicationId}/submission`.
5. Backend/indexer independently verifies the transaction, expected realm/state transition and content hash.
6. Frontend polls `GET /v1/publications/{publicationId}` until the backend reports a final state.
7. Only independently confirmed/indexed publications become visible as verified articles/revisions.

The backend owner may replace this workflow if the deployed realm or indexer architecture requires a different approach.

## Frontend integration guidance

- Keep `lib/api-client.ts` server-only.
- Implement HTTP calls behind Next.js Route Handlers or another approved server-only boundary.
- Do not expose `BACKEND_API_URL` credentials or Supabase secret/service-role keys to the browser.
- Verify Supabase identity on the server and have the backend independently validate forwarded JWTs.
- Derive the user identity from verified token claims; never trust a user ID supplied by the client.
- Keep demo and API repositories behind the same asynchronous contracts.
- Do not silently fall back to demo content if API mode fails.
- Treat a submitted transaction hash as submitted, not confirmed.

## Server URL placeholder

The OpenAPI server uses `api.example.invalid`, a deliberately non-routable placeholder. Replace it with the backend's real staging URL after the backend owner provides it.


## Frontend repository-to-operation mapping

| Existing frontend capability | Proposed operation | Notes for adapter implementation |
|---|---|---|
| `articles.list(query)` | `GET /v1/articles` | Map frontend `query` to `q`; map `PageResult` to/from `items`, `nextCursor`, and optional `total` (matching the existing frontend `PageResult<T>` shape). |
| `articles.get(slug)` | `GET /v1/articles/{slug}` | Unwrap `{ article }` and map API DTO to the frontend `Article`. |
| `articles.create(input)` | `POST /v1/publications/prepare` then wallet submission/status calls | Do not treat prepare as a published article. The repository should be supplemented by a publication service. |
| `articles.update(slug, input)` | `POST /v1/publications/prepare` with `kind=article-revision` | Same as above; revision becomes published only after backend/indexer confirmation. |
| `topics.list()` | `GET /v1/topics` | Current frontend expects an array; update the contract or adapter to handle page envelopes. |
| `topics.get(slug)` | `GET /v1/topics/{slug}` | Unwrap `{ topic }`. |
| `contributors.list(query)` | `GET /v1/contributors` | Map page envelope and current sort/filter shape. |
| `contributors.get(username)` | `GET /v1/contributors/{username}` | Unwrap `{ contributor }`. |
| `contributors.getByWallet(address)` / `users.getByWallet(address)` | `GET /v1/contributors/by-wallet/{address}` | Public projection only. |
| `revisions.list(articleSlug)` | `GET /v1/articles/{slug}/revisions` | Update current repository return type to a paginated result, or deliberately fetch all pages. |
| `revisions.compare(articleSlug, fromId, toId)` | `GET /v1/articles/{slug}/revisions/compare` | Unwrap two historical snapshots; frontend computes visual diff. |
| `activity.list(query)` | `GET /v1/activity` | Map type/actor/articleSlug filters and page envelope. |
| `users.getCurrent()` | `GET /v1/me` | Protected. Derive identity from verified token, not request parameters. |
| `notifications.list()` | `GET /v1/me/notifications` | Protected and paginated. |
| `notifications.markRead(id)` | `PATCH /v1/me/notifications/{notificationId}` | Protected; map to the backend's agreed read-state semantics. |
| `notifications.markAllRead()` | `POST /v1/me/notifications/read-all` | Protected. |
| Drafts/bookmarks/preferences | Supabase tables and current Supabase data functions | Intentionally excluded from the content API in this proposal. |

### Required frontend contract adjustments

The current repository types are not yet aligned with the proposed API pagination envelope. Before implementing HTTP adapters:

- Make all repository operations asynchronous (`Promise<T>`); remove the mixed `Awaitable<T>` return type.
- Change topic and revision listing to return a page or explicitly document that the adapter fetches all pages.
- Add a dedicated `PublicationService` rather than treating `ArticleRepository.create/update` as immediately published writes.
- Add a typed `SearchRepository` if global search returns mixed article/topic/contributor results.
- Keep Supabase draft, bookmark, and preference repositories separate from the content API.
- Normalize API DTOs at the repository boundary, including `topicSlug`, author identifiers, timestamps and verification fields.

## Contract status and change control

This contract is a starting point for a backend/frontend review. It becomes an agreed contract only after the backend owner confirms every open decision and provides a reachable staging deployment that implements it. Once approved, keep the OpenAPI file in version control and require backend changes to update the specification and contract tests in the same change.
