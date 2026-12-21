import {
  KIND_COLOR_MAP,
  MAX_EDGES,
  MAX_NODES,
  sanitizeSignalGraph,
  type Cluster,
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

const ACTION_VERBS = /\b(build|fix|call|email|send|study|finish|buy|make|write|schedule|check|research|ship|clean|update|review|deploy|test|book|pay|refactor|draft|record|setup|set up|organize|reply|submit|prepare|outline|read|practice|renew|cancel|plan|ask|compare|measure|backup|back up|archive|launch|trim|create|implement|complete)\b/i;

const BLOCKER_WORDS = /\b(stuck|blocked|blocker|blockers|problem|risk|issue|broken|wait|waiting|deadline|urgent|missing|bug|error|delay|delayed|conflict|fail|failing|slow|crash|overbudget|overdue|confused|unclear|cant|can't|unable|bottleneck|depends)\b/i;

const IDEA_WORDS = /\b(idea|ideas|maybe|concept|concepts|brainstorm|brainstorming|generate|design|could|try|prototype|explore|app|website|feature|experiment|pitch|vision|someday|what if|plugin|theme|workflow|template|side project|sketch|imagine|invent|inspiration)\b/i;

const QUESTION_START = /^(why|how|what|should|when|where|who|which|is|are|can|could|do|does|did|will|would)\b/i;

const EXPLICIT_PREFIX_RE = /^\[(idea|action|question|blocker|signal)\]\s*:?\s*/i;

export const CLUSTER_TITLES: Record<SignalKind, string> = {
  action: 'Next Actions',
  blocker: 'Blockers & Risks',
  question: 'Open Questions',
  idea: 'Ideas & Concepts',
  signal: 'Core Signals',
};

export interface ParsedFragment {
  explicitKind: SignalKind | null;
  text: string;
}

/**
 * Extracts an explicit leading tag prefix like `[idea] ...` and returns the
 * stripped clean display text.
 */
export function parseTaggedFragment(raw: string): ParsedFragment {
  const cleanedLine = raw
    .replace(/^\s*(?:[-*•·‣▪▸]+|\d+[.)]|\[[ xX]\])\s*/, '')
    .trim();
  const match = cleanedLine.match(EXPLICIT_PREFIX_RE);
  if (match) {
    const kind = match[1].toLowerCase() as SignalKind;
    const text = cleanedLine.slice(match[0].length).replace(/\s+/g, ' ').trim();
    return { explicitKind: kind, text };
  }
  return { explicitKind: null, text: cleanedLine.replace(/\s+/g, ' ').trim() };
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
  if (BLOCKER_WORDS.test(trimmed)) return 'blocker';
  if (IDEA_WORDS.test(trimmed)) return 'idea';
  if (ACTION_VERBS.test(trimmed)) return 'action';
  return 'signal';
}

function toCompactLabel(text: string): string {
  const cleaned = text.replace(/[.]+$/, '').trim();
  // Preserve up to ~62 chars so cards wrap cleanly to 3 lines instead of cutting early.
  if (cleaned.length <= 62) return cleaned;
  const words = cleaned.split(/\s+/);
  let out = '';
  for (const word of words) {
    const candidate = out ? `${out} ${word}` : word;
    if (candidate.length > 60) break;
    out = candidate;
  }
  return out ? `${out}…` : cleaned.slice(0, 62);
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

function estimatePriority(text: string, kind: SignalKind): 1 | 2 | 3 {
  if (/\b(urgent|asap|today|tonight|deadline|tomorrow|critical|broken|now)\b/i.test(text)) {
    return 3;
  }
  if (kind === 'blocker') return 3;
  if (kind === 'action') return 2;
  if (kind === 'question') return 2;
  return 1;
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

function pickRelation(fromKind: SignalKind, toKind: SignalKind): string {
  if (fromKind === 'blocker' && toKind === 'action') return 'blocks';
  if (fromKind === 'question' && toKind === 'action') return 'informs';
  if (fromKind === 'action' && toKind === 'idea') return 'enables';
  if (fromKind === 'idea' && toKind === 'action') return 'suggests';
  if (fromKind === 'question' && toKind === 'idea') return 'sparks';
  if (fromKind === 'action' && toKind === 'action') return 'next';
  return 'relates to';
}

/**
 * Deterministic client-side heuristic clusterer (Tier 3 offline safety net).
 * Strictly honors explicit prefixes ([idea], [action], [question], [blocker], [signal])
 * and strips them from displayed node text.
 */
export function clusterLocally(rawText: string): SignalGraph {
  const fragments = splitFragments(rawText);
  const safeFragments =
    fragments.length > 0 ? fragments : [rawText.trim() || 'Untitled thought'];

  const buckets = new Map<SignalKind, string[]>();
  for (const frag of safeFragments) {
    const parsed = parseTaggedFragment(frag);
    const kind = parsed.explicitKind ?? classifyFragment(frag);
    const cleanText = parsed.text || frag;
    const list = buckets.get(kind) ?? [];
    list.push(cleanText);
    buckets.set(kind, list);
  }

  const orderedKinds: SignalKind[] = ['action', 'blocker', 'question', 'idea', 'signal'];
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

    for (const detail of items) {
      const id = `n-${nodeCounter++}`;
      nodes.push({
        id,
        clusterId,
        label: toCompactLabel(detail),
        detail,
        isAction: kind === 'action',
        priority: estimatePriority(detail, kind),
      });
      nodeKindMap.set(id, kind);
      nodeTokens.set(id, tokenize(detail));
    }
  }

  const edges: SignalEdge[] = [];
  const seenPairs = new Set<string>();
  const addEdge = (from: string, to: string, relation: string) => {
    if (from === to || edges.length >= MAX_EDGES) return;
    const key = `${from}->${to}`;
    const reverseKey = `${to}->${from}`;
    if (seenPairs.has(key) || seenPairs.has(reverseKey)) return;
    seenPairs.add(key);
    edges.push({ from, to, relation });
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
          relation: pickRelation(ka, kb),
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
          addEdge(fromId, toId, cluster.kind === 'action' ? 'next' : 'supports');
        }
      }
    }
  }

  // Link primary blocker/question anchor toward the first action when present.
  const firstAction = nodes.find((n) => n.isAction);
  const firstBlocker = nodes.find((n) => nodeKindMap.get(n.id) === 'blocker');
  const firstQuestion = nodes.find((n) => nodeKindMap.get(n.id) === 'question');
  if (firstAction && firstBlocker) {
    addEdge(firstBlocker.id, firstAction.id, 'blocks');
  }
  if (firstAction && firstQuestion) {
    addEdge(firstQuestion.id, firstAction.id, 'informs');
  }

  const title = deriveTitle(nodes, clusters);
  const summary = `${nodes.length} ${nodes.length === 1 ? 'fragment' : 'fragments'} structured into ${clusters.length} signal ${clusters.length === 1 ? 'cluster' : 'clusters'}.`;

  const sanitized = sanitizeSignalGraph({ title, summary, clusters, nodes, edges });
  if (sanitized) return sanitized;

  const fallbackText = parseTaggedFragment(safeFragments[0]).text || safeFragments[0];
  return {
    title,
    summary,
    clusters: [{ id: 'cluster-signal', label: 'Core Signals', kind: 'signal', color: KIND_COLOR_MAP.signal }],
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
