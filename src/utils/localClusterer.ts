import {
  KIND_COLOR_MAP,
  MAX_EDGES,
  MAX_NODES,
  createDefaultRoutineConfig,
  pickSmartRelation,
  sanitizeSignalGraph,
  type Cluster,
  type RoutineCadence,
  type RoutineTimeWindow,
  type SignalEdge,
  type SignalGraph,
  type SignalKind,
  type SignalNode,
} from '../../shared/schema';

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'about', 'have',
  'will', 'your', 'just', 'like', 'need', 'want', 'make', 'more', 'some', 'when',
  'what', 'where', 'which', 'would', 'could', 'should', 'there', 'their', 'them',
  'then', 'than', 'also', 'very', 'been', 'being', 'does', 'done', 'doing', 'over',
  'under', 'after', 'before', 'still', 'back', 'only', 'even', 'much', 'most',
  'here', 'they', 'our', 'out', 'all', 'are', 'but', 'can', 'not', 'was', 'were',
  'too', 'yet', 'how', 'why', 'who', 'its', 'off', 'let', 'get', 'got', 'new',
]);

const ACTION_VERBS =
  /\b(build|fix|call|email|send|study|finish|buy|make|write|schedule|check|research|ship|clean|update|review|deploy|test|book|pay|refactor|draft|record|setup|set up|organize|reply|submit|prepare|outline|read|practice|renew|cancel|plan|ask|compare|measure|backup|back up|archive|launch|trim|create|implement|complete|tidy|fold|pick|put|confirm|charge)\b/i;

const ROUTINE_CUES =
  /\b(daily|every\s+day|every\s+morning|every\s+afternoon|every\s+evening|every\s+night|every\s+week|weekly|weekdays|weekday|every\s+weekday|habit|habits|routine|routines|morning\s+routine|evening\s+routine|wind[- ]down)\b/i;

const BLOCKER_WORDS =
  /\b(stuck|blocked|blocker|blockers|problem|risk|issue|broken|wait|waiting|deadline|urgent|missing|bug|error|delay|delayed|conflict|fail|failing|slow|crash|overbudget|overdue|confused|unclear|cant|can't|unable|bottleneck|depends|struggling)\b/i;

const IDEA_WORDS =
  /\b(idea|ideas|maybe|concept|concepts|brainstorm|brainstorming|generate|design|could|try|prototype|explore|app|website|feature|experiment|pitch|vision|someday|what if|plugin|theme|workflow|template|side project|sketch|imagine|invent|inspiration)\b/i;

const QUESTION_START =
  /^(why|how|what|should|when|where|who|which|is|are|can|could|do|does|did|will|would|wondering)\b/i;

const PREFIX_TAG_RE = /^\[(idea|action|act|question|qst|blocker|blk|signal|sig|routine|rtn|habit|p1|p2|p3)\]\s*:?\s*/i;

export const CLUSTER_TITLES: Record<SignalKind, string> = {
  action: 'Next Actions',
  routine: 'Routines',
  blocker: 'Blockers & Risks',
  question: 'Open Questions',
  idea: 'Ideas & Concepts',
  signal: 'Core Signals',
};

export interface ParsedFragment {
  explicitKind: SignalKind | null;
  explicitPriority: 1 | 2 | 3 | null;
  text: string;
}

function mapTagToKind(tag: string): SignalKind | null {
  switch (tag) {
    case 'idea':
      return 'idea';
    case 'action':
    case 'act':
      return 'action';
    case 'question':
    case 'qst':
      return 'question';
    case 'blocker':
    case 'blk':
      return 'blocker';
    case 'signal':
    case 'sig':
      return 'signal';
    case 'routine':
    case 'rtn':
    case 'habit':
      return 'routine';
    default:
      return null;
  }
}

/**
 * Extracts explicit leading tag prefixes like `[idea]`, `[rtn]`, `[p1]`
 * (in either order) and returns the clean stripped display text.
 */
export function parseTaggedFragment(raw: string): ParsedFragment {
  let remaining = raw
    .replace(/^\s*(?:[-*•·‣▪▸]+|\d+[.)]|\[[ xX]\])\s*/, '')
    .trim();

  let explicitKind: SignalKind | null = null;
  let explicitPriority: 1 | 2 | 3 | null = null;

  for (let i = 0; i < 3; i++) {
    const match = remaining.match(PREFIX_TAG_RE);
    if (!match) break;
    const tag = match[1].toLowerCase();
    if (tag === 'p1' || tag === 'p2' || tag === 'p3') {
      explicitPriority = Number(tag[1]) as 1 | 2 | 3;
    } else {
      const mapped = mapTagToKind(tag);
      if (mapped) explicitKind = mapped;
    }
    remaining = remaining.slice(match[0].length).trim();
  }

  return {
    explicitKind,
    explicitPriority,
    text: remaining.replace(/\s+/g, ' ').trim(),
  };
}

