import { z } from 'zod';

export const SIGNAL_KINDS = ['action', 'routine', 'idea', 'question', 'blocker', 'signal'] as const;
export type SignalKind = (typeof SIGNAL_KINDS)[number];

export const KIND_COLOR_MAP: Record<SignalKind, string> = {
  action: '#5EA88A',
  routine: '#7C9CBF',
  question: '#A792B8',
  idea: '#D9A45B',
  blocker: '#D96B6B',
  signal: '#9D9A91',
};

export const KIND_CODE_MAP: Record<SignalKind, string> = {
  action: 'ACT',
  routine: 'RTN',
  question: 'QST',
  idea: 'IDEA',
  blocker: 'BLK',
  signal: 'NOTE',
};

export const KIND_GLYPH_MAP: Record<SignalKind, string> = {
  action: '✓',
  routine: '↻',
  question: '?',
  idea: '✦',
  blocker: '!',
  signal: '·',
};

export const KIND_LABEL_MAP: Record<SignalKind, string> = {
  action: 'Action',
  routine: 'Routine',
  question: 'Question',
  idea: 'Idea',
  blocker: 'Blocker',
  signal: 'Note',
};

export const RELATION_PRESETS = [
  'enables',
  'depends on',
  'next',
  'part of',
  'supports',
  'blocks',
  'answers',
  'inspires',
  'triggers',
  'relates',
] as const;

export const ROUTINE_CADENCES = ['daily', 'weekdays', 'weekly', 'custom'] as const;
export type RoutineCadence = (typeof ROUTINE_CADENCES)[number];

export const ROUTINE_TIME_WINDOWS = ['morning', 'afternoon', 'evening', 'anytime'] as const;
export type RoutineTimeWindow = (typeof ROUTINE_TIME_WINDOWS)[number];

export const WEEKDAY_LABELS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'] as const;
export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
export const WEEKDAY_ICS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const;

export const MAX_RAW_TEXT_LENGTH = 6000;
export const MAX_CLUSTERS = 6;
export const MAX_NODES = 36;
export const MAX_EDGES = 96;

