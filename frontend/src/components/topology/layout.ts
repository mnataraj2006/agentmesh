import ELK from "elkjs/lib/elk.bundled.js";
import type { Edge, Node } from "@xyflow/react";

const elk = new ELK();

export interface ElkLayoutOptions {
  direction?: "RIGHT" | "DOWN";
  layerSpacing?: number;
  nodeSpacing?: number;
}

/**
 * Compute automatic deterministic hierarchical node positions using ELK.js.
 * Preserves node dimensions and never mutates input arrays.
 */
export async function applyElkLayout(
  nodes: Node[],
  edges: Edge[],
  options: ElkLayoutOptions = {}
): Promise<Node[]> {
  if (nodes.length === 0) return [];

  const direction = options.direction ?? "RIGHT";
  const layerSpacing = options.layerSpacing ?? 88;
  const nodeSpacing = options.nodeSpacing ?? 28;

  const graph = {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": direction,
      "elk.spacing.nodeNode": String(nodeSpacing),
      "elk.layered.spacing.nodeNodeBetweenLayers": String(layerSpacing),
      "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
      "elk.layered.nodePlacement.strategy": "SIMPLE",
    },
    children: nodes.map((n) => ({
      id: n.id,
      width: (n.measured?.width ?? (n.data?.width as number | undefined) ?? 236),
      height: (n.measured?.height ?? (n.data?.height as number | undefined) ?? 86),
    })),
    edges: edges.map((e) => ({
      id: e.id,
      sources: [e.source],
      targets: [e.target],
    })),
  };

  const laidOut = await elk.layout(graph);
  const posById = new Map<string, { x: number; y: number }>();
  for (const child of laidOut.children ?? []) {
    posById.set(child.id, { x: child.x ?? 0, y: child.y ?? 0 });
  }

  return nodes.map((n) => {
    const pos = posById.get(n.id);
    return pos ? { ...n, position: pos } : n;
  });
}