function inferRoutineDefaults(text: string): { cadence: RoutineCadence; timeWindow: RoutineTimeWindow; days?: number[] } {
  let cadence: RoutineCadence = 'daily';
  let days: number[] | undefined;
  if (/\b(weekdays|weekday|every\s+weekday)\b/i.test(text)) {
    cadence = 'weekdays';
  } else if (/\b(weekly|every\s+week|every\s+sunday|every\s+monday|every\s+tuesday|every\s+wednesday|every\s+thursday|every\s+friday|every\s+saturday)\b/i.test(text)) {
    cadence = 'weekly';
    if (/sunday/i.test(text)) days = [0];
    else if (/monday/i.test(text)) days = [1];
    else if (/tuesday/i.test(text)) days = [2];
    else if (/wednesday/i.test(text)) days = [3];
    else if (/thursday/i.test(text)) days = [4];
    else if (/friday/i.test(text)) days = [5];
    else if (/saturday/i.test(text)) days = [6];
    else days = [1];
  }

  let timeWindow: RoutineTimeWindow = 'anytime';
  if (/\b(morning|breakfast|wake|after\s+waking)\b/i.test(text)) {
    timeWindow = 'morning';
  } else if (/\b(afternoon|lunch|midday)\b/i.test(text)) {
    timeWindow = 'afternoon';
  } else if (/\b(evening|night|tonight|bed|bedtime|wind[- ]down|dinner|10pm|11pm)\b/i.test(text)) {
    timeWindow = 'evening';
  }

  return { cadence, timeWindow, ...(days ? { days } : {}) };
}

/**
 * Splits messy multi-line notes, bullet lists, semicolons, or dense sentences
 * into clean deduplicated thought fragments (preserving raw prefix tags for synthesis).
 */
export function splitFragments(rawText: string): string[] {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const rawLines = normalized
    .split(/\n+|;+/)
    .flatMap((line) => {
      const cleaned = line
        .replace(/^\s*(?:[-*•·‣▪▸]+|\d+[.)]|\[[ xX]\])\s*/, '')
        .trim();
      if (!cleaned) return [];
      if (cleaned.length > 140) {
        return cleaned
          .split(/(?<=[.!?])\s+(?=[A-Z0-9"'[])/)
          .map((s) => s.trim())
          .filter(Boolean);
      }
      return [cleaned];
    });

  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of rawLines) {
    const clean = item.replace(/\s+/g, ' ').trim();
    const parsed = parseTaggedFragment(clean);
    if (parsed.text.length < 2) continue;
    const key = parsed.text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(clean);
    if (result.length >= MAX_NODES) break;
  }
  return result;
}

export function classifyFragment(text: string): SignalKind {
  const parsed = parseTaggedFragment(text);
  if (parsed.explicitKind) return parsed.explicitKind;

  const trimmed = parsed.text;
  if (trimmed.endsWith('?') || QUESTION_START.test(trimmed)) return 'question';
  if (ROUTINE_CUES.test(trimmed) && !IDEA_WORDS.test(trimmed)) return 'routine';
  if (BLOCKER_WORDS.test(trimmed)) return 'blocker';
  if (ROUTINE_CUES.test(trimmed)) return 'routine';
  if (IDEA_WORDS.test(trimmed)) return 'idea';
  if (ACTION_VERBS.test(trimmed)) return 'action';
  return 'signal';
}

function toCompactLabel(text: string): string {
  const cleaned = text.replace(/[.]+$/, '').trim();
  if (cleaned.length <= 64) return cleaned;
  const words = cleaned.split(/\s+/);
  let out = '';
  for (const word of words) {
    const candidate = out ? `${out} ${word}` : word;
    if (candidate.length > 62) break;
    out = candidate;
  }
  return out ? `${out}…` : cleaned.slice(0, 64);
}

function tokenize(text: string): Set<string> {
  const matches = text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [];
  const tokens = new Set<string>();
  for (const word of matches) {
    if (!STOP_WORDS.has(word)) tokens.add(word);
  }
  return tokens;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const token of a) {
    if (b.has(token)) shared++;
  }
  if (shared === 0) return 0;
  return shared / (a.size + b.size - shared);
}

