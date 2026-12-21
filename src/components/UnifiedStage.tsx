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
  KIND_CODE_MAP,
  KIND_GLYPH_MAP,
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
import { DraftingCropFrame, FilmGrainOverlay } from './DarkroomChrome';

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
}: UnifiedStageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const worldLayerRef = useRef<HTMLDivElement | null>(null);
  const coordReadoutRef = useRef<HTMLSpanElement | null>(null);
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const edgePathRefs = useRef<Array<SVGPathElement | null>>([]);
  const edgeHitRefs = useRef<Array<SVGPathElement | null>>([]);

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
        code: KIND_CODE_MAP[(parsed.explicitKind ?? classifyFragment(raw)) as SignalKind],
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
      const count = Math.min(68, Math.max(26, Math.round((w * h) / 26000)));
      motesRef.current = Array.from({ length: count }, () => ({
        x: Math.random() * w,
        y: Math.random() * h,
        vx: (Math.random() - 0.5) * 0.22,
        vy: -0.05 - Math.random() * 0.14,
        radius: 0.7 + Math.random() * 1.1,
        alpha: 0.24 + Math.random() * 0.42,
      }));
    };
    updateSize();
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, []);

  // Native non-passive wheel & Safari gesture listeners for reliable pinch-zoom capture.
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

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('gesturestart', onGesture, { passive: false });
    el.addEventListener('gesturechange', onGesture, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('gesturestart', onGesture);
      el.removeEventListener('gesturechange', onGesture);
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
      const padX = Math.max(42, w * 0.06);
      const padTop = 92;
      const padBottom = 116;
      return {
        left: padX,
        top: padTop,
        width: Math.max(160, w - padX * 2),
        height: Math.max(180, h - padTop - padBottom),
      };
    };

    const drawArchitecturalRulers = (
      ctx: CanvasRenderingContext2D,
      w: number,
      h: number,
      panX: number,
      panY: number,
      zoom: number,
      isDark: boolean
    ) => {
      const inset = 12;
      const stepWorld = zoom < 0.55 ? 200 : zoom < 0.9 ? 100 : 80;
      const stepPx = Math.max(24, stepWorld * zoom);
      const offsetX = ((w * 0.5 + panX) % stepPx + stepPx) % stepPx;
      const offsetY = ((h * 0.5 + panY) % stepPx + stepPx) % stepPx;

      ctx.save();
      ctx.strokeStyle = isDark ? 'rgba(236, 234, 226, 0.16)' : 'rgba(236, 234, 226, 0.22)';
      ctx.lineWidth = 1;

      // Top horizontal ruler ticks
      for (let x = offsetX; x < w - inset; x += stepPx / 2) {
        if (x <= inset + 20 || x >= w - inset - 20) continue;
        const isMajor = Math.abs(((x - offsetX) / (stepPx / 2)) % 2) < 0.01;
        const len = isMajor ? 7 : 3.5;
        ctx.beginPath();
        ctx.moveTo(Math.round(x) + 0.5, inset);
        ctx.lineTo(Math.round(x) + 0.5, inset + len);
        ctx.stroke();
      }

      // Left vertical ruler ticks
      for (let y = offsetY; y < h - inset; y += stepPx / 2) {
        if (y <= inset + 48 || y >= h - inset - 48) continue;
        const isMajor = Math.abs(((y - offsetY) / (stepPx / 2)) % 2) < 0.01;
        const len = isMajor ? 7 : 3.5;
        ctx.beginPath();
        ctx.moveTo(inset, Math.round(y) + 0.5);
        ctx.lineTo(inset + len, Math.round(y) + 0.5);
        ctx.stroke();
      }
      ctx.restore();
    };

    const drawCornerReticle = (
      ctx: CanvasRenderingContext2D,
      x: number,
      y: number,
      halfW: number,
      halfH: number,
      rotDeg: number
    ) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate((rotDeg * Math.PI) / 180);
      ctx.strokeStyle = '#FF4F17';
      ctx.lineWidth = 1;
      const arm = 7;
      const pad = 7;
      const corners = [
        [-halfW - pad, -halfH - pad, 1, 1],
        [halfW + pad, -halfH - pad, -1, 1],
        [-halfW - pad, halfH + pad, 1, -1],
        [halfW + pad, halfH + pad, -1, -1],
      ];
      for (const [cx0, cy0, sx, sy] of corners) {
        ctx.beginPath();
        ctx.moveTo(cx0, cy0 + sy * arm);
        ctx.lineTo(cx0, cy0);
        ctx.lineTo(cx0 + sx * arm, cy0);
        ctx.stroke();
      }
      ctx.restore();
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

      const beam = beamRef.current;
      const beamTarget = targetBeamRef.current;
      beam.x += (beamTarget.x - beam.x) * 0.16;
      beam.y += (beamTarget.y - beam.y) * 0.16;
      container.style.setProperty('--beam-x', `${beam.x.toFixed(1)}px`);
      container.style.setProperty('--beam-y', `${beam.y.toFixed(1)}px`);

      // Live quiet coordinate readout (DOM-only mutation, zero React re-renders).
      if (coordReadoutRef.current) {
        const px = Math.round(clamp(beamTarget.x, 0, 9999));
        const py = Math.round(clamp(beamTarget.y, 0, 9999));
        coordReadoutRef.current.textContent = `X:${String(px).padStart(4, '0')} Y:${String(py).padStart(4, '0')}`;
      }

      // Draw subtle moving drafting ruler ticks along top/left margins.
      drawArchitecturalRulers(ctx, w, h, cam.panX, cam.panY, cam.zoom, isDarkMode);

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
                ? 'rgba(255, 79, 23, 0.72)'
                : intensity > 0.35
                  ? `rgba(236, 234, 226, ${(0.16 + intensity * 0.28).toFixed(3)})`
                  : 'rgba(236, 234, 226, 0.11)';
            el.style.color =
              intensity > 0.25
                ? `rgba(236, 234, 226, ${(0.52 + intensity * 0.48).toFixed(3)})`
                : 'rgba(236, 234, 226, 0.32)';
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

      // Razor-thin sighting lines with tiny dot joints between illuminated fragments in SWEEP / Chaos.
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
              const alpha = Math.min(a.intensity, b.intensity) * proximity * 0.45;
              if (alpha > 0.03) {
                ctx.setLineDash(dist > 140 ? [3, 5] : []);
                ctx.strokeStyle = `rgba(255, 244, 214, ${alpha.toFixed(3)})`;
                ctx.beginPath();
                ctx.moveTo(a.x, a.y);
                ctx.lineTo(b.x, b.y);
                ctx.stroke();

                // Tiny hairline joint dot
                ctx.setLineDash([]);
                ctx.fillStyle = `rgba(255, 244, 214, ${(alpha * 1.4).toFixed(3)})`;
                ctx.beginPath();
                ctx.arc((a.x + b.x) / 2, (a.y + b.y) / 2, 1.4, 0, Math.PI * 2);
                ctx.fill();
              }
            }
          }
        }
        ctx.restore();

        // Micro Signal Orange corner reticles snapping around the closest fragment under the torch.
        if (closestIdx !== -1 && litPoints[closestIdx]) {
          const target = litPoints[closestIdx];
          const rectW = target.el ? target.el.offsetWidth * 0.5 : 92;
          const rectH = target.el ? target.el.offsetHeight * 0.5 : 28;
          drawCornerReticle(ctx, target.x, target.y, rectW, rectH, target.rot);
        }
      }

      // Warm tungsten / halide optical flashlight cone in dark modes.
      if (isDarkMode && !isFlood) {
        const outer = ctx.createRadialGradient(beam.x, beam.y, 12, beam.x, beam.y, 310);
        outer.addColorStop(0, 'rgba(255, 244, 214, 0.16)');
        outer.addColorStop(0.42, 'rgba(217, 152, 78, 0.075)');
        outer.addColorStop(0.75, 'rgba(130, 86, 40, 0.025)');
        outer.addColorStop(1, 'rgba(9, 9, 8, 0)');
        ctx.fillStyle = outer;
        ctx.fillRect(0, 0, w, h);

        const inner = ctx.createRadialGradient(beam.x, beam.y, 0, beam.x, beam.y, 125);
        inner.addColorStop(0, 'rgba(255, 248, 228, 0.13)');
        inner.addColorStop(0.62, 'rgba(255, 244, 214, 0.04)');
        inner.addColorStop(1, 'rgba(255, 244, 214, 0)');
        ctx.fillStyle = inner;
        ctx.beginPath();
        ctx.arc(beam.x, beam.y, 125, 0, Math.PI * 2);
        ctx.fill();

        // Hairline Signal Orange torch aperture ring
        ctx.strokeStyle = 'rgba(255, 79, 23, 0.55)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(beam.x, beam.y, 14, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = '#FF4F17';
        ctx.beginPath();
        ctx.arc(beam.x, beam.y, 1.8, 0, Math.PI * 2);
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
        ambient.addColorStop(0, 'rgba(255, 244, 214, 0.1)');
        ambient.addColorStop(1, 'rgba(18, 18, 16, 0.45)');
        ctx.fillStyle = ambient;
        ctx.fillRect(0, 0, w, h);
      }

      // Fine warm dust motes drifting slowly through the tungsten beam.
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
          const vis = isFlood ? 0.28 : clamp(1 - Math.pow(dist / 260, 1.45), 0, 1);
          if (vis > 0.04) {
            ctx.fillStyle = `rgba(255, 244, 214, ${(mote.alpha * vis).toFixed(3)})`;
            ctx.beginPath();
            ctx.arc(mote.x, mote.y, mote.radius, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // Beat 1 expanding tungsten/Signal Orange aperture wave on ignite.
      if (isOrganizing && organizeStartRef.current !== null && !isReduced) {
        const waveProgress = clamp((now - organizeStartRef.current) / 340, 0, 1);
        if (waveProgress < 1) {
          const eased = 1 - Math.pow(1 - waveProgress, 3);
          const origin = ignitionOriginRef.current;
          const maxRadius =
            Math.hypot(Math.max(origin.x, w - origin.x), Math.max(origin.y, h - origin.y)) * 1.15;
          const radius = Math.max(10, eased * maxRadius);

          const wash = ctx.createRadialGradient(origin.x, origin.y, 0, origin.x, origin.y, radius);
          wash.addColorStop(0, 'rgba(255, 244, 214, 0.1)');
          wash.addColorStop(0.78, 'rgba(18, 18, 16, 0.32)');
          wash.addColorStop(0.96, 'rgba(255, 79, 23, 0.25)');
          wash.addColorStop(1, 'rgba(9, 9, 8, 0)');
          ctx.fillStyle = wash;
          ctx.fillRect(0, 0, w, h);

          ctx.strokeStyle = `rgba(255, 79, 23, ${((1 - waveProgress * 0.55) * 0.85).toFixed(3)})`;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(origin.x, origin.y, radius, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      // Muted sage drafting ring ripple on action completion.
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
          const alpha = (1 - p) * (isReduced ? 0.45 : 0.72);
          ctx.strokeStyle = `rgba(163, 177, 138, ${alpha.toFixed(3)})`;
          ctx.lineWidth = 1.25;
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
          ? 'cursor-none sm:cursor-crosshair'
          : 'drafting-grid-bg cursor-grab active:cursor-grabbing'
      }`}
      style={{
        touchAction: 'none',
        backgroundColor: isDarkSurface ? '#090908' : '#121210',
      }}
      data-pan-surface="true"
      aria-label="Interactive Void to Signal drafting stage"
    >
      {/* Static analog film grain & 1px Swiss crop-mark frame */}
      <FilmGrainOverlay />
      <DraftingCropFrame inset={12} />

      {/* Warm tungsten drafting grid mask in SWEEP / Chaos */}
      <div
        className="pointer-events-none absolute inset-0 void-drafting-grid transition-opacity duration-500"
        style={{
          opacity: isDarkSurface ? (floodlight ? 0.45 : 0.88) : 0,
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

      {/* World-space SVG layer: hairline leader curves & editorial Instrument Serif headings */}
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
                  id="hxd-arrow"
                  viewBox="0 0 8 8"
                  refX="6"
                  refY="4"
                  markerWidth="5"
                  markerHeight="5"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 6 4 L 0 7" fill="none" stroke="rgba(236,234,226,0.45)" strokeWidth="1" />
                </marker>
                <marker
                  id="hxd-arrow-accent"
                  viewBox="0 0 8 8"
                  refX="6"
                  refY="4"
                  markerWidth="5"
                  markerHeight="5"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 6 4 L 0 7" fill="none" stroke="#FF4F17" strokeWidth="1.2" />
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
                    isEdgeSel || isEdgeHover || touchesFocus || isBlockerEdge
                      ? '#FF4F17'
                      : 'rgba(236, 234, 226, 0.34)';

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
                          ? 0.85
                          : 0.08
                        : focusNode
                          ? touchesFocus
                            ? 0.96
                            : 0.14
                          : activeFrom && activeTo
                            ? 0.75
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
                      {/* Visible thin drafting line */}
                      <path
                        ref={(el) => {
                          edgePathRefs.current[idx] = el;
                        }}
                        d={geom.d}
                        fill="none"
                        stroke={strokeColor}
                        strokeWidth={isEdgeSel ? 2 : isEdgeHover || touchesFocus ? 1.4 : 0.95}
                        markerStart={
                          edge.bidirectional
                            ? isEdgeSel || isBlockerEdge || touchesFocus
                              ? 'url(#hxd-arrow-accent)'
                              : 'url(#hxd-arrow)'
                            : undefined
                        }
                        markerEnd={
                          isEdgeSel || isEdgeHover || isBlockerEdge || touchesFocus
                            ? 'url(#hxd-arrow-accent)'
                            : 'url(#hxd-arrow)'
                        }
                        pathLength={1}
                        className={!reducedMotion ? 'animate-edge-draw' : undefined}
                        style={
                          !reducedMotion
                            ? { animationDelay: `${Math.min(idx * 22, 220)}ms` }
                            : undefined
                        }
                      />

                      {/* Wide invisible hit target for effortless clicking/tapping */}
                      <path
                        ref={(el) => {
                          edgeHitRefs.current[idx] = el;
                        }}
                        d={geom.d}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={16}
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
                            x={-Math.max(24, edge.relation.length * 3.6 + 6)}
                            y={-9}
                            width={Math.max(48, edge.relation.length * 7.2 + 12)}
                            height={18}
                            fill="#090908"
                            stroke={touchesFocus || isBlockerEdge ? '#FF4F17' : 'rgba(236,234,226,0.22)'}
                            strokeWidth={0.8}
                          />
                          <text
                            textAnchor="middle"
                            dominantBaseline="central"
                            fontFamily='"IBM Plex Mono", monospace'
                            fontSize="9"
                            fill={touchesFocus || isBlockerEdge ? '#FF4F17' : '#ECEAE2'}
                          >
                            {edge.relation.toUpperCase()}
                          </text>
                        </g>
                      )}

                      {/* Rewireable endpoint handles on selected edge */}
                      {isEdgeSel && (
                        <>
                          <circle
                            cx={a.x}
                            cy={a.y}
                            r={7}
                            fill="#090908"
                            stroke="#FF4F17"
                            strokeWidth={1.6}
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
                            r={7}
                            fill="#FF4F17"
                            stroke="#090908"
                            strokeWidth={1.4}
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
                            r={isEdgeSel || touchesFocus ? 2.4 : 1.8}
                            fill={isEdgeSel || touchesFocus || isBlockerEdge ? '#FF4F17' : '#ECEAE2'}
                          >
                            <animateMotion
                              dur={`${3.8 + (idx % 4) * 0.7}s`}
                              repeatCount="indefinite"
                              path={geom.d}
                            />
                          </circle>
                        )}
                    </g>
                  );
                })}

              {/* Live port-drag connector preview line */}
              {portDrag && (
                <line
                  x1={portDrag.startX}
                  y1={portDrag.startY}
                  x2={portDrag.currX}
                  y2={portDrag.currY}
                  stroke="#FF4F17"
                  strokeWidth={1.5}
                  strokeDasharray="4 4"
                  markerEnd="url(#hxd-arrow-accent)"
                />
              )}

              {/* Live rewire drag line */}
              {rewireDrag && (
                <line
                  x1={rewireDrag.fixedX}
                  y1={rewireDrag.fixedY}
                  x2={rewireDrag.currX}
                  y2={rewireDrag.currY}
                  stroke="#FF4F17"
                  strokeWidth={1.6}
                  strokeDasharray="4 4"
                />
              )}
            </svg>

            {/* Floating selected-edge micro-bar at midpoint */}
            {edgesVisible &&
              selectedEdgeId &&
              (() => {
                const edge = graph.edges.find((ed) => ed.id === selectedEdgeId);
                if (!edge) return null;
                const a = positions[edge.from];
                const b = positions[edge.to];
                if (!a || !b) return null;
                const geom = computeCurvedEdgeGeometry(a, b, edge.from, edge.to, positions, nodeIds);
                return (
                  <div
                    className="pointer-events-auto absolute z-40 flex items-center gap-1 border border-[#FF4F17] bg-[#090908] p-1"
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
                          edge.relation as (typeof RELATION_PRESETS)[number]
                        )
                          ? edge.relation
                          : '__custom__'
                      }
                      onChange={(e) => {
                        if (e.target.value !== '__custom__') {
                          onUpdateEdge(edge.id, { relation: e.target.value });
                          setCustomRelDraft(e.target.value);
                        }
                      }}
                      className="h-6 border border-[var(--hairline)] bg-[#121210] px-1 font-mono-signal text-[9.5px] uppercase text-[#ECEAE2] outline-none"
                      aria-label="Relation preset"
                    >
                      {RELATION_PRESETS.map((rel) => (
                        <option key={rel} value={rel}>
                          {rel}
                        </option>
                      ))}
                      {!RELATION_PRESETS.includes(
                        edge.relation as (typeof RELATION_PRESETS)[number]
                      ) && <option value="__custom__">{edge.relation}</option>}
                    </select>
                    <input
                      type="text"
                      value={customRelDraft}
                      onChange={(e) => setCustomRelDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          if (customRelDraft.trim()) {
                            onUpdateEdge(edge.id, { relation: customRelDraft.trim().slice(0, 24) });
                          }
                        } else if (e.key === 'Escape') {
                          onSelectEdge(null);
                        }
                      }}
                      onBlur={() => {
                        if (customRelDraft.trim() && customRelDraft.trim() !== edge.relation) {
                          onUpdateEdge(edge.id, { relation: customRelDraft.trim().slice(0, 24) });
                        }
                      }}
                      className="h-6 w-20 border border-[var(--hairline)] bg-[#121210] px-1.5 font-mono-signal text-[9.5px] text-[#ECEAE2] outline-none focus:border-[#FF4F17]"
                      placeholder="custom…"
                      aria-label="Custom relation label"
                    />
                    <button
                      type="button"
                      onClick={() => onUpdateEdge(edge.id, { bidirectional: !edge.bidirectional })}
                      className={`flex h-6 w-6 items-center justify-center border font-mono-signal text-[11px] leading-none transition-colors ${
                        edge.bidirectional
                          ? 'border-[#FF4F17] bg-[#FF4F17]/15 text-[#FF4F17]'
                          : 'border-[var(--hairline)] text-[#ECEAE2] hover:border-[#FF4F17] hover:text-[#FF4F17]'
                      }`}
                      title={edge.bidirectional ? 'Switch to one-way (→)' : 'Switch to two-way (↔)'}
                      aria-label="Toggle bidirectional link"
                    >
                      ↔
                    </button>
                    <button
                      type="button"
                      onClick={() => onReverseEdge(edge.id)}
                      className="flex h-6 w-6 items-center justify-center border border-[var(--hairline)] text-[#ECEAE2] hover:border-[#FF4F17] hover:text-[#FF4F17]"
                      title="Reverse direction"
                    >
                      <ArrowLeftRight className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectEdge(null);
                        onSelectNode(edge.to);
                      }}
                      className="flex h-6 w-6 items-center justify-center border border-[var(--hairline)] text-[#ECEAE2] hover:border-[#FF4F17] hover:text-[#FF4F17]"
                      title="Follow arrow"
                    >
                      <ArrowRight className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onRemoveEdge(edge.id);
                        onSelectEdge(null);
                      }}
                      className="flex h-6 w-6 items-center justify-center bg-[#FF4F17] text-[#090908] hover:bg-[#ECEAE2]"
                      title="Unlink (Delete)"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                );
              })()}

            {/* Editorial Instrument Serif cluster headers with hairline underline rule & tabular count */}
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
                const isBlocker = cluster.kind === 'blocker';

                return (
                  <div
                    key={`lbl-${cluster.id}`}
                    className={`pointer-events-none absolute flex items-baseline justify-between gap-4 border-b pb-1 ${
                      !reducedMotion ? 'animate-heading-rise' : ''
                    }`}
                    style={{
                      left: cx,
                      top: labelY,
                      width: `${spanW}px`,
                      transform: 'translate(-50%, 0)',
                      borderColor: isBlocker
                        ? 'rgba(255, 79, 23, 0.55)'
                        : 'rgba(236, 234, 226, 0.24)',
                      opacity: dim ? 0.14 : 1,
                      animationDelay: `${cIdx * 55}ms`,
                      transition: 'opacity 220ms ease',
                    }}
                  >
                    <span
                      className={`font-editorial italic text-[24px] leading-none tracking-[-0.02em] whitespace-nowrap ${
                        isBlocker ? 'text-[#FF4F17]' : 'text-[#ECEAE2]'
                      }`}
                    >
                      {cluster.label}
                    </span>
                    <span className="font-mono-signal text-[10px] tracking-[0.12em] text-[#8E8B82] whitespace-nowrap">
                      ({String(count).padStart(2, '0')})
                    </span>
                  </div>
                );
              })}
          </>
        )}
      </div>

      {/* Canvas 2D overlay: tungsten flashlight cone, drafting rulers, reticles, motes, ripples */}
      <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 h-full w-full" />

      {/* Focus 15m geometric circular countdown ring */}
      {phase === 'SIGNAL' && focus15NodeId && !chaosView && (
        <div
          className="pointer-events-none absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2"
          style={{ marginTop: '-18px' }}
          aria-hidden="true"
        >
          <svg width="348" height="348" viewBox="0 0 348 348" className="-rotate-90 overflow-visible">
            <circle
              cx="174"
              cy="174"
              r={ringRadius}
              fill="none"
              stroke="rgba(236, 234, 226, 0.12)"
              strokeWidth="1"
            />
            <circle
              cx="174"
              cy="174"
              r={ringRadius + 8}
              fill="none"
              stroke="rgba(236, 234, 226, 0.08)"
              strokeWidth="1"
              strokeDasharray="1 11"
            />
            <circle
              cx="174"
              cy="174"
              r={ringRadius}
              fill="none"
              stroke={focus15Paused ? '#A3B18A' : '#FF4F17'}
              strokeWidth="2"
              strokeDasharray={ringCircumference}
              strokeDashoffset={ringDashOffset}
              style={{
                transition: 'stroke-dashoffset 950ms linear, stroke 200ms ease',
              }}
            />
          </svg>
        </div>
      )}

      {/* UNIFIED CARD STAGE — physical index slips mutated via GPU transform & opacity */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        {!showGraphCards &&
          fragmentItems.map((item) => (
            <div
              key={item.key}
              ref={(el) => {
                cardRefs.current[item.key] = el;
              }}
              className="slip-reticle absolute top-0 left-0 border bg-[#0F0F0D] px-3 py-2 text-[12px] leading-snug sm:px-3.5 sm:py-2.5 sm:text-[13px] font-normal will-change-transform rounded-[1px]"
              style={{
                maxWidth: `${maxFragmentWidth}px`,
                opacity: 0.16,
                borderColor: 'rgba(236, 234, 226, 0.11)',
                color: 'rgba(236, 234, 226, 0.32)',
                transform: 'translate3d(50vw, 50vh, 0) translate(-50%, -50%)',
              }}
            >
              <div className="mb-1 flex items-center justify-between gap-3 font-mono-signal text-[9px] uppercase tracking-[0.12em] text-[#8E8B82]/80">
                <span>{String(item.idx + 1).padStart(2, '0')}</span>
                <span className={item.previewKind === 'blocker' ? 'text-[#FF4F17]' : ''}>
                  [{item.code}]
                </span>
              </div>
              <span className="block">{item.text}</span>
            </div>
          ))}

        {showGraphCards &&
          graph?.nodes.map((node, idx) => {
            const cluster = clusterById.get(node.clusterId);
            const kind: SignalKind = cluster?.kind ?? 'signal';
            const code = KIND_CODE_MAP[kind];
            const glyph = KIND_GLYPH_MAP[kind];
            const isBlocker = kind === 'blocker';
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
            const showPorts = !chaosView && (isSelected || hoveredNodeId === node.id || isSnapTarget);
            const subItems = node.checklist ?? [];
            const subDone = subItems.filter((s) => s.done).length;
            const filledBars = node.priority === 1 ? 3 : node.priority === 2 ? 2 : 1;

            const borderColor = isLinkSrc || isSnapTarget || isFocused15
              ? '#FF4F17'
              : isSelected || isFocusedTop
                ? '#FF4F17'
                : isDone
                  ? 'rgba(163, 177, 138, 0.55)'
                  : isBlocker || isP1
                    ? 'rgba(255, 79, 23, 0.5)'
                    : 'rgba(236, 234, 226, 0.16)';

            return (
              <div
                key={node.id}
                ref={(el) => {
                  cardRefs.current[node.id] = el;
                }}
                onPointerDown={(e) => startNodeDrag(e, node.id)}
                onPointerEnter={() => setHoveredNodeId(node.id)}
                onPointerLeave={() => setHoveredNodeId((prev) => (prev === node.id ? null : prev))}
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
                className={`pointer-events-auto group absolute top-0 left-0 flex flex-col justify-between border bg-[#171714] px-3 py-2.5 text-left will-change-transform rounded-[1px] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#FF4F17] ${
                  chaosView
                    ? 'pointer-events-none'
                    : linkMode
                      ? 'cursor-crosshair z-10'
                      : isDragging
                        ? 'cursor-grabbing z-30'
                        : isFocused15
                          ? 'cursor-pointer z-20'
                          : 'cursor-pointer z-10'
                }`}
                style={{
                  width: `${NODE_W}px`,
                  minHeight: `${NODE_H}px`,
                  borderColor,
                  borderLeftWidth:
                    isBlocker || isP1 || isSelected || isFocusedTop || isFocused15 || isLinkSrc
                      ? '2px'
                      : '1px',
                  backgroundColor: isDone ? '#141512' : '#171714',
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
                {/* 4 crisp square anchor ports for visual drag-to-link */}
                {showPorts &&
                  (['top', 'right', 'bottom', 'left'] as const).map((port) => {
                    const posCls =
                      port === 'top'
                        ? '-top-[5px] left-1/2 -translate-x-1/2'
                        : port === 'bottom'
                          ? '-bottom-[5px] left-1/2 -translate-x-1/2'
                          : port === 'left'
                            ? '-left-[5px] top-1/2 -translate-y-1/2'
                            : '-right-[5px] top-1/2 -translate-y-1/2';
                    return (
                      <button
                        key={port}
                        type="button"
                        aria-label={`Drag to link from ${port}`}
                        onPointerDown={(e) => startPortDrag(e, node.id, port)}
                        className={`absolute ${posCls} h-[9px] w-[9px] border border-[#FF4F17] bg-[#090908] transition-colors hover:bg-[#FF4F17] cursor-crosshair z-30`}
                      />
                    );
                  })}

                {/* Stamped top monospace index row */}
                <div className="mb-1.5 flex items-center justify-between gap-1.5 border-b border-[var(--hairline)] pb-1 font-mono-signal text-[9.5px] uppercase tracking-[0.1em]">
                  <div className="flex items-center gap-1">
                    <span className="text-[#8E8B82]">{String(idx + 1).padStart(2, '0')}</span>
                    <span
                      className={
                        isDone
                          ? 'text-[#A3B18A]'
                          : isBlocker || isSelected || isFocusedTop || isLinkSrc
                            ? 'text-[#FF4F17]'
                            : 'text-[#ECEAE2]/78'
                      }
                    >
                      [{code}]
                    </span>
                    <span
                      className={
                        isDone
                          ? 'text-[#A3B18A]'
                          : isBlocker
                            ? 'text-[#FF4F17]'
                            : 'text-[#8E8B82]'
                      }
                      aria-hidden="true"
                    >
                      {glyph}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    {isP1 && !isDone && (
                      <span className="bg-[#FF4F17] px-1 text-[8.5px] font-medium text-[#090908]">
                        P1
                      </span>
                    )}
                    {isBlocked && !isDone && (
                      <span className="border border-[#FF4F17] px-1 text-[8px] text-[#FF4F17]">
                        BLK
                      </span>
                    )}
                    {node.effort && (
                      <span className="text-[#8E8B82]">{node.effort.toUpperCase()}</span>
                    )}
                    {isDone && (
                      <span className="text-[#A3B18A] animate-star-pop" aria-label="Cleared">
                        OK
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
                            x: rect ? clamp(bRect.left - rect.left - 130, 12, rect.width - 176) : bRect.left,
                            y: rect ? clamp(bRect.bottom - rect.top + 4, 56, rect.height - 230) : bRect.bottom,
                          });
                        }}
                        className="opacity-0 group-hover:opacity-100 focus:opacity-100 text-[#8E8B82] hover:text-[#ECEAE2]"
                        aria-label="Card actions"
                      >
                        <MoreHorizontal className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Card body copy / inline edit */}
                <div className="flex flex-1 items-start gap-2">
                  {(node.isAction || isRoutine) && (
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
                      className={`mt-0.5 flex h-3.5 w-3.5 shrink-0 items-center justify-center border transition-colors rounded-none ${
                        isDone
                          ? 'border-[#A3B18A] bg-[#A3B18A]/20 text-[#A3B18A]'
                          : 'border-[#8E8B82]/70 bg-transparent hover:border-[#ECEAE2]'
                      }`}
                      aria-label={
                        isDone
                          ? `Mark "${node.label}" incomplete`
                          : `Mark "${node.label}" complete`
                      }
                    >
                      {isDone && <Check className="h-2.5 w-2.5" strokeWidth={2.8} />}
                    </button>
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
                      className="flex-1 min-w-0 border border-[#FF4F17] bg-[#090908] px-1.5 py-0.5 text-[12.5px] font-medium text-[#ECEAE2] outline-none"
                    />
                  ) : (
                    <span
                      className={`flex-1 text-[13px] font-medium leading-[1.35] line-clamp-3 break-words ${
                        isDone ? 'text-[#8E8B82] line-through' : 'text-[#ECEAE2]'
                      }`}
                    >
                      {node.label}
                    </span>
                  )}
                </div>

                {/* Bottom metadata: checklist counter + priority hairbars */}
                <div className="mt-2 flex items-center justify-between gap-2">
                  <span className="font-mono-signal text-[9px] text-[#8E8B82]">
                    {subItems.length > 0 ? (
                      <span className={subDone === subItems.length ? 'text-[#A3B18A]' : ''}>
                        {subDone}/{subItems.length}
                      </span>
                    ) : isRoutine && node.routine ? (
                      <span>{node.routine.cadence.toUpperCase()}</span>
                    ) : null}
                  </span>

                  <div
                    className="flex items-center gap-0.5"
                    aria-label={`Priority P${node.priority}`}
                  >
                    {[1, 2, 3].map((p) => (
                      <span
                        key={p}
                        className="h-[2px] w-3"
                        style={{
                          backgroundColor:
                            p <= filledBars
                              ? isDone
                                ? '#A3B18A'
                                : isBlocker || isP1 || isFocusedTop || isSelected
                                  ? '#FF4F17'
                                  : '#ECEAE2'
                              : 'rgba(236, 234, 226, 0.14)',
                        }}
                      />
                    ))}
                  </div>
                </div>
              </div>
            );
          })}
      </div>

      {/* Quiet organizing label during Beat 1-3 */}
      {phase === 'ORGANIZING' && (
        <div className="pointer-events-none fixed inset-x-0 bottom-8 z-20 flex flex-col items-center">
          <div className="flex items-center gap-2.5 border border-[var(--hairline-strong)] bg-[#090908] px-4 py-1.5">
            <span className="h-1.5 w-1.5 bg-[#FF4F17]" />
            <p className="font-mono-signal text-[10.5px] tracking-[0.2em] text-[#ECEAE2] uppercase">
              Aligning Index Slips
            </p>
          </div>
        </div>
      )}

      {/* Inline spawn menu when dropping a port-drag connector on empty canvas */}
      {spawnPrompt && (
        <div
          className="fixed z-40 border border-[#FF4F17] bg-[#090908] p-2 space-y-1.5"
          style={{ left: spawnPrompt.screenX, top: spawnPrompt.screenY }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <p className="font-mono-signal text-[9px] uppercase tracking-[0.14em] text-[#8E8B82]">
            Spawn linked slip
          </p>
          <div className="flex items-center gap-1">
            {(['action', 'idea', 'routine'] as SignalKind[]).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  onSpawnLinkedAt(spawnPrompt.sourceId, k, spawnPrompt.worldX, spawnPrompt.worldY);
                  setSpawnPrompt(null);
                }}
                className="instrument-ghost-btn px-2 py-1 font-mono-signal text-[9.5px] uppercase"
              >
                + {KIND_CODE_MAP[k]}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setSpawnPrompt(null)}
              className="px-1.5 py-1 text-[#8E8B82] hover:text-[#ECEAE2]"
              aria-label="Cancel"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}

      {/* Right-click / `•••` card context menu */}
      {cardMenu && (
        <div
          className="fixed z-40 w-[164px] border border-[var(--hairline-strong)] bg-[#090908] py-1"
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
              label: 'Add Task',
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
              className={`block w-full px-3 py-1.5 text-left font-mono-signal text-[10px] uppercase tracking-[0.1em] transition-colors hover:bg-[#171714] ${
                item.danger ? 'text-[#FF4F17]' : 'text-[#ECEAE2]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}

      {/* Quiet bottom-right cursor readout + compact instrument toolbar */}
      <div className="pointer-events-none fixed bottom-6 right-4 sm:right-6 z-20 flex flex-col items-end gap-1.5">
        <span
          ref={coordReadoutRef}
          className="font-mono-signal text-[9.5px] tracking-[0.14em] text-[#8E8B82]/85 select-none"
        >
          X:0000 Y:0000
        </span>

        {phase === 'SIGNAL' && !focus15NodeId && (
          <div className="pointer-events-auto flex items-center border border-[var(--hairline)] bg-[#090908]">
            <button
              type="button"
              onClick={onToggleChaosView}
              title={chaosView ? 'Align back to Signal' : 'Toggle Chaos ↔ Signal'}
              aria-pressed={chaosView}
              className={`flex h-8 items-center gap-1.5 border-r border-[var(--hairline)] px-2 sm:px-2.5 font-mono-signal text-[10px] uppercase tracking-[0.1em] transition-colors whitespace-nowrap shrink-0 ${
                chaosView
                  ? 'bg-[#FF4F17] text-[#090908]'
                  : 'text-[#ECEAE2] hover:bg-[#171714]'
              }`}
            >
              {chaosView ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
              <span className="hidden md:inline">{chaosView ? 'Signal' : 'Chaos'}</span>
            </button>

            {!chaosView && (
              <button
                type="button"
                onClick={onToggleLinkMode}
                title="Quick Link mode (C) — Shift+click for one-to-many"
                aria-pressed={linkMode}
                className={`flex h-8 items-center gap-1 border-r border-[var(--hairline)] px-2 sm:px-2.5 font-mono-signal text-[10px] uppercase tracking-[0.1em] transition-colors whitespace-nowrap shrink-0 ${
                  linkMode
                    ? 'bg-[#FF4F17] text-[#090908]'
                    : 'text-[#ECEAE2] hover:bg-[#171714]'
                }`}
              >
                <Link2 className="h-3 w-3" />
                <span className="hidden sm:inline">Link</span>
              </button>
            )}

            <button
              type="button"
              onClick={onUndo}
              disabled={!canUndo}
              title="Undo (Ctrl+Z)"
              aria-label="Undo last change"
              className="flex h-8 w-7 items-center justify-center border-r border-[var(--hairline)] text-[#ECEAE2] transition-colors hover:bg-[#171714] disabled:opacity-30 disabled:hover:bg-transparent"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={onRedo}
              disabled={!canRedo}
              title="Redo (Ctrl+Shift+Z)"
              aria-label="Redo last change"
              className="flex h-8 w-7 items-center justify-center border-r border-[var(--hairline)] text-[#ECEAE2] transition-colors hover:bg-[#171714] disabled:opacity-30 disabled:hover:bg-transparent"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>

            {!chaosView && (
              <>
                <button
                  type="button"
                  onClick={() => zoomAtPoint(camRef.current.targetZoom * 0.85)}
                  className="hidden sm:flex h-8 w-7 items-center justify-center text-[#8E8B82] transition-colors hover:bg-[#171714] hover:text-[#ECEAE2]"
                  aria-label="Zoom out"
                >
                  <Minus className="h-3 w-3" />
                </button>
                <span className="hidden sm:inline-block min-w-[40px] text-center font-mono-signal text-[10px] text-[#ECEAE2]">
                  {zoomPct}%
                </span>
                <button
                  type="button"
                  onClick={() => zoomAtPoint(camRef.current.targetZoom * 1.15)}
                  className="hidden sm:flex h-8 w-7 items-center justify-center border-r border-[var(--hairline)] text-[#8E8B82] transition-colors hover:bg-[#171714] hover:text-[#ECEAE2]"
                  aria-label="Zoom in"
                >
                  <Plus className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => fitViewport()}
                  className="flex h-8 items-center gap-1.5 px-2.5 font-mono-signal text-[10px] uppercase tracking-[0.1em] text-[#ECEAE2] transition-colors hover:bg-[#171714] whitespace-nowrap shrink-0"
                  aria-label="Re-center constellation"
                >
                  <LocateFixed className="h-3 w-3 text-[#FF4F17]" />
                  <span className="hidden sm:inline">Fit</span>
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
