'use client'

import { useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import useSWR from 'swr'
import type { ApiKnowledgeGraph } from '@/lib/api-schemas'
import { fetchJson } from '../reviews/review-inbox'

const WIDTH = 720
const HEIGHT = 480
const NODE_W = 180
const NODE_H = 44

function layout(nodes: ApiKnowledgeGraph['nodes'], centerId: string | null) {
  // Deterministic radial layout: center node in the middle, others on rings.
  const positioned = new Map<string, { x: number; y: number }>()
  const others = nodes.filter((node) => node.id !== centerId)
  const center = nodes.find((node) => node.id === centerId) || nodes[0]
  if (center) positioned.set(center.id, { x: WIDTH / 2, y: HEIGHT / 2 })
  const rings = [others.slice(0, 8), others.slice(8, 20), others.slice(20)]
  rings.forEach((ring, ringIndex) => {
    const radius = 150 + ringIndex * 90
    ring.forEach((node, index) => {
      const angle = (index / Math.max(ring.length, 1)) * Math.PI * 2 - Math.PI / 2
      positioned.set(node.id, {
        x: Math.min(Math.max(WIDTH / 2 + Math.cos(angle) * radius, NODE_W / 2 + 8), WIDTH - NODE_W / 2 - 8),
        y: Math.min(Math.max(HEIGHT / 2 + Math.sin(angle) * radius, NODE_H / 2 + 8), HEIGHT - NODE_H / 2 - 8),
      })
    })
  })
  return positioned
}

const RELATION_LABELS: Record<string, string> = {
  related: 'related',
  prerequisite: 'prerequisite',
  builds_on: 'builds on',
  extends: 'extends',
  contradicts: 'contradicts',
}

export function KnowledgeGraph() {
  const searchParams = useSearchParams()
  const article = searchParams.get('article') || undefined
  const params = new URLSearchParams()
  if (article) params.set('article', article)
  const graph = useSWR<ApiKnowledgeGraph>(`/api/content/knowledge-graph${params.size ? `?${params}` : ''}`, fetchJson<ApiKnowledgeGraph>)
  const [selected, setSelected] = useState<string | null>(null)

  const positions = useMemo(() => layout(graph.data?.nodes || [], graph.data?.center?.id || null), [graph.data])
  const edges = graph.data?.edges || []
  const selectedNode = (graph.data?.nodes || []).find((node) => node.id === selected) || graph.data?.center || null

  if (graph.isLoading) return <p className="page-loading" role="status">Loading knowledge graph…</p>
  if (graph.error) return <p className="api-mode-notice" role="alert">{graph.error.message}</p>
  const graphData = graph.data
  if (!graphData || !graphData.nodes.length) {
    return <div className="empty-state"><h3>No relationships yet</h3><p>Accepted article relationships will appear here once contributors propose and authors approve them.</p></div>
  }

  return <div className="knowledge-graph">
    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="graph-svg" role="img" aria-label="Article knowledge graph">
      <defs>
        <marker id="graph-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" className="graph-arrowhead" />
        </marker>
      </defs>
      {edges.map((edge) => {
        const from = positions.get(edge.source)
        const to = positions.get(edge.target)
        if (!from || !to) return null
        return <g key={edge.id} className="graph-edge">
          <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} markerEnd="url(#graph-arrow)" />
          <text x={(from.x + to.x) / 2} y={(from.y + to.y) / 2 - 4} className="graph-edge-label">{RELATION_LABELS[edge.relationType] || edge.relationType}</text>
        </g>
      })}
      {(graphData.nodes).map((node) => {
        const pos = positions.get(node.id)
        if (!pos) return null
        const isCenter = node.id === graphData.center?.id
        return <g key={node.id} className={`graph-node ${isCenter ? 'graph-node-center' : ''} ${selected === node.id ? 'graph-node-selected' : ''}`}
          role="button" tabIndex={0} aria-label={node.title}
          onClick={() => setSelected(node.id)}
          onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') setSelected(node.id) }}>
          <rect x={pos.x - NODE_W / 2} y={pos.y - NODE_H / 2} width={NODE_W} height={NODE_H} rx={8} />
          <text x={pos.x} y={pos.y} textAnchor="middle" dominantBaseline="middle">{node.title.length > 24 ? `${node.title.slice(0, 22)}…` : node.title}</text>
        </g>
      })}
    </svg>
    {selectedNode && <div className="graph-detail">
      <h3><a href={`/articles/${selectedNode.slug}`}>{selectedNode.title}</a></h3>
      <p>@{selectedNode.slug}</p>
      <a className="button button-outline" href={`/articles/${selectedNode.slug}`}>Open article</a>
    </div>}
  </div>
}