export const SynthesizeRequestSchema = z.object({
  rawText: z
    .string()
    .transform((v) => v.trim())
    .pipe(
      z
        .string()
        .min(1, 'Please enter at least one thought to organize.')
        .max(
          MAX_RAW_TEXT_LENGTH,
          `Input must be ${MAX_RAW_TEXT_LENGTH.toLocaleString()} characters or fewer.`
        )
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

export const EFFORT_OPTIONS = ['5m', '15m', '30m', '1h+'] as const;
export type EffortEstimate = (typeof EFFORT_OPTIONS)[number];

export const ChecklistItemSchema = z.object({
  id: z.string().min(1),
  text: z.string().min(1),
  done: z.boolean(),
});

export type ChecklistItem = z.infer<typeof ChecklistItemSchema>;

export const RoutineConfigSchema = z.object({
  cadence: z.enum(ROUTINE_CADENCES),
  days: z.array(z.number().int().min(0).max(6)).optional(),
  timeWindow: z.enum(ROUTINE_TIME_WINDOWS),
  history: z.array(z.string()),
  lastDoneDate: z.string().optional(),
});

export type RoutineConfig = z.infer<typeof RoutineConfigSchema>;

export const SignalNodeSchema = z.object({
  id: z.string().min(1),
  clusterId: z.string().min(1),
  label: z.string().min(1),
  detail: z.string(),
  notes: z.string().optional(),
  isAction: z.boolean(),
  /** Priority: 1 = P1 Urgent (#FF4F17), 2 = P2 Next, 3 = P3 Later */
  priority: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  rank: z.number().int().optional(),
  effort: z.enum(EFFORT_OPTIONS).optional(),
  checklist: z.array(ChecklistItemSchema).optional(),
  routine: RoutineConfigSchema.optional(),
});

export const SignalEdgeSchema = z.object({
  id: z.string().min(1),
  from: z.string().min(1),
  to: z.string().min(1),
  relation: z.string().min(1),
  bidirectional: z.boolean().optional(),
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
            enum: ['action', 'routine', 'idea', 'question', 'blocker', 'signal'],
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

let edgeSeqCounter = 1;
export function generateEdgeId(): string {
  edgeSeqCounter += 1;
  return `e-${Date.now().toString(36)}-${edgeSeqCounter.toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
}

export function getTodayDateKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getLast7DateKeys(now = new Date()): string[] {
  const keys: string[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    keys.push(getTodayDateKey(d));
  }
  return keys;
}

export function createDefaultRoutineConfig(
  overrides?: Partial<RoutineConfig>
): RoutineConfig {
  return {
    cadence: overrides?.cadence ?? 'daily',
    days: overrides?.days,
    timeWindow: overrides?.timeWindow ?? 'morning',
    history: overrides?.history ? [...overrides.history] : [],
    ...(overrides?.lastDoneDate ? { lastDoneDate: overrides.lastDoneDate } : {}),
  };
}

export function isRoutineDoneToday(routine: RoutineConfig | undefined, now = new Date()): boolean {
  if (!routine) return false;
  const today = getTodayDateKey(now);
  return routine.lastDoneDate === today || routine.history.includes(today);
}

export function isRoutineDueToday(routine: RoutineConfig | undefined, now = new Date()): boolean {
  if (!routine) return false;
  const day = now.getDay(); // 0=Sun..6=Sat
  switch (routine.cadence) {
    case 'daily':
      return true;
    case 'weekdays':
      return day >= 1 && day <= 5;
    case 'weekly': {
      const targetDays = routine.days && routine.days.length > 0 ? routine.days : [1];
      return targetDays.includes(day);
    }
    case 'custom': {
      if (!routine.days || routine.days.length === 0) return true;
      return routine.days.includes(day);
    }
  }
}

export function formatRoutineSchedule(routine: RoutineConfig | undefined): string {
  if (!routine) return 'Daily · Anytime';
  const win = routine.timeWindow.charAt(0).toUpperCase() + routine.timeWindow.slice(1);
  let freq = 'Daily';
  if (routine.cadence === 'weekdays') {
    freq = 'Weekdays';
  } else if (routine.cadence === 'weekly') {
    const days = routine.days && routine.days.length > 0 ? routine.days : [1];
    freq = `Weekly (${days.map((d) => WEEKDAY_SHORT[d]).join('/')})`;
  } else if (routine.cadence === 'custom') {
    const days = routine.days && routine.days.length > 0 ? routine.days : [1, 2, 3, 4, 5];
    freq = days.map((d) => WEEKDAY_SHORT[d].slice(0, 2)).join('/');
  }
  return `${freq} · ${win}`;
}

export function pickSmartRelation(fromKind: SignalKind, toKind: SignalKind): string {
  if (fromKind === 'blocker' && toKind === 'action') return 'blocks';
  if (fromKind === 'blocker') return 'blocks';
  if (fromKind === 'idea' && toKind === 'action') return 'inspires';
  if (fromKind === 'idea' && toKind === 'idea') return 'relates';
  if (fromKind === 'action' && toKind === 'action') return 'next';
  if (fromKind === 'routine' && toKind === 'routine') return 'triggers';
  if (fromKind === 'routine' && toKind === 'action') return 'supports';
  if (fromKind === 'action' && toKind === 'routine') return 'enables';
  if (fromKind === 'question' && toKind === 'signal') return 'answers';
  if (fromKind === 'question' && toKind === 'action') return 'answers';
  if (fromKind === 'question' && toKind === 'idea') return 'inspires';
  if (fromKind === 'action' && toKind === 'idea') return 'enables';
  return 'relates';
}

function truncate(str: string, maxLen: number): string {
  const clean = str.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
}

function clampPriority(value: unknown): 1 | 2 | 3 {
  const num = Number(value);
  if (num <= 1) return 1;
  if (num >= 3) return 3;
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

function sanitizeChecklist(raw: unknown): ChecklistItem[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const items: ChecklistItem[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < raw.length && items.length < 40; i++) {
    const item = raw[i] as Record<string, unknown> | null;
    if (!item || typeof item !== 'object') continue;
    const text = typeof item.text === 'string' ? truncate(item.text, 120) : '';
    if (!text) continue;
    const baseId = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `sub-${i + 1}`;
    const id = seen.has(baseId) ? `${baseId}-${i + 1}` : baseId;
    seen.add(id);
    items.push({ id, text, done: Boolean(item.done) });
  }
  return items.length > 0 ? items : undefined;
}

function sanitizeRoutine(raw: unknown): RoutineConfig | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const cadence: RoutineCadence =
    typeof r.cadence === 'string' && (ROUTINE_CADENCES as readonly string[]).includes(r.cadence)
      ? (r.cadence as RoutineCadence)
      : 'daily';
  const timeWindow: RoutineTimeWindow =
    typeof r.timeWindow === 'string' &&
    (ROUTINE_TIME_WINDOWS as readonly string[]).includes(r.timeWindow)
      ? (r.timeWindow as RoutineTimeWindow)
      : 'anytime';
  const days = Array.isArray(r.days)
    ? Array.from(
        new Set(
          r.days
            .map((d) => Number(d))
            .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
        )
      ).sort((a, b) => a - b)
    : undefined;
  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  const history = Array.isArray(r.history)
    ? Array.from(
        new Set(r.history.filter((d): d is string => typeof d === 'string' && dateRe.test(d)))
      ).sort()
    : [];
  const lastDoneDate =
    typeof r.lastDoneDate === 'string' && dateRe.test(r.lastDoneDate)
      ? r.lastDoneDate
      : history.length > 0
        ? history[history.length - 1]
        : undefined;
  return {
    cadence,
    ...(days && days.length > 0 ? { days } : {}),
    timeWindow,
    history,
    ...(lastDoneDate ? { lastDoneDate } : {}),
  };
}

/**
 * Enforces edge integrity: forbids self-loops, removes edges referencing
 * missing nodes, deduplicates exact `(from, to, relation)` triples, and
 * ensures every edge has a stable unique `id`.
 */
export function dedupeAndValidateEdges(
  rawEdges: unknown[],
  validNodeIds: Set<string>
): SignalEdge[] {
  const seenTriple = new Set<string>();
  const seenIds = new Set<string>();
  const edges: SignalEdge[] = [];

  for (let i = 0; i < rawEdges.length && edges.length < MAX_EDGES; i++) {
    const e = rawEdges[i] as Record<string, unknown> | null;
    if (!e || typeof e !== 'object') continue;
    const from = typeof e.from === 'string' ? e.from.trim() : '';
    const to = typeof e.to === 'string' ? e.to.trim() : '';
    if (!from || !to || from === to) continue;
    if (!validNodeIds.has(from) || !validNodeIds.has(to)) continue;
    const relRaw = typeof e.relation === 'string' && e.relation.trim() ? e.relation : 'relates';
    const relation = truncate(relRaw, 24);
    const tripleKey = `${from}->${to}::${relation.toLowerCase()}`;
    if (seenTriple.has(tripleKey)) continue;
    seenTriple.add(tripleKey);

    const baseId =
      typeof e.id === 'string' && e.id.trim()
        ? e.id.trim()
        : `e-${from}-${to}-${i + 1}`;
    const id = seenIds.has(baseId) ? `${baseId}-${i + 1}` : baseId;
    seenIds.add(id);

    edges.push({
      id,
      from,
      to,
      relation,
      ...(e.bidirectional ? { bidirectional: true } : {}),
    });
  }

  return edges;
}

/**
 * Normalizes raw model JSON output: truncates strings, caps cluster/node/edge
 * counts, maps colors strictly, repairs orphan clusterIds, filters invalid edges,
 * preserves optional checklist/routine/notes fields, and validates cleanly.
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
  const clusterKindById = new Map(clusters.map((c) => [c.id, c.kind]));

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
    const nodeKind = clusterKindById.get(clusterId) ?? 'signal';
    const labelRaw =
      typeof n.label === 'string' && n.label.trim()
        ? n.label
        : typeof n.detail === 'string' && n.detail.trim()
          ? n.detail.split(/\s+/).slice(0, 6).join(' ')
          : `Thought ${i + 1}`;
    const detailRaw = typeof n.detail === 'string' && n.detail.trim() ? n.detail : labelRaw;
    const notesRaw =
      typeof n.notes === 'string' && n.notes.trim() ? n.notes.slice(0, 2000) : undefined;
    const effortRaw =
      typeof n.effort === 'string' && (EFFORT_OPTIONS as readonly string[]).includes(n.effort)
        ? (n.effort as EffortEstimate)
        : undefined;
    const checklist = sanitizeChecklist(n.checklist);
    const routine =
      sanitizeRoutine(n.routine) ??
      (nodeKind === 'routine' ? createDefaultRoutineConfig() : undefined);
    const rank = typeof n.rank === 'number' && Number.isFinite(n.rank) ? Math.round(n.rank) : undefined;

    nodes.push({
      id,
      clusterId,
      label: truncate(labelRaw, 80),
      detail: truncate(detailRaw, 220),
      ...(notesRaw ? { notes: notesRaw } : {}),
      isAction: Boolean(n.isAction) || nodeKind === 'action',
      priority: clampPriority(n.priority),
      ...(rank !== undefined ? { rank } : {}),
      ...(effortRaw ? { effort: effortRaw } : {}),
      ...(checklist ? { checklist } : {}),
      ...(routine ? { routine } : {}),
    });
  }

  if (nodes.length === 0) return null;

  const validClusterIdsWithNodes = new Set(nodes.map((n) => n.clusterId));
  const activeClusters = clusters.filter((c) => validClusterIdsWithNodes.has(c.id));
  const edges = dedupeAndValidateEdges(rawEdges, seenNodeIds);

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
 * Safely migrates legacy saved maps / share-link graphs into the latest schema:
 * assigns stable edge IDs, drops self-loops and exact duplicates, ensures
 * routine nodes have default schedule configs, and preserves all optional fields.
 */
export function migrateGraph(raw: unknown): SignalGraph | null {
  return sanitizeSignalGraph(raw);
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
