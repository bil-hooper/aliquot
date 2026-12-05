import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import type { EdgeIndex } from '../graph/edgeIndex'
import type { GraphNode } from '../graph/types'
import { DEFAULT_EDGE_COLOR, EDGE_COLOR } from '../graph/shellStyle'

interface EdgeLinesProps {
  nodes: GraphNode[]
  edgeIndex: EdgeIndex
  focusedId: string | null
  visible: boolean
}

// Per-vertex alpha, not material opacity, so focus changes only rewrite the
// color attribute. Plan sec 3.2: "Update opacity via a color attribute, not by
// rebuilding geometry."
const BASE_ALPHA = 0.25 // nothing focused: the whole graph at its resting brightness
const DIM_ALPHA = 0.012 // something focused: everything that isn't its 1-hop neighborhood
const FOCUS_ALPHA = 0 // the focused node's own edges -- drawn instead by FocusHighlight as thick bright lines
const FLOATS_PER_EDGE = 8 // 2 vertices x (r, g, b, a)

// A single LineSegments buffer for every edge in the graph, vertex-colored by
// edge type (plan sec 3.2). Colors are RGBA (itemSize 4) so three.js picks up
// the alpha channel under `vertexColors`.
export function EdgeLines({ nodes, edgeIndex, focusedId, visible }: EdgeLinesProps) {
  const geometry = useMemo(() => {
    const { edges } = edgeIndex
    const positionById = new Map(nodes.map((n) => [n.id, n.position]))
    const positions = new Float32Array(edges.length * 6)
    const colors = new Float32Array(edges.length * FLOATS_PER_EDGE)
    const color = new THREE.Color()
    edges.forEach((edge, i) => {
      const from = positionById.get(edge.source)!
      const to = positionById.get(edge.target)! // buildEdgeIndex already dropped dangling refs
      positions.set(from, i * 6)
      positions.set(to, i * 6 + 3)
      color.set(EDGE_COLOR[edge.type] ?? DEFAULT_EDGE_COLOR)
      const base = i * FLOATS_PER_EDGE
      colors[base] = color.r
      colors[base + 1] = color.g
      colors[base + 2] = color.b
      colors[base + 3] = BASE_ALPHA
      colors[base + 4] = color.r
      colors[base + 5] = color.g
      colors[base + 6] = color.b
      colors[base + 7] = BASE_ALPHA
    })
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 4))
    return geo
  }, [nodes, edgeIndex])

  // Focused-subgraph highlighting: dim every edge, then bring back the ones
  // incident to the focused node (its 1-hop neighborhood). Clearing focus
  // restores the resting alpha.
  useEffect(() => {
    const attr = geometry.getAttribute('color') as THREE.BufferAttribute
    const arr = attr.array as Float32Array
    const resting = focusedId === null ? BASE_ALPHA : DIM_ALPHA
    for (let i = 3; i < arr.length; i += 4) arr[i] = resting
    if (focusedId !== null) {
      for (const edgeIdx of edgeIndex.incident.get(focusedId) ?? []) {
        arr[edgeIdx * FLOATS_PER_EDGE + 3] = FOCUS_ALPHA
        arr[edgeIdx * FLOATS_PER_EDGE + 7] = FOCUS_ALPHA
      }
    }
    attr.needsUpdate = true
  }, [geometry, edgeIndex, focusedId])

  return (
    <lineSegments geometry={geometry} visible={visible} frustumCulled={false}>
      <lineBasicMaterial vertexColors transparent depthWrite={false} />
    </lineSegments>
  )
}
