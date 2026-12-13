'use client'

import { DiscussionThread } from './discussion-thread'

export function ArticleDiscussionPage({ slug }: { slug: string }) {
  const encoded = encodeURIComponent(slug)
  return <article className="article-reader">
    <div className="breadcrumbs"><a href={`/articles/${encoded}`}>Article</a><span>/</span><span>Discussion</span></div>
    <span className="article-topic-pill">Community discussion</span>
    <h1>Discussion</h1>
    <p className="article-deck">Community conversation about this article. Comments can be reported and soft-deleted; history is preserved for moderation.</p>
    <DiscussionThread slug={slug} />
    <a className="button button-outline" href={`/articles/${encoded}`}>Back to article</a>
  </article>
}
