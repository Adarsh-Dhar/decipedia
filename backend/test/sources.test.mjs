import assert from 'node:assert/strict'
import { createServer as createHttpServer } from 'node:http'
import { after, before, describe, it } from 'node:test'
import pg from 'pg'
import { createApiServer } from '../src/app.mjs'
import { hashArticleContent } from '../src/content-hash.mjs'
import { checkUrl, resolvePublicTarget } from '../src/services/reference-checker.mjs'
import { listUncheckedReferences, upsertReferenceCheck } from '../src/repositories/reference-repository.mjs'

// Integration tests require a real PostgreSQL database with the content
// schema applied. Set DECIPEDIA_TEST_DATABASE_URL (or DATABASE_URL) to run
// them; otherwise the suite is skipped.
const databaseUrl = process.env.DECIPEDIA_TEST_DATABASE_URL || process.env.DATABASE_URL
const suite = databaseUrl ? describe : describe.skip

const AUTHOR = 'src-author-wallet'

let pool
let apiServer
let baseUrl

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return `http://127.0.0.1:${server.address().port}`
}

async function json(path) {
  const response = await fetch(`${baseUrl}${path}`, { headers: { Accept: 'application/json' } })
  return { status: response.status, body: await response.json() }
}

const PUBLIC_DNS = async () => [{ address: '93.184.216.34', family: 4 }]
const PRIVATE_DNS = async () => [{ address: '10.1.2.3', family: 4 }]

suite('reference checks (requires DECIPEDIA_TEST_DATABASE_URL)', () => {
  before(async () => {
    pool = new pg.Pool({ connectionString: databaseUrl, max: 4 })
    const client = await pool.connect()
    try {
      await client.query(`delete from content.reference_checks where revision_id in (select id from content.article_revisions where article_id in (select id from content.articles where slug like 'src-%'))`)
      await client.query(`set session_replication_role = 'replica'`)
      try {
        await client.query(`delete from content.article_revisions where article_id in (select id from content.articles where slug like 'src-%')`)
      } finally {
        await client.query(`set session_replication_role = 'origin'`)
      }
      await client.query(`delete from content.articles where slug like 'src-%'`)
      await client.query(`delete from content.contributors where username like 'src-%'`)
      await client.query(`delete from content.topics where slug like 'src-%'`)

      const topic = await client.query(
        `insert into content.topics (slug, name) values ('src-topic', 'Source Topic') returning id`,
      )
      const contributor = await client.query(
        `insert into content.contributors (username, name, owner_address, wallet_address, is_public)
         values ('src-author', 'Source Author', $1, $1, true) returning id`,
        [AUTHOR],
      )
      const article = await client.query(
        `insert into content.articles (slug, status) values ('src-article', 'published') returning id`,
      )
      const articleId = article.rows[0].id
      const mkRevision = async (number, references) => {
        const snapshot = {
          title: `Source Article v${number}`, summary: 'Sources.', topic: 'Source Topic',
          tags: [], content: `# v${number}\n\nBody.`, references,
        }
        const revision = await client.query(
          `insert into content.article_revisions
             (article_id, revision_number, author_id, title, summary, topic_id, tags, content, reference_urls, revision_summary, content_hash, verification_status, transaction_hash)
           values ($1, $2, $3, $4, $5, $6, '{}', $7, $8, 'rev', $9, 'verified', 'tx-src')
           returning id`,
          [articleId, number, contributor.rows[0].id, snapshot.title, snapshot.summary, topic.rows[0].id,
            snapshot.content, references, hashArticleContent(snapshot)],
        )
        return revision.rows[0].id
      }
      // Historical revision with two references; only the first is checked.
      const rev1 = await mkRevision(1, ['https://old-a.example/1', 'https://old-b.example/2'])
      // Current revision with two unchecked references.
      const rev2 = await mkRevision(2, ['https://new-a.example/3', 'https://new-b.example/4'])
      await client.query(`update content.articles set current_revision_id = $1 where id = $2`, [rev2, articleId])
      await upsertReferenceCheck(client, {
        revisionId: rev1, url: 'https://old-a.example/1',
        status: 'reachable', httpStatus: 200,
      })
    } finally {
      client.release()
    }

    const verifyAccessToken = async () => ({ userId: AUTHOR, walletAddress: AUTHOR, role: 'wallet' })
    apiServer = createApiServer({ verifyAccessToken, allowedOrigins: [], db: { query: (t, v) => pool.query(t, v) } })
    baseUrl = await listen(apiServer)
  })

  after(async () => {
    if (apiServer?.listening) await new Promise((resolve) => apiServer.close(resolve))
    if (pool) {
      const client = await pool.connect()
      try {
        await client.query(`delete from content.reference_checks where revision_id in (select rv.id from content.article_revisions rv join content.articles a on a.id = rv.article_id where a.slug like 'src-%')`)
        await client.query(`set session_replication_role = 'replica'`)
        try {
          await client.query(`delete from content.article_revisions where article_id in (select id from content.articles where slug like 'src-%')`)
        } finally {
          await client.query(`set session_replication_role = 'origin'`)
        }
        await client.query(`delete from content.articles where slug like 'src-%'`)
        await client.query(`delete from content.contributors where username like 'src-%'`)
        await client.query(`delete from content.topics where slug like 'src-%'`)
      } finally {
        client.release()
        await pool.end()
      }
    }
  })

  it('finds every unchecked URL independently per revision', async () => {
    const unchecked = await listUncheckedReferences(pool, { limit: 500 })
    const ours = unchecked.filter((row) => ['https://old-b.example/2', 'https://new-a.example/3', 'https://new-b.example/4'].includes(row.url))
    // old-a is checked; old-b, new-a and new-b must all still be discovered.
    assert.equal(ours.length, 3)
    assert.ok(!ours.some((row) => row.url === 'https://old-a.example/1'))
  })

  it('only matches source-health results against the current revision', async () => {
    const { status, body } = await json('/v1/articles/src-article/sources')
    assert.equal(status, 200)
    assert.equal(body.items.length, 2)
    assert.deepEqual(body.items.map((item) => item.url).sort(), ['https://new-a.example/3', 'https://new-b.example/4'])
    // The reachable check belongs to the superseded revision and must not leak.
    assert.ok(body.items.every((item) => item.status === 'pending'))
    const rev2 = await pool.query(`select id from content.article_revisions where article_id = (select id from content.articles where slug = 'src-article') and revision_number = 2`)
    assert.ok(body.items.every((item) => item.revisionId === rev2.rows[0].id))
  })

  it('reflects checks recorded for the current revision', async () => {
    const rev2 = await pool.query(`select id from content.article_revisions where article_id = (select id from content.articles where slug = 'src-article') and revision_number = 2`)
    await upsertReferenceCheck(pool, {
      revisionId: rev2.rows[0].id, url: 'https://new-a.example/3',
      status: 'reachable', httpStatus: 200,
    })
    const { body } = await json('/v1/articles/src-article/sources')
    const checked = body.items.find((item) => item.url === 'https://new-a.example/3')
    assert.equal(checked.status, 'reachable')
    assert.equal(checked.httpStatus, 200)
    const unchecked = await listUncheckedReferences(pool, { limit: 500 })
    assert.ok(!unchecked.some((row) => row.url === 'https://new-a.example/3'))
    assert.ok(unchecked.some((row) => row.url === 'https://new-b.example/4'))
  })
})

