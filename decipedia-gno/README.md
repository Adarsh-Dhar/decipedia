# decipedia-gno

Gno realm for Decipedia article publication. The local development package is
`gno.land/r/dev/articles`. For a shared network, deploy it to an
address-owned path such as `gno.land/r/<your-g1-address>/articles` and update
`gnomod.toml` to match. Gno package paths have exactly one namespace and one
package name after `/r/`.

## Contract

### Crossing functions (callable via MsgCall / GnoConnect)

```
func PublishArticle(
    cur realm,
    slug string,            // required, 1-160 chars: a-z 0-9 - (no leading/trailing -)
    title string,           // required, <= 200 chars
    summary string,         // <= 1000 chars
    topic string,           // topic label recorded on the revision
    tagsArg string,         // comma-separated; order irrelevant to the hash
    referencesArg string,   // comma-separated URLs; order irrelevant
    content string,         // required Markdown body, <= 200000 chars
) string                    // returns the decipedia-content-hash/v1 digest
```

- Creates the article on first publish; appends an immutable revision after.
- Re-publishing byte-identical canonical content is a no-op (returns the same
  hash, no new revision).
- Failure = panic → transaction reverts, no state written.
- The publisher is derived from `cur.Previous().Address()`; callers cannot
  supply an author identity. PublishArticle requires a direct user call, and
  only the original article author may append revisions.

```
func Login(cur realm, nonce string) string
```

- Stateless sign-in attestation for wallet authentication: a successful
  direct user call proves the caller controls the signing key. The backend
  issues login challenges (`POST /v1/auth/challenge`) and verifies the
  transaction (`POST /v1/auth/verify`); the realm stores nothing. `nonce`
  must be 16-128 chars.

### Query functions (not MsgCall)

```
func ArticleAt(slug string) (Article, bool)
func ListArticleSlugs() []string
func CurrentContentHash(slug string) string
func Render(path string) string   // realm value served by abci_query
```

### State layout

```
Articles map[string]Article        // key = slug
  Article.Slug, .Author, .CurrentRevision int, .Revisions []Revision
  Revision.Number int (1-based, append-only), .Author, .Title, .Summary,
           .Topic, .Tags, .Content, .References,
           .ContentHash string (64 lowercase hex), .PreviousContentHash string
```

Article IDs = slugs. Revisions are never mutated or deleted after publish.

### Content hash

`decipedia-content-hash/v1` — identical canonicalization to
`backend/src/content-hash.mjs`: fixed-key-order compact JSON of
`{title,summary,topic,tags,content,references}`, trimmed strings, CRLF→LF,
sorted+deduped tags/references, SHA-256 hex. The indexer
(`backend/src/indexer/confirmation-processor.mjs`) confirms a revision by
finding this hash in the realm value returned by
`abci_query?path=<realm-path>` (the `Render` output). The realm does not run
Unicode normalization itself; the Decipedia backend NFC-normalizes every
string before hashing and sends those NFC-normalized arguments on-chain, so
prepared publications match byte-for-byte. Direct realm callers must supply
NFC-normalized text to reproduce the same hashes. Tag/reference ordering uses
JavaScript-compatible UTF-16 code unit ordering.

## Local RPC

Install the Gno toolchain and put its bin directory on `PATH`:

```bash
curl -fsSL https://raw.githubusercontent.com/gnolang/gno/master/misc/install.sh | sh
export PATH="$HOME/.gno/bin:$PATH"
```

Run the local RPC and GnoWeb from this directory:

```bash
gnodev local
```

The RPC is `http://127.0.0.1:26657`, chain ID `dev`, and the pre-funded local
signer is `devtest` (`g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5`). No faucet is
needed for this local node: `gnodev` pre-funds its local keybase at startup.
The repo's defaults use port `26657`, matching Adena's built-in Local network. Set
`GNO_RPC_URL` and `NEXT_PUBLIC_GNO_RPC_URL` to `http://127.0.0.1:26657` when
using the direct `gnodev local` defaults.

From the repository root, the wrapper uses the repo's standard ports and lets
`gnodev` create or import the local development account. It reuses an already
running local RPC, so starting it twice is safe:

