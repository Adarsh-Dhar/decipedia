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
//   contributors: { username, name, bio?, avatarUrl?, walletAddress?, websiteUrl?,
//                   claimToken? }
//   topics:       { slug, name, description?, icon? }
//   articles:     { slug, title, summary, topic (slug), tags?, author (username),
//                   contentFile, references?, revisionSummary? }
//
// Editorial imports are ALWAYS unverified. verificationStatus and
// transactionHash fields are rejected: only the trusted chain indexer
// (services/indexing-service.mjs → recordChainConfirmation) may mark a
// revision verified after independently confirming the transaction.
//
// contributor.claimToken is an out-of-band secret distributed to the profile
// owner; only its SHA-256 digest is stored so the owner can later link the
// profile to their account via POST /v1/me/contributor-link. Never commit a
// real claim token to the repository.
//
// Duplicate article slugs are skipped unless --force is passed, in which case
// a new revision is appended only when the content hash actually changed.

import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'
import pg from 'pg'
import { publishArticleRevision } from '../src/services/indexing-service.mjs'
import { upsertSearchDocument } from '../src/repositories/search-repository.mjs'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
dotenv.config({ path: path.join(projectRoot, '.env'), quiet: true })
dotenv.config({ path: path.join(projectRoot, '.env.development.local'), quiet: true })
dotenv.config({ path: path.join(projectRoot, 'backend', '.env.local'), quiet: true, override: true })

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

function sha256(value) {
  return createHash('sha256').update(value, 'utf8').digest('hex')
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
    if (contributor.claimToken !== undefined && (typeof contributor.claimToken !== 'string' || contributor.claimToken.length < 16)) {
      fail(`Contributor ${contributor.username} has an invalid claimToken.`)
    }
  }
  for (const article of manifest.articles) {
    if (!SLUG.test(article.slug || '')) fail(`Invalid article slug: ${article.slug}`)
    if (!article.title || !article.summary || !article.topic || !article.author || !article.contentFile) {
      fail(`Article ${article.slug || '?'} is missing required fields.`)
    }
    if (!USERNAME.test(article.author)) fail(`Invalid author username for ${article.slug}: ${article.author}`)
    if (article.verificationStatus !== undefined || article.transactionHash !== undefined) {
      fail(`Article ${article.slug} sets verification fields; editorial imports are always unverified. Only the chain indexer may verify publications.`)
    }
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
    const topicNames = new Map()
    for (const topic of manifest.topics) {
      const result = await client.query(
        `insert into content.topics (slug, name, description, icon)
         values ($1, $2, $3, $4)
         on conflict (slug) do update set name = excluded.name, description = excluded.description, icon = excluded.icon
         returning id`,
        [topic.slug, topic.name, topic.description || '', topic.icon || null],
      )
      topicIds.set(topic.slug, result.rows[0].id)
      topicNames.set(topic.slug, topic.name)
      stats.topics += 1
      await upsertSearchDocument(client, {
        resourceType: 'topic',
        resourceId: result.rows[0].id,
        title: topic.name,
        body: topic.description || '',
      })
    }

    const contributorIds = new Map()
    for (const contributor of manifest.contributors) {
      const claimTokenHash = contributor.claimToken ? sha256(contributor.claimToken) : null
      const result = await client.query(
        `insert into content.contributors (username, name, bio, avatar_url, wallet_address, website_url, claim_token_hash)
         values ($1, $2, $3, $4, $5, $6, $7)
         on conflict (username) do update set
           name = excluded.name, bio = excluded.bio, avatar_url = excluded.avatar_url,
           wallet_address = excluded.wallet_address, website_url = excluded.website_url,
           claim_token_hash = coalesce(excluded.claim_token_hash, content.contributors.claim_token_hash)
         returning id`,
        [contributor.username, contributor.name, contributor.bio || null, contributor.avatarUrl || null,
          contributor.walletAddress || null, contributor.websiteUrl || null, claimTokenHash],
      )
      contributorIds.set(contributor.username, result.rows[0].id)
      stats.contributors += 1
      await upsertSearchDocument(client, {
        resourceType: 'contributor',
        resourceId: result.rows[0].id,
        title: contributor.name,
        body: `${contributor.username} ${contributor.bio || ''}`,
      })
    }

    for (const article of manifest.articles) {
      const topicId = topicIds.get(article.topic)
      if (!topicId) fail(`Article ${article.slug} references unknown topic "${article.topic}".`)
      const authorId = contributorIds.get(article.author)
      if (!authorId) fail(`Article ${article.slug} references unknown contributor "${article.author}".`)

      const content = await readFile(path.join(contentDir, article.contentFile), 'utf8')

      if (!force) {
        const existing = await client.query(`select id from content.articles where slug = $1`, [article.slug])
        if (existing.rows.length) {
          stats.articlesSkipped += 1
          continue
        }
      }

      const published = await publishArticleRevision(client, {
        slug: article.slug,
        title: article.title,
        summary: article.summary,
        topicId,
        topicName: topicNames.get(article.topic),
        tags: article.tags || [],
        content,
        references: article.references || [],
        authorId,
        revisionSummary: article.revisionSummary,
      })

      if (!published) {
        stats.articlesSkipped += 1
        continue
      }
      if (published.created) stats.articlesCreated += 1
      stats.revisionsAdded += 1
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