suite('reference checker URL probing', () => {
  it('classifies a reachable URL', async () => {
    const result = await checkUrl('https://example.com/page', {
      lookupImpl: PUBLIC_DNS,
      requestImpl: async () => ({ status: 200, headers: {} }),
    })
    assert.equal(result.status, 'reachable')
    assert.equal(result.httpStatus, 200)
  })

  it('follows redirects and re-validates each hop', async () => {
    const seen = []
    const result = await checkUrl('https://example.com/start', {
      lookupImpl: PUBLIC_DNS,
      requestImpl: async (target) => {
        seen.push(target.url.href)
        if (seen.length === 1) return { status: 301, headers: { location: '/final' } }
        return { status: 200, headers: {} }
      },
    })
    assert.equal(result.status, 'redirected')
    assert.equal(result.finalUrl, 'https://example.com/final')
    assert.deepEqual(seen, ['https://example.com/start', 'https://example.com/final'])
  })

  it('follows redirects returned by the GET fallback after HEAD is rejected', async () => {
    const methods = []
    const result = await checkUrl('https://example.com/no-head', {
      lookupImpl: PUBLIC_DNS,
      requestImpl: async (target, method) => {
        methods.push(`${method} ${target.url.href}`)
        if (target.url.hostname === 'example.com') {
          return method === 'HEAD'
            ? { status: 405, headers: {} }
            : { status: 302, headers: { location: 'https://cdn.example.com/asset' } }
        }
        return { status: 200, headers: {} }
      },
    })
    assert.equal(result.status, 'redirected')
    assert.equal(result.finalUrl, 'https://cdn.example.com/asset')
    assert.deepEqual(methods, [
      'HEAD https://example.com/no-head',
      'GET https://example.com/no-head',
      'HEAD https://cdn.example.com/asset',
    ])
  })

  it('completes a HEAD->GET fallback that ends in a normal response', async () => {
    const result = await checkUrl('https://example.com/get-only', {
      lookupImpl: PUBLIC_DNS,
      requestImpl: async (target, method) => {
        if (method === 'HEAD') return { status: 501, headers: {} }
        return { status: 200, headers: {} }
      },
    })
    assert.equal(result.status, 'reachable')
    assert.equal(result.httpStatus, 200)
  })

  it('blocks private addresses resolved by DNS', async () => {
    const result = await checkUrl('https://internal.example.com/', {
      lookupImpl: PRIVATE_DNS,
      requestImpl: async () => ({ status: 200, headers: {} }),
    })
    assert.equal(result.status, 'blocked')
    assert.equal(result.errorCode, 'blocked')
  })

  it('blocks redirects that resolve to private addresses', async () => {
    let calls = 0
    const result = await checkUrl('https://example.com/start', {
      lookupImpl: async () => (++calls === 1
        ? [{ address: '93.184.216.34', family: 4 }]
        : [{ address: '192.168.1.10', family: 4 }]),
      requestImpl: async () => ({ status: 301, headers: { location: 'https://evil.example.com/' } }),
    })
    assert.equal(result.status, 'blocked')
  })

  it('resolvePublicTarget pins validated addresses', async () => {
    const target = await resolvePublicTarget('https://example.com/x', { lookupImpl: PUBLIC_DNS })
    assert.equal(target.hostname, 'example.com')
    assert.deepEqual(target.addresses, [{ address: '93.184.216.34', family: 4 }])
  })

  it('blocks IPv4-mapped IPv6 addresses with private IPv4 targets', async () => {
    for (const host of [
      '::ffff:127.0.0.1',
      '::ffff:10.0.0.1',
      '::ffff:192.168.1.1',
      '::ffff:169.254.169.254',
      // Hexadecimal group form of the same addresses.
      '::ffff:7f00:1',
      '::ffff:a00:1',
      '::ffff:c0a8:101',
      '::ffff:192.0.2.1',
    ]) {
      await assert.rejects(
        () => resolvePublicTarget(`http://[${host}]/`),
        /not allowed/,
        `expected ${host} to be blocked`,
      )
    }
  })

  it('blocks non-public IPv6 ranges', async () => {
    for (const host of [
      '::',
      '::1',
      'fe80::1',
      'fe81::1',
      'febf::ffff',
      'fc00::1',
      'fd12:3456::1',
      'ff02::1',
      'ff05::1:3',
      '2001:db8::1',
      '2001:2::1',
      '100::1',
      '64:ff9b:1::1',
    ]) {
      await assert.rejects(
        () => resolvePublicTarget(`http://[${host}]/`),
        /not allowed/,
        `expected ${host} to be blocked`,
      )
    }
  })

  it('blocks IPv4-embedded IPv6 translation forms with private targets', async () => {
    for (const host of [
      // NAT64 well-known prefix embedding 127.0.0.1 / 10.0.0.1.
      '64:ff9b::7f00:1',
      '64:ff9b::a00:1',
      // 6to4 embedding 192.168.0.1 (c0a8:0001).
      '2002:c0a8:1::1',
      // Teredo client IPv4 is bitwise-NOT encoded: 10.0.0.1 -> f5ff:fffe.
      '2001:0:4136:e378:8000:63bf:f5ff:fffe',
      // IPv4-translated ::ffff:0:a.b.c.d form of 127.0.0.1.
      '::ffff:0:7f00:1',
    ]) {
      await assert.rejects(
        () => resolvePublicTarget(`http://[${host}]/`),
        /not allowed/,
        `expected ${host} to be blocked`,
      )
    }
  })

  it('allows public IPv6 addresses and public embedded IPv4 targets', async () => {
    for (const host of [
      '2606:4700:4700::1111',
      '2001:4860:4860::8888',
      '::ffff:8.8.8.8',
      '::ffff:808:808',
      '64:ff9b::808:808',
    ]) {
      // The URL parser normalizes IPv6 to hex groups, so assert on the
      // resolved address family rather than the literal hostname.
      const target = await resolvePublicTarget(`https://[${host}]/path`)
      assert.equal(target.addresses[0].family, 6)
    }
  })


  it('blocks IPv4 special-purpose and documentation ranges', async () => {
    for (const host of ['192.0.2.1', '198.51.100.1', '203.0.113.1', '192.0.0.8', '198.18.0.1', '100.64.0.1', '240.0.0.1']) {
      await assert.rejects(() => resolvePublicTarget(`http://${host}/`), /not allowed/, `expected ${host} to be blocked`)
    }
  })

  it('blocks IPv4 documentation targets embedded in IPv6', async () => {
    await assert.rejects(() => resolvePublicTarget('http://[::ffff:c000:201]/'), /not allowed/)
  })

  it('blocks IPv6 hosts that resolve to private addresses via DNS', async () => {
    const result = await checkUrl('https://v6.example.com/', {
      lookupImpl: async () => [{ address: 'fe80::1', family: 6 }],
      requestImpl: async () => ({ status: 200, headers: {} }),
    })
    assert.equal(result.status, 'blocked')
    assert.equal(result.errorCode, 'blocked')
  })
})