/** Priority: 1 = P1 Urgent, 2 = P2 Next, 3 = P3 Later */
function estimatePriority(
  text: string,
  kind: SignalKind,
  explicitPriority: 1 | 2 | 3 | null
): 1 | 2 | 3 {
  if (explicitPriority) return explicitPriority;
  if (/\b(urgent|asap|today|tonight|deadline|tomorrow|critical|broken|now|overdue)\b/i.test(text)) {
    return 1;
  }
  if (kind === 'blocker') return 1;
  if (kind === 'action' || kind === 'routine' || kind === 'question') return 2;
  return 3;
}

function deriveTitle(nodes: SignalNode[], clusters: Cluster[]): string {
  if (clusters.length === 1) {
    return `${clusters[0].label} Map`;
  }
  const freq = new Map<string, number>();
  for (const node of nodes) {
    for (const token of tokenize(node.detail)) {
      freq.set(token, (freq.get(token) ?? 0) + 1);
    }
  }
  const top = [...freq.entries()]
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])[0]?.[0];

  if (top) {
    const capitalized = top.charAt(0).toUpperCase() + top.slice(1);
    return `${capitalized} Signal Map`;
  }
  return 'Organized Signal Field';
}

/**
 * Deterministic client-side heuristic clusterer (Tier 3 offline safety net).
 * Strictly honors explicit prefixes ([idea], [action], [rtn], [question],
 * [blocker], [signal], [p1], [p2], [p3]) and strips them from displayed text.
 */
