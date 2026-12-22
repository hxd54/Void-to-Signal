import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  Link2,
  LocateFixed,
  Minus,
  MoreHorizontal,
  Plus,
  Redo2,
  Undo2,
  X,
} from 'lucide-react';
import {
  KIND_COLOR_MAP,
  KIND_LABEL_MAP,
  RELATION_PRESETS,
  isRoutineDoneToday,
  isRoutineDueToday,
  type Cluster,
  type SignalEdge,
  type SignalGraph,
  type SignalKind,
} from '../../shared/schema';
import { classifyFragment, parseTaggedFragment } from '../utils/localClusterer';
import { getBlockedNodeIds } from '../utils/graphOps';
import type { NodePosition } from '../utils/storage';
import { FilmGrainOverlay } from './DarkroomChrome';
import { KindIcon } from './KindMark';

export interface IgnitionOrigin {
  x: number;
  y: number;
}

export interface RippleTrigger {
  nodeId: string;
  seq: number;
}

interface UnifiedStageProps {
  phase: 'SWEEP' | 'ORGANIZING' | 'SIGNAL';
  fragments: string[];
  graph: SignalGraph | null;
  positions: Record<string, NodePosition>;
  completedActionIds: Set<string>;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  linkMode: boolean;
  linkSourceId: string | null;
  showEdgeLabels: boolean;
  filter: string;
  focusTopIds: Set<string> | null;
  floodlight: boolean;
  chaosView: boolean;
  reducedMotion: boolean;
  ignitionOrigin: IgnitionOrigin;
  canUndo: boolean;
  canRedo: boolean;
  rippleTrigger: RippleTrigger | null;
  focusCameraRequest: { nodeId: string; seq: number } | null;
  focus15NodeId: string | null;
  focus15RemainingSec: number;
  focus15TotalSec: number;
  focus15Paused: boolean;
  onIgniteAt: (origin: IgnitionOrigin) => void;
  onPositionsChange: (next: Record<string, NodePosition>, commitUndo?: boolean) => void;
  onSelectNode: (nodeId: string | null) => void;
  onSelectEdge: (edgeId: string | null) => void;
  onLinkClickNode: (nodeId: string, shiftKey: boolean) => void;
  onToggleLinkMode: () => void;
  onToggleAction: (nodeId: string) => void;
  onToggleRoutineToday: (nodeId: string) => void;
  onInlineEditNode: (nodeId: string, nextLabel: string) => void;
  onDoubleClickAdd: (worldX: number, worldY: number) => void;
  onAddEdge: (from: string, to: string, relation?: string) => void;
  onRemoveEdge: (edgeId: string) => void;
  onReverseEdge: (edgeId: string) => void;
  onUpdateEdge: (edgeId: string, patch: Partial<Pick<SignalEdge, 'relation' | 'bidirectional'>>) => void;
  onRewireEdge: (edgeId: string, end: 'from' | 'to', newNodeId: string | null) => void;
  onSpawnLinkedAt: (sourceId: string, kind: SignalKind, worldX: number, worldY: number) => void;
  onOpenLinkPickerForNode: (nodeId: string) => void;
  onDuplicateNode: (nodeId: string) => void;
  onDeleteNode: (nodeId: string) => void;
  onStartFocus15: (nodeId: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  onToggleChaosView: () => void;
  onSwitchToList?: () => void;
}

export const NODE_W = 232;
export const NODE_H = 104;

const MIN_SCALE = 0.35;
const MAX_SCALE = 2.2;

interface ScatterNorm {
  xNorm: number;
  yNorm: number;
  rotation: number;
  driftPhase: number;
  driftAmpX: number;
  driftAmpY: number;
  driftSpeed: number;
}

interface DustMote {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  alpha: number;
}

interface RippleRing {
  nodeId: string;
  startAt: number;
  duration: number;
}

interface BodyState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vrot: number;
  scale: number;
  opacity: number;
  arcSign: number;
  initialized: boolean;
}

function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seededRandom(seed: number): () => number {
  let state = seed || 1337;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return ((state >>> 0) % 10000) / 10000;
  };
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function normalizeMatch(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function buildScatterNorm(key: string, idx: number, countRaw: number): ScatterNorm {
  const count = Math.max(1, countRaw);
  const cols = count <= 4 ? 2 : count <= 9 ? 3 : count <= 16 ? 4 : 5;
  const rows = Math.ceil(count / cols);
  const rand = seededRandom(hashSeed(`${idx}:${key}`));
  const col = idx % cols;
  const row = Math.floor(idx / cols);
  const cellW = 1 / cols;
  const cellH = 1 / rows;
  const jitterX = (rand() - 0.5) * cellW * 0.54;
  const jitterY = (rand() - 0.5) * cellH * 0.48;
  return {
    xNorm: clamp((col + 0.5) * cellW + jitterX, 0.06, 0.94),
    yNorm: clamp((row + 0.5) * cellH + jitterY, 0.08, 0.92),
    rotation: (rand() - 0.5) * 9,
    driftPhase: rand() * Math.PI * 2,
    driftAmpX: 3 + rand() * 6,
    driftAmpY: 2.5 + rand() * 5,
    driftSpeed: 0.3 + rand() * 0.28,
  };
}

export function computeRadialClusterLayout(
  graph: SignalGraph,
  viewportW = 1280,
  viewportH = 720
): Record<string, NodePosition> {
  const clusters = graph.clusters;
  const count = clusters.length;
  const positions: Record<string, NodePosition> = {};
  if (count === 0) return positions;

  const isMobile = viewportW < 720;
  const cols = isMobile
    ? count <= 1
      ? 1
      : 2
    : count <= 3
      ? count
      : count === 4
        ? 2
        : 3;
  const rows = Math.ceil(count / cols);

  const clusterSizes = clusters.map((cluster) => {
    const memberCount = graph.nodes.filter((n) => n.clusterId === cluster.id).length;
    const subCols = memberCount <= 1 ? 1 : memberCount <= 4 ? 2 : 3;
    const subRows = Math.ceil(Math.max(1, memberCount) / subCols);
    return {
      memberCount,
      subCols,
      subRows,
      w: subCols * (NODE_W + 24) + 56,
      h: subRows * (NODE_H + 26) + 86,
    };
  });

  const colWidths = Array.from({ length: cols }, () => 0);
  const rowHeights = Array.from({ length: rows }, () => 0);
  clusterSizes.forEach((sz, idx) => {
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    colWidths[c] = Math.max(colWidths[c], sz.w);
    rowHeights[r] = Math.max(rowHeights[r], sz.h);
  });

  const colGap = isMobile ? 52 : Math.max(82, Math.min(136, viewportW * 0.07));
  const rowGap = isMobile ? 84 : 114;

  const totalW = colWidths.reduce((a, b) => a + b, 0) + colGap * Math.max(0, cols - 1);
  const totalH = rowHeights.reduce((a, b) => a + b, 0) + rowGap * Math.max(0, rows - 1);

  const rowYCenters: number[] = [];
  let accY = -totalH / 2;
  for (let r = 0; r < rows; r++) {
    rowYCenters.push(accY + rowHeights[r] / 2);
    accY += rowHeights[r] + rowGap;
  }

  const colXCenters: number[] = [];
  let accX = -totalW / 2;
  for (let c = 0; c < cols; c++) {
    colXCenters.push(accX + colWidths[c] / 2);
    accX += colWidths[c] + colGap;
  }

  clusters.forEach((cluster, idx) => {
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    const sz = clusterSizes[idx];

    const itemsInRow = r === rows - 1 ? count - r * cols : cols;
    let cx = colXCenters[c];
    if (itemsInRow < cols) {
      const rowContentW =
        colWidths.slice(0, itemsInRow).reduce((a, b) => a + b, 0) +
        colGap * Math.max(0, itemsInRow - 1);
      let offset = -rowContentW / 2;
      for (let i = 0; i < c; i++) offset += colWidths[i] + colGap;
      cx = offset + colWidths[c] / 2;
    }
    const cy = rowYCenters[r] + (rows === 1 && viewportH > 680 ? 8 : 0);

    const members = graph.nodes.filter((n) => n.clusterId === cluster.id);
    members.forEach((node, mIdx) => {
      const mr = Math.floor(mIdx / sz.subCols);
      const mc = mIdx % sz.subCols;
      const membersInRow =
        mr === sz.subRows - 1 ? members.length - mr * sz.subCols : sz.subCols;
      const stepX = NODE_W + 22;
      const stepY = NODE_H + 22;
      const localX = (mc - (membersInRow - 1) / 2) * stepX;
      const localY = (mr - (sz.subRows - 1) / 2) * stepY;
      positions[node.id] = {
        x: cx + localX,
        y: cy + localY,
      };
    });
  });

  const ids = graph.nodes.map((n) => n.id);
  const minDx = NODE_W + 20;
  const minDy = NODE_H + 20;

  for (let step = 0; step < 36; step++) {
    let moved = false;
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = positions[ids[i]];
        const b = positions[ids[j]];
        const dx = b.x - a.x || 0.5;
        const dy = b.y - a.y || 0.5;
        const overlapX = minDx - Math.abs(dx);
        const overlapY = minDy - Math.abs(dy);
        if (overlapX > 0 && overlapY > 0) {
          moved = true;
          const pushX = overlapX <= overlapY ? (dx >= 0 ? overlapX * 0.52 : -overlapX * 0.52) : 0;
          const pushY = overlapY < overlapX ? (dy >= 0 ? overlapY * 0.52 : -overlapY * 0.52) : 0;
          a.x -= pushX;
          a.y -= pushY;
          b.x += pushX;
          b.y += pushY;
        }
      }
    }
    if (!moved) break;
  }

  return positions;
}

function computeCurvedEdgeGeometry(
  a: NodePosition,
  b: NodePosition,
  fromId: string,
  toId: string,
  allPositions: Record<string, NodePosition>,
  nodeIds: string[]
): { d: string; midX: number; midY: number; cpx: number; cpy: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;

  let bow = Math.min(44, len * 0.13);
  let obstaclePush = 0;

  for (const id of nodeIds) {
    if (id === fromId || id === toId) continue;
    const p = allPositions[id];
    if (!p) continue;
    const relX = p.x - mx;
    const relY = p.y - my;
    const dist = Math.hypot(relX, relY);
    if (dist < Math.max(NODE_W, NODE_H) * 0.72) {
      const side = relX * nx + relY * ny;
      obstaclePush += side >= 0 ? -96 : 96;
    }
  }

  if (obstaclePush !== 0) {
    bow = clamp(obstaclePush, -170, 170);
  }

  const cpx = mx + nx * bow;
  const cpy = my + ny * bow;
  const midX = 0.25 * a.x + 0.5 * cpx + 0.25 * b.x;
  const midY = 0.25 * a.y + 0.5 * cpy + 0.25 * b.y;
  return { d: `M ${a.x} ${a.y} Q ${cpx} ${cpy} ${b.x} ${b.y}`, midX, midY, cpx, cpy };
}

function buildCurvedEdgePath(
  a: NodePosition,
  b: NodePosition,
  fromId: string,
  toId: string,
  allPositions: Record<string, NodePosition>,
  nodeIds: string[]
): string {
  return computeCurvedEdgeGeometry(a, b, fromId, toId, allPositions, nodeIds).d;
}

