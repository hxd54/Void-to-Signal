import {
  KIND_COLOR_MAP,
  MAX_EDGES,
  generateEdgeId,
  pickSmartRelation,
  type Cluster,
  type SignalEdge,
  type SignalGraph,
  type SignalKind,
  type SignalNode,
} from '../../shared/schema';
import { CLUSTER_TITLES } from './localClusterer';

export function getNodeKind(graph: SignalGraph, node: SignalNode): SignalKind {
  return graph.clusters.find((c) => c.id === node.clusterId)?.kind ?? 'signal';
}

export function ensureClusterForKind(
  graph: SignalGraph,
  kind: SignalKind
): { clusters: Cluster[]; targetCluster: Cluster; created: boolean } {
  const existing = graph.clusters.find((c) => c.kind === kind);
  if (existing) {
    return { clusters: [...graph.clusters], targetCluster: existing, created: false };
  }
  const targetCluster: Cluster = {
    id: `cluster-${kind}-${Date.now().toString(36).slice(-3)}`,
    label: CLUSTER_TITLES[kind],
    kind,
    color: KIND_COLOR_MAP[kind],
  };
  return { clusters: [...graph.clusters, targetCluster], targetCluster, created: true };
}

export function pruneEmptyClusters(clusters: Cluster[], nodes: SignalNode[]): Cluster[] {
  const used = new Set(nodes.map((n) => n.clusterId));
  return clusters.filter((c) => used.has(c.id));
}

export function addEdgeSafe(
  graph: SignalGraph,
  from: string,
  to: string,
  relation?: string,
  bidirectional?: boolean
): { graph: SignalGraph; edge: SignalEdge | null; reason?: 'self' | 'duplicate' | 'missing' | 'max' } {
  if (from === to) return { graph, edge: null, reason: 'self' };
  const fromNode = graph.nodes.find((n) => n.id === from);
  const toNode = graph.nodes.find((n) => n.id === to);
  if (!fromNode || !toNode) return { graph, edge: null, reason: 'missing' };
  if (graph.edges.length >= MAX_EDGES) return { graph, edge: null, reason: 'max' };

  const rel = (relation?.trim() || pickSmartRelation(getNodeKind(graph, fromNode), getNodeKind(graph, toNode))).slice(0, 24);
  const exists = graph.edges.some(
    (e) =>
      e.from === from &&
      e.to === to &&
      e.relation.toLowerCase() === rel.toLowerCase()
  );
  if (exists) return { graph, edge: null, reason: 'duplicate' };

  const edge: SignalEdge = {
    id: generateEdgeId(),
    from,
    to,
    relation: rel,
    ...(bidirectional ? { bidirectional: true } : {}),
  };

  return {
    graph: { ...graph, edges: [...graph.edges, edge] },
    edge,
  };
}

export function removeEdgeById(graph: SignalGraph, edgeId: string): SignalGraph {
  return {
    ...graph,
    edges: graph.edges.filter((e) => e.id !== edgeId),
  };
}

export function reverseEdgeById(graph: SignalGraph, edgeId: string): SignalGraph {
  const target = graph.edges.find((e) => e.id === edgeId);
  if (!target) return graph;
  const dup = graph.edges.some(
    (e) =>
      e.id !== edgeId &&
      e.from === target.to &&
      e.to === target.from &&
      e.relation.toLowerCase() === target.relation.toLowerCase()
  );
  if (dup) {
    return removeEdgeById(graph, edgeId);
  }
  return {
    ...graph,
    edges: graph.edges.map((e) =>
      e.id === edgeId ? { ...e, from: e.to, to: e.from } : e
    ),
  };
}

export function updateEdgeById(
  graph: SignalGraph,
  edgeId: string,
  patch: Partial<Pick<SignalEdge, 'relation' | 'bidirectional'>>
): SignalGraph {
  const target = graph.edges.find((e) => e.id === edgeId);
  if (!target) return graph;
  const nextRel =
    patch.relation !== undefined
      ? patch.relation.trim().slice(0, 24) || target.relation
      : target.relation;
  const dup = graph.edges.some(
    (e) =>
      e.id !== edgeId &&
      e.from === target.from &&
      e.to === target.to &&
      e.relation.toLowerCase() === nextRel.toLowerCase()
  );
  if (dup) return graph;
  return {
    ...graph,
    edges: graph.edges.map((e) =>
      e.id === edgeId
        ? {
            ...e,
            relation: nextRel,
            ...(patch.bidirectional !== undefined
              ? patch.bidirectional
                ? { bidirectional: true }
                : { bidirectional: undefined }
              : {}),
          }
        : e
    ),
  };
}

