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
    author string,          // required, <= 120 chars — contributor id/address
    tagsArg string,         // comma-separated; order irrelevant to the hash
    referencesArg string,   // comma-separated URLs; order irrelevant
    content string,         // required Markdown body, <= 200000 chars
) string                    // returns the decipedia-content-hash/v1 digest
```

- Creates the article on first publish; appends an immutable revision after.
- Re-publishing byte-identical canonical content is a no-op (returns the same
  hash, no new revision).
- Failure = panic → transaction reverts, no state written.
- No contributor wallet signature is enforced on-chain; `author` is a
  recorded label. Access control, if wanted, must be added before mainnet.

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
`abci_query?path=<realm-path>` (the `Render` output). Non-ASCII NFC
normalization is NOT implemented in Gno — normalize content before hashing
on either side if exotic Unicode is expected.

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
signer is `devtest` (`g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5`). The repo's
defaults use port `36657` when the MCP-managed local node is running; set
`GNO_RPC_URL` and `NEXT_PUBLIC_GNO_RPC_URL` to `http://127.0.0.1:26657` when
using the direct `gnodev local` defaults.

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
  g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5 gno,local \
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
  "g1YOURADDRESS" "tag1,tag2" "https://example.com/ref" \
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

```
GNO_RPC_URL=https://rpc.onyx.testnets.gno.land:443
GNO_REALM_PATH=gno.land/r/<your-g1-address>/articles
GNO_INDEXER_STATE_PATH=            # defaults to realm path; Render output
                                   # already contains every content hash
```

## Tests

`articles_test.gno` covers publish/idempotency/hash-stability. Run with
`gno test -v ./...` once the gno toolchain is installed (not run in this
repo's CI).
