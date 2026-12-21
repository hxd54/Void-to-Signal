import { z } from 'zod';

export const SIGNAL_KINDS = ['action', 'idea', 'question', 'blocker', 'signal'] as const;
export type SignalKind = (typeof SIGNAL_KINDS)[number];

export const KIND_COLOR_MAP: Record<SignalKind, string> = {
  action: '#34D399',
  question: '#FBBF24',
  idea: '#A78BFA',
  blocker: '#FB7185',
  signal: '#38BDF8',
};

export const KIND_LABEL_MAP: Record<SignalKind, string> = {
  action: 'Action',
  question: 'Question',
  idea: 'Idea',
  blocker: 'Blocker',
  signal: 'Signal',
};

export const MAX_RAW_TEXT_LENGTH = 6000;
export const MAX_CLUSTERS = 6;
export const MAX_NODES = 30;
export const MAX_EDGES = 60;

export const SynthesizeRequestSchema = z.object({
  rawText: z
    .string()
    .transform((v) => v.trim())
    .pipe(
      z
        .string()
        .min(1, 'Please enter at least one thought to organize.')
        .max(MAX_RAW_TEXT_LENGTH, `Input must be ${MAX_RAW_TEXT_LENGTH.toLocaleString()} characters or fewer.`)
    ),
  mode: z.enum(['ai', 'local']).optional().default('ai'),
});

export type SynthesizeRequest = z.infer<typeof SynthesizeRequestSchema>;

export const ClusterSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  kind: z.enum(SIGNAL_KINDS),
  color: z.string().min(1),
});

export const SignalNodeSchema = z.object({
  id: z.string().min(1),
  clusterId: z.string().min(1),
  label: z.string().min(1),
  detail: z.string(),
  isAction: z.boolean(),
  priority: z.union([z.literal(1), z.literal(2), z.literal(3)]),
});

export const SignalEdgeSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  relation: z.string().min(1),
});

/**
 * Validated output contract with safe min(1) floors so short 1-2 line dumps
 * pass cleanly; max counts and string lengths are enforced in sanitizeSignalGraph.
 */
export const SignalGraphSchema = z.object({
  title: z.string().min(1),
  summary: z.string().min(1),
  clusters: z.array(ClusterSchema).min(1).max(MAX_CLUSTERS),
  nodes: z.array(SignalNodeSchema).min(1).max(MAX_NODES),
  edges: z.array(SignalEdgeSchema),
});

export type Cluster = z.infer<typeof ClusterSchema>;
export type SignalNode = z.infer<typeof SignalNodeSchema>;
export type SignalEdge = z.infer<typeof SignalEdgeSchema>;
export type SignalGraph = z.infer<typeof SignalGraphSchema>;

export type EngineName = 'flash-lite' | 'gemma-4' | 'local';

export type FallbackReason = 'quota' | 'error' | 'no_key' | 'local';

export type SynthesizeResponse =
  | { graph: SignalGraph; engine: Exclude<EngineName, 'local'>; cached: false }
  | { fallback: true; reason: FallbackReason };

/**
 * Minimal JSON Schema sent to Gemini (types, required keys, and kind enum only)
 * to avoid tight min/max length constraints that can trigger HTTP 400 errors.
 */
export const SIGNAL_MODEL_JSON_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    summary: { type: 'string' },
    clusters: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          label: { type: 'string' },
          kind: {
            type: 'string',
            enum: ['action', 'idea', 'question', 'blocker', 'signal'],
          },
          color: { type: 'string' },
        },
        required: ['id', 'label', 'kind', 'color'],
      },
    },
    nodes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          clusterId: { type: 'string' },
          label: { type: 'string' },
          detail: { type: 'string' },
          isAction: { type: 'boolean' },
          priority: { type: 'integer' },
        },
        required: ['id', 'clusterId', 'label', 'detail', 'isAction', 'priority'],
      },
    },
    edges: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          from: { type: 'string' },
          to: { type: 'string' },
          relation: { type: 'string' },
        },
        required: ['from', 'to', 'relation'],
      },
    },
  },
  required: ['title', 'summary', 'clusters', 'nodes', 'edges'],
} as const;

function truncate(str: string, maxLen: number): string {
  const clean = str.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
}

function clampPriority(value: unknown): 1 | 2 | 3 {
  const num = Number(value);
  if (num >= 3) return 3;
  if (num <= 1) return 1;
  return 2;
}

function sanitizeKind(kind: unknown): SignalKind {
  if (typeof kind === 'string') {
    const lower = kind.toLowerCase() as SignalKind;
    if ((SIGNAL_KINDS as readonly string[]).includes(lower)) {
      return lower;
    }
  }
  return 'signal';
}

function sanitizeColor(color: unknown, kind: SignalKind): string {
  if (typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color.trim())) {
    return color.trim();
  }
  return KIND_COLOR_MAP[kind];
}

/**
 * Normalizes raw model JSON output: truncates strings, caps cluster/node/edge
 * counts, maps colors strictly, repairs orphan clusterIds, filters invalid edges,
 * and validates with SignalGraphSchema.
 */
