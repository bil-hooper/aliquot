import { Line } from '@react-three/drei'
import { useMemo } from 'react'
import * as THREE from 'three'
import type { EdgeIndex } from '../graph/edgeIndex'
import { DEFAULT_EDGE_COLOR, EDGE_COLOR, SHELL_STYLE } from '../graph/shellStyle'
import type { GraphNode } from '../graph/types'

interface FocusHighlightProps {
  nodes: GraphNode[]
  edgeIndex: EdgeIndex
  focusedId: string | null
  showEdges: boolean
}

const LINE_WIDTH = 3 // screen pixels; plain GL lines are stuck at 1px, so this uses drei's fat-line renderer
const WHITE = new THREE.Color('#ffffff')

// The 1-hop neighborhood of the focused node, drawn over the dimmed scene:
// thick bright lines for its edges, plus a halo on every node they reach.
// Edge count here is just that node's degree (tens, not 30k), so fat lines and
// per-neighbor meshes are cheap -- the 30k-edge buffer stays plain LineSegments.
export function FocusHighlight({ nodes, edgeIndex, focusedId, showEdges }: FocusHighlightProps) {
  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes])

  const { points, colors, neighbors } = useMemo(() => {
    const empty = { points: [] as THREE.Vector3[], colors: [] as THREE.Color[], neighbors: [] as GraphNode[] }
    if (focusedId === null) return empty
    const focused = nodeById.get(focusedId)
    if (!focused) return empty

    const pts: THREE.Vector3[] = []
    const cols: THREE.Color[] = []
    const seen = new Set<string>()
    const out: GraphNode[] = []
    for (const edgeIdx of edgeIndex.incident.get(focusedId) ?? []) {
      const edge = edgeIndex.edges[edgeIdx]
      const otherId = edge.source === focusedId ? edge.target : edge.source
      const other = nodeById.get(otherId)
      if (!other) continue
      // Lighten toward white so the dull grey credit edges still read clearly against the dimmed scene.
      const color = new THREE.Color(EDGE_COLOR[edge.type] ?? DEFAULT_EDGE_COLOR).lerp(WHITE, 0.5)
      pts.push(new THREE.Vector3(...focused.position), new THREE.Vector3(...other.position))
      cols.push(color, color)
      if (!seen.has(otherId)) {
        seen.add(otherId)
        out.push(other)
      }
    }
    return { points: pts, colors: cols, neighbors: out }
  }, [focusedId, edgeIndex, nodeById])

  if (focusedId === null || neighbors.length === 0) return null

  return (
    <group renderOrder={10}>
      {showEdges && (
        <Line
          points={points}
          vertexColors={colors}
          segments
          lineWidth={LINE_WIDTH}
          transparent
          depthTest={false}
          depthWrite={false}
        />
      )}
      {neighbors.map((node) => {
        const style = SHELL_STYLE[node.shell]
        const radius = Math.max((style?.radius ?? 0.3) * 2.2, 0.55)
        return (
          <mesh key={node.id} position={node.position} renderOrder={11}>
            <sphereGeometry args={[radius, 12, 8]} />
            <meshBasicMaterial
              color={new THREE.Color(style?.color ?? '#ffffff').lerp(WHITE, 0.4)}
              transparent
              opacity={0.85}
              depthTest={false}
              depthWrite={false}
            />
          </mesh>
        )
      })}
    </group>
  )
}