export function rewireEdgeEndpoint(
  graph: SignalGraph,
  edgeId: string,
  end: 'from' | 'to',
  newNodeId: string
): SignalGraph | null {
  const target = graph.edges.find((e) => e.id === edgeId);
  if (!target) return null;
  const nextFrom = end === 'from' ? newNodeId : target.from;
  const nextTo = end === 'to' ? newNodeId : target.to;
  if (nextFrom === nextTo) return null;
  if (!graph.nodes.some((n) => n.id === nextFrom) || !graph.nodes.some((n) => n.id === nextTo)) {
    return null;
  }
  const dup = graph.edges.some(
    (e) =>
      e.id !== edgeId &&
      e.from === nextFrom &&
      e.to === nextTo &&
      e.relation.toLowerCase() === target.relation.toLowerCase()
  );
  if (dup) {
    return removeEdgeById(graph, edgeId);
  }
  return {
    ...graph,
    edges: graph.edges.map((e) =>
      e.id === edgeId ? { ...e, from: nextFrom, to: nextTo } : e
    ),
  };
}

export function getBlockedNodeIds(
  graph: SignalGraph,
  completedActionIds: Set<string>
): Set<string> {
  const blocked = new Set<string>();
  const clusterKindById = new Map(graph.clusters.map((c) => [c.id, c.kind]));
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));

  for (const edge of graph.edges) {
    const src = nodeById.get(edge.from);
    if (!src) continue;
    const srcKind = clusterKindById.get(src.clusterId) ?? 'signal';
    const isBlockerEdge =
      srcKind === 'blocker' || edge.relation.toLowerCase().includes('block');
    if (isBlockerEdge && !completedActionIds.has(src.id)) {
      blocked.add(edge.to);
    }
  }
  return blocked;
}

/**
 * Pure client-side graph heuristic that prioritizes Action nodes:
 * - Unblocked actions unlocking more downstream nodes / connected to P1 ideas or routines -> P1
 * - Moderate connectivity -> P2
 * - Blocked or standalone low-leverage actions -> P3 (or kept lower)
 */
export function autoPrioritizeByLinks(
  graph: SignalGraph,
  completedActionIds: Set<string>
): { graph: SignalGraph; blockedCount: number; p1Count: number } {
  const blockedIds = getBlockedNodeIds(graph, completedActionIds);
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));

  const scoredActions = graph.nodes
    .filter((n) => n.isAction && !completedActionIds.has(n.id))
    .map((node) => {
      const outgoing = graph.edges.filter((e) => e.from === node.id).length;
      const incoming = graph.edges.filter((e) => e.to === node.id);
      let score = outgoing * 2.5 + incoming.length * 0.75;

      for (const edge of incoming) {
        const src = nodeById.get(edge.from);
        if (src && src.priority === 1) score += 2;
      }
      for (const edge of graph.edges.filter((e) => e.from === node.id)) {
        const dst = nodeById.get(edge.to);
        if (dst && dst.priority === 1) score += 1.5;
      }

      if (blockedIds.has(node.id)) {
        score -= 4;
      }

      return { id: node.id, score, blocked: blockedIds.has(node.id) };
    })
    .sort((a, b) => b.score - a.score);

  const priorityById = new Map<string, 1 | 2 | 3>();
  const rankById = new Map<string, number>();

  scoredActions.forEach((item, idx) => {
    rankById.set(item.id, idx);
    if (item.blocked) {
      priorityById.set(item.id, 3);
    } else if (idx < Math.max(1, Math.min(3, Math.ceil(scoredActions.length * 0.34))) && item.score >= 1) {
      priorityById.set(item.id, 1);
    } else if (idx < Math.ceil(scoredActions.length * 0.72)) {
      priorityById.set(item.id, 2);
    } else {
      priorityById.set(item.id, 3);
    }
  });

  const nextNodes = graph.nodes.map((n) => {
    const p = priorityById.get(n.id);
    const r = rankById.get(n.id);
    if (p === undefined) return n;
    return { ...n, priority: p, rank: r };
  });

  const p1Count = Array.from(priorityById.values()).filter((p) => p === 1).length;
  const blockedCount = scoredActions.filter((s) => s.blocked).length;

  return {
    graph: { ...graph, nodes: nextNodes },
    blockedCount,
    p1Count,
  };
}