```bash
pnpm gno:local
```

`gnodev` deploys the working directory automatically. To call the realm with
the direct CLI:

```bash
gnokey maketx call \
  -pkgpath gno.land/r/dev/articles \
  -func PublishArticle \
  -gas-fee 2000ugnot -gas-wanted 20000000 \
  -chainid dev -remote http://127.0.0.1:26657 \
  devtest \
  local-smoke-test "Local Smoke Test" "Local RPC validation" Testing \
  gno,local \
  https://example.com/local "# Local Smoke Test"
```

Run the package tests with `gno test -v ./...` or `pnpm gno:test`.

## Deploy to a shared network

```bash
# 1. Set module in gnomod.toml to your address-owned namespace, for example:
#    gno.land/r/g1YOURADDRESS/articles
# 2. Add your key, then deploy:
gnokey maketx addpkg gno.land/r/<your-g1-address>/articles \
  --gas-wanted 30000000 --gas-fee 1000000ugnot \
  --broadcast-mode block -chain-id onyx-1 -home ~/.gno
# 3. Publish a test revision:
gnokey maketx call gno.land/r/<your-g1-address>/articles \
  PublishArticle "test-slug" "Test Title" "Summary" "Topic" \
  "tag1,tag2" "https://example.com/ref" \
  "# Test\n\nBody" \
  --gas-wanted 30000000 --gas-fee 1000000ugnot \
  --broadcast-mode block -chain-id onyx-1 -home ~/.gno
# 4. Inspect state:
curl "https://rpc.onyx.testnets.gno.land:443/abci_query?path=gno.land/r/<your-g1-address>/articles"
```

Record the deployment tx hash, block height, the test publish tx hash, and
the expected content hash (compute it with
`node -e "import('./backend/src/content-hash.mjs').then(m=>console.log(m.hashArticleContent({title:'Test Title',summary:'Summary',topic:'Topic',tags:['tag1','tag2'],content:'# Test\n\nBody',references:['https://example.com/ref']})))"`)
— the realm must return the same digest.

## Indexer wiring

The trusted indexer (`backend/scripts/gno-indexer.mjs`) polls
`content.publication_intents`, fetches each submitted transaction with
`GET /tx?hash=...`, decodes the realm `Render()` state through `vm/qrender`,
and confirms only when the signer, realm path, `PublishArticle` function,
arguments, execution result, revision number and content hash all match the
frozen intent.

```
GNO_RPC_URL=https://rpc.onyx.testnets.gno.land:443
GNO_CHAIN_ID=onyx-1
GNO_REALM_PATH=gno.land/r/<your-g1-address>/articles
GNO_INDEXER_INTERVAL_MS=15000
```

## Tests

`articles_test.gno` covers publish/idempotency/hash-stability. Run with
`gno test -v ./...` once the gno toolchain is installed (not run in this
repo's CI). From the repository root, `pnpm gno:test` runs the same suite and
CI runs it in a source-backed Gno toolchain job.

## Local gas benchmark

The default benchmark is local and does not need a faucet, testnet account, or
live transaction. Start `pnpm gno:local` first, then run:

```bash
pnpm gno:benchmark
```

It uses the local `dev` chain and `gno.land/r/dev/articles` by default. The
benchmark also needs a `gnokey` key name in the local keybase (`GNO_KEY`), so
use the key name printed by your local node or set it explicitly. To benchmark
a shared network later, override all four values:

```bash
GNO_CHAIN_ID=onyx-1 \
GNO_RPC_URL=https://rpc.onyx.testnets.gno.land:443 \
GNO_REALM_PATH=gno.land/r/<your-g1-address>/articles \
GNO_KEY=<your-gnokey-name> \
pnpm gno:benchmark
```

It measures 1KB, 5KB, 10KB, 25KB and 50KB Markdown payloads using
`gnokey ... -simulate only`; it does not broadcast or mutate the realm.

Shared networks such as Onyx are separate: they require a funded wallet for
real deployment or publication. That is intentionally not part of the local
setup.
