'use client'

import { useMemo, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import useSWR from 'swr'
import type { ApiKnowledgeGraph } from '@/lib/api-schemas'
import { fetchJson } from '../reviews/review-inbox'

const WIDTH = 900
const HEIGHT = 600
const NODE_W = 180
const NODE_H = 44

type GraphNode = {
  id: string
  kind: 'article' | 'entity'
  slug: string
  title: string
  subtitle?: string | null
  entityType?: string
  topicSlug?: string | null
  topicName?: string | null
}

type GraphEdge = {
  id: string
  source: string
  target: string
  label: string
  kind: 'article-relation' | 'entity-relation' | 'article-entity'
}

function layout(nodes: GraphNode[], centerId: string | null) {
  // Deterministic radial layout: center node in the middle, others on rings.
  const positioned = new Map<string, { x: number; y: number }>()
  const others = nodes.filter((node) => node.id !== centerId)
  const center = nodes.find((node) => node.id === centerId) || nodes[0]
  if (center) positioned.set(center.id, { x: WIDTH / 2, y: HEIGHT / 2 })
  const rings = [others.slice(0, 10), others.slice(10, 26), others.slice(26)]
  rings.forEach((ring, ringIndex) => {
    const radius = 170 + ringIndex * 110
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
  part_of: 'part of',
  caused_by: 'caused by',
  preceded_by: 'preceded by',
  followed_by: 'followed by',
  member_of: 'member of',
  works_at: 'works at',
  occurred_at: 'occurred at',
  about: 'about',
  mentions: 'mentions',
  subject: 'subject',
}

const ENTITY_TYPES = ['concept', 'person', 'organization', 'event'] as const

export function KnowledgeGraph() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const article = searchParams.get('article') || undefined
  const depth = searchParams.get('depth') || '1'
  const params = new URLSearchParams()
  if (article) params.set('article', article)
  if (depth) params.set('depth', depth)
  params.set('entities', 'true')
  params.set('limit', '200')
  const graph = useSWR<ApiKnowledgeGraph>(`/api/content/knowledge-graph?${params}`, fetchJson<ApiKnowledgeGraph>)

  const [entityType, setEntityType] = useState('')
  const [relationType, setRelationType] = useState('')
  const [topic, setTopic] = useState('')

  const { nodes, edges, centerId } = useMemo(() => {
    const data = graph.data
    if (!data) return { nodes: [] as GraphNode[], edges: [] as GraphEdge[], centerId: null as string | null }

    const articleNodes: GraphNode[] = data.nodes.map((node) => ({
      id: node.id,
      kind: 'article' as const,
      slug: node.slug,
      title: node.title,
      topicSlug: node.topicSlug || null,
      topicName: node.topicName || null,
    }))
    const entityNodes: GraphNode[] = (data.entities?.nodes || []).map((node) => ({
      id: node.id,
      kind: 'entity' as const,
      slug: node.slug,
      title: node.name,
      subtitle: node.type,
      entityType: node.type,
    }))

    // Map article slugs to node ids so entity links can become edges.
    const articleIdBySlug = new Map(articleNodes.map((node) => [node.slug, node.id]))

    const articleEdges: GraphEdge[] = data.edges.map((edge) => ({
      id: `rel-${edge.id}`,
      source: edge.source,
      target: edge.target,
      label: RELATION_LABELS[edge.relationType] || edge.relationType,
      kind: 'article-relation' as const,
    }))
    const entityEdges: GraphEdge[] = (data.entities?.edges || [])
      .filter((edge) => edge.status !== 'rejected')
      .map((edge) => ({
        id: `ent-${edge.id}`,
        source: edge.source,
        target: edge.target,
        label: RELATION_LABELS[edge.relationType] || edge.relationType,
        kind: 'entity-relation' as const,
      }))
    const linkEdges: GraphEdge[] = []
    const seenLinks = new Set<string>()
    for (const link of data.entities?.links || []) {
      const articleNodeId = articleIdBySlug.get(link.articleSlug)
      if (!articleNodeId) continue
      const key = `${articleNodeId}->${link.entity}`
      if (seenLinks.has(key)) continue
      seenLinks.add(key)
      linkEdges.push({
        id: `link-${key}`,
        source: articleNodeId,
        target: link.entity,
        label: RELATION_LABELS[link.role || ''] || link.role || 'linked',
        kind: 'article-entity' as const,
      })
    }

    // Filters: entity type hides non-matching entity nodes; topic hides
    // articles outside the topic (entities are cross-cutting and remain);
    // relation type hides edges whose label doesn't match.
    const visibleNodes = [...articleNodes, ...entityNodes].filter((node) => {
      if (node.kind === 'entity' && entityType && node.entityType !== entityType) return false
      if (node.kind === 'article' && topic && node.topicSlug !== topic) return false
      return true
    })
    const visibleIds = new Set(visibleNodes.map((node) => node.id))
    const visibleEdges = [...articleEdges, ...entityEdges, ...linkEdges].filter((edge) => {
      if (!visibleIds.has(edge.source) || !visibleIds.has(edge.target)) return false
      if (relationType && edge.label !== relationType && !edge.label.includes(relationType)) return false
      return true
    })
    return { nodes: visibleNodes, edges: visibleEdges, centerId: data.center?.id || null }
  }, [graph.data, entityType, relationType, topic])

  const positions = useMemo(() => layout(nodes, centerId), [nodes, centerId])
  const topics = useMemo(() => {
    const seen = new Map<string, string>()
    for (const node of graph.data?.nodes || []) {
      if (node.topicSlug && !seen.has(node.topicSlug)) seen.set(node.topicSlug, node.topicName || node.topicSlug)
    }
    return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1]))
  }, [graph.data])
  const relationOptions = useMemo(() => {
    const labels = new Set<string>()
    for (const edge of edges) labels.add(edge.label)
    return [...labels].sort()
  }, [edges])

  const openNode = (node: GraphNode) => {
    router.push(node.kind === 'entity' ? `/entities/${node.slug}` : `/articles/${node.slug}`)
  }

  if (graph.isLoading) return <p className="page-loading" role="status">Loading knowledge graph…</p>
  if (graph.error) return <p className="api-mode-notice" role="alert">{graph.error.message}</p>
  const graphData = graph.data
  if (!graphData || (!graphData.nodes.length && !graphData.entities?.nodes.length)) {
    return <div className="empty-state"><h3>No relationships yet</h3><p>Accepted article relationships and entity links will appear here once contributors propose and authors approve them.</p></div>
  }

  return <div className="knowledge-graph">
    <div className="explore-controls graph-controls">
      <label className="select-wrap"><span className="sr-only">Entity type</span>
        <select value={entityType} onChange={(event) => setEntityType(event.target.value)}>
          <option value="">All entity types</option>
          {ENTITY_TYPES.map((type) => <option key={type} value={type}>{type[0].toUpperCase() + type.slice(1)}</option>)}
        </select>
      </label>
      <label className="select-wrap"><span className="sr-only">Topic</span>
        <select value={topic} onChange={(event) => setTopic(event.target.value)}>
          <option value="">All topics</option>
          {topics.map(([slug, name]) => <option key={slug} value={slug}>{name}</option>)}
        </select>
      </label>
      <label className="select-wrap"><span className="sr-only">Relationship</span>
        <select value={relationType} onChange={(event) => setRelationType(event.target.value)}>
          <option value="">All relationships</option>
          {relationOptions.map((label) => <option key={label} value={label}>{label}</option>)}
        </select>
      </label>
    </div>
    <p className="article-deck graph-legend">
      <span className="graph-legend-item"><i className="graph-swatch graph-swatch-article" />Article</span>
      {ENTITY_TYPES.map((type) => <span key={type} className="graph-legend-item"><i className={`graph-swatch graph-swatch-${type}`} />{type}</span>)}
      <span className="graph-legend-item">Click a node to open it</span>
    </p>
    {!nodes.length
      ? <div className="empty-state"><h3>No nodes match these filters</h3><p>Try widening the entity type, topic or relationship filters.</p></div>
      : <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="graph-svg" role="img" aria-label="Knowledge graph">
        <defs>
          <marker id="graph-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" className="graph-arrowhead" />
          </marker>
        </defs>
        {edges.map((edge) => {
          const from = positions.get(edge.source)
          const to = positions.get(edge.target)
          if (!from || !to) return null
          return <g key={edge.id} className={`graph-edge graph-edge-${edge.kind}`}>
            <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} markerEnd="url(#graph-arrow)" />
            <text x={(from.x + to.x) / 2} y={(from.y + to.y) / 2 - 4} className="graph-edge-label">{edge.label}</text>
          </g>
        })}
        {nodes.map((node) => {
          const pos = positions.get(node.id)
          if (!pos) return null
          const isCenter = node.id === centerId
          return <g key={node.id}
            className={`graph-node graph-node-${node.kind}${node.entityType ? ` graph-node-${node.entityType}` : ''} ${isCenter ? 'graph-node-center' : ''}`}
            role="button" tabIndex={0} aria-label={node.title}
            onClick={() => openNode(node)}
            onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openNode(node) } }}>
            <rect x={pos.x - NODE_W / 2} y={pos.y - NODE_H / 2} width={NODE_W} height={NODE_H} rx={node.kind === 'entity' ? 22 : 8} />
            <text x={pos.x} y={node.subtitle ? pos.y - 6 : pos.y} textAnchor="middle" dominantBaseline="middle" className="graph-node-title">
              {node.title.length > 24 ? `${node.title.slice(0, 22)}…` : node.title}
            </text>
            {node.subtitle && <text x={pos.x} y={pos.y + 10} textAnchor="middle" dominantBaseline="middle" className="graph-node-subtitle">{node.subtitle}</text>}
          </g>
        })}
      </svg>}
  </div>
}
