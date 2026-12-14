'use client'

import Link from 'next/link'
import useSWR from 'swr'
import type { ApiArticle, ApiArticleForks, ApiArticleForkSource } from '@/lib/api-schemas'
import { articleDetailSchema, articleForksResponseSchema, articleForkSourceResponseSchema } from '@/lib/api-schemas'
import { fetchJson } from '../reviews/review-inbox'
import { ForkSourceCard } from './fork-source-card'
import { ArticleForksList } from './article-forks-list'
import { ForkArticleButton } from './fork-article-editor'

async function fetchArticle(slug: string): Promise<ApiArticle | undefined> {
  try {
    return await fetchJson<{ article: ApiArticle }>(`/api/content/articles/${encodeURIComponent(slug)}`).then((body) => articleDetailSchema.parse(body).article)
  } catch (error) {
    if ((error as { status?: number }).status === 404) return undefined
    throw error
  }
}

export function ArticleForksPage({ slug }: { slug: string }) {
  const article = useSWR(['forks-article', slug], () => fetchArticle(slug))
  const forks = useSWR<ApiArticleForks>(['forks-list', slug], () =>
    fetchJson<ApiArticleForks>(`/api/content/articles/${encodeURIComponent(slug)}/forks`).then((body) => articleForksResponseSchema.parse(body)))
  const forkSource = useSWR<ApiArticleForkSource>(['forks-source', slug], () =>
    fetchJson<ApiArticleForkSource>(`/api/content/articles/${encodeURIComponent(slug)}/fork-source`).then((body) => articleForkSourceResponseSchema.parse(body)))

  if (article.isLoading) return <p className="page-loading" role="status">Loading article…</p>
  if (article.error) return <p className="api-mode-notice" role="alert">{(article.error as Error).message}</p>
  if (!article.data) return <p className="api-mode-notice" role="status">This article does not exist.</p>

  const source = forkSource.data?.source ?? article.data.fork ?? null
  return <article className="article-reader">
    <div className="breadcrumbs"><Link href={`/articles/${slug}`}>Article</Link><span>/</span><span>Forks</span></div>
    <span className="article-topic-pill">Article forks</span>
    <h1>Forks of {article.data.title}</h1>
    <p className="article-deck">Forks are independent articles whose origin is recorded and verified on-chain. Changes can be proposed back to the original through community review.</p>
    <ForkArticleButton article={article.data} />
    {source && <ForkSourceCard source={source} slug={slug} />}
    <section className="article-forks">
      <h2>Forks</h2>
      {forks.isLoading && <p className="page-loading" role="status">Loading forks…</p>}
      {forks.error && <p className="api-mode-notice" role="alert">{(forks.error as Error).message}</p>}
      {forks.data && <ArticleForksList data={forks.data} />}
    </section>
  </article>
}
