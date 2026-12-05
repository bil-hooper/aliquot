import type { GraphEdge, GraphNode } from './types'

// Edges that actually resolve to two known nodes, plus a node-id -> edge-index
// lookup into that same filtered list. The renderer's line buffer is built from
// `edges` in order, so an index here *is* that edge's slot in the buffer --
// which is what lets focus-highlighting touch just a node's incident edges in
// O(degree) instead of scanning all ~32k edges per click.
export interface EdgeIndex {
  edges: GraphEdge[]
  incident: Map<string, number[]>
}

export function buildEdgeIndex(nodes: GraphNode[], edges: GraphEdge[]): EdgeIndex {
  const known = new Set(nodes.map((n) => n.id))
  const valid: GraphEdge[] = []
  const incident = new Map<string, number[]>()

  const link = (nodeId: string, edgeIdx: number) => {
    const bucket = incident.get(nodeId)
    if (bucket) bucket.push(edgeIdx)
    else incident.set(nodeId, [edgeIdx])
  }

  for (const edge of edges) {
    if (!known.has(edge.source) || !known.has(edge.target)) continue
    const idx = valid.length
    valid.push(edge)
    link(edge.source, idx)
    if (edge.target !== edge.source) link(edge.target, idx)
  }

  return { edges: valid, incident }
}