export function sanitizeSignalGraph(raw: unknown): SignalGraph | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  const rawClusters = Array.isArray(obj.clusters) ? obj.clusters : [];
  const rawNodes = Array.isArray(obj.nodes) ? obj.nodes : [];
  const rawEdges = Array.isArray(obj.edges) ? obj.edges : [];

  const seenClusterIds = new Set<string>();
  const clusters: Cluster[] = [];
  for (let i = 0; i < rawClusters.length && clusters.length < MAX_CLUSTERS; i++) {
    const c = rawClusters[i] as Record<string, unknown> | null;
    if (!c || typeof c !== 'object') continue;
    const baseId = typeof c.id === 'string' && c.id.trim() ? c.id.trim() : `cluster-${i + 1}`;
    const id = seenClusterIds.has(baseId) ? `${baseId}-${i + 1}` : baseId;
    seenClusterIds.add(id);
    const kind = sanitizeKind(c.kind);
    const labelRaw = typeof c.label === 'string' && c.label.trim() ? c.label : KIND_LABEL_MAP[kind];
    clusters.push({
      id,
      label: truncate(labelRaw, 32),
      kind,
      color: sanitizeColor(c.color, kind),
    });
  }

  if (clusters.length === 0) return null;
  const fallbackClusterId = clusters[0].id;

  const seenNodeIds = new Set<string>();
  const nodes: SignalNode[] = [];
  for (let i = 0; i < rawNodes.length && nodes.length < MAX_NODES; i++) {
    const n = rawNodes[i] as Record<string, unknown> | null;
    if (!n || typeof n !== 'object') continue;
    const baseId = typeof n.id === 'string' && n.id.trim() ? n.id.trim() : `node-${i + 1}`;
    const id = seenNodeIds.has(baseId) ? `${baseId}-${i + 1}` : baseId;
    seenNodeIds.add(id);
    const rawClusterId = typeof n.clusterId === 'string' ? n.clusterId.trim() : '';
    const clusterId = seenClusterIds.has(rawClusterId) ? rawClusterId : fallbackClusterId;
    const labelRaw =
      typeof n.label === 'string' && n.label.trim()
        ? n.label
        : typeof n.detail === 'string' && n.detail.trim()
          ? n.detail.split(/\s+/).slice(0, 6).join(' ')
          : `Thought ${i + 1}`;
    const detailRaw = typeof n.detail === 'string' && n.detail.trim() ? n.detail : labelRaw;
    nodes.push({
      id,
      clusterId,
      label: truncate(labelRaw, 64),
      detail: truncate(detailRaw, 180),
      isAction: Boolean(n.isAction),
      priority: clampPriority(n.priority),
    });
  }

  if (nodes.length === 0) return null;

  const validClusterIdsWithNodes = new Set(nodes.map((n) => n.clusterId));
  const activeClusters = clusters.filter((c) => validClusterIdsWithNodes.has(c.id));

  const seenEdgeKeys = new Set<string>();
  const edges: SignalEdge[] = [];
  for (let i = 0; i < rawEdges.length && edges.length < MAX_EDGES; i++) {
    const e = rawEdges[i] as Record<string, unknown> | null;
    if (!e || typeof e !== 'object') continue;
    const from = typeof e.from === 'string' ? e.from.trim() : '';
    const to = typeof e.to === 'string' ? e.to.trim() : '';
    if (!from || !to || from === to) continue;
    if (!seenNodeIds.has(from) || !seenNodeIds.has(to)) continue;
    const key = `${from}->${to}`;
    if (seenEdgeKeys.has(key)) continue;
    seenEdgeKeys.add(key);
    const relRaw = typeof e.relation === 'string' && e.relation.trim() ? e.relation : 'relates to';
    edges.push({
      from,
      to,
      relation: truncate(relRaw, 28),
    });
  }

  const titleRaw =
    typeof obj.title === 'string' && obj.title.trim() ? obj.title : 'Signal Constellation';
  const summaryRaw =
    typeof obj.summary === 'string' && obj.summary.trim()
      ? obj.summary
      : `${nodes.length} fragments structured into ${activeClusters.length} signal clusters.`;

  const candidate = {
    title: truncate(titleRaw, 60),
    summary: truncate(summaryRaw, 180),
    clusters: activeClusters.length > 0 ? activeClusters : clusters,
    nodes,
    edges,
  };

  const parsed = SignalGraphSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

/**
 * Defensively strips optional markdown code fences and extracts the outer
 * `{ ... }` JSON object from raw text before JSON.parse.
 */
export function extractJsonObject(text: string): unknown | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const withoutFences = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return JSON.parse(withoutFences);
  } catch {
    const start = withoutFences.indexOf('{');
    const end = withoutFences.lastIndexOf('}');
    if (start === -1 || end === -1 || end <= start) return null;
    try {
      return JSON.parse(withoutFences.slice(start, end + 1));
    } catch {
      return null;
    }
  }
}
