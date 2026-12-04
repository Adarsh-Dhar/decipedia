#!/usr/bin/env node
// One-time editorial content importer for the Decipedia content schema.
//
// Usage:
//   DATABASE_URL=... node backend/scripts/import-content.mjs [content-dir] [--force]
//
// The content directory must contain:
//   manifest.json  — { contributors: [...], topics: [...], articles: [...] }
//   <files>.md     — article bodies referenced by manifest entries via contentFile
//
// Manifest shapes:
//   contributors: { username, name, bio?, avatarUrl?, walletAddress?, websiteUrl? }
//   topics:       { slug, name, description?, icon? }
//   articles:     { slug, title, summary, topic (slug), tags?, author (username),
//                   contentFile, references?, revisionSummary? }
//
// Imported revisions are marked verification_status 'unverified' unless the
// manifest explicitly sets verificationStatus and transactionHash — a hash
// alone never marks content verified.
//
// Duplicate article slugs are skipped unless --force is passed, in which case
// a new revision is appended only when the content hash actually changed.

import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'
import pg from 'pg'
import { hashArticleContent } from '../src/content-hash.mjs'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
dotenv.config({ path: path.join(projectRoot, '.env.development.local'), quiet: true })

const args = process.argv.slice(2)
const force = args.includes('--force')
const contentDir = path.resolve(args.find((arg) => !arg.startsWith('--')) || path.join(projectRoot, 'content-import'))

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is required.')
  process.exit(1)
}

const SLUG = /^[a-z0-9][a-z0-9-]{0,158}[a-z0-9]$/
const USERNAME = /^[a-zA-Z0-9_.-]{1,80}$/

function fail(message) {
  console.error(`import-content: ${message}`)
  process.exit(1)
}

function validateManifest(manifest) {
  if (!manifest || typeof manifest !== 'object') fail('manifest.json must contain a JSON object.')
  for (const key of ['contributors', 'topics', 'articles']) {
    if (!Array.isArray(manifest[key])) fail(`manifest.${key} must be an array.`)
  }
  for (const topic of manifest.topics) {
    if (!SLUG.test(topic.slug || '') || !topic.name) fail(`Invalid topic entry: ${JSON.stringify(topic)}`)
  }
  for (const contributor of manifest.contributors) {
    if (!USERNAME.test(contributor.username || '') || !contributor.name) fail(`Invalid contributor entry: ${JSON.stringify(contributor)}`)
  }
  for (const article of manifest.articles) {
    if (!SLUG.test(article.slug || '')) fail(`Invalid article slug: ${article.slug}`)
    if (!article.title || !article.summary || !article.topic || !article.author || !article.contentFile) {
      fail(`Article ${article.slug || '?'} is missing required fields.`)
    }
    if (!USERNAME.test(article.author)) fail(`Invalid author username for ${article.slug}: ${article.author}`)
  }
}