export function UnifiedStage({
  phase,
  fragments,
  graph,
  positions,
  completedActionIds,
  selectedNodeId,
  selectedEdgeId,
  linkMode,
  linkSourceId,
  showEdgeLabels,
  filter,
  focusTopIds,
  floodlight,
  chaosView,
  reducedMotion,
  ignitionOrigin,
  canUndo,
  canRedo,
  rippleTrigger,
  focusCameraRequest,
  focus15NodeId,
  focus15RemainingSec,
  focus15TotalSec,
  focus15Paused,
  onIgniteAt,
  onPositionsChange,
  onSelectNode,
  onSelectEdge,
  onLinkClickNode,
  onToggleLinkMode,
  onToggleAction,
  onToggleRoutineToday,
  onInlineEditNode,
  onDoubleClickAdd,
  onAddEdge,
  onRemoveEdge,
  onReverseEdge,
  onUpdateEdge,
  onRewireEdge,
  onSpawnLinkedAt,
  onOpenLinkPickerForNode,
  onDuplicateNode,
  onDeleteNode,
  onStartFocus15,
  onUndo,
  onRedo,
  onToggleChaosView,
  onSwitchToList,
}: UnifiedStageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const worldLayerRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const edgePathRefs = useRef<Array<SVGPathElement | null>>([]);
  const edgeHitRefs = useRef<Array<SVGPathElement | null>>([]);
  const [listHintDismissed, setListHintDismissed] = useState(false);

  const [zoomPct, setZoomPct] = useState(100);
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [edgesVisible, setEdgesVisible] = useState(false);
  const [headingsVisible, setHeadingsVisible] = useState(false);
  const [pulsesActive, setPulsesActive] = useState(false);

  // Inline card title edit
  const [inlineEditId, setInlineEditId] = useState<string | null>(null);
  const [inlineEditDraft, setInlineEditDraft] = useState('');

  // Visual port-drag connector preview
  const [portDrag, setPortDrag] = useState<{
    sourceId: string;
    startX: number;
    startY: number;
    currX: number;
    currY: number;
    snapTargetId: string | null;
  } | null>(null);
  const portDragRef = useRef(portDrag);
  portDragRef.current = portDrag;

  // Edge endpoint rewiring drag
  const [rewireDrag, setRewireDrag] = useState<{
    edgeId: string;
    end: 'from' | 'to';
    fixedX: number;
    fixedY: number;
    currX: number;
    currY: number;
    snapTargetId: string | null;
  } | null>(null);
  const rewireDragRef = useRef(rewireDrag);
  rewireDragRef.current = rewireDrag;

  // Empty-space spawn popover after dropping a port line
  const [spawnPrompt, setSpawnPrompt] = useState<{
    sourceId: string;
    worldX: number;
    worldY: number;
    screenX: number;
    screenY: number;
  } | null>(null);

  // Card right-click / `•••` menu
  const [cardMenu, setCardMenu] = useState<{
    nodeId: string;
    x: number;
    y: number;
  } | null>(null);

  // Custom relation input inside selected-edge floating micro-bar
  const [customRelDraft, setCustomRelDraft] = useState('');

  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const graphRef = useRef(graph);
  graphRef.current = graph;
  const positionsRef = useRef(positions);
  positionsRef.current = positions;
  const floodlightRef = useRef(floodlight);
  floodlightRef.current = floodlight;
  const chaosViewRef = useRef(chaosView);
  chaosViewRef.current = chaosView;
  const reducedMotionRef = useRef(reducedMotion);
  reducedMotionRef.current = reducedMotion;
  const ignitionOriginRef = useRef(ignitionOrigin);
  ignitionOriginRef.current = ignitionOrigin;
  const selectedNodeIdRef = useRef(selectedNodeId);
  selectedNodeIdRef.current = selectedNodeId;
  const filterRef = useRef(filter);
  filterRef.current = filter;
  const focusTopIdsRef = useRef(focusTopIds);
  focusTopIdsRef.current = focusTopIds;
  const focus15NodeIdRef = useRef(focus15NodeId);
  focus15NodeIdRef.current = focus15NodeId;

  const camRef = useRef({
    panX: 0,
    panY: 16,
    zoom: 1,
    targetPanX: 0,
    targetPanY: 16,
    targetZoom: 1,
  });

  const bodiesRef = useRef<Map<string, BodyState>>(new Map());
  const lastScatterRef = useRef<Array<{ textNorm: string; x: number; y: number; rot: number }>>([]);
  const liveNodeWorldRef = useRef<Record<string, NodePosition>>({});

  const targetBeamRef = useRef({ x: 640, y: 360 });
  const beamRef = useRef({ x: 640, y: 360 });
  const hasPointerRef = useRef(false);
  const lastTouchRef = useRef(false);
  const motesRef = useRef<DustMote[]>([]);
  const ripplesRef = useRef<RippleRing[]>([]);

  const organizeStartRef = useRef<number | null>(null);
  const graphRevealStartRef = useRef<number | null>(null);
  const lastGraphKeyRef = useRef<string | null>(null);
  const prevPhaseRef = useRef<typeof phase>(phase);

  const panDragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    basePanX: number;
    basePanY: number;
  }>({ active: false, startX: 0, startY: 0, basePanX: 0, basePanY: 0 });

  const nodeDragRef = useRef<{
    id: string;
    startX: number;
    startY: number;
    baseWorldX: number;
    baseWorldY: number;
    moved: boolean;
  } | null>(null);

  const clusterById = useMemo(() => {
    const map = new Map<string, Cluster>();
    if (graph) graph.clusters.forEach((c) => map.set(c.id, c));
    return map;
  }, [graph]);

  const nodeById = useMemo(() => {
    if (!graph) return new Map<string, SignalGraph['nodes'][number]>();
    return new Map(graph.nodes.map((n) => [n.id, n]));
  }, [graph]);

  const nodeIds = useMemo(() => (graph ? graph.nodes.map((n) => n.id) : []), [graph]);

  const fragmentItems = useMemo(() => {
    return fragments.map((raw, idx) => {
      const parsed = parseTaggedFragment(raw);
      return {
        key: `frag-${idx}`,
        idx,
        code: KIND_LABEL_MAP[(parsed.explicitKind ?? classifyFragment(raw)) as SignalKind],
        text: parsed.text || raw,
        textNorm: normalizeMatch(parsed.text || raw),
        explicitKind: parsed.explicitKind,
        previewKind: (parsed.explicitKind ?? classifyFragment(raw)) as SignalKind,
        scatter: buildScatterNorm(raw, idx, fragments.length),
      };
    });
  }, [fragments]);

  const fragmentItemsRef = useRef(fragmentItems);
  fragmentItemsRef.current = fragmentItems;

  const nodeScatterMap = useMemo(() => {
    const map = new Map<string, ScatterNorm>();
    if (!graph) return map;
    graph.nodes.forEach((node, idx) => {
      map.set(node.id, buildScatterNorm(node.label, idx, graph.nodes.length));
    });
    return map;
  }, [graph]);
  const nodeScatterMapRef = useRef(nodeScatterMap);
  nodeScatterMapRef.current = nodeScatterMap;

  const blockedIds = useMemo(
    () => (graph ? getBlockedNodeIds(graph, completedActionIds) : new Set<string>()),
    [graph, completedActionIds]
  );

  const isNodeVisible = useCallback(
    (nodeId: string) => {
      if (focus15NodeId) return nodeId === focus15NodeId;
      if (focusTopIds) return focusTopIds.has(nodeId);
      if (filter === 'all') return true;
      const node = nodeById.get(nodeId);
      if (!node) return false;
      if (filter === 'actions') return node.isAction;
      if (filter === 'routine_due') {
        const k = clusterById.get(node.clusterId)?.kind;
        return k === 'routine' && isRoutineDueToday(node.routine);
      }
      return node.clusterId === filter;
    },
    [filter, focusTopIds, focus15NodeId, nodeById, clusterById]
  );

  useEffect(() => {
    const dragId = nodeDragRef.current?.id;
    const next: Record<string, NodePosition> = { ...positions };
    if (dragId && liveNodeWorldRef.current[dragId]) {
      next[dragId] = liveNodeWorldRef.current[dragId];
    }
    liveNodeWorldRef.current = next;
  }, [positions]);

  const computeFitCamera = useCallback((customPositions?: Record<string, NodePosition>) => {
    const el = containerRef.current;
    const g = graphRef.current;
    if (!el || !g || g.nodes.length === 0) {
      return { panX: 0, panY: 16, zoom: 1 };
    }
    const posMap = customPositions ?? liveNodeWorldRef.current;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const node of g.nodes) {
      const pt = posMap[node.id] ?? { x: 0, y: 0 };
      minX = Math.min(minX, pt.x - NODE_W / 2);
      maxX = Math.max(maxX, pt.x + NODE_W / 2);
      minY = Math.min(minY, pt.y - NODE_H / 2 - 48);
      maxY = Math.max(maxY, pt.y + NODE_H / 2);
    }
    const contentW = Math.max(260, maxX - minX + 104);
    const contentH = Math.max(220, maxY - minY + 132);
    const availW = Math.max(280, el.clientWidth - 76);
    const availH = Math.max(260, el.clientHeight - 216);
    const zoom = clamp(Math.min(availW / contentW, availH / contentH), MIN_SCALE, 1.02);
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    return {
      zoom,
      panX: -centerX * zoom,
      panY: -centerY * zoom + 22,
    };
  }, []);

  const fitViewport = useCallback(
    (instant = false) => {
      const fit = computeFitCamera();
      const cam = camRef.current;
      cam.targetPanX = fit.panX;
      cam.targetPanY = fit.panY;
      cam.targetZoom = fit.zoom;
      if (instant || reducedMotionRef.current) {
        cam.panX = fit.panX;
        cam.panY = fit.panY;
        cam.zoom = fit.zoom;
      }
      setZoomPct(Math.round(fit.zoom * 100));
    },
    [computeFitCamera]
  );

  const zoomAtPoint = useCallback((nextScaleRaw: number, clientX?: number, clientY?: number) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cam = camRef.current;
    const prevZoom = cam.targetZoom;
    const nextZoom = clamp(nextScaleRaw, MIN_SCALE, MAX_SCALE);
    if (Math.abs(nextZoom - prevZoom) < 0.0005) return;

    const anchorX = clientX !== undefined ? clientX - rect.left - rect.width / 2 : 0;
    const anchorY = clientY !== undefined ? clientY - rect.top - rect.height / 2 : 0;
    const ratio = nextZoom / prevZoom;

    cam.targetZoom = nextZoom;
    cam.targetPanX = anchorX - (anchorX - cam.targetPanX) * ratio;
    cam.targetPanY = anchorY - (anchorY - cam.targetPanY) * ratio;
    cam.zoom = nextZoom;
    cam.panX = cam.targetPanX;
    cam.panY = cam.targetPanY;
    setZoomPct(Math.round(nextZoom * 100));
  }, []);

  useEffect(() => {
    const prevPhase = prevPhaseRef.current;
    prevPhaseRef.current = phase;

    if (phase === 'ORGANIZING' && prevPhase !== 'ORGANIZING') {
      organizeStartRef.current = performance.now();
      graphRevealStartRef.current = null;
      setEdgesVisible(false);
      setHeadingsVisible(false);
      setPulsesActive(false);
    }

    if (phase === 'SWEEP') {
      organizeStartRef.current = null;
      graphRevealStartRef.current = null;
      setEdgesVisible(false);
      setHeadingsVisible(false);
      setPulsesActive(false);
      const cam = camRef.current;
      cam.targetPanX = 0;
      cam.targetPanY = 16;
      cam.targetZoom = 1;
    }

    if (phase === 'SIGNAL' && graph) {
      if (reducedMotion) {
        setEdgesVisible(true);
        setHeadingsVisible(true);
        setPulsesActive(true);
      } else if (prevPhase === 'SWEEP') {
        graphRevealStartRef.current = performance.now();
      }
    }
  }, [phase, graph, reducedMotion]);

  const graphIdentityKey = graph
    ? `${graph.title}:${graph.clusters.map((c) => c.id).join(',')}:${graph.nodes.map((n) => n.id).join(',')}`
    : '';

  useEffect(() => {
    if (!graph || !graphIdentityKey) return;
    if (lastGraphKeyRef.current === graphIdentityKey) return;
    lastGraphKeyRef.current = graphIdentityKey;

    const el = containerRef.current;
    const w = el ? el.clientWidth : window.innerWidth;
    const h = el ? el.clientHeight : window.innerHeight;
    const cx = w * 0.5;
    const cy = h * 0.5;

    const fit = computeFitCamera(positionsRef.current);
    const cam = camRef.current;
    cam.targetPanX = fit.panX;
    cam.targetPanY = fit.panY;
    cam.targetZoom = fit.zoom;
    cam.panX = fit.panX;
    cam.panY = fit.panY;
    cam.zoom = fit.zoom;
    setZoomPct(Math.round(fit.zoom * 100));

    const scatterPool = [...lastScatterRef.current];
    const usedScatter = new Set<number>();

    graph.nodes.forEach((node, idx) => {
      const nodeNorm = normalizeMatch(node.label);
      let matchedIdx = -1;

      if (scatterPool.length > 0 && !reducedMotion) {
        for (let s = 0; s < scatterPool.length; s++) {
          if (usedScatter.has(s)) continue;
          const sn = scatterPool[s].textNorm;
          if (!sn) continue;
          if (sn === nodeNorm || sn.includes(nodeNorm.slice(0, 14)) || nodeNorm.includes(sn.slice(0, 14))) {
            matchedIdx = s;
            break;
          }
        }
        if (matchedIdx === -1) {
          const fallbackIdx = idx % scatterPool.length;
          if (!usedScatter.has(fallbackIdx)) {
            matchedIdx = fallbackIdx;
          }
        }
      }

      const targetWorld = positionsRef.current[node.id] ?? { x: 0, y: 0 };
      const targetScreenX = cx + fit.panX + targetWorld.x * fit.zoom;
      const targetScreenY = cy + fit.panY + targetWorld.y * fit.zoom;

      let startX = targetScreenX;
      let startY = targetScreenY;
      let startRot = 0;
      let startOpacity = 1;

      if (!reducedMotion && matchedIdx !== -1) {
        usedScatter.add(matchedIdx);
        const src = scatterPool[matchedIdx];
        startX = src.x;
        startY = src.y;
        startRot = src.rot;
        startOpacity = 0.96;
      } else if (!reducedMotion) {
        const sn = buildScatterNorm(node.label, idx, graph.nodes.length);
        startX = w * 0.08 + sn.xNorm * (w * 0.84);
        startY = 98 + sn.yNorm * (h - 220);
        startRot = sn.rotation;
        startOpacity = 0.65;
      }

      bodiesRef.current.set(node.id, {
        x: startX,
        y: startY,
        vx: 0,
        vy: 0,
        rot: startRot,
        vrot: 0,
        scale: reducedMotion ? 1 : 0.97,
        opacity: startOpacity,
        arcSign: idx % 2 === 0 ? 1 : -1,
        initialized: true,
      });
    });

    graphRevealStartRef.current = performance.now();

    if (reducedMotion) {
      setEdgesVisible(true);
      setHeadingsVisible(true);
      setPulsesActive(true);
      return;
    }

    setEdgesVisible(false);
    setHeadingsVisible(false);
    setPulsesActive(false);

    const tEdges = setTimeout(() => setEdgesVisible(true), 640);
    const tHeadings = setTimeout(() => {
      setHeadingsVisible(true);
      setPulsesActive(true);
    }, 880);

    return () => {
      clearTimeout(tEdges);
      clearTimeout(tHeadings);
    };
  }, [graph, graphIdentityKey, phase, reducedMotion, computeFitCamera]);

  useEffect(() => {
    if (phase !== 'SIGNAL' || !graph) return;
    if (focus15NodeId) {
      const targetPos = liveNodeWorldRef.current[focus15NodeId] ?? { x: 0, y: 0 };
      const el = containerRef.current;
      const isMobile = (el?.clientWidth ?? 1280) < 640;
      const zoom = isMobile ? 1.04 : 1.18;
      const cam = camRef.current;
      cam.targetZoom = zoom;
      cam.targetPanX = -targetPos.x * zoom;
      cam.targetPanY = -targetPos.y * zoom - (isMobile ? 22 : 18);
      if (reducedMotion) {
        cam.zoom = cam.targetZoom;
        cam.panX = cam.targetPanX;
        cam.panY = cam.targetPanY;
      }
      setZoomPct(Math.round(zoom * 100));
    } else if (!chaosView) {
      fitViewport(false);
    }
  }, [focus15NodeId, phase, graph, chaosView, reducedMotion, fitViewport]);

  // Smooth camera center when jumping from Ledger or Inspector links.
  useEffect(() => {
    if (!focusCameraRequest || !graph || phase !== 'SIGNAL') return;
    const targetPos = liveNodeWorldRef.current[focusCameraRequest.nodeId];
    if (!targetPos) return;
    const cam = camRef.current;
    const zoom = clamp(Math.max(cam.targetZoom, 0.92), MIN_SCALE, 1.35);
    cam.targetZoom = zoom;
    cam.targetPanX = -targetPos.x * zoom;
    cam.targetPanY = -targetPos.y * zoom + 12;
    if (reducedMotion) {
      cam.zoom = zoom;
      cam.panX = cam.targetPanX;
      cam.panY = cam.targetPanY;
    }
    setZoomPct(Math.round(zoom * 100));
  }, [focusCameraRequest, graph, phase, reducedMotion]);

  // Keep custom relation input synced when selecting an edge.
  useEffect(() => {
    if (!selectedEdgeId || !graph) {
      setCustomRelDraft('');
      return;
    }
    const edge = graph.edges.find((e) => e.id === selectedEdgeId);
    setCustomRelDraft(edge?.relation ?? '');
  }, [selectedEdgeId, graph]);

  useEffect(() => {
    if (chaosView) {
      setEdgesVisible(false);
      setHeadingsVisible(false);
      setPulsesActive(false);
    } else if (phase === 'SIGNAL' && graph) {
      if (reducedMotion) {
        setEdgesVisible(true);
        setHeadingsVisible(true);
        setPulsesActive(true);
      } else {
        const t1 = setTimeout(() => setEdgesVisible(true), 460);
        const t2 = setTimeout(() => {
          setHeadingsVisible(true);
          setPulsesActive(true);
        }, 720);
        return () => {
          clearTimeout(t1);
          clearTimeout(t2);
        };
      }
    }
  }, [chaosView, phase, graph, reducedMotion]);

  useEffect(() => {
    if (!rippleTrigger) return;
    ripplesRef.current.push({
      nodeId: rippleTrigger.nodeId,
      startAt: performance.now(),
      duration: reducedMotion ? 280 : 680,
    });
  }, [rippleTrigger, reducedMotion]);

  useEffect(() => {
    const updateSize = () => {
      const el = containerRef.current;
      const w = el ? el.clientWidth : window.innerWidth;
      const h = el ? el.clientHeight : window.innerHeight;
      if (!hasPointerRef.current) {
        targetBeamRef.current = { x: w * 0.5, y: h * 0.48 };
        beamRef.current = { x: w * 0.5, y: h * 0.48 };
      }
      const isCoarse =
        typeof window !== 'undefined' &&
        (window.innerWidth < 768 || window.matchMedia?.('(pointer: coarse)').matches);
      const baseCount = Math.min(64, Math.max(24, Math.round((w * h) / 28000)));
      const count = isCoarse ? Math.max(10, Math.round(baseCount * 0.4)) : baseCount;
      motesRef.current = Array.from({ length: count }, () => ({
        x: Math.random() * w,
        y: Math.random() * h,
        vx: (Math.random() - 0.5) * 0.2,
        vy: -0.04 - Math.random() * 0.12,
        radius: 0.8 + Math.random() * 1.1,
        alpha: 0.2 + Math.random() * 0.36,
      }));
    };
    updateSize();
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, []);

  // Native non-passive wheel, Safari gesture, and 2-finger pinch-to-zoom listeners.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      if (phaseRef.current !== 'SIGNAL' || chaosViewRef.current) {
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        const clampedDelta = clamp(e.deltaY, -10, 10);
        const factor = Math.exp(-clampedDelta * 0.025);
        zoomAtPoint(camRef.current.targetZoom * factor, e.clientX, e.clientY);
      } else {
        e.preventDefault();
        const cam = camRef.current;
        cam.targetPanX -= e.deltaX;
        cam.targetPanY -= e.deltaY;
        cam.panX = cam.targetPanX;
        cam.panY = cam.targetPanY;
      }
    };

    const onGesture = (e: Event) => {
      e.preventDefault();
    };

    let pinchStartDist = 0;
    let pinchStartZoom = 1;

    const onTouchStart = (e: TouchEvent) => {
      if (phaseRef.current !== 'SIGNAL' || chaosViewRef.current) return;
      if (e.touches.length === 2) {
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        pinchStartDist = Math.max(10, Math.hypot(dx, dy));
        pinchStartZoom = camRef.current.targetZoom;
        panDragRef.current.active = false;
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (phaseRef.current !== 'SIGNAL' || chaosViewRef.current) return;
      if (e.touches.length === 2 && pinchStartDist > 0) {
        e.preventDefault();
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const dist = Math.hypot(dx, dy);
        const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        zoomAtPoint(pinchStartZoom * (dist / pinchStartDist), midX, midY);
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        pinchStartDist = 0;
      }
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('gesturestart', onGesture, { passive: false });
    el.addEventListener('gesturechange', onGesture, { passive: false });
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('gesturestart', onGesture);
      el.removeEventListener('gesturechange', onGesture);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
    };
  }, [zoomAtPoint]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (phaseRef.current !== 'SIGNAL' || chaosViewRef.current) return;
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }
      if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') {
        e.preventDefault();
        zoomAtPoint(camRef.current.targetZoom * 1.15);
      } else if (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract') {
        e.preventDefault();
        zoomAtPoint(camRef.current.targetZoom * 0.87);
      } else if (e.key === '0' || e.code === 'Numpad0') {
        e.preventDefault();
        fitViewport();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [zoomAtPoint, fitViewport]);

  // SINGLE 60FPS RAF LOOP — zero React state updates per frame.
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();

    const getSafeRect = (w: number, h: number) => {
      const padX = Math.max(28, w * 0.06);
      const padTop = 86;
      const padBottom = 128;
      return {
        left: padX,
        top: padTop,
        width: Math.max(160, w - padX * 2),
        height: Math.max(180, h - padTop - padBottom),
      };
    };

    const tick = (now: number) => {
      const rawDt = (now - lastTime) * 0.001;
      lastTime = now;
      const dt = Math.min(0.05, Math.max(0.004, rawDt));

      const container = containerRef.current;
      const canvas = canvasRef.current;
      if (!container || !canvas) {
        rafId = requestAnimationFrame(tick);
        return;
      }

      const w = container.clientWidth;
      const h = container.clientHeight;
      const cx = w * 0.5;
      const cy = h * 0.5;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        rafId = requestAnimationFrame(tick);
        return;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const curPhase = phaseRef.current;
      const isChaos = chaosViewRef.current && curPhase === 'SIGNAL';
      const isDarkMode = curPhase === 'SWEEP' || isChaos;
      const isOrganizing = curPhase === 'ORGANIZING';
      const isFlood = floodlightRef.current;
      const isReduced = reducedMotionRef.current;
      const g = graphRef.current;
      const timeSec = now * 0.001;

      const cam = camRef.current;
      const camLerp = isReduced ? 1 : 1 - Math.exp(-8.5 * dt);
      cam.panX += (cam.targetPanX - cam.panX) * camLerp;
      cam.panY += (cam.targetPanY - cam.panY) * camLerp;
      cam.zoom += (cam.targetZoom - cam.zoom) * camLerp;

      if (worldLayerRef.current) {
        worldLayerRef.current.style.transform = `translate3d(${(cx + cam.panX).toFixed(2)}px, ${(cy + cam.panY).toFixed(2)}px, 0) scale(${cam.zoom.toFixed(4)})`;
      }

      // Gentle figure-eight spotlight drift on touch/mobile until the user touches & drags it.
      const isTouchCapable = w < 768 || (typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches);
      if (isDarkMode && !isFlood && !hasPointerRef.current && !isReduced && isTouchCapable) {
        targetBeamRef.current = {
          x: cx + Math.sin(timeSec * 0.52) * Math.min(180, w * 0.34),
          y: cy + Math.sin(timeSec * 1.04) * Math.min(140, h * 0.2),
        };
      }

      const beam = beamRef.current;
      const beamTarget = targetBeamRef.current;
      beam.x += (beamTarget.x - beam.x) * 0.14;
      beam.y += (beamTarget.y - beam.y) * 0.14;
      container.style.setProperty('--beam-x', `${beam.x.toFixed(1)}px`);
      container.style.setProperty('--beam-y', `${beam.y.toFixed(1)}px`);

      const safe = getSafeRect(w, h);
      const showGraphCards = Boolean(g && (curPhase === 'SIGNAL' || curPhase === 'ORGANIZING'));
      const litPoints: Array<{ x: number; y: number; intensity: number; rot: number; el: HTMLDivElement | null }> = [];
      let closestIdx = -1;
      let closestDist = 175;

      if (!showGraphCards) {
        const items = fragmentItemsRef.current;
        const orgElapsed =
          isOrganizing && organizeStartRef.current !== null ? now - organizeStartRef.current : 0;
        const liftProgress = isOrganizing ? clamp(orgElapsed / 200, 0, 1) : 0;
        const nextScatter: Array<{ textNorm: string; x: number; y: number; rot: number }> = [];

        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          const sn = item.scatter;
          const driftX =
            isReduced || isOrganizing
              ? 0
              : Math.sin(timeSec * sn.driftSpeed + sn.driftPhase) * sn.driftAmpX;
          const driftY =
            isReduced || isOrganizing
              ? 0
              : Math.cos(timeSec * sn.driftSpeed * 0.85 + sn.driftPhase) * sn.driftAmpY;

          const tx = safe.left + sn.xNorm * safe.width + driftX;
          const ty = safe.top + sn.yNorm * safe.height + driftY;
          const trot = isOrganizing ? sn.rotation * (1 - liftProgress) : sn.rotation;

          let body = bodiesRef.current.get(item.key);
          if (!body || !body.initialized) {
            body = {
              x: tx,
              y: ty,
              vx: 0,
              vy: 0,
              rot: trot,
              vrot: 0,
              scale: 1,
              opacity: 0.16,
              arcSign: i % 2 === 0 ? 1 : -1,
              initialized: true,
            };
            bodiesRef.current.set(item.key, body);
          }

          body.x = tx;
          body.y = ty;
          body.rot = trot;
          nextScatter.push({ textNorm: item.textNorm, x: body.x, y: body.y, rot: body.rot });

          const dist = Math.hypot(body.x - beam.x, body.y - beam.y);
          const beamIntensity = clamp(1 - Math.pow(dist / 270, 1.55), 0, 1);
          const intensity = isOrganizing
            ? Math.max(liftProgress, beamIntensity)
            : isFlood
              ? Math.max(0.86, beamIntensity)
              : beamIntensity;

          if (!isOrganizing && !isFlood && dist < closestDist) {
            closestDist = dist;
            closestIdx = i;
          }

          const el = cardRefs.current[item.key];
          litPoints.push({ x: body.x, y: body.y, intensity, rot: body.rot, el });

          if (el) {
            const opacity = isOrganizing
              ? 0.2 + Math.max(liftProgress, beamIntensity) * 0.8
              : 0.16 + intensity * 0.84;
            const scale = isOrganizing ? 1 + (1 - liftProgress) * 0.02 : 0.99 + intensity * 0.015;
            el.style.transform = `translate3d(${body.x.toFixed(1)}px, ${body.y.toFixed(1)}px, 0) translate(-50%, -50%) rotate(${body.rot.toFixed(2)}deg) scale(${scale.toFixed(3)})`;
            el.style.opacity = opacity.toFixed(3);
            el.style.borderColor =
              isOrganizing && item.previewKind === 'blocker'
                ? 'rgba(217, 107, 107, 0.55)'
                : intensity > 0.3
                  ? `rgba(244, 242, 236, ${(0.09 + intensity * 0.22).toFixed(3)})`
                  : 'rgba(244, 242, 236, 0.08)';
            el.style.color =
              intensity > 0.22
                ? `rgba(244, 242, 236, ${(0.58 + intensity * 0.42).toFixed(3)})`
                : 'rgba(244, 242, 236, 0.36)';
          }
        }

        lastScatterRef.current = nextScatter;
      } else if (g) {
        const revealElapsed =
          graphRevealStartRef.current !== null ? now - graphRevealStartRef.current : 9999;
        const draggingId = nodeDragRef.current?.id ?? null;
        const focusedId = focus15NodeIdRef.current;
        const topSet = focusTopIdsRef.current;
        const curFilter = filterRef.current;
        const selId = selectedNodeIdRef.current;

        const targetScreenMap: Record<string, { x: number; y: number; rot: number }> = {};

        for (let i = 0; i < g.nodes.length; i++) {
          const node = g.nodes[i];
          const sn =
            nodeScatterMapRef.current.get(node.id) ??
            buildScatterNorm(node.label, i, g.nodes.length);

          if (isChaos) {
            const driftX = isReduced
              ? 0
              : Math.sin(timeSec * sn.driftSpeed + sn.driftPhase) * sn.driftAmpX;
            const driftY = isReduced
              ? 0
              : Math.cos(timeSec * sn.driftSpeed * 0.85 + sn.driftPhase) * sn.driftAmpY;
            targetScreenMap[node.id] = {
              x: safe.left + sn.xNorm * safe.width + driftX,
              y: safe.top + sn.yNorm * safe.height + driftY,
              rot: sn.rotation,
            };
          } else {
            const wp = liveNodeWorldRef.current[node.id] ?? { x: 0, y: 0 };
            targetScreenMap[node.id] = {
              x: cx + cam.panX + wp.x * cam.zoom,
              y: cy + cam.panY + wp.y * cam.zoom,
              rot: 0,
            };
          }
        }

        const stiffness = isChaos ? 78 : 140;
        const damping = isChaos ? 13.5 : 20;
        const activeBodies: Array<{ id: string; body: BodyState }> = [];

        for (let i = 0; i < g.nodes.length; i++) {
          const node = g.nodes[i];
          const target = targetScreenMap[node.id];
          let body = bodiesRef.current.get(node.id);
          if (!body || !body.initialized) {
            body = {
              x: target.x,
              y: target.y,
              vx: 0,
              vy: 0,
              rot: target.rot,
              vrot: 0,
              scale: 1,
              opacity: 1,
              arcSign: i % 2 === 0 ? 1 : -1,
              initialized: true,
            };
            bodiesRef.current.set(node.id, body);
          }

          if (draggingId === node.id || isReduced) {
            body.x = target.x;
            body.y = target.y;
            body.vx = 0;
            body.vy = 0;
            body.rot = target.rot;
            body.vrot = 0;
          } else {
            const staggerMs = isChaos ? 0 : Math.min(i * 20, 380);
            const activeSpring = revealElapsed >= staggerMs || isChaos;

            if (activeSpring) {
              const dx = target.x - body.x;
              const dy = target.y - body.y;
              const dist = Math.hypot(dx, dy);

              let arcX = 0;
              let arcY = 0;
              if (!isChaos && dist > 60 && revealElapsed < 760) {
                const inv = 1 / (dist || 1);
                const strength = Math.min(165, dist * 0.38) * body.arcSign;
                arcX = -dy * inv * strength;
                arcY = dx * inv * strength;
              }

              const ax = (dx + arcX * 0.32) * stiffness - body.vx * damping;
              const ay = (dy + arcY * 0.32) * stiffness - body.vy * damping;
              body.vx += ax * dt;
              body.vy += ay * dt;
              body.x += body.vx * dt;
              body.y += body.vy * dt;

              const arot = (target.rot - body.rot) * 115 - body.vrot * 16;
              body.vrot += arot * dt;
              body.rot += body.vrot * dt;
            } else {
              body.rot += (0 - body.rot) * Math.min(1, dt * 8);
            }
          }

          activeBodies.push({ id: node.id, body });
        }

        if (!isChaos && !draggingId && !isReduced && revealElapsed > 120 && revealElapsed < 960) {
          const minDx = NODE_W * cam.zoom + 12;
          const minDy = NODE_H * cam.zoom + 12;
          for (let i = 0; i < activeBodies.length; i++) {
            for (let j = i + 1; j < activeBodies.length; j++) {
              const a = activeBodies[i].body;
              const b = activeBodies[j].body;
              const dx = b.x - a.x || 0.5;
              const dy = b.y - a.y || 0.5;
              const overlapX = minDx - Math.abs(dx);
              const overlapY = minDy - Math.abs(dy);
              if (overlapX > 0 && overlapY > 0) {
                const push = Math.min(14, Math.min(overlapX, overlapY) * 0.14);
                if (overlapX < overlapY) {
                  const s = dx >= 0 ? 1 : -1;
                  a.x -= s * push;
                  b.x += s * push;
                } else {
                  const s = dy >= 0 ? 1 : -1;
                  a.y -= s * push;
                  b.y += s * push;
                }
              }
            }
          }
        }

        for (let i = 0; i < g.nodes.length; i++) {
          const node = g.nodes[i];
          const body = bodiesRef.current.get(node.id);
          const el = cardRefs.current[node.id];
          if (!body || !el) continue;

          if (isChaos) {
            const dist = Math.hypot(body.x - beam.x, body.y - beam.y);
            const beamIntensity = clamp(1 - Math.pow(dist / 270, 1.55), 0, 1);
            const intensity = isFlood ? Math.max(0.86, beamIntensity) : beamIntensity;
            if (!isFlood && dist < closestDist) {
              closestDist = dist;
              closestIdx = litPoints.length;
            }
            litPoints.push({ x: body.x, y: body.y, intensity, rot: body.rot, el });

            const targetOpacity = 0.16 + intensity * 0.84;
            body.opacity += (targetOpacity - body.opacity) * Math.min(1, dt * 12);
            const cardScale = 0.96 + intensity * 0.03;
            el.style.transform = `translate3d(${body.x.toFixed(2)}px, ${body.y.toFixed(2)}px, 0) translate(-50%, -50%) rotate(${body.rot.toFixed(2)}deg) scale(${cardScale.toFixed(3)})`;
            el.style.opacity = body.opacity.toFixed(3);
          } else {
            let visible = true;
            if (focusedId) {
              visible = node.id === focusedId;
            } else if (topSet) {
              visible = topSet.has(node.id);
            } else if (curFilter === 'actions') {
              visible = node.isAction;
            } else if (curFilter === 'routine_due') {
              const cl = g.clusters.find((c) => c.id === node.clusterId);
              visible = cl?.kind === 'routine' && isRoutineDueToday(node.routine);
            } else if (curFilter !== 'all') {
              visible = node.clusterId === curFilter;
            }

            const targetOpacity = focusedId
              ? visible
                ? 1
                : 0.1
              : visible
                ? 1
                : 0.14;
            body.opacity += (targetOpacity - body.opacity) * Math.min(1, dt * 10);

            const targetScale =
              selId === node.id ? cam.zoom * 1.015 : focusedId && visible ? cam.zoom * 1.04 : cam.zoom;
            body.scale =
              draggingId === node.id
                ? cam.zoom
                : body.scale + (targetScale - body.scale) * Math.min(1, dt * 12);

            el.style.transform = `translate3d(${body.x.toFixed(2)}px, ${body.y.toFixed(2)}px, 0) translate(-50%, -50%) rotate(${body.rot.toFixed(2)}deg) scale(${body.scale.toFixed(4)})`;
            el.style.opacity = body.opacity.toFixed(3);
          }
        }
      }

      // Subtle thin warm connection lines between nearby illuminated thoughts in SWEEP / Chaos.
      if (isDarkMode) {
        ctx.save();
        ctx.lineWidth = 0.85;
        for (let i = 0; i < litPoints.length; i++) {
          const a = litPoints[i];
          if (a.intensity < 0.24) continue;
          for (let j = i + 1; j < litPoints.length; j++) {
            const b = litPoints[j];
            if (b.intensity < 0.24) continue;
            const dist = Math.hypot(a.x - b.x, a.y - b.y);
            if (dist <= 230) {
              const proximity = 1 - dist / 230;
              const alpha = Math.min(a.intensity, b.intensity) * proximity * 0.38;
              if (alpha > 0.03) {
                ctx.setLineDash(dist > 140 ? [3, 5] : []);
                ctx.strokeStyle = `rgba(255, 246, 224, ${alpha.toFixed(3)})`;
                ctx.beginPath();
                ctx.moveTo(a.x, a.y);
                ctx.lineTo(b.x, b.y);
                ctx.stroke();
              }
            }
          }
        }
        ctx.restore();
      }

      // Warm tungsten flashlight beam gently fading into #0B0B0A.
      if (isDarkMode && !isFlood) {
        const outer = ctx.createRadialGradient(beam.x, beam.y, 10, beam.x, beam.y, 320);
        outer.addColorStop(0, 'rgba(255, 246, 224, 0.14)');
        outer.addColorStop(0.42, 'rgba(255, 238, 198, 0.06)');
        outer.addColorStop(0.76, 'rgba(130, 102, 68, 0.018)');
        outer.addColorStop(1, 'rgba(11, 11, 10, 0)');
        ctx.fillStyle = outer;
        ctx.fillRect(0, 0, w, h);

        const inner = ctx.createRadialGradient(beam.x, beam.y, 0, beam.x, beam.y, 125);
        inner.addColorStop(0, 'rgba(255, 248, 228, 0.11)');
        inner.addColorStop(0.6, 'rgba(255, 246, 224, 0.03)');
        inner.addColorStop(1, 'rgba(255, 246, 224, 0)');
        ctx.fillStyle = inner;
        ctx.beginPath();
        ctx.arc(beam.x, beam.y, 125, 0, Math.PI * 2);
        ctx.fill();
      } else if (isDarkMode && isFlood) {
        const ambient = ctx.createRadialGradient(
          w * 0.5,
          h * 0.48,
          40,
          w * 0.5,
          h * 0.48,
          Math.max(w, h) * 0.72
        );
        ambient.addColorStop(0, 'rgba(255, 246, 224, 0.09)');
        ambient.addColorStop(1, 'rgba(20, 20, 19, 0.42)');
        ctx.fillStyle = ambient;
        ctx.fillRect(0, 0, w, h);
      }

      // Soft warm dust motes drifting inside the beam.
      if (!isReduced && isDarkMode) {
        for (const mote of motesRef.current) {
          mote.x += mote.vx;
          mote.y += mote.vy;
          if (mote.y < -8) {
            mote.y = h + 8;
            mote.x = Math.random() * w;
          }
          if (mote.x < -8) mote.x = w + 8;
          if (mote.x > w + 8) mote.x = -8;

          const dist = Math.hypot(mote.x - beam.x, mote.y - beam.y);
          const vis = isFlood ? 0.24 : clamp(1 - Math.pow(dist / 260, 1.45), 0, 1);
          if (vis > 0.04) {
            ctx.fillStyle = `rgba(255, 246, 224, ${(mote.alpha * vis).toFixed(3)})`;
            ctx.beginPath();
            ctx.arc(mote.x, mote.y, mote.radius, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // Beat 1 soft warm wave on organize.
      if (isOrganizing && organizeStartRef.current !== null && !isReduced) {
        const waveProgress = clamp((now - organizeStartRef.current) / 360, 0, 1);
        if (waveProgress < 1) {
          const eased = 1 - Math.pow(1 - waveProgress, 3);
          const origin = ignitionOriginRef.current;
          const maxRadius =
            Math.hypot(Math.max(origin.x, w - origin.x), Math.max(origin.y, h - origin.y)) * 1.15;
          const radius = Math.max(10, eased * maxRadius);

          const wash = ctx.createRadialGradient(origin.x, origin.y, 0, origin.x, origin.y, radius);
          wash.addColorStop(0, 'rgba(255, 246, 224, 0.08)');
          wash.addColorStop(0.78, 'rgba(20, 20, 19, 0.26)');
          wash.addColorStop(0.96, 'rgba(242, 100, 48, 0.18)');
          wash.addColorStop(1, 'rgba(11, 11, 10, 0)');
          ctx.fillStyle = wash;
          ctx.fillRect(0, 0, w, h);

          ctx.strokeStyle = `rgba(242, 100, 48, ${((1 - waveProgress * 0.6) * 0.6).toFixed(3)})`;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(origin.x, origin.y, radius, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      // Soft sage completion ripple.
      if (ripplesRef.current.length > 0) {
        const alive: RippleRing[] = [];
        for (const r of ripplesRef.current) {
          const p = (now - r.startAt) / r.duration;
          if (p >= 1) continue;
          alive.push(r);
          const body = bodiesRef.current.get(r.nodeId);
          if (!body) continue;
          const eased = 1 - Math.pow(1 - p, 3);
          const radius = isReduced ? 68 : 30 + eased * 118;
          const alpha = (1 - p) * (isReduced ? 0.4 : 0.65);
          ctx.strokeStyle = `rgba(94, 168, 138, ${alpha.toFixed(3)})`;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(body.x, body.y, radius, 0, Math.PI * 2);
          ctx.stroke();
        }
        ripplesRef.current = alive;
      }

      // Live edge path update during drag.
      if (nodeDragRef.current?.id && g) {
        const idsList = g.nodes.map((n) => n.id);
        for (let i = 0; i < g.edges.length; i++) {
          const edge = g.edges[i];
          const pathEl = edgePathRefs.current[i];
          const hitEl = edgeHitRefs.current[i];
          if (!pathEl) continue;
          const a = liveNodeWorldRef.current[edge.from];
          const b = liveNodeWorldRef.current[edge.to];
          if (!a || !b) continue;
          const d = buildCurvedEdgePath(a, b, edge.from, edge.to, liveNodeWorldRef.current, idsList);
          pathEl.setAttribute('d', d);
          if (hitEl) hitEl.setAttribute('d', d);
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const clusterGroups = useMemo(() => {
    if (!graph) return [];
    return graph.clusters
      .map((cluster) => {
        const memberNodes = graph.nodes.filter((n) => n.clusterId === cluster.id);
        const memberPos = memberNodes
          .map((n) => positions[n.id])
          .filter((p): p is NodePosition => Boolean(p));
        if (memberPos.length === 0) return null;
        const minX = Math.min(...memberPos.map((p) => p.x - NODE_W / 2));
        const maxX = Math.max(...memberPos.map((p) => p.x + NODE_W / 2));
        const minTop = Math.min(...memberPos.map((p) => p.y - NODE_H / 2));
        return {
          cluster,
          count: memberNodes.length,
          cx: (minX + maxX) / 2,
          spanW: Math.max(NODE_W, maxX - minX),
          labelY: minTop - 42,
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
  }, [graph, positions]);

  const updatePointer = (clientX: number, clientY: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    hasPointerRef.current = true;
    targetBeamRef.current = {
      x: clientX - rect.left,
      y: clientY - rect.top,
    };
  };

  const handleContainerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    lastTouchRef.current = e.pointerType === 'touch';
    updatePointer(e.clientX, e.clientY);

    if (phase !== 'SIGNAL' || chaosView) return;
    if (e.target !== e.currentTarget && !(e.target as HTMLElement).dataset.panSurface) {
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    panDragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      basePanX: camRef.current.targetPanX,
      basePanY: camRef.current.targetPanY,
    };
  };

  const screenToWorld = (clientX: number, clientY: number): NodePosition => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const cam = camRef.current;
    return {
      x: (sx - rect.width / 2 - cam.panX) / cam.zoom,
      y: (sy - rect.height / 2 - cam.panY) / cam.zoom,
    };
  };

  const findNearestCardId = (worldPt: NodePosition, excludeId?: string): string | null => {
    if (!graph) return null;
    let bestId: string | null = null;
    let bestDist = Infinity;
    for (const n of graph.nodes) {
      if (n.id === excludeId) continue;
      const p = liveNodeWorldRef.current[n.id];
      if (!p) continue;
      const inside =
        Math.abs(worldPt.x - p.x) <= NODE_W / 2 + 28 &&
        Math.abs(worldPt.y - p.y) <= NODE_H / 2 + 28;
      if (inside) {
        const d = Math.hypot(worldPt.x - p.x, worldPt.y - p.y);
        if (d < bestDist) {
          bestDist = d;
          bestId = n.id;
        }
      }
    }
    return bestId;
  };

  const handleContainerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    lastTouchRef.current = e.pointerType === 'touch';
    updatePointer(e.clientX, e.clientY);

    if (portDragRef.current) {
      const wp = screenToWorld(e.clientX, e.clientY);
      const snapTargetId = findNearestCardId(wp, portDragRef.current.sourceId);
      const snapPos = snapTargetId ? liveNodeWorldRef.current[snapTargetId] : null;
      setPortDrag({
        ...portDragRef.current,
        currX: snapPos ? snapPos.x : wp.x,
        currY: snapPos ? snapPos.y : wp.y,
        snapTargetId,
      });
      return;
    }

    if (rewireDragRef.current) {
      const wp = screenToWorld(e.clientX, e.clientY);
      const edge = graph?.edges.find((ed) => ed.id === rewireDragRef.current?.edgeId);
      const otherId = edge
        ? rewireDragRef.current.end === 'from'
          ? edge.to
          : edge.from
        : undefined;
      const snapTargetId = findNearestCardId(wp, otherId);
      const snapPos = snapTargetId ? liveNodeWorldRef.current[snapTargetId] : null;
      setRewireDrag({
        ...rewireDragRef.current,
        currX: snapPos ? snapPos.x : wp.x,
        currY: snapPos ? snapPos.y : wp.y,
        snapTargetId,
      });
      return;
    }

    if (nodeDragRef.current) {
      const drag = nodeDragRef.current;
      const dx = (e.clientX - drag.startX) / camRef.current.zoom;
      const dy = (e.clientY - drag.startY) / camRef.current.zoom;
      if (Math.hypot(dx, dy) > 3) drag.moved = true;
      liveNodeWorldRef.current = {
        ...liveNodeWorldRef.current,
        [drag.id]: {
          x: drag.baseWorldX + dx,
          y: drag.baseWorldY + dy,
        },
      };
      return;
    }

    if (panDragRef.current.active) {
      const ps = panDragRef.current;
      const nextX = ps.basePanX + (e.clientX - ps.startX);
      const nextY = ps.basePanY + (e.clientY - ps.startY);
      camRef.current.targetPanX = nextX;
      camRef.current.targetPanY = nextY;
      camRef.current.panX = nextX;
      camRef.current.panY = nextY;
    }
  };

  const handleContainerPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (portDragRef.current) {
      const active = portDragRef.current;
      setPortDrag(null);
      if (active.snapTargetId) {
        onAddEdge(active.sourceId, active.snapTargetId);
      } else {
        const dist = Math.hypot(active.currX - active.startX, active.currY - active.startY);
        if (dist > 45) {
          const rect = containerRef.current?.getBoundingClientRect();
          setSpawnPrompt({
            sourceId: active.sourceId,
            worldX: active.currX,
            worldY: active.currY,
            screenX: rect ? clamp(e.clientX - rect.left, 80, rect.width - 180) : e.clientX,
            screenY: rect ? clamp(e.clientY - rect.top, 80, rect.height - 120) : e.clientY,
          });
        }
      }
      return;
    }

    if (rewireDragRef.current) {
      const active = rewireDragRef.current;
      setRewireDrag(null);
      onRewireEdge(active.edgeId, active.end, active.snapTargetId);
      return;
    }

    if (nodeDragRef.current) {
      const finished = nodeDragRef.current;
      nodeDragRef.current = null;
      setDraggingNodeId(null);
      if (finished.moved) {
        onPositionsChange({ ...liveNodeWorldRef.current }, true);
      } else if (linkMode) {
        onLinkClickNode(finished.id, e.shiftKey);
      } else {
        onSelectEdge(null);
        onSelectNode(finished.id);
      }
    }
    panDragRef.current.active = false;
  };

  const startNodeDrag = (e: React.PointerEvent<HTMLDivElement>, nodeId: string) => {
    if (phase !== 'SIGNAL' || chaosView || inlineEditId === nodeId) return;
    if (e.button === 2) return;
    e.stopPropagation();
    setCardMenu(null);
    setSpawnPrompt(null);
    const wp = liveNodeWorldRef.current[nodeId] ?? { x: 0, y: 0 };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDraggingNodeId(nodeId);
    nodeDragRef.current = {
      id: nodeId,
      startX: e.clientX,
      startY: e.clientY,
      baseWorldX: wp.x,
      baseWorldY: wp.y,
      moved: false,
    };
  };

  const startPortDrag = (
    e: React.PointerEvent<HTMLButtonElement>,
    sourceId: string,
    port: 'top' | 'right' | 'bottom' | 'left'
  ) => {
    e.stopPropagation();
    e.preventDefault();
    const wp = liveNodeWorldRef.current[sourceId];
    if (!wp) return;
    const offset =
      port === 'top'
        ? { x: 0, y: -NODE_H / 2 }
        : port === 'bottom'
          ? { x: 0, y: NODE_H / 2 }
          : port === 'left'
            ? { x: -NODE_W / 2, y: 0 }
            : { x: NODE_W / 2, y: 0 };
    setCardMenu(null);
    setSpawnPrompt(null);
    setPortDrag({
      sourceId,
      startX: wp.x + offset.x,
      startY: wp.y + offset.y,
      currX: wp.x + offset.x,
      currY: wp.y + offset.y,
      snapTargetId: null,
    });
  };

  const handleBackgroundClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (phase !== 'SIGNAL' || chaosView) return;
    if (e.target === e.currentTarget || (e.target as HTMLElement).dataset.panSurface) {
      onSelectNode(null);
      onSelectEdge(null);
      setCardMenu(null);
      setSpawnPrompt(null);
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (lastTouchRef.current) return;
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    if (phase === 'SWEEP') {
      onIgniteAt({ x: sx, y: sy });
      return;
    }
    if (
      phase === 'SIGNAL' &&
      !chaosView &&
      !focus15NodeId &&
      (e.target === e.currentTarget || (e.target as HTMLElement).dataset.panSurface)
    ) {
      const cam = camRef.current;
      const worldX = (sx - rect.width / 2 - cam.panX) / cam.zoom;
      const worldY = (sy - rect.height / 2 - cam.panY) / cam.zoom;
      onDoubleClickAdd(worldX, worldY);
    }
  };

  const isDarkSurface = phase === 'SWEEP' || (phase === 'SIGNAL' && chaosView);
  const showGraphCards = Boolean(graph && (phase === 'SIGNAL' || phase === 'ORGANIZING'));
  const maxFragmentWidth =
    typeof window !== 'undefined' && window.innerWidth < 640 ? 156 : 212;

  const ringRadius = 156;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringProgress =
    focus15TotalSec > 0 ? clamp(focus15RemainingSec / focus15TotalSec, 0, 1) : 0;
  const ringDashOffset = ringCircumference * (1 - ringProgress);

  const selectedEdge = useMemo(
    () => (selectedEdgeId && graph ? graph.edges.find((ed) => ed.id === selectedEdgeId) ?? null : null),
    [selectedEdgeId, graph]
  );

  return (
    <div
      ref={containerRef}
      onPointerDown={handleContainerPointerDown}
      onPointerMove={handleContainerPointerMove}
      onPointerUp={handleContainerPointerUp}
      onPointerCancel={handleContainerPointerUp}
      onClick={handleBackgroundClick}
      onDoubleClick={handleDoubleClick}
      className={`relative h-full w-full overflow-hidden select-none transition-colors duration-500 ${
        isDarkSurface
          ? 'cursor-crosshair'
          : 'warm-canvas-bg cursor-grab active:cursor-grabbing'
      }`}
      style={{
        touchAction: 'none',
        backgroundColor: isDarkSurface ? '#0B0B0A' : '#141413',
      }}
      data-pan-surface="true"
      aria-label="Interactive Void to Signal map"
    >
      <FilmGrainOverlay />

      {/* Whisper-soft dot pattern revealed inside the warm flashlight beam */}
      <div
        className="pointer-events-none absolute inset-0 void-dot-field transition-opacity duration-500"
        style={{
          opacity: isDarkSurface ? (floodlight ? 0.35 : 0.72) : 0,
          maskImage:
            isDarkSurface && !floodlight
              ? 'radial-gradient(circle 300px at var(--beam-x, 50%) var(--beam-y, 50%), rgba(0,0,0,1), transparent)'
              : 'none',
          WebkitMaskImage:
            isDarkSurface && !floodlight
              ? 'radial-gradient(circle 300px at var(--beam-x, 50%) var(--beam-y, 50%), rgba(0,0,0,1), transparent)'
              : 'none',
        }}
      />

      {/* World-space SVG layer: quiet connection lines & cluster labels */}
      <div
        ref={worldLayerRef}
        className="pointer-events-none absolute left-0 top-0"
        style={{
          transformOrigin: '0 0',
          opacity: showGraphCards && !chaosView ? 1 : 0,
          transition: 'opacity 240ms ease',
        }}
      >
        {graph && (
          <>
            <svg
              className="pointer-events-none absolute overflow-visible"
              style={{ left: 0, top: 0, width: 1, height: 1 }}
            >
              <defs>
                <marker
                  id="warm-arrow"
                  viewBox="0 0 8 8"
                  refX="6"
                  refY="4"
                  markerWidth="5"
                  markerHeight="5"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 6 4 L 0 7" fill="none" stroke="rgba(244,242,236,0.34)" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
                </marker>
                <marker
                  id="warm-arrow-accent"
                  viewBox="0 0 8 8"
                  refX="6"
                  refY="4"
                  markerWidth="5"
                  markerHeight="5"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 6 4 L 0 7" fill="none" stroke="#F26430" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
                </marker>
                <marker
                  id="warm-arrow-blocker"
                  viewBox="0 0 8 8"
                  refX="6"
                  refY="4"
                  markerWidth="5"
                  markerHeight="5"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 6 4 L 0 7" fill="none" stroke="#D96B6B" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
                </marker>
              </defs>

              {edgesVisible &&
                graph.edges.map((edge, idx) => {
                  const a = positions[edge.from];
                  const b = positions[edge.to];
                  if (!a || !b) return null;

                  const fromNode = nodeById.get(edge.from);
                  const fromCluster = fromNode ? clusterById.get(fromNode.clusterId) : undefined;
                  const isBlockerEdge =
                    fromCluster?.kind === 'blocker' ||
                    edge.relation.toLowerCase().includes('block');
                  const activeFrom = isNodeVisible(edge.from);
                  const activeTo = isNodeVisible(edge.to);
                  const isEdgeSel = selectedEdgeId === edge.id;
                  const isEdgeHover = hoveredEdgeId === edge.id;
                  const focusNode = hoveredNodeId ?? selectedNodeId;
                  const touchesFocus =
                    focusNode === edge.from || focusNode === edge.to;

                  const strokeColor =
                    isEdgeSel || isEdgeHover || touchesFocus
                      ? '#F26430'
                      : isBlockerEdge
                        ? 'rgba(217, 107, 107, 0.45)'
                        : 'rgba(244, 242, 236, 0.16)';

                  const arrowMarker =
                    isEdgeSel || isEdgeHover || touchesFocus
                      ? 'url(#warm-arrow-accent)'
                      : isBlockerEdge
                        ? 'url(#warm-arrow-blocker)'
                        : 'url(#warm-arrow)';

                  const geom = computeCurvedEdgeGeometry(
                    a,
                    b,
                    edge.from,
                    edge.to,
                    positions,
                    nodeIds
                  );
                  const pathOpacity = focus15NodeId
                    ? 0.08
                    : isEdgeSel || isEdgeHover
                      ? 1
                      : focusTopIds
                        ? activeFrom && activeTo
                          ? 0.9
                          : 0.08
                        : focusNode
                          ? touchesFocus
                            ? 0.95
                            : 0.12
                          : activeFrom && activeTo
                            ? 0.85
                            : 0.1;

                  const isBeingRewired = rewireDrag?.edgeId === edge.id;

                  return (
                    <g
                      key={edge.id}
                      style={{
                        opacity: isBeingRewired ? 0.2 : pathOpacity,
                        transition: 'opacity 180ms ease',
                      }}
                    >
                      <path
                        ref={(el) => {
                          edgePathRefs.current[idx] = el;
                        }}
                        d={geom.d}
                        fill="none"
                        stroke={strokeColor}
                        strokeWidth={isEdgeSel ? 2.2 : isEdgeHover || touchesFocus ? 1.6 : 1.15}
                        markerStart={edge.bidirectional ? arrowMarker : undefined}
                        markerEnd={arrowMarker}
                        pathLength={1}
                        className={!reducedMotion ? 'animate-edge-draw' : undefined}
                        style={
                          !reducedMotion
                            ? { animationDelay: `${Math.min(idx * 22, 220)}ms` }
                            : undefined
                        }
                      />

                      {/* Wide invisible touch/click target */}
                      <path
                        ref={(el) => {
                          edgeHitRefs.current[idx] = el;
                        }}
                        d={geom.d}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={20}
                        style={{ pointerEvents: 'stroke', cursor: 'pointer' }}
                        onPointerEnter={() => setHoveredEdgeId(edge.id)}
                        onPointerLeave={() =>
                          setHoveredEdgeId((prev) => (prev === edge.id ? null : prev))
                        }
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectNode(null);
                          onSelectEdge(edge.id);
                        }}
                      />

                      {/* Optional edge relation label */}
                      {(showEdgeLabels || isEdgeHover || touchesFocus) && !isEdgeSel && (
                        <g transform={`translate(${geom.midX}, ${geom.midY})`}>
                          <rect
                            x={-Math.max(26, edge.relation.length * 3.6 + 8)}
                            y={-10}
                            width={Math.max(52, edge.relation.length * 7.2 + 16)}
                            height={20}
                            rx={6}
                            fill="#1C1C1A"
                            stroke={touchesFocus ? 'rgba(242,100,48,0.55)' : 'rgba(244,242,236,0.12)'}
                            strokeWidth={0.9}
                          />
                          <text
                            textAnchor="middle"
                            dominantBaseline="central"
                            fontFamily='"Hanken Grotesk", system-ui, sans-serif'
                            fontSize="10.5"
                            fontWeight="500"
                            fill={touchesFocus ? '#F26430' : '#F4F2EC'}
                          >
                            {edge.relation}
                          </text>
                        </g>
                      )}

                      {/* Rewireable endpoint handles on selected edge */}
                      {isEdgeSel && (
                        <>
                          <circle
                            cx={a.x}
                            cy={a.y}
                            r={8}
                            fill="#1C1C1A"
                            stroke="#F26430"
                            strokeWidth={2}
                            style={{ pointerEvents: 'all', cursor: 'crosshair' }}
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              setRewireDrag({
                                edgeId: edge.id,
                                end: 'from',
                                fixedX: b.x,
                                fixedY: b.y,
                                currX: a.x,
                                currY: a.y,
                                snapTargetId: null,
                              });
                            }}
                          />
                          <circle
                            cx={b.x}
                            cy={b.y}
                            r={8}
                            fill="#F26430"
                            stroke="#0B0B0A"
                            strokeWidth={1.6}
                            style={{ pointerEvents: 'all', cursor: 'crosshair' }}
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              setRewireDrag({
                                edgeId: edge.id,
                                end: 'to',
                                fixedX: a.x,
                                fixedY: a.y,
                                currX: b.x,
                                currY: b.y,
                                snapTargetId: null,
                              });
                            }}
                          />
                        </>
                      )}

                      {!reducedMotion &&
                        pulsesActive &&
                        !focus15NodeId &&
                        activeFrom &&
                        activeTo && (
                          <circle
                            r={isEdgeSel || touchesFocus ? 2.4 : 1.7}
                            fill={isEdgeSel || touchesFocus ? '#F26430' : isBlockerEdge ? '#D96B6B' : 'rgba(244,242,236,0.55)'}
                          >
                            <animateMotion
                              dur={`${4.2 + (idx % 4) * 0.8}s`}
                              repeatCount="indefinite"
                              path={geom.d}
                            />
                          </circle>
                        )}
                    </g>
                  );
                })}

              {portDrag && (
                <line
                  x1={portDrag.startX}
                  y1={portDrag.startY}
                  x2={portDrag.currX}
                  y2={portDrag.currY}
                  stroke="#F26430"
                  strokeWidth={1.8}
                  strokeDasharray="5 5"
                  markerEnd="url(#warm-arrow-accent)"
                />
              )}

              {rewireDrag && (
                <line
                  x1={rewireDrag.fixedX}
                  y1={rewireDrag.fixedY}
                  x2={rewireDrag.currX}
                  y2={rewireDrag.currY}
                  stroke="#F26430"
                  strokeWidth={1.8}
                  strokeDasharray="5 5"
                />
              )}
            </svg>

            {/* Desktop selected-edge midpoint micro-bar */}
            {edgesVisible &&
              selectedEdge &&
              (() => {
                const a = positions[selectedEdge.from];
                const b = positions[selectedEdge.to];
                if (!a || !b) return null;
                const geom = computeCurvedEdgeGeometry(
                  a,
                  b,
                  selectedEdge.from,
                  selectedEdge.to,
                  positions,
                  nodeIds
                );
                return (
                  <div
                    className="pointer-events-auto absolute z-40 hidden md:flex items-center gap-1.5 rounded-[10px] border border-[#F26430]/60 bg-[#1C1C1A] p-1.5"
                    style={{
                      left: geom.midX,
                      top: geom.midY,
                      transform: 'translate(-50%, -50%)',
                    }}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <select
                      value={
                        RELATION_PRESETS.includes(
                          selectedEdge.relation as (typeof RELATION_PRESETS)[number]
                        )
                          ? selectedEdge.relation
                          : '__custom__'
                      }
                      onChange={(e) => {
                        if (e.target.value !== '__custom__') {
                          onUpdateEdge(selectedEdge.id, { relation: e.target.value });
                          setCustomRelDraft(e.target.value);
                        }
                      }}
                      className="h-7 rounded-[7px] border border-[var(--hairline)] bg-[#141413] px-2 text-[12px] text-[#F4F2EC] outline-none"
                      aria-label="Connection label"
                    >
                      {RELATION_PRESETS.map((rel) => (
                        <option key={rel} value={rel}>
                          {rel}
                        </option>
                      ))}
                      {!RELATION_PRESETS.includes(
                        selectedEdge.relation as (typeof RELATION_PRESETS)[number]
                      ) && <option value="__custom__">{selectedEdge.relation}</option>}
                    </select>
                    <input
                      type="text"
                      value={customRelDraft}
                      onChange={(e) => setCustomRelDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          if (customRelDraft.trim()) {
                            onUpdateEdge(selectedEdge.id, {
                              relation: customRelDraft.trim().slice(0, 24),
                            });
                          }
                        } else if (e.key === 'Escape') {
                          onSelectEdge(null);
                        }
                      }}
                      onBlur={() => {
                        if (customRelDraft.trim() && customRelDraft.trim() !== selectedEdge.relation) {
                          onUpdateEdge(selectedEdge.id, {
                            relation: customRelDraft.trim().slice(0, 24),
                          });
                        }
                      }}
                      className="h-7 w-24 rounded-[7px] border border-[var(--hairline)] bg-[#141413] px-2 text-[12px] text-[#F4F2EC] outline-none focus:border-[#F26430]"
                      placeholder="custom…"
                      aria-label="Custom connection label"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateEdge(selectedEdge.id, { bidirectional: !selectedEdge.bidirectional })
                      }
                      className={`flex h-7 w-7 items-center justify-center rounded-[7px] border text-[12px] transition-colors ${
                        selectedEdge.bidirectional
                          ? 'border-[#F26430] bg-[#F26430]/15 text-[#F26430]'
                          : 'border-[var(--hairline)] text-[#F4F2EC] hover:border-[#F26430]'
                      }`}
                      title={selectedEdge.bidirectional ? 'Switch to one-way' : 'Switch to two-way'}
                      aria-label="Toggle two-way link"
                    >
                      ↔
                    </button>
                    <button
                      type="button"
                      onClick={() => onReverseEdge(selectedEdge.id)}
                      className="flex h-7 w-7 items-center justify-center rounded-[7px] border border-[var(--hairline)] text-[#F4F2EC] hover:border-[#F26430]"
                      title="Reverse direction"
                      aria-label="Reverse link direction"
                    >
                      <ArrowLeftRight className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectEdge(null);
                        onSelectNode(selectedEdge.to);
                      }}
                      className="flex h-7 w-7 items-center justify-center rounded-[7px] border border-[var(--hairline)] text-[#F4F2EC] hover:border-[#F26430]"
                      title="Follow arrow"
                      aria-label="Follow link"
                    >
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onRemoveEdge(selectedEdge.id);
                        onSelectEdge(null);
                      }}
                      className="flex h-7 w-7 items-center justify-center rounded-[7px] bg-[#F26430] text-[#0B0B0A] hover:bg-[#F57A4D]"
                      title="Remove link"
                      aria-label="Remove link"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })()}

            {/* Calm Hanken Grotesk cluster headings with semantic color dot */}
            {headingsVisible &&
              clusterGroups.map(({ cluster, count, cx, spanW, labelY }, cIdx) => {
                const hasFocusedMember = focus15NodeId
                  ? graph.nodes.some((n) => n.clusterId === cluster.id && n.id === focus15NodeId)
                  : focusTopIds
                    ? graph.nodes.some((n) => n.clusterId === cluster.id && focusTopIds.has(n.id))
                    : true;
                const dim = focus15NodeId
                  ? !hasFocusedMember
                  : focusTopIds
                    ? !hasFocusedMember
                    : filter !== 'all' && filter !== 'actions' && filter !== cluster.id;
                const kindColor = KIND_COLOR_MAP[cluster.kind];

                return (
                  <div
                    key={`lbl-${cluster.id}`}
                    className={`pointer-events-none absolute flex items-center justify-between gap-3 border-b pb-2 ${
                      !reducedMotion ? 'animate-heading-rise' : ''
                    }`}
                    style={{
                      left: cx,
                      top: labelY,
                      width: `${spanW}px`,
                      transform: 'translate(-50%, 0)',
                      borderColor: 'rgba(244, 242, 236, 0.1)',
                      opacity: dim ? 0.16 : 1,
                      animationDelay: `${cIdx * 50}ms`,
                      transition: 'opacity 220ms ease',
                    }}
                  >
                    <span className="inline-flex items-center gap-2 text-[15px] font-semibold tracking-tight text-[#F4F2EC] whitespace-nowrap">
                      <span
                        className="h-2 w-2 rounded-full shrink-0"
                        style={{ backgroundColor: kindColor }}
                        aria-hidden="true"
                      />
                      <span>{cluster.label}</span>
                    </span>
                    <span className="font-num text-[11px] text-[#9D9A91] whitespace-nowrap">
                      {count}
                    </span>
                  </div>
                );
              })}
          </>
        )}
      </div>

      {/* Canvas 2D overlay: warm tungsten beam, dust motes, ripples */}
      <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 h-full w-full" />

      {/* Focus 15m soft circular countdown ring */}
      {phase === 'SIGNAL' && focus15NodeId && !chaosView && (
        <div
          className="pointer-events-none absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2"
          style={{ marginTop: '-18px' }}
          aria-hidden="true"
        >
          <svg width="340" height="340" viewBox="0 0 340 340" className="-rotate-90 overflow-visible">
            <circle
              cx="170"
              cy="170"
              r={ringRadius}
              fill="none"
              stroke="rgba(244, 242, 236, 0.1)"
              strokeWidth="2"
            />
            <circle
              cx="170"
              cy="170"
              r={ringRadius}
              fill="none"
              stroke={focus15Paused ? '#5EA88A' : '#F26430'}
              strokeWidth="3"
              strokeLinecap="round"
              strokeDasharray={ringCircumference}
              strokeDashoffset={ringDashOffset}
              style={{
                transition: 'stroke-dashoffset 950ms linear, stroke 200ms ease',
              }}
            />
          </svg>
        </div>
      )}

      {/* UNIFIED CARD STAGE — soft rounded cards animated strictly via transform & opacity */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        {!showGraphCards &&
          fragmentItems.map((item) => (
            <div
              key={item.key}
              ref={(el) => {
                cardRefs.current[item.key] = el;
              }}
              className="absolute top-0 left-0 rounded-[12px] border bg-[#1C1C1A]/95 px-3.5 py-2.5 text-[13px] leading-snug sm:px-4 sm:py-3 sm:text-[13.5px] font-normal will-change-transform"
              style={{
                maxWidth: `${maxFragmentWidth}px`,
                opacity: 0.18,
                borderColor: 'rgba(244, 242, 236, 0.08)',
                color: 'rgba(244, 242, 236, 0.36)',
                transform: 'translate3d(50vw, 50vh, 0) translate(-50%, -50%)',
              }}
            >
              <div className="mb-1 flex items-center gap-1.5 text-[11px] text-[#9D9A91]">
                <span
                  className="h-1.5 w-1.5 rounded-full shrink-0"
                  style={{ backgroundColor: KIND_COLOR_MAP[item.previewKind] }}
                  aria-hidden="true"
                />
                <span>{KIND_LABEL_MAP[item.previewKind]}</span>
              </div>
              <span className="block">{item.text}</span>
            </div>
          ))}

        {showGraphCards &&
          graph?.nodes.map((node) => {
            const cluster = clusterById.get(node.clusterId);
            const kind: SignalKind = cluster?.kind ?? 'signal';
            const kindColor = KIND_COLOR_MAP[kind];
            const isRoutine = kind === 'routine';
            const isP1 = node.priority === 1;
            const isBlocked = blockedIds.has(node.id);
            const isSelected = selectedNodeId === node.id && !chaosView;
            const isLinkSrc = linkSourceId === node.id && linkMode;
            const isSnapTarget =
              portDrag?.snapTargetId === node.id || rewireDrag?.snapTargetId === node.id;
            const isFocusedTop = focusTopIds ? focusTopIds.has(node.id) : false;
            const isFocused15 = focus15NodeId === node.id;
            const isDone = isRoutine
              ? isRoutineDoneToday(node.routine)
              : node.isAction && completedActionIds.has(node.id);
            const isDragging = draggingNodeId === node.id;
            const isInlineEditing = inlineEditId === node.id;
            const showPorts =
              !chaosView && (isSelected || hoveredNodeId === node.id || isSnapTarget);
            const subItems = node.checklist ?? [];
            const subDone = subItems.filter((s) => s.done).length;
            const hasMeta =
              isP1 ||
              isBlocked ||
              Boolean(node.effort) ||
              subItems.length > 0 ||
              (isRoutine && Boolean(node.routine));

            const borderColor =
              isLinkSrc || isSnapTarget || isFocused15 || isSelected || isFocusedTop
                ? '#F26430'
                : isDone
                  ? 'rgba(94, 168, 138, 0.36)'
                  : 'rgba(244, 242, 236, 0.09)';

            return (
              <div
                key={node.id}
                ref={(el) => {
                  cardRefs.current[node.id] = el;
                }}
                onPointerDown={(e) => startNodeDrag(e, node.id)}
                onPointerEnter={() => setHoveredNodeId(node.id)}
                onPointerLeave={() =>
                  setHoveredNodeId((prev) => (prev === node.id ? null : prev))
                }
                onDoubleClick={(e) => {
                  if (chaosView) return;
                  e.stopPropagation();
                  setInlineEditId(node.id);
                  setInlineEditDraft(node.label);
                }}
                onContextMenu={(e) => {
                  if (chaosView) return;
                  e.preventDefault();
                  e.stopPropagation();
                  const rect = containerRef.current?.getBoundingClientRect();
                  setCardMenu({
                    nodeId: node.id,
                    x: rect ? clamp(e.clientX - rect.left, 16, rect.width - 180) : e.clientX,
                    y: rect ? clamp(e.clientY - rect.top, 60, rect.height - 230) : e.clientY,
                  });
                }}
                className={`pointer-events-auto group absolute top-0 left-0 flex flex-col justify-between rounded-[12px] border px-3.5 py-3 text-left will-change-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F26430] ${
                  chaosView
                    ? 'pointer-events-none'
                    : linkMode
                      ? 'cursor-crosshair z-10'
                      : isDragging
                        ? 'cursor-grabbing z-30'
                        : isFocused15 || isSelected
                          ? 'cursor-pointer z-20'
                          : 'cursor-pointer z-10'
                }`}
                style={{
                  width: `${NODE_W}px`,
                  minHeight: `${NODE_H}px`,
                  borderColor,
                  backgroundColor: isDone ? '#181A18' : '#1C1C1A',
                  transform: 'translate3d(50vw, 50vh, 0) translate(-50%, -50%)',
                }}
                role="button"
                tabIndex={chaosView ? -1 : 0}
                onKeyDown={(e) => {
                  if (chaosView || isInlineEditing) return;
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    if (linkMode) {
                      onLinkClickNode(node.id, e.shiftKey);
                    } else {
                      onSelectNode(node.id);
                    }
                  }
                }}
              >
                {/* Soft circular anchor ports on hover/select (desktop drag-to-link) */}
                {showPorts &&
                  (['top', 'right', 'bottom', 'left'] as const).map((port) => {
                    const posCls =
                      port === 'top'
                        ? '-top-[6px] left-1/2 -translate-x-1/2'
                        : port === 'bottom'
                          ? '-bottom-[6px] left-1/2 -translate-x-1/2'
                          : port === 'left'
                            ? '-left-[6px] top-1/2 -translate-y-1/2'
                            : '-right-[6px] top-1/2 -translate-y-1/2';
                    return (
                      <button
                        key={port}
                        type="button"
                        aria-label={`Drag to connect from ${port}`}
                        onPointerDown={(e) => startPortDrag(e, node.id, port)}
                        className={`absolute ${posCls} hidden sm:block h-[11px] w-[11px] rounded-full border-2 border-[#F26430] bg-[#141413] transition-transform hover:scale-125 hover:bg-[#F26430] cursor-crosshair z-30`}
                      />
                    );
                  })}

                {/* Main row: check/routine circle + clean thought text + hover menu */}
                <div className="flex flex-1 items-start gap-2.5">
                  {(node.isAction || isRoutine) ? (
                    <button
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (isRoutine) {
                          onToggleRoutineToday(node.id);
                        } else {
                          onToggleAction(node.id);
                        }
                      }}
                      className={`mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border transition-colors ${
                        isDone
                          ? 'border-[#5EA88A] bg-[#5EA88A] text-[#0B0B0A] animate-star-pop'
                          : isRoutine
                            ? 'border-[#7C9CBF]/65 bg-transparent hover:border-[#7C9CBF]'
                            : 'border-[#9D9A91]/60 bg-transparent hover:border-[#F4F2EC]'
                      }`}
                      aria-label={
                        isDone
                          ? `Mark "${node.label}" incomplete`
                          : `Mark "${node.label}" complete`
                      }
                    >
                      {isDone && <Check className="h-3 w-3" strokeWidth={2.8} />}
                    </button>
                  ) : (
                    <span className="mt-1 shrink-0" aria-hidden="true">
                      <KindIcon kind={kind} className="h-3.5 w-3.5" />
                    </span>
                  )}

                  {isInlineEditing ? (
                    <input
                      type="text"
                      autoFocus
                      value={inlineEditDraft}
                      onPointerDown={(e) => e.stopPropagation()}
                      onChange={(e) => setInlineEditDraft(e.target.value)}
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          const clean = inlineEditDraft.trim();
                          if (clean) onInlineEditNode(node.id, clean);
                          setInlineEditId(null);
                        } else if (e.key === 'Escape') {
                          setInlineEditId(null);
                        }
                      }}
                      onBlur={() => {
                        const clean = inlineEditDraft.trim();
                        if (clean && clean !== node.label) onInlineEditNode(node.id, clean);
                        setInlineEditId(null);
                      }}
                      className="flex-1 min-w-0 rounded-[6px] border border-[#F26430] bg-[#141413] px-2 py-0.5 text-[13.5px] font-medium text-[#F4F2EC] outline-none"
                    />
                  ) : (
                    <span
                      className={`flex-1 text-[13.5px] font-medium leading-[1.4] line-clamp-3 break-words ${
                        isDone ? 'text-[#9D9A91] line-through' : 'text-[#F4F2EC]'
                      }`}
                    >
                      {node.label}
                    </span>
                  )}

                  {!chaosView && (
                    <button
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        const rect = containerRef.current?.getBoundingClientRect();
                        const bRect = e.currentTarget.getBoundingClientRect();
                        setCardMenu({
                          nodeId: node.id,
                          x: rect
                            ? clamp(bRect.left - rect.left - 130, 12, rect.width - 176)
                            : bRect.left,
                          y: rect
                            ? clamp(bRect.bottom - rect.top + 4, 56, rect.height - 230)
                            : bRect.bottom,
                        });
                      }}
                      className="hidden sm:flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] opacity-0 group-hover:opacity-100 focus:opacity-100 text-[#9D9A91] hover:bg-[#2A2A26] hover:text-[#F4F2EC]"
                      aria-label="Card actions"
                    >
                      <MoreHorizontal className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {/* Ultra-clean footer showing ONLY metadata that is actually set */}
                {hasMeta && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] text-[#9D9A91]">
                    <span
                      className="h-1.5 w-1.5 rounded-full shrink-0"
                      style={{ backgroundColor: kindColor }}
                      aria-hidden="true"
                    />
                    {isP1 && !isDone && (
                      <span className="font-num font-medium text-[#F26430]">P1</span>
                    )}
                    {isBlocked && !isDone && (
                      <span className="text-[#D96B6B]">Blocked</span>
                    )}
                    {node.effort && <span className="font-num">{node.effort}</span>}
                    {subItems.length > 0 && (
                      <span
                        className={`font-num ${subDone === subItems.length ? 'text-[#5EA88A]' : ''}`}
                      >
                        {subDone}/{subItems.length}
                      </span>
                    )}
                    {isRoutine && node.routine && (
                      <span>
                        {node.routine.cadence.charAt(0).toUpperCase() +
                          node.routine.cadence.slice(1)}
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
      </div>

      {/* Organizing label */}
      {phase === 'ORGANIZING' && (
        <div className="pointer-events-none fixed inset-x-0 bottom-10 z-20 flex flex-col items-center">
          <div className="flex items-center gap-2.5 rounded-full border border-[var(--hairline-strong)] bg-[#1C1C1A] px-4 py-2">
            <span className="h-2 w-2 rounded-full bg-[#F26430]" aria-hidden="true" />
            <p className="text-[13px] font-medium text-[#F4F2EC]">Organizing your thoughts…</p>
          </div>
        </div>
      )}

      {/* Gentle mobile hint when map has >8 cards */}
      {phase === 'SIGNAL' &&
        !chaosView &&
        !focus15NodeId &&
        !selectedEdge &&
        !listHintDismissed &&
        graph &&
        graph.nodes.length > 8 &&
        onSwitchToList && (
          <div className="fixed left-1/2 top-[116px] z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border border-[var(--hairline-strong)] bg-[#1C1C1A]/95 pl-3.5 pr-1.5 py-1 md:hidden whitespace-nowrap">
            <button
              type="button"
              onClick={onSwitchToList}
              className="text-[12.5px] font-medium text-[#F4F2EC]"
            >
              Easier to read in <span className="text-[#F26430]">List</span> →
            </button>
            <button
              type="button"
              onClick={() => setListHintDismissed(true)}
              aria-label="Dismiss tip"
              className="flex h-6 w-6 items-center justify-center rounded-full text-[#9D9A91]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

      {/* Mobile selected-edge bottom pill */}
      {edgesVisible && selectedEdge && (
        <div
          className="fixed inset-x-3 bottom-[calc(76px+env(safe-area-inset-bottom))] z-40 flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-[#F26430]/60 bg-[#1C1C1A] p-2.5 md:hidden"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <select
            value={
              RELATION_PRESETS.includes(
                selectedEdge.relation as (typeof RELATION_PRESETS)[number]
              )
                ? selectedEdge.relation
                : '__custom__'
            }
            onChange={(e) => {
              if (e.target.value !== '__custom__') {
                onUpdateEdge(selectedEdge.id, { relation: e.target.value });
                setCustomRelDraft(e.target.value);
              }
            }}
            className="min-h-[40px] flex-1 min-w-[120px] rounded-[8px] border border-[var(--hairline)] bg-[#141413] px-3 text-base text-[#F4F2EC] outline-none"
            aria-label="Connection label"
          >
            {RELATION_PRESETS.map((rel) => (
              <option key={rel} value={rel}>
                {rel}
              </option>
            ))}
            {!RELATION_PRESETS.includes(
              selectedEdge.relation as (typeof RELATION_PRESETS)[number]
            ) && <option value="__custom__">{selectedEdge.relation}</option>}
          </select>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() =>
                onUpdateEdge(selectedEdge.id, { bidirectional: !selectedEdge.bidirectional })
              }
              className={`flex h-10 w-10 items-center justify-center rounded-[8px] border text-[14px] ${
                selectedEdge.bidirectional
                  ? 'border-[#F26430] bg-[#F26430]/15 text-[#F26430]'
                  : 'border-[var(--hairline)] text-[#F4F2EC]'
              }`}
              aria-label="Toggle two-way link"
            >
              ↔
            </button>
            <button
              type="button"
              onClick={() => onReverseEdge(selectedEdge.id)}
              className="flex h-10 w-10 items-center justify-center rounded-[8px] border border-[var(--hairline)] text-[#F4F2EC]"
              aria-label="Reverse link direction"
            >
              <ArrowLeftRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                onRemoveEdge(selectedEdge.id);
                onSelectEdge(null);
              }}
              className="flex h-10 w-10 items-center justify-center rounded-[8px] bg-[#F26430] text-[#0B0B0A]"
              aria-label="Remove link"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Inline spawn menu when dropping a port-drag connector on empty canvas */}
      {spawnPrompt && (
        <div
          className="fixed z-40 rounded-[12px] border border-[#F26430]/60 bg-[#1C1C1A] p-2.5 space-y-2"
          style={{ left: spawnPrompt.screenX, top: spawnPrompt.screenY }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <p className="text-[11.5px] font-medium text-[#9D9A91]">Create connected thought</p>
          <div className="flex items-center gap-1.5">
            {(['action', 'idea', 'routine'] as SignalKind[]).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  onSpawnLinkedAt(spawnPrompt.sourceId, k, spawnPrompt.worldX, spawnPrompt.worldY);
                  setSpawnPrompt(null);
                }}
                className="warm-ghost-btn px-2.5 py-1.5 text-[12px] font-medium"
              >
                + {KIND_LABEL_MAP[k]}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setSpawnPrompt(null)}
              className="flex h-7 w-7 items-center justify-center rounded-[7px] text-[#9D9A91] hover:text-[#F4F2EC]"
              aria-label="Cancel"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Right-click / ••• card context menu */}
      {cardMenu && (
        <div
          className="fixed z-40 w-[168px] rounded-[12px] border border-[var(--hairline-strong)] bg-[#1C1C1A] p-1.5"
          style={{ left: cardMenu.x, top: cardMenu.y }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {[
            {
              label: 'Edit',
              onClick: () => {
                const n = nodeById.get(cardMenu.nodeId);
                if (n) {
                  setInlineEditId(n.id);
                  setInlineEditDraft(n.label);
                }
              },
            },
            {
              label: 'Link to…',
              onClick: () => onOpenLinkPickerForNode(cardMenu.nodeId),
            },
            {
              label: 'Add linked task',
              onClick: () => {
                const p = liveNodeWorldRef.current[cardMenu.nodeId] ?? { x: 0, y: 0 };
                onSpawnLinkedAt(cardMenu.nodeId, 'action', p.x + 260, p.y);
              },
            },
            {
              label: 'Duplicate',
              onClick: () => onDuplicateNode(cardMenu.nodeId),
            },
            {
              label: 'Focus 15m',
              onClick: () => onStartFocus15(cardMenu.nodeId),
            },
            {
              label: 'Delete',
              danger: true,
              onClick: () => onDeleteNode(cardMenu.nodeId),
            },
          ].map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => {
                item.onClick();
                setCardMenu(null);
              }}
              className={`block w-full rounded-[8px] px-3 py-2 text-left text-[13px] font-medium transition-colors hover:bg-[#262622] ${
                item.danger ? 'text-[#D96B6B]' : 'text-[#F4F2EC]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}

      {/* Calm map toolbar (above mobile bottom nav on < 768px, bottom-right on desktop) */}
      {phase === 'SIGNAL' && !focus15NodeId && !selectedEdge && (
        <div className="pointer-events-auto fixed bottom-[calc(76px+env(safe-area-inset-bottom))] right-3 z-20 flex items-center gap-0.5 rounded-[12px] border border-[var(--hairline)] bg-[#1C1C1A]/95 p-1 md:bottom-5 md:right-6">
          <button
            type="button"
            onClick={onToggleChaosView}
            title={chaosView ? 'Return to organized map' : 'Scatter thoughts in the dark'}
            aria-pressed={chaosView}
            className={`flex h-9 md:h-8 items-center gap-1.5 rounded-[8px] px-2.5 text-[12.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              chaosView
                ? 'bg-[#F26430] text-[#0B0B0A]'
                : 'text-[#F4F2EC] hover:bg-[#2A2A26]'
            }`}
          >
            {chaosView ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            <span className="hidden lg:inline">{chaosView ? 'Map' : 'Scatter'}</span>
          </button>

          {!chaosView && (
            <button
              type="button"
              onClick={onToggleLinkMode}
              title="Connect two thoughts (C)"
              aria-pressed={linkMode}
              className={`flex h-9 md:h-8 items-center gap-1.5 rounded-[8px] px-2.5 text-[12.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                linkMode
                  ? 'bg-[#F26430] text-[#0B0B0A]'
                  : 'text-[#F4F2EC] hover:bg-[#2A2A26]'
              }`}
            >
              <Link2 className="h-3.5 w-3.5" />
              <span>Connect</span>
            </button>
          )}

          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
            className="hidden md:flex h-8 w-8 items-center justify-center rounded-[8px] text-[#F4F2EC] transition-colors hover:bg-[#2A2A26] disabled:opacity-30"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            title="Redo (Ctrl+Shift+Z)"
            aria-label="Redo"
            className="hidden md:flex h-8 w-8 items-center justify-center rounded-[8px] text-[#F4F2EC] transition-colors hover:bg-[#2A2A26] disabled:opacity-30"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>

          {!chaosView && (
            <>
              <button
                type="button"
                onClick={() => zoomAtPoint(camRef.current.targetZoom * 0.85)}
                className="hidden sm:flex h-8 w-8 items-center justify-center rounded-[8px] text-[#9D9A91] transition-colors hover:bg-[#2A2A26] hover:text-[#F4F2EC]"
                aria-label="Zoom out"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <span className="hidden sm:inline-block min-w-[42px] text-center font-num text-[11px] text-[#9D9A91]">
                {zoomPct}%
              </span>
              <button
                type="button"
                onClick={() => zoomAtPoint(camRef.current.targetZoom * 1.15)}
                className="hidden sm:flex h-8 w-8 items-center justify-center rounded-[8px] text-[#9D9A91] transition-colors hover:bg-[#2A2A26] hover:text-[#F4F2EC]"
                aria-label="Zoom in"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => fitViewport()}
                className="flex h-9 md:h-8 items-center gap-1.5 rounded-[8px] px-2.5 text-[12.5px] font-medium text-[#F4F2EC] transition-colors hover:bg-[#2A2A26] whitespace-nowrap shrink-0"
                aria-label="Center map"
              >
                <LocateFixed className="h-3.5 w-3.5 text-[#F26430]" />
                <span className="hidden sm:inline">Fit</span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