export function clusterLocally(rawText: string): SignalGraph {
  const fragments = splitFragments(rawText);
  const safeFragments =
    fragments.length > 0 ? fragments : [rawText.trim() || 'Untitled thought'];

  const buckets = new Map<SignalKind, Array<{ text: string; explicitPriority: 1 | 2 | 3 | null }>>();
  for (const frag of safeFragments) {
    const parsed = parseTaggedFragment(frag);
    const kind = parsed.explicitKind ?? classifyFragment(frag);
    const cleanText = parsed.text || frag;
    const list = buckets.get(kind) ?? [];
    list.push({ text: cleanText, explicitPriority: parsed.explicitPriority });
    buckets.set(kind, list);
  }

  const orderedKinds: SignalKind[] = ['action', 'routine', 'blocker', 'question', 'idea', 'signal'];
  const clusters: Cluster[] = [];
  const nodes: SignalNode[] = [];
  const nodeKindMap = new Map<string, SignalKind>();
  const nodeTokens = new Map<string, Set<string>>();

  let nodeCounter = 1;
  for (const kind of orderedKinds) {
    const items = buckets.get(kind);
    if (!items || items.length === 0) continue;
    const clusterId = `cluster-${kind}`;
    clusters.push({
      id: clusterId,
      label: CLUSTER_TITLES[kind],
      kind,
      color: KIND_COLOR_MAP[kind],
    });

    items.forEach(({ text: detail, explicitPriority }, idx) => {
      const id = `n-${nodeCounter++}`;
      const routine =
        kind === 'routine'
          ? createDefaultRoutineConfig(inferRoutineDefaults(detail))
          : undefined;
      nodes.push({
        id,
        clusterId,
        label: toCompactLabel(detail),
        detail,
        isAction: kind === 'action',
        priority: estimatePriority(detail, kind, explicitPriority),
        rank: idx,
        ...(routine ? { routine } : {}),
      });
      nodeKindMap.set(id, kind);
      nodeTokens.set(id, tokenize(detail));
    });
  }

  const edges: SignalEdge[] = [];
  const seenPairs = new Set<string>();
  const addEdge = (from: string, to: string, relation: string) => {
    if (from === to || edges.length >= MAX_EDGES) return;
    const key = `${from}->${to}`;
    const reverseKey = `${to}->${from}`;
    if (seenPairs.has(key) || seenPairs.has(reverseKey)) return;
    seenPairs.add(key);
    edges.push({
      id: `e-${edges.length + 1}`,
      from,
      to,
      relation,
    });
  };

  // Connect semantically similar pairs via token Jaccard similarity.
  const scored: Array<{ from: string; to: string; score: number; relation: string }> = [];
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i];
      const b = nodes[j];
      const score = jaccard(nodeTokens.get(a.id) ?? new Set(), nodeTokens.get(b.id) ?? new Set());
      if (score >= 0.14) {
        const ka = nodeKindMap.get(a.id) ?? 'signal';
        const kb = nodeKindMap.get(b.id) ?? 'signal';
        scored.push({
          from: a.id,
          to: b.id,
          score,
          relation: pickSmartRelation(ka, kb),
        });
      }
    }
  }
  scored.sort((a, b) => b.score - a.score);
  for (const edge of scored.slice(0, 18)) {
    addEdge(edge.from, edge.to, edge.relation);
  }

  // Ensure each cluster has subtle internal flow so isolated nodes still feel cohesive.
  for (const cluster of clusters) {
    const group = nodes.filter((n) => n.clusterId === cluster.id);
    if (group.length >= 2 && group.length <= 5) {
      for (let i = 0; i < group.length - 1; i++) {
        const fromId = group[i].id;
        const toId = group[i + 1].id;
        const hasAny = edges.some(
          (e) =>
            (e.from === fromId && e.to === toId) || (e.from === toId && e.to === fromId)
        );
        if (!hasAny) {
          addEdge(
            fromId,
            toId,
            cluster.kind === 'action' ? 'next' : cluster.kind === 'routine' ? 'triggers' : 'supports'
          );
        }
      }
    }
  }

  // Link primary blocker/question/routine anchor toward the first action when present.
  const firstAction = nodes.find((n) => n.isAction);
  const firstBlocker = nodes.find((n) => nodeKindMap.get(n.id) === 'blocker');
  const firstQuestion = nodes.find((n) => nodeKindMap.get(n.id) === 'question');
  if (firstAction && firstBlocker) {
    addEdge(firstBlocker.id, firstAction.id, 'blocks');
  }
  if (firstAction && firstQuestion) {
    addEdge(firstQuestion.id, firstAction.id, 'answers');
  }

  const title = deriveTitle(nodes, clusters);
  const summary = `${nodes.length} ${nodes.length === 1 ? 'fragment' : 'fragments'} structured into ${clusters.length} signal ${clusters.length === 1 ? 'cluster' : 'clusters'}.`;

  const sanitized = sanitizeSignalGraph({ title, summary, clusters, nodes, edges });
  if (sanitized) return sanitized;

  const fallbackText = parseTaggedFragment(safeFragments[0]).text || safeFragments[0];
  return {
    title,
    summary,
    clusters: [
      { id: 'cluster-signal', label: 'Core Signals', kind: 'signal', color: KIND_COLOR_MAP.signal },
    ],
    nodes: [
      {
        id: 'n-1',
        clusterId: 'cluster-signal',
        label: toCompactLabel(fallbackText),
        detail: fallbackText.slice(0, 180),
        isAction: false,
        priority: 2,
      },
    ],
    edges: [],
  };
}
