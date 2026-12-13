'use client'

import { useRouter, useSearchParams } from 'next/navigation'
import { useState } from 'react'

export function GraphControls() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const article = searchParams.get('article') || ''
  const depth = searchParams.get('depth') || '1'
  const [slug, setSlug] = useState(article)

  const apply = () => {
    const params = new URLSearchParams(searchParams.toString())
    const value = slug.trim()
    if (value) params.set('article', value)
    else params.delete('article')
    router.push(`/knowledge-graph${params.size ? `?${params}` : ''}`)
  }

  return <div className="explore-controls graph-controls">
    <label className="select-wrap field-grow"><span className="sr-only">Center article</span>
      <input value={slug} onChange={(event) => setSlug(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); apply() } }} placeholder="Center article slug (empty = most connected)" />
    </label>
    <label className="select-wrap select-sort"><span className="sr-only">Traversal depth</span>
      <select value={depth} onChange={(event) => {
        const params = new URLSearchParams(searchParams.toString())
        params.set('depth', event.target.value)
        router.push(`/knowledge-graph?${params}`)
      }}>
        <option value="1">Depth 1</option>
        <option value="2">Depth 2</option>
        <option value="3">Depth 3</option>
      </select>
    </label>
    <button className="button button-dark" type="button" onClick={apply}>Apply</button>
  </div>
}
