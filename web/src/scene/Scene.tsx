import { OrbitControls } from '@react-three/drei'
import { useMemo } from 'react'
import type { EdgeIndex } from '../graph/edgeIndex'
import type { GraphNode, SyntheticGraph } from '../graph/types'
import { EdgeLines } from './EdgeLines'
import { FocusHighlight } from './FocusHighlight'
import { FpsMeter } from './FpsMeter'
import { PickingController } from './PickingController'
import { ShellInstances } from './ShellInstances'

interface SceneProps {
  graph: SyntheticGraph
  edgeIndex: EdgeIndex
  focusedId: string | null
  showEdges: boolean
  showOuterShell: boolean
  onFpsSample: (fps: number) => void
  onHoverChange: (node: GraphNode | null) => void
  onFocusChange: (node: GraphNode | null) => void
  onPickLatency: (ms: number) => void
}

// Outward per plan sec 2.3's ordering: core, members, covering bands and
// their two sub-orbits, original artists and their two sub-orbits, then the
// faint outer personnel shell.
const SHELL_ORDER = ['0', '1', '2', '2a', '2b', '3', '3a', '3b', '4']

export function Scene({
  graph,
  edgeIndex,
  focusedId,
  showEdges,
  showOuterShell,
  onFpsSample,
  onHoverChange,
  onFocusChange,
  onPickLatency,
}: SceneProps) {
  const nodesByShell = useMemo(() => {
    const map = new Map<string, GraphNode[]>()
    for (const node of graph.nodes) {
      const bucket = map.get(node.shell)
      if (bucket) bucket.push(node)
      else map.set(node.shell, [node])
    }
    return map
  }, [graph.nodes])

  return (
    <>
      <FpsMeter onSample={onFpsSample} />
      <OrbitControls enableDamping dampingFactor={0.08} minDistance={5} maxDistance={400} />
      <PickingController
        nodes={graph.nodes}
        onHoverChange={onHoverChange}
        onFocusChange={onFocusChange}
        onPickLatency={onPickLatency}
      />
      <EdgeLines nodes={graph.nodes} edgeIndex={edgeIndex} focusedId={focusedId} visible={showEdges} />
      <FocusHighlight nodes={graph.nodes} edgeIndex={edgeIndex} focusedId={focusedId} showEdges={showEdges} />
      {SHELL_ORDER.map((shell) => {
        if (shell === '4' && !showOuterShell) return null
        return <ShellInstances key={shell} shell={shell} nodes={nodesByShell.get(shell) ?? []} />
      })}
    </>
  )
}