async function main() {
  const manifestPath = path.join(contentDir, 'manifest.json')
  let manifest
  try {
    manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  } catch (error) {
    fail(`Cannot read ${manifestPath}: ${error.message}`)
  }
  validateManifest(manifest)

  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 })
  const client = await pool.connect()
  const stats = { topics: 0, contributors: 0, articlesCreated: 0, articlesSkipped: 0, revisionsAdded: 0 }

  try {
    await client.query('begin')

    const topicIds = new Map()
    for (const topic of manifest.topics) {
      const result = await client.query(
        `insert into content.topics (slug, name, description, icon)
         values ($1, $2, $3, $4)
         on conflict (slug) do update set name = excluded.name, description = excluded.description, icon = excluded.icon
         returning id`,
        [topic.slug, topic.name, topic.description || '', topic.icon || null],
      )
      topicIds.set(topic.slug, result.rows[0].id)
      stats.topics += 1
    }

    const contributorIds = new Map()
    for (const contributor of manifest.contributors) {
      const result = await client.query(
        `insert into content.contributors (username, name, bio, avatar_url, wallet_address, website_url)
         values ($1, $2, $3, $4, $5, $6)
         on conflict (username) do update set
           name = excluded.name, bio = excluded.bio, avatar_url = excluded.avatar_url,
           wallet_address = excluded.wallet_address, website_url = excluded.website_url
         returning id`,
        [contributor.username, contributor.name, contributor.bio || null, contributor.avatarUrl || null, contributor.walletAddress || null, contributor.websiteUrl || null],
      )
      contributorIds.set(contributor.username, result.rows[0].id)
      stats.contributors += 1
      await client.query(
        `insert into content.search_documents (resource_type, resource_id, title, body)
         values ('contributor', $1, $2, $3)
         on conflict (resource_type, resource_id) do update set title = excluded.title, body = excluded.body, updated_at = now()`,
        [result.rows[0].id, contributor.name, `${contributor.username} ${contributor.bio || ''}`],
      )
    }

    for (const topic of manifest.topics) {
      await client.query(
        `insert into content.search_documents (resource_type, resource_id, title, body)
         values ('topic', $1, $2, $3)
         on conflict (resource_type, resource_id) do update set title = excluded.title, body = excluded.body, updated_at = now()`,
        [topicIds.get(topic.slug), topic.name, topic.description || ''],
      )
    }

    for (const article of manifest.articles) {
      const topicId = topicIds.get(article.topic)
      if (!topicId) fail(`Article ${article.slug} references unknown topic "${article.topic}".`)
      const authorId = contributorIds.get(article.author)
      if (!authorId) fail(`Article ${article.slug} references unknown contributor "${article.author}".`)

      const content = await readFile(path.join(contentDir, article.contentFile), 'utf8')
      const snapshot = {
        title: article.title,
        summary: article.summary,
        topic: manifest.topics.find((t) => t.slug === article.topic).name,
        tags: article.tags || [],
        content,
        references: article.references || [],
      }
      const contentHash = hashArticleContent(snapshot)
      const verificationStatus = ['unverified', 'pending', 'verified', 'failed'].includes(article.verificationStatus)
        ? article.verificationStatus
        : 'unverified'

      const existing = await client.query(`select id, current_revision_id from content.articles where slug = $1`, [article.slug])
      if (existing.rows.length && !force) {
        stats.articlesSkipped += 1
        continue
      }

      let articleId
      let revisionNumber = 1
      let previousHash = null
      if (existing.rows.length) {
        articleId = existing.rows[0].id
        const latest = await client.query(
          `select revision_number, content_hash from content.article_revisions where article_id = $1 order by revision_number desc limit 1`,
          [articleId],
        )
        if (latest.rows[0]?.content_hash === contentHash) {
          stats.articlesSkipped += 1
          continue
        }
        revisionNumber = (latest.rows[0]?.revision_number || 0) + 1
        previousHash = latest.rows[0]?.content_hash || null
        await client.query(`update content.articles set updated_at = now() where id = $1`, [articleId])
      } else {
        const created = await client.query(
          `insert into content.articles (slug, status) values ($1, 'published') returning id`,
          [article.slug],
        )
        articleId = created.rows[0].id
        stats.articlesCreated += 1
      }

      const revision = await client.query(
        `insert into content.article_revisions
           (article_id, revision_number, author_id, title, summary, topic_id, tags, content, reference_urls,
            revision_summary, content_hash, previous_content_hash, transaction_hash, verification_status)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
         returning id`,
        [articleId, revisionNumber, authorId, snapshot.title, snapshot.summary, topicId, snapshot.tags, snapshot.content,
          snapshot.references, article.revisionSummary || (revisionNumber === 1 ? 'Initial import' : 'Updated import'),
          contentHash, previousHash, article.transactionHash || null, verificationStatus],
      )
      stats.revisionsAdded += 1

      await client.query(`update content.articles set current_revision_id = $1, updated_at = now() where id = $2`, [revision.rows[0].id, articleId])

      const eventType = revisionNumber === 1 ? 'article-created' : 'article-updated'
      const event = await client.query(
        `insert into content.activity_events (type, actor_id, article_id, revision_id, summary, transaction_hash, verification_status)
         values ($1, $2, $3, $4, $5, $6, $7) returning id`,
        [eventType, authorId, articleId, revision.rows[0].id,
          revisionNumber === 1 ? `Published "${snapshot.title}"` : `Updated "${snapshot.title}"`,
          article.transactionHash || null, verificationStatus],
      )

      if (verificationStatus === 'verified' && article.transactionHash) {
        // Only reachable when an external indexer has confirmed the chain
        // transaction; local imports should leave this unset.
        await client.query(
          `insert into content.notifications (recipient_user_id, title, body, target_url, source_event_id)
           select auth_user_id, 'Article verified', $1, $2, $3
           from content.contributors where id = $4 and auth_user_id is not null`,
          [`"${snapshot.title}" was verified on-chain.`, `/articles/${article.slug}`, event.rows[0].id, authorId],
        )
      }

      await client.query(
        `insert into content.search_documents (resource_type, resource_id, title, body)
         values ('article', $1, $2, $3)
         on conflict (resource_type, resource_id) do update set title = excluded.title, body = excluded.body, updated_at = now()`,
        [articleId, snapshot.title, `${snapshot.summary} ${snapshot.tags.join(' ')} ${snapshot.content}`],
      )
    }

    await client.query('commit')
    console.log('import-content: complete', stats)
  } catch (error) {
    await client.query('rollback')
    throw error
  } finally {
    client.release()
    await pool.end()
  }
}

main().catch((error) => {
  console.error('import-content failed:', error)
  process.exit(1)
})
